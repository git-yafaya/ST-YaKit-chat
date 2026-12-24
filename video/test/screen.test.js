// 截屏排片自检：用到的截图都截了、先后顺序与真实操作一致，点击和高亮的位置都在画面里且不被字幕挡住。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import capture from '../src/capture.json' with { type: 'json' };
import { cameraAt, toScreen } from '../src/lib/motion.js';
import { buildScreens, targetRect } from '../src/lib/screen.js';
import { BEAT, VIDEO, W, frameOf } from '../src/timeline.js';

const CAPTION_TOP = 956;
const CAPTION_GAP = 30; // 目标与字幕之间至少留的空
const MARGIN = 6;

/** 断言目标在某拍完整地落在画面里，并且就在浏览器窗口的截图范围内。 */
function assertVisible(beat, name) {
  const { window: win, camera } = VIDEO;
  const rect = targetRect(capture, name);
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= win.w && rect.y + rect.h <= win.h, `${name} 不在截图里：${JSON.stringify(rect)}`);
  const cam = cameraAt(frameOf(beat), camera);
  const origin = { x: win.x + rect.x, y: win.y + win.bar + rect.y };
  const from = toScreen(origin, cam);
  const to = toScreen({ x: origin.x + rect.w, y: origin.y + rect.h }, cam);
  assert.ok(from.x >= MARGIN && to.x <= W - MARGIN && from.y >= MARGIN && to.y <= CAPTION_TOP - CAPTION_GAP, `${name} @ ${beat} 拍：${[from.x, from.y, to.x, to.y].map(Math.round)}`);
}

test('截图按真实操作的先后出现，没有漏用或缺失', () => {
  const screens = buildScreens(VIDEO);
  assert.deepEqual(screens.map(screen => screen.id), capture.frames);
  screens.forEach((screen, i) => i > 0 && assert.ok(screen.frame > screens[i - 1].frame, screen.id));
});

test('每次点击时目标都在画面里', () => {
  for (const [beat, id] of VIDEO.taps) assertVisible(beat, id);
});

test('高亮期间目标都在画面里', () => {
  for (const [from, to, id] of VIDEO.rings) for (const beat of [from + 0.5, (from + to) / 2, to]) assertVisible(beat, id);
});

test('镜头不急跳：画面中心每帧移动不超过 45 px', () => {
  let last = cameraAt(0, VIDEO.camera);
  for (let f = 1; f < frameOf(VIDEO.beats); f++) {
    const cam = cameraAt(f, VIDEO.camera);
    const moved = Math.hypot(cam.x - last.x, cam.y - last.y) * cam.z;
    assert.ok(moved <= 45, `第 ${(f / BEAT).toFixed(1)} 拍移动了 ${Math.round(moved)} px`);
    last = cam;
  }
});

test('相邻两次点击至少隔一拍', () => {
  const frames = VIDEO.taps.map(([beat]) => frameOf(beat));
  frames.forEach((frame, i) => i > 0 && assert.ok(frame - frames[i - 1] >= BEAT, VIDEO.taps[i][1]));
});
