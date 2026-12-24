// 截屏播放：浏览器窗口里的截图、光标、点击波纹和高亮框，随机位移动。
import { Img, staticFile } from 'remotion';
import capture from '../capture.json';
import { BEAT, VIDEO, frameOf } from '../timeline.js';
import { cameraAt, clamp01, easeInOut, lerp, presence, progress, worldTransform } from '../lib/motion.js';
import { buildScreens, cursorStops, screenAt, targetRect } from '../lib/screen.js';
import { FONT } from '../theme.js';
import { Cursor, Paper, Ring, Ripple } from './overlay.jsx';

const CURSOR_HOME = { x: 1450, y: 620 };
const MOVE_FRAMES = 22;
const ARRIVE_EARLY = 9; // 比点下早到，留出悬停的画面

const screens = buildScreens(VIDEO);
const stops = cursorStops(VIDEO, capture);
const { window: win } = VIDEO;

/** 光标位置和透明度：在相邻两次点击之间缓动移动，略带弧度。 */
function cursorAt(f) {
  const last = stops.at(-1);
  const opacity = Math.min(progress(f, stops[0].frame - MOVE_FRAMES, 10), 1 - progress(f, last.frame + BEAT, 10));
  let from = { ...CURSOR_HOME, frame: -Infinity };
  for (const to of stops) {
    if (f < to.frame) {
      const end = to.frame - ARRIVE_EARLY;
      const start = Math.max(from.frame + 4, end - MOVE_FRAMES);
      const e = easeInOut(clamp01((f - start) / Math.max(1, end - start)));
      const bend = Math.sin(Math.PI * e) * 0.08;
      return { x: lerp(from.x, to.x, e) - (to.y - from.y) * bend, y: lerp(from.y, to.y, e) + (to.x - from.x) * bend, opacity };
    }
    from = to;
  }
  return { x: last.x, y: last.y, opacity };
}

/** 点下的瞬间：按下再弹起。 */
const pressAt = f => stops.reduce((max, stop) => Math.max(max, 1 - Math.abs(f - stop.frame - 2) / 3), 0);

/** 浏览器窗口的外框。 */
function BrowserWindow({ children }) {
  return (
    <div style={{ position: 'absolute', width: win.w, height: win.h + win.bar, borderRadius: 14, overflow: 'hidden', background: '#1f1f22', boxShadow: '0 30px 80px rgb(29 50 56 / 0.3), 0 0 0 1px rgb(29 50 56 / 0.2)' }}>
      <div style={{ height: win.bar, display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', background: '#2a2a2e', borderBottom: '1px solid #111', boxSizing: 'border-box' }}>
        {['#ff5f57', '#febc2e', '#28c840'].map(color => (
          <span key={color} style={{ width: 12, height: 12, borderRadius: 6, background: color }} />
        ))}
        <div style={{ margin: '0 auto', width: 420, height: 22, borderRadius: 7, background: '#1b1b1e', color: '#9a9aa0', fontFamily: FONT, fontSize: 12.5, display: 'grid', placeItems: 'center' }}>localhost:8000</div>
        <span style={{ width: 52 }} />
      </div>
      <div style={{ position: 'relative', width: win.w, height: win.h, overflow: 'hidden' }}>{children}</div>
    </div>
  );
}

/** 窗口里的截图：上一张垫底，当前一张淡入。 */
function Screen({ f }) {
  const { current, previous, fade } = screenAt(screens, f);
  return [previous, current].map((id, i) => id && <Img key={id} src={staticFile(`capture/${id}.webp`)} style={{ position: 'absolute', inset: 0, width: win.w, height: win.h, opacity: i ? fade : 1 }} />);
}

export function Player({ f }) {
  const cursor = cursorAt(f);
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', transform: worldTransform(cameraAt(f, VIDEO.camera)) }}>
      <Paper />
      <div style={{ position: 'absolute', left: win.x, top: win.y }}>
        <BrowserWindow>
          <Screen f={f} />
        </BrowserWindow>
      </div>
      <div style={{ position: 'absolute', left: win.x, top: win.y + win.bar }}>
        {VIDEO.rings.map(([from, to, name]) => (
          <Ring key={`${from}${name}`} rect={targetRect(capture, name)} visible={presence(f, from, to)} pulse={(f - frameOf(from)) / 30} />
        ))}
        {stops.map(stop => (
          <Ripple key={stop.frame} x={stop.x} y={stop.y} p={progress(f, stop.frame, 14)} />
        ))}
        <Cursor {...cursor} press={pressAt(f)} />
      </div>
    </div>
  );
}
