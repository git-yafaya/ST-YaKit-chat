// 画面元素：纸面背景、字幕、光标、点击波纹和高亮框。配色和字体都从 theme.js 的种子色推导。
import { ACCENT, FONT, INK, PAPER, mix } from '../theme.js';

export const CARD = mix(PAPER, '#FDFEFE', 45);
export const LINE = mix(INK, PAPER, 14);

/** 世界最底层的纸面：点阵随镜头移动，平移时能看出在动。 */
export function Paper() {
  return (
    <div
      style={{
        position: 'absolute',
        left: -6000,
        top: -4000,
        width: 14000,
        height: 9000,
        background: `radial-gradient(circle, ${mix(INK, PAPER, 13)} 1.6px, transparent 2px) 0 0 / 44px 44px, ${PAPER}`,
      }}
    />
  );
}

/** 字幕：底部居中一条，功能名 + 一句结果。visible 为 0–1。 */
export function Caption({ name, text, visible }) {
  if (visible <= 0) return null;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 40, display: 'flex', justifyContent: 'center', opacity: visible, transform: `translateY(${(1 - visible) * 14}px)` }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 22,
          height: 84,
          padding: '0 42px',
          borderRadius: 42,
          background: CARD,
          border: `1.5px solid ${LINE}`,
          boxShadow: `0 12px 34px ${mix(INK, 'transparent', 22)}`,
          fontFamily: FONT,
          fontSize: 36,
          color: INK,
          whiteSpace: 'nowrap',
        }}
      >
        <strong style={{ fontWeight: 750, color: mix(ACCENT, INK, 82) }}>{name}</strong>
        <span>{text}</span>
      </div>
    </div>
  );
}

/** 鼠标箭头；press 为 0–1 的按下程度。 */
export function Cursor({ x, y, press = 0, opacity = 1 }) {
  return (
    <svg
      width="30"
      height="40"
      viewBox="-1 -1 22 30"
      style={{ position: 'absolute', left: x - 2, top: y - 2, opacity, transformOrigin: '2px 2px', transform: `scale(${1 - press * 0.14})`, filter: 'drop-shadow(0 3px 4px rgb(0 0 0 / 0.35))' }}
      aria-hidden="true"
    >
      <path d="M0 0 L0 21 L5 16.5 L8.6 25 L12 23.6 L8.5 15.2 L15 15.2 Z" fill="#fff" stroke="#111" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

/** 点击波纹：p 为 0–1。 */
export function Ripple({ x, y, p }) {
  if (p <= 0 || p >= 1) return null;
  const r = 10 + 34 * p;
  return <div style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: '50%', border: `3px solid ${ACCENT}`, background: mix(ACCENT, 'transparent', 18), opacity: 1 - p }} />;
}

/** 高亮框：围住目标，轻轻呼吸。rect 为 {x, y, w, h}，visible 为 0–1，pulse 为相位。 */
export function Ring({ rect, visible, pulse = 0 }) {
  if (visible <= 0) return null;
  const pad = 7 + Math.sin(pulse * Math.PI * 2) * 2;
  return (
    <div
      style={{
        position: 'absolute',
        left: rect.x - pad,
        top: rect.y - pad,
        width: rect.w + pad * 2,
        height: rect.h + pad * 2,
        borderRadius: 12,
        border: `3px solid ${ACCENT}`,
        boxShadow: `0 0 0 6px ${mix(ACCENT, 'transparent', 22)}`,
        opacity: visible,
        transform: `scale(${1.08 - 0.08 * visible})`,
      }}
    />
  );
}
