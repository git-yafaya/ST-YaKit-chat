// 拍新手网页和 README 的截图：在独立的空白酒馆里照教程真实操作一遍，每一步截一张。
// 用法：npm run capture:docs -- <SillyTavern 目录>
// 图片写到 docs/images/，每张图里要点的位置写回 docs/index.html 里对应的 <figure data-shot>。
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESKTOP, MOBILE, withSession } from './session.js';

if (!process.argv[2]) throw new Error('用法：npm run capture:docs -- <SillyTavern 目录>');
// npm run 会切到 video/，相对路径按用户输入命令时所在的目录算
const tavernDir = resolve(process.env.INIT_CWD ?? '.', process.argv[2]);
const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const IMAGES = path('../../docs/images/');
const PAGE = path('../../docs/index.html');
// 和面板同宽，裁出来的句子不会断在半截
const CROP = { w: 880, h: 560 };
const RING_PAD = 5;
const shots = {};

const errors = await withSession(tavernDir, path('../out/失败现场.webp'), async s => {
  const { page } = s;
  const viewport = () => ({ x: 0, y: 0, width: page.viewport().width, height: page.viewport().height });
  const dialog = () => s.box(page.waitForSelector('#yakit-dialog'));
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

  /** 截一张：ring 是要点的元素，裁剪框以它为中心，不超出 bounds。crop 为 null 时截整个 bounds。 */
  async function shot(id, { ring, crop = CROP, bounds, center } = {}) {
    const area = bounds ?? (await dialog());
    const target = ring && (await s.box(ring));
    const focus = center ? await s.box(center) : target;
    const clip = crop
      ? {
          x: clamp(focus.x + focus.width / 2 - crop.w / 2, area.x, area.x + area.width - crop.w),
          y: clamp(focus.y + focus.height / 2 - crop.h / 2, area.y, area.y + area.height - crop.h),
          width: crop.w,
          height: crop.h,
        }
      : area;
    for (const key of ['x', 'y', 'width', 'height']) clip[key] = Math.round(clip[key]);
    await page.mouse.move(2, 2);
    await s.sleep(200);
    // 默认的裁剪截图会临时改窗口大小，面板的打开动画跟着重播，截到半透明的画面
    await page.screenshot({ path: `${IMAGES}${id}.webp`, type: 'webp', quality: 86, clip, captureBeyondViewport: false });
    const percent = (value, total) => `${((value / total) * 100).toFixed(2)}%`;
    shots[id] = {
      width: clip.width * DESKTOP.deviceScaleFactor,
      height: clip.height * DESKTOP.deviceScaleFactor,
      style: target
        ? `--x:${percent(target.x - RING_PAD - clip.x, clip.width)};--y:${percent(target.y - RING_PAD - clip.y, clip.height)};--w:${percent(target.width + RING_PAD * 2, clip.width)};--h:${percent(target.height + RING_PAD * 2, clip.height)}`
        : '',
    };
    console.log(id);
  }

  // ───────── 装好并打开 ─────────
  await s.click('#extensions-settings-button .drawer-toggle', 700);
  await shot('install', { ring: page.$('#third_party_extension_button'), bounds: viewport() });
  await s.click('#third_party_extension_button', 700);
  await page.type('dialog[open] textarea.popup-input, dialog[open] input.popup-input', 'https://github.com/git-yafaya/ST-YaKit-chat');
  await shot('install-url', { ring: page.$('dialog[open] .popup-button-ok'), center: page.$('dialog[open]'), bounds: viewport() });
  await s.click('dialog[open] .popup-button-ok', 800);
  await shot('install-confirm', { ring: page.$('dialog[open] .popup-button-ok'), center: page.$('dialog[open]'), bounds: viewport() });
  await s.click('dialog[open] .popup-button-cancel', 600);
  await s.click('#extensions-settings-button .drawer-toggle', 600);
  await s.click('#extensionsMenuButton', 500);
  await shot('open', { ring: page.$('#yakit-wand-item'), bounds: viewport() });
  await s.click('#yakit-wand-item', 1200);

  // ───────── 清掉不要的 ─────────
  await shot('panel', { ring: s.el('#tag-open'), crop: null });
  await s.press('#tag-open', null, 900);
  const chooseTag = async (tag, action) => {
    const row = await (await s.panel()).evaluateHandle(name => [...document.querySelectorAll('.tag-row')].find(node => node.querySelector('.tag-row-name').textContent.includes(name)), tag);
    const host = await row.asElement().$('.tag-row-action');
    await host.evaluate((node, label) => {
      const buttons = [...node.shadowRoot.querySelectorAll('button')];
      const hit = buttons.find(button => button.textContent.trim() === label);
      if (hit) return hit.click();
      const option = [...node.querySelectorAll('option')].find(item => item.textContent.trim() === label);
      node.value = option.value;
      node.dispatchEvent(new CustomEvent('change', { detail: { value: option.value }, bubbles: true }));
    }, action);
    await s.sleep(350);
  };
  await chooseTag('thinking', '删掉整块');
  await chooseTag('content', '只删标签');
  await chooseTag('status', '删掉整块');
  await shot('tags', { ring: s.el('#tag-tree'), crop: null });
  await s.press('#tag-done', null, 700);
  await shot('clean', { ring: s.el('#preview-card'), crop: null });

  // ───────── 导出 ─────────
  await s.press('#export-settings', null, 800);
  await shot('format', { ring: s.el('#opt-format') });
  await s.press('#export-drawer-done', null, 700);
  await shot('export', { ring: s.el('#export-go') });

  // ───────── 存成预设 ─────────
  await shot('preset-save', { ring: s.el('#export-preset-create') });
  await s.press('#export-preset-create', null, 700);
  await (await s.panel()).evaluate(() => {
    const field = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement;
    field.value = '只留正文';
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  });
  await page.keyboard.press('Enter');
  await s.sleep(500);
  await s.clearToasts();
  await s.press('#export-preset-select', null, 500);
  await shot('preset-use', { ring: s.el('#export-preset-select') });
  await page.keyboard.press('Escape');
  await s.sleep(300);

  // ───────── 做成电子书 ─────────
  if (!(await page.$('#yakit-dialog[open]'))) await s.openPanel();
  await s.press('#export-settings', null, 800);
  await s.press('#opt-format', 'EPUB', 500);
  await s.fill('#opt-chapter-size', '4');
  await s.press('#chapter-names', null, 500);
  const names = ['躲雨的人', '没有封面的书', '最后一页', '天亮'];
  await (await s.panel()).evaluate(values => {
    document.querySelectorAll('#chapter-name-list yakit-input').forEach((host, index) => {
      const field = host.shadowRoot.querySelector('input');
      field.value = values[index] ?? '';
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    });
  }, names);
  await s.sleep(400);
  await shot('epub', { ring: s.el('#epub-chapters') });
  await s.press('#opt-format', 'TXT', 400);
  await s.press('#export-drawer-done', null, 700);

  // ───────── 润色 ─────────
  await s.tab('polish');
  await s.press('#polish-settings', null, 800);
  await s.press('#polish-style', null, 500);
  await shot('polish-style', { ring: s.el('#polish-style') });
  await s.press('#polish-style', '克制白描', 500);
  await s.press('#polish-more', null, 500);
  await s.press('#polish-chunk-mode', '重质量', 500);
  await s.press('#polish-drawer-done', null, 700);
  await shot('polish-start', { ring: s.el('#polish-run') });
  await s.press('#polish-run', null, 300);
  await s.until(() => !document.querySelector('#polish-feedback').hidden);
  await s.sleep(500);
  await s.clearToasts();
  await (await s.panel()).evaluate(() => document.querySelector('#polish-list').scrollTo?.(0, 0));
  await shot('polish-result', { crop: null });
  await (await s.panel()).evaluate(() => document.querySelector('#polish-feedback').scrollIntoView({ block: 'end' }));
  await s.sleep(400);
  await shot('polish-feedback', { ring: s.el('#polish-feedback'), crop: null });
  await s.press('#polish-run', null, 300);
  await s.until(() => !document.querySelector('#polish-export').hidden && document.querySelector('#polish-run').hidden);
  await s.sleep(500);
  await s.clearToasts();
  await shot('polish-export', { ring: s.el('#polish-export') });

  // ───────── 更多 ─────────
  await s.tab('settings');
  await s.press('#set-theme', null, 700);
  await shot('themes', { crop: null });
  await s.press('#set-backup', null, 700);
  await shot('backup', { ring: s.el('#set-backup') });

  // ───────── 圣诞节主题 ─────────
  const useTheme = async label => {
    await (await s.panel()).evaluate(name => [...document.querySelectorAll('#set-theme button, #set-theme [role="radio"]')].find(node => node.textContent.trim() === name).click(), label);
    await s.sleep(700);
  };
  await s.press('#set-theme', null, 600);
  await useTheme('圣诞节');
  await s.tab('export');
  await shot('christmas', { crop: null });
  await s.tab('settings');
  await useTheme('冷杉与海盐');

  // ───────── 手机 ─────────
  await page.setViewport(MOBILE);
  await s.sleep(900);
  await s.tab('export');
  await shot('mobile', { crop: null, bounds: viewport() });
});

if (errors.length) console.warn(`页面报错 ${errors.length} 条：\n${[...new Set(errors)].join('\n')}`);

let html = await readFile(PAGE, 'utf8');
const missing = [];
for (const [id, { width, height, style }] of Object.entries(shots)) {
  const pattern = new RegExp(`(<figure[^>]*data-shot="${id}")(?: style="[^"]*")?([^>]*>\\s*<img[^>]*?) width="\\d+" height="\\d+"`);
  if (!pattern.test(html)) missing.push(id);
  html = html.replace(pattern, (_, open, rest) => `${open}${style && ` style="${style}"`}${rest} width="${width}" height="${height}"`);
}
await writeFile(PAGE, html);
console.log(`共 ${Object.keys(shots).length} 张；网页里没用到：${missing.join('、') || '无'}`);
