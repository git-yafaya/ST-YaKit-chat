// 片头和片尾：片头演示一层聊天从混着标签到只剩正文，片尾逐项打勾。
import { AbsoluteFill } from 'remotion';
import { VIDEO, frameOf } from '../timeline.js';
import { easeInOut, easeOutBack, progress, sinceBeat } from '../lib/motion.js';
import { ACCENT, FONT, INK, PAPER, mix } from '../theme.js';
import { CARD, LINE } from './overlay.jsx';

const { at: A } = VIDEO;
const JUNK_LINE = 40;
const PAGE = [
  { junk: true, text: '<thinking>' },
  { junk: true, text: '先不说破那本书的来历，让她自己发现。' },
  { junk: true, text: '</thinking>' },
  { junk: true, text: '<content>' },
  { text: '街上空荡荡的，积水映着刚刚亮起的天光。' },
  { text: '她回过头。书店的灯还亮着，柜台后的男人抬起头。' },
  { text: '“躲雨？”他说，把手边的干毛巾推了过来。' },
  { junk: true, text: '</content>' },
  { junk: true, text: '<status>' },
  { junk: true, text: '【时间】23:46　【天气】雨停　【好感】22' },
  { junk: true, text: '</status>' },
];

/** 片头：左边是名字，右边一页聊天，标签和状态栏逐行收走。 */
export function Opening({ f }) {
  const visible = 1 - sinceBeat(f, A.introOut, 16);
  if (visible <= 0) return null;
  const enter = easeInOut(progress(f, 4, 20));
  let junk = 0;
  return (
    <AbsoluteFill style={{ background: PAPER, opacity: visible, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 130, paddingBottom: 90, fontFamily: FONT, color: INK }}>
      <div style={{ opacity: enter, transform: `translateY(${(1 - enter) * 24}px)` }}>
        <div style={{ fontSize: 168, lineHeight: 1.1, fontWeight: 800, letterSpacing: '-0.02em' }}>纪实</div>
        <div style={{ marginTop: 18, fontSize: 38, color: mix(INK, PAPER, 68) }}>SillyTavern 扩展 · 新手教程</div>
      </div>
      <div style={{ width: 890, height: 640, boxSizing: 'border-box', padding: '0 64px', display: 'flex', flexDirection: 'column', justifyContent: 'center', borderRadius: 26, background: CARD, border: `1.5px solid ${LINE}`, boxShadow: `0 30px 70px ${mix(INK, 'transparent', 20)}`, opacity: enter, transform: `translateY(${(1 - enter) * 40}px)` }}>
        {PAGE.map(({ junk: isJunk, text }) => {
          if (!isJunk) return <p key={text} style={{ margin: '14px 0', fontSize: 32, lineHeight: 1.6 }}>{text}</p>;
          const gone = easeInOut(progress(f, frameOf(A.junkOut) + junk++ * 4, 14));
          return <div key={text} style={{ height: JUNK_LINE * (1 - gone), opacity: 1 - gone, transform: `translateX(${gone * 60}px)`, overflow: 'hidden', whiteSpace: 'nowrap', fontSize: 25, lineHeight: `${JUNK_LINE}px`, color: mix(ACCENT, INK, 60) }}>{text}</div>;
        })}
      </div>
    </AbsoluteFill>
  );
}

/** 片尾：纸面盖上来，清单逐项打勾，最后是名字和一句话。 */
export function Finale({ f }) {
  const wash = sinceBeat(f, VIDEO.shots.at(-1).from, 14);
  if (wash <= 0) return null;
  const name = easeInOut(sinceBeat(f, A.finalChord, 16));
  return (
    <AbsoluteFill style={{ background: PAPER, opacity: wash, display: 'grid', placeItems: 'center', fontFamily: FONT, color: INK }}>
      <div style={{ display: 'grid', justifyItems: 'center', gap: 70 }}>
        <div style={{ display: 'flex', gap: 76 }}>
          {VIDEO.checklist.map((item, i) => {
            const tick = sinceBeat(f, A.checklist[i], 10);
            return (
              <div key={item} style={{ display: 'flex', alignItems: 'center', gap: 22, fontSize: 48, fontWeight: 650 }}>
                <span style={{ width: 60, height: 60, borderRadius: 30, display: 'grid', placeItems: 'center', boxSizing: 'border-box', background: tick > 0 ? ACCENT : 'transparent', border: `3px solid ${tick > 0 ? ACCENT : mix(INK, PAPER, 30)}`, transform: `scale(${tick > 0 ? easeOutBack(tick) : 1})` }}>
                  {tick > 0 && (
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke={PAPER} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  )}
                </span>
                <span style={{ opacity: 0.45 + 0.55 * tick }}>{item}</span>
              </div>
            );
          })}
        </div>
        <div style={{ textAlign: 'center', opacity: name, transform: `translateY(${(1 - name) * 20}px)` }}>
          <div style={{ fontSize: 150, lineHeight: 1.15, fontWeight: 800, letterSpacing: '-0.02em' }}>纪实</div>
          <div style={{ marginTop: 14, fontSize: 40, color: mix(INK, PAPER, 72) }}>现在就去导出第一份文件</div>
        </div>
      </div>
    </AbsoluteFill>
  );
}
