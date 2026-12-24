// 截屏的公共部分：起酒馆、浏览器和假模型，准备好角色与聊天，并提供面板内外的查找和点击。
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ensureBrowser } from '@remotion/renderer';
import puppeteer from 'puppeteer-core';
import { AVATAR, CHAR, CHAT_NAME, USER, chat, startModel } from './demo.js';
import { startTavern } from './tavern.js';

// Remotion 按当前目录找浏览器内核，换个目录运行就会重新下载一份
process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const TAVERN_PORT = 8100;
const MODEL_PORT = 8199;
export const DESKTOP = { width: 1280, height: 860, deviceScaleFactor: 2 };
// 不开 isMobile：切换它会让页面刷新，聊天和面板都要重开
export const MOBILE = { width: 390, height: 780, deviceScaleFactor: 2 };

/** 准备好一切后把会话交给 record；出错时在 failurePath 留一张现场图。installed 见 startTavern。 */
export async function withSession(tavernDir, failurePath, record, { viewport = DESKTOP, installed = true } = {}) {
  const model = await startModel(MODEL_PORT);
  let tavern;
  let browser;
  try {
    tavern = await startTavern(tavernDir, TAVERN_PORT, { installed });
    browser = await puppeteer.launch({ executablePath: (await ensureBrowser()).path, args: ['--lang=zh-CN'], defaultViewport: viewport });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await prepare(page, tavern.url);
    await record(createSession(page, tavern.url)).catch(async error => {
      await page.screenshot({ path: failurePath, type: 'webp', quality: 60 });
      throw error;
    });
    return errors;
  } finally {
    await browser?.close();
    await tavern?.stop();
    model.close();
  }
}

/** 中文界面、玩家名、角色、聊天，接到本地假模型。 */
async function prepare(page, url) {
  await page.setContent(`<body style="margin:0;width:400px;height:400px">${AVATAR}`);
  const avatar = await (await page.$('svg')).screenshot({ encoding: 'base64' });
  await page.evaluateOnNewDocument(() => localStorage.setItem('language', 'zh-cn'));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // 欢迎弹窗先于页面就绪出现，过早点确定不起作用
  await page.waitForFunction(() => window.SillyTavern && !document.querySelector('#preloader') && document.querySelector('dialog[open] .popup-button-ok'), { timeout: 60_000 });
  await sleep(1500);
  await page.evaluate(name => {
    const popup = document.querySelector('dialog[open]');
    const input = popup.querySelector('textarea.popup-input');
    input.value = name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    popup.querySelector('.popup-button-ok').click();
  }, USER);
  await page.waitForFunction(() => !document.querySelector('dialog[open]'), { timeout: 10_000 });
  await page.evaluate(
    async ({ name, chatName, messages, avatarData, api }) => {
      const context = SillyTavern.getContext();
      const form = new FormData();
      form.append('ch_name', name);
      form.append('first_mes', messages[0].mes);
      form.append('avatar', new Blob([Uint8Array.from(atob(avatarData), char => char.charCodeAt(0))], { type: 'image/png' }), 'a.png');
      const response = await fetch('/api/characters/create', { method: 'POST', headers: context.getRequestHeaders({ omitContentType: true }), body: form });
      if (!response.ok) throw new Error(`新建角色返回 ${response.status}`);
      const set = (selector, value) => $(selector).val(value).trigger('input').trigger('change');
      set('#main_api', 'openai');
      set('#chat_completion_source', 'custom');
      set('#custom_api_url_text', api);
      set('#custom_model_id', 'demo-model');
      $('#messageModelIconEnabled').prop('checked', false).trigger('input').trigger('change');
      $('#api_button_openai').trigger('click');
      await context.getCharacters();
      await context.selectCharacterById(SillyTavern.getContext().characters.findIndex(item => item.name === name));
      const opened = SillyTavern.getContext();
      opened.chat.splice(0, opened.chat.length, ...messages);
      await opened.saveChat();
      await opened.renameChat?.(opened.chatId, chatName);
      await opened.reloadCurrentChat();
    },
    { name: CHAR, chatName: CHAT_NAME, messages: chat, avatarData: avatar, api: `http://127.0.0.1:${MODEL_PORT}/v1` },
  );
  await chatReady(page);
}

/** 等示例聊天显示完、酒馆自己的提示消失。 */
async function chatReady(page) {
  await page.waitForFunction(count => document.querySelectorAll('#chat .mes').length === count, { timeout: 30_000 }, chat.length);
  await page.waitForFunction(() => !document.querySelector('.toast'), { timeout: 30_000 });
}

function createSession(page, url) {
  const s = { page, sleep };
  /** 纪实面板的 iframe；每次重新取，换尺寸或重开后也对。 */
  s.panel = async () => {
    const frame = await page.waitForSelector('#yakit-dialog embed-frame >>> iframe', { timeout: 10_000 });
    return frame.contentFrame();
  };
  /** 面板里的元素。text 有值时找影子根里文字相同的按钮或选项。 */
  s.el = async (selector, text) => {
    const panel = await s.panel();
    const handle = await panel.waitForFunction(
      (css, label) => {
        const host = [...document.querySelectorAll(css)].find(node => node.getClientRects().length);
        if (!host || !label) return host;
        const inside = [...(host.shadowRoot ?? host).querySelectorAll('button, [role="option"]')];
        return inside.find(node => node.textContent.trim() === label && node.getClientRects().length);
      },
      { timeout: 8000 },
      selector,
      text,
    ).catch(error => Promise.reject(new Error(`面板里找不到 ${selector} ${text ?? ''}`, { cause: error })));
    return handle.asElement();
  };
  s.click = async (target, wait = 450) => {
    const node = typeof target === 'string' ? await page.waitForSelector(target, { visible: true, timeout: 8000 }) : await target;
    await node.click();
    await sleep(wait);
  };
  s.press = (selector, text, wait) => s.click(s.el(selector, text), wait);
  s.fill = async (selector, value) => {
    const node = await s.el(selector);
    await node.evaluate((host, text) => {
      const field = host.shadowRoot.querySelector('input, textarea');
      field.focus();
      field.value = text;
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    }, value);
    await sleep(200);
  };
  /** 刷新酒馆网页，再打开示例聊天。 */
  s.reload = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.SillyTavern && !document.querySelector('#preloader') && SillyTavern.getContext().characters.length, { timeout: 60_000 });
    await sleep(1500);
    await page.evaluate(name => SillyTavern.getContext().selectCharacterById(SillyTavern.getContext().characters.findIndex(item => item.name === name)), CHAR);
    await chatReady(page);
  };
  s.openPanel = async () => {
    await s.click('#extensionsMenuButton');
    await s.click('#yakit-wand-item', 900);
  };
  s.tab = async id => {
    await page.evaluate(value => {
      const tabs = document.querySelector('#yakit-dialog yakit-segmented');
      const bottom = document.querySelector(`#yakit-dialog .yakit-bottom-tab[data-tab="${value}"]`);
      if (bottom?.getClientRects().length) return bottom.click();
      tabs.value = value;
      tabs.dispatchEvent(new CustomEvent('change', { detail: { value }, bubbles: true }));
    }, id);
    await sleep(700);
  };
  /** 提示消息会挡住画面，直接收掉，不等它自己消失。 */
  s.clearToasts = async () => {
    await (await s.panel()).evaluate(() => {
      for (const host of document.querySelectorAll('body > *')) host.shadowRoot?.querySelectorAll('.toast').forEach(node => node.remove());
    });
    await sleep(100);
  };
  /** 等面板里的条件成立。 */
  s.until = async (check, timeout = 15_000) => (await s.panel()).waitForFunction(check, { timeout });
  s.box = async target => (await target).boundingBox();
  s.url = url;
  return s;
}
