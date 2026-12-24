// 截屏视频的排片：由时间表和截图清单算出每一帧该放哪张截图、光标在哪几帧停在哪里。纯函数，由 test/screen.test.js 自检。
import { frameOf } from '../timeline.js';
import { progress } from './motion.js';

const HOVER_FRAMES = 7; // 点下之前先放悬停的那张
const PRESS_FRAMES = 2; // 按下后界面才变化
const FADE_FRAMES = 5;

/** 全片的截图顺序：[{frame, id}]。shows 是不经点击就变化的画面，taps 是点击。 */
export function buildScreens({ shows, taps }) {
  const screens = [
    ...shows.map(([beat, id]) => ({ frame: frameOf(beat), id })),
    ...taps.flatMap(([beat, id]) => [
      { frame: frameOf(beat) - HOVER_FRAMES, id: `${id}-hover` },
      { frame: frameOf(beat) + PRESS_FRAMES, id },
    ]),
  ];
  return screens.sort((a, b) => a.frame - b.frame);
}

/** 帧 f 的画面：当前一张、垫在下面的上一张和淡入进度。screens 由 buildScreens 生成。 */
export function screenAt(screens, f) {
  const index = Math.max(0, screens.findLastIndex(screen => screen.frame <= f));
  const { id, frame } = screens[index];
  const fade = index === 0 ? 1 : progress(f + 1, frame, FADE_FRAMES);
  return { current: id, previous: fade < 1 ? screens[index - 1].id : null, fade };
}

/** 目标在截图里的位置：高亮用的标记，或某次点击的目标。 */
export function targetRect({ marks, taps }, name) {
  const rect = marks[name] ?? taps[name];
  if (!rect) throw new Error(`截图清单里没有「${name}」的位置`);
  return rect;
}

/** 光标要停的位置：每次点击目标的中心。 */
export const cursorStops = ({ taps }, manifest) =>
  taps.map(([beat, id]) => {
    const { x, y, w, h } = targetRect(manifest, id);
    return { frame: frameOf(beat), x: x + w / 2, y: y + h / 2 };
  });
