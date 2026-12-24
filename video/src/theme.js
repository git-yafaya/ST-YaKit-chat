// 配色和字体：只定纸、墨、强调色三个种子色，其余颜色都用 mix() 推导；取自纪实默认主题「冷杉与海盐」和书店的灯光。
export const PAPER = '#E9EFEE';
export const INK = '#1D3238';
export const ACCENT = '#C0653D';
export const mix = (a, b, pct) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
export const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif';
