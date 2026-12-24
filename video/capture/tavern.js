// 起一个独立的空白酒馆供截屏：数据目录是新建的临时目录，只装本仓库已提交的纪实，不读写本机酒馆的聊天、角色和设置。
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
export const REPO_URL = 'https://github.com/git-yafaya/ST-YaKit-chat';
const START_TIMEOUT_MS = 60_000;

/** installed 为 false 时先不装纪实，留给流程在界面里安装；安装地址会改取本仓库，不访问 GitHub。 */
export async function startTavern(tavernDir, port, { installed = true } = {}) {
  // 端口被别的酒馆占着时，后面的就绪检查会连到它身上，所以先查
  if (await fetch(`http://127.0.0.1:${port}`).then(() => true, () => false)) throw new Error(`端口 ${port} 已被占用`);
  const root = await mkdtemp(join(tmpdir(), 'yakit-capture-'));
  const data = join(root, 'data');
  const extensions = join(data, 'default-user', 'extensions');
  await mkdir(extensions, { recursive: true });
  if (installed) execFileSync('git', ['clone', '--quiet', REPO, join(extensions, 'ST-YaKit-chat')]);
  const gitConfig = join(root, 'gitconfig');
  await writeFile(gitConfig, `[url "${REPO}"]\n\tinsteadOf = ${REPO_URL}\n`);
  const config = await readFile(join(tavernDir, 'default/config.yaml'), 'utf8');
  const configPath = join(root, 'config.yaml');
  // 不加载本机的服务端插件，也不自动更新扩展
  await writeFile(configPath, config.replace(/^(enableServerPlugins(?:AutoUpdate)?): .*/gm, '$1: false').replace(/^( +autoUpdate): .*/gm, '$1: false'));

  const args = ['server.js', '--dataRoot', data, '--configPath', configPath, '--port', String(port), '--listen', 'false', '--browserLaunchEnabled', 'false'];
  const server = spawn('node', args, { cwd: tavernDir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: gitConfig } });
  let log = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => (log += chunk));
  const stop = async () => {
    if (server.exitCode === null) {
      const exited = new Promise(resolve => server.once('exit', resolve));
      server.kill();
      await exited;
    }
    await rm(root, { recursive: true, force: true });
  };

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline && server.exitCode === null) {
    if (await fetch(url).then(response => response.ok, () => false)) return { url, stop };
    await sleep(300);
  }
  await stop();
  throw new Error(`独立酒馆没有启动：\n${log.slice(-2000)}`);
}
