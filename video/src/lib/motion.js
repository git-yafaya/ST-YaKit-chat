// 运动用的纯函数：关键帧样条、缓动、进度。画面里所有随时间变化的数都从这里算。
import { BEAT, H, W, frameOf } from '../timeline.js';

export const clamp01 = v => Math.min(1, Math.max(0, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** 带一点回弹的弹出。 */
export const easeOutBack = t => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

/** 帧 f 在 [from, from + dur) 帧内的进度 0–1。 */
export const progress = (f, from, dur) => clamp01((f - from) / dur);
/** 帧 f 相对某拍开始、持续 dur 帧的进度。 */
export const sinceBeat = (f, beats, dur) => progress(f, frameOf(beats), dur);

/** 出现与消失：在 [from, to) 两拍间显示，进出各淡 dur 帧，返回 0–1。 */
export function presence(f, from, to, dur = 6) {
  const start = frameOf(from);
  const end = to === undefined ? Infinity : frameOf(to);
  return Math.min(progress(f, start, dur), 1 - progress(f, end, dur));
}

/** 镜头内的显示程度：起拍后淡入 fadeIn 帧，止拍前 fadeOut 帧淡出，相邻两段正好交叉淡化。 */
export function span(f, from, to, fadeIn = 8, fadeOut = 6) {
  return Math.min(progress(f, frameOf(from), fadeIn), 1 - progress(f, frameOf(to) - fadeOut, fadeOut));
}

/** 单调三次插值的切线（Fritsch–Carlson）：不越过关键帧的值，同向时不在关键帧处停住。 */
function tangents(ts, vs) {
  const n = ts.length;
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((vs[i + 1] - vs[i]) / (ts[i + 1] - ts[i]));
  const m = [0];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m.push(0);
    else {
      const h0 = ts[i] - ts[i - 1];
      const h1 = ts[i + 1] - ts[i];
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m.push((w1 + w2) / (w1 / d[i - 1] + w2 / d[i]));
    }
  }
  m.push(0);
  return m;
}

/** 关键帧样条：keys 为 [[t, v], …]（t 递增），曲线经过每个关键帧，两端速度为 0。 */
export function spline(t, keys) {
  const ts = keys.map(key => key[0]);
  const vs = keys.map(key => key[1]);
  if (t <= ts[0]) return vs[0];
  if (t >= ts.at(-1)) return vs.at(-1);
  let i = 0;
  while (ts[i + 1] < t) i++;
  const m = tangents(ts, vs);
  const h = ts[i + 1] - ts[i];
  const s = (t - ts[i]) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * vs[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * vs[i + 1] + (s3 - s2) * h * m[i + 1];
}

/** 机位：keys 为 [拍, x, y, 缩放]；缩放按对数插值，推拉速度才均匀。 */
export function cameraAt(f, keys) {
  const beat = f / BEAT;
  return {
    x: spline(beat, keys.map(k => [k[0], k[1]])),
    y: spline(beat, keys.map(k => [k[0], k[2]])),
    z: Math.exp(spline(beat, keys.map(k => [k[0], Math.log(k[3])]))),
  };
}

/** 世界坐标换屏幕坐标。 */
export const toScreen = (point, cam) => ({ x: (point.x - cam.x) * cam.z + W / 2, y: (point.y - cam.y) * cam.z + H / 2 });

/** 世界层的变换：先移到画面中心，再缩放，再把机位中心移到原点。 */
export const worldTransform = cam => `translate(${W / 2}px, ${H / 2}px) scale(${cam.z}) translate(${-cam.x}px, ${-cam.y}px)`;
