// 拍新手教程视频的画面：照分镜真实操作一遍，每次点击截两张（悬停和点击后），并记下点击和高亮的位置。
// 用法：npm run capture:tutorial -- <SillyTavern 目录>
// 截图写到 public/capture/，清单写到 src/capture.json。
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withSession } from './session.js';
import { REPO_URL } from './tavern.js';

if (!process.argv[2]) throw new Error('用法：npm run capture:tutorial -- <SillyTavern 目录>');
// npm run 会切到 video/，相对路径按用户输入命令时所在的目录算
const tavernDir = resolve(process.env.INIT_CWD ?? '.', process.argv[2]);
const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const OUT = path('../public/capture/');
const VIEWPORT = { width: 1600, height: 900, deviceScaleFactor: 2 };
const CHAPTER_NAMES = ['躲雨的人', '没有封面的书', '最后一页', '天亮'];

const manifest = { frames: [], taps: {}, marks: {} };
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const errors = await withSession(tavernDir, path('../out/失败现场.webp'), async s => {
  const { page, sleep } = s;
  const rectOf = async target => {
    const box = await s.box(typeof target === 'string' ? page.waitForSelector(target, { visible: true, timeout: 8000 }) : target);
    return Object.fromEntries([['x', box.x], ['y', box.y], ['w', box.width], ['h', box.height]].map(([key, value]) => [key, Math.round(value * 10) / 10]));
  };
  const snap = async (id, wait = 450) => {
    await sleep(wait);
    await page.screenshot({ path: `${OUT}${id}.webp`, type: 'webp', quality: 90, captureBeyondViewport: false });
    manifest.frames.push(id);
    console.log(id);
  };
  const mark = async (id, target) => (manifest.marks[id] = await rectOf(target));
  /** 移到目标上截一张，点下，再截点完的样子；until 为面板里要等的条件。 */
  const tap = async (id, target, { wait, until } = {}) => {
    const rect = (manifest.taps[id] = await rectOf(target));
    await page.mouse.move(rect.x + rect.w / 2, rect.y + rect.h / 2, { steps: 4 });
    await snap(`${id}-hover`, 260);
    await page.mouse.down();
    await page.mouse.up();
    if (until) await s.until(until);
    await snap(id, wait);
  };
  /** 组件影子根里文字相同的按钮或选项。 */
  const inside = async (host, text) => (await (await host).evaluateHandle((node, label) => [...node.shadowRoot.querySelectorAll('button, [role="option"]')].find(item => item.textContent.trim() === label && item.getClientRects().length), text)).asElement();
  const pageTab = text => inside(page.waitForSelector('#yakit-dialog yakit-segmented'), text);
  const themeOption = async text => (await (await s.panel()).evaluateHandle(label => [...document.querySelectorAll('.theme-option')].find(node => node.textContent.trim() === label), text)).asElement();
  const tagSelect = async tag => (await (await s.panel()).evaluateHandle(name => [...document.querySelectorAll('.tag-row')].find(node => node.querySelector('.tag-row-name').textContent.includes(name)).querySelector('.tag-row-action'), tag)).asElement();
  /** 导出预览里从 from 到 to 的那几行，只算露出来的部分。 */
  const previewLines = async (from, to) => {
    const frame = await (await page.$('#yakit-dialog embed-frame >>> iframe')).boundingBox();
    const box = await (await s.panel()).evaluate((start, end) => {
      const body = document.querySelector('#preview-body');
      const nodes = [];
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) nodes.push(walker.currentNode);
      const first = nodes.find(node => node.data.includes(start));
      const last = nodes.find(node => node.data.includes(end));
      const range = document.createRange();
      range.setStart(first, first.data.indexOf(start));
      range.setEnd(last, last.data.indexOf(end) + end.length);
      const lines = range.getBoundingClientRect();
      const card = document.querySelector('#preview-card').getBoundingClientRect();
      return { x: lines.x, y: lines.y, w: Math.max(lines.width, 240), h: Math.min(lines.bottom, card.bottom - 12) - lines.y };
    }, from, to);
    return { ...box, x: box.x + frame.x, y: box.y + frame.y };
  };

  // ───────── 安装 ─────────
  await page.mouse.move(1450, 620);
  await snap('home');
  await tap('extOpen', '#extensions-settings-button .drawer-toggle', { wait: 700 });
  await tap('extAdd', '#third_party_extension_button', { wait: 700 });
  await page.focus('dialog[open] textarea.popup-input, dialog[open] input.popup-input');
  await page.keyboard.sendCharacter(REPO_URL);
  await snap('url');
  await mark('address', 'dialog[open] .popup-input');
  const installed = page.waitForResponse(response => response.url().endsWith('/api/extensions/install'), { timeout: 30_000 });
  await tap('install', 'dialog[open] .popup-button-ok', { wait: 700 });
  // 酒馆会用英文再确认一次
  await tap('confirm', 'dialog[open] .popup-button-ok', { wait: 1800 });
  if (!(await installed).ok()) throw new Error('纪实没有装上');
  await mark('installed', '#toast-container .toast-success');
  await s.reload();
  await snap('reloaded');
  // 改成每次 5 层，片子里才有「先看第 1 段，再继续」；这一步不拍
  await s.openPanel();
  await s.tab('polish');
  await s.press('#polish-settings', null, 800);
  await s.press('#polish-more', null, 500);
  await s.press('#polish-chunk-mode', '重质量', 500);
  // 抽屉会记住展开和滚动的位置，收回去，片子里打开时才从头显示
  await (await s.panel()).evaluate(() => {
    document.querySelector('#polish-more').removeAttribute('open');
    document.querySelector('#polish-style').scrollIntoView({ block: 'center' });
  });
  await s.press('#polish-drawer-done', null, 700);
  await s.tab('export');
  await s.click('#yakit-dialog [data-action="close"]', 900);

  // ───────── 打开，看预览 ─────────
  await tap('wandOpen', '#extensionsMenuButton');
  await tap('panelOpen', '#yakit-wand-item', { wait: 1300 });
  await mark('preview', s.el('#preview-card'));
  manifest.marks.thinking = await previewLines('<thinking>', '</thinking>');
  await (await s.panel()).evaluate(() => {
    const scroller = document.querySelector('#preview-card').shadowRoot.querySelector('[part="body"]');
    scroller.scrollTop = scroller.scrollHeight;
  });
  await snap('previewEnd');
  manifest.marks.status = await previewLines('<status>', '</status>');

  // ───────── 整理标签 ─────────
  await tap('tagOpen', s.el('#tag-open'), { wait: 900 });
  for (const [tag, action] of [['thinking', '删掉整块'], ['content', '只删标签'], ['status', '删掉整块']]) {
    await tap(`${tag}Open`, tagSelect(tag));
    await tap(`${tag}Pick`, inside(tagSelect(tag), action));
  }
  await tap('tagDone', s.el('#tag-done'), { wait: 800 });

  // ───────── 导出 ─────────
  await tap('settingsOpen', s.el('#export-settings'), { wait: 800 });
  await mark('format', s.el('#opt-format'));
  await tap('settingsDone', s.el('#export-drawer-done'), { wait: 800 });
  await tap('exportGo', s.el('#export-go'), { wait: 700 });
  const toast = await (await s.panel()).evaluateHandle(() => [...document.querySelectorAll('body > *')].map(host => host.shadowRoot?.querySelector('.toast')).find(Boolean));
  await mark('exported', toast.asElement());
  await s.clearToasts();

  // ───────── 存成预设 ─────────
  await tap('presetNew', s.el('#export-preset-create'), { wait: 600 });
  await page.keyboard.sendCharacter('只留正文');
  await snap('presetName');
  const saveButton = await (await s.panel()).evaluateHandle(() => [...document.querySelectorAll('body > *')].map(host => host.shadowRoot?.querySelector('dialog[open] yakit-button.confirm, .confirm')).find(node => node?.getClientRects().length));
  await tap('presetSave', saveButton.asElement(), { wait: 700 });
  await mark('presetSelect', s.el('#export-preset-select'));
  await s.clearToasts();

  // ───────── 电子书 ─────────
  await tap('bookSettings', s.el('#export-settings'), { wait: 800 });
  await tap('epub', inside(s.el('#opt-format'), 'EPUB'), { wait: 600 });
  await s.fill('#opt-chapter-size', '4');
  await tap('namesOpen', inside(s.el('#chapter-names'), await (await s.el('#chapter-names')).evaluate(host => host.shadowRoot.querySelector('button').textContent.trim())), { wait: 600 });
  await (await s.panel()).evaluate(names => {
    document.querySelectorAll('#chapter-name-list yakit-input').forEach((host, index) => {
      const field = host.shadowRoot.querySelector('input');
      field.value = names[index] ?? '';
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    });
  }, CHAPTER_NAMES);
  await snap('chapters');
  await mark('chapterList', s.el('#epub-chapters'));
  await tap('bookDone', s.el('#export-drawer-done'), { wait: 800 });

  // ───────── 润色 ─────────
  await tap('toPolish', pageTab('润色'), { wait: 900 });
  await tap('polishSettings', s.el('#polish-settings'), { wait: 800 });
  await tap('styleOpen', s.el('#polish-style'));
  await tap('stylePick', inside(s.el('#polish-style'), '克制白描'));
  await tap('polishDone', s.el('#polish-drawer-done'), { wait: 800 });
  await tap('polishRun', s.el('#polish-run'), { wait: 300 });
  await s.until(() => !document.querySelector('#polish-feedback').hidden);
  await sleep(500);
  await s.clearToasts();
  await (await s.panel()).evaluate(() => document.querySelector('#polish-list').firstElementChild.scrollIntoView({ block: 'start' }));
  await snap('firstDone');
  await mark('polishList', s.el('#polish-list'));
  await (await s.panel()).evaluate(() => document.querySelector('#polish-feedback').scrollIntoView({ block: 'end' }));
  await snap('feedback');
  await mark('feedback', s.el('#polish-feedback'));
  await tap('polishMore', s.el('#polish-run'), { wait: 300 });
  await s.until(() => !document.querySelector('#polish-export').hidden && document.querySelector('#polish-run').hidden);
  await sleep(500);
  await s.clearToasts();
  await snap('allDone');
  await tap('polishExport', s.el('#polish-export'), { wait: 700 });
  await s.clearToasts();

  // ───────── 主题 ─────────
  await tap('toSettings', pageTab('设置'), { wait: 900 });
  await tap('themeOpen', s.el('#set-theme'), { wait: 700 });
  await tap('christmas', themeOption('圣诞节'), { wait: 900 });
  await tap('backToExport', pageTab('文本导出'), { wait: 900 });
}, { viewport: VIEWPORT, installed: false });

await writeFile(path('../src/capture.json'), `${JSON.stringify(manifest, null, 1)}\n`);
if (errors.length) console.warn(`页面报错 ${errors.length} 条：\n${[...new Set(errors)].join('\n')}`);
console.log(`共 ${manifest.frames.length} 张`);
