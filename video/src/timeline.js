// 时间表：镜头、点击、高亮、机位和配乐段落都按拍写在这里，画面和配乐都从这里取帧号。
// 90 BPM，一拍 20 帧；镜头切换和点击都落在整拍上（test/timeline.test.js 断言）。
import capture from './capture.json' with { type: 'json' };

export const FPS = 30;
export const BPM = 90;
export const BEAT = (FPS * 60) / BPM;
export const W = 1920;
export const H = 1080;

/** 拍换成帧。 */
export const frameOf = beats => Math.round(beats * BEAT);

/** 按顺序排镜头：给出每个镜头的拍数，算出起止拍。 */
function lay(shots) {
  let start = 0;
  return shots.map(shot => {
    const laid = { ...shot, from: start, to: start + shot.beats };
    start = laid.to;
    return laid;
  });
}

/**
 * 镜头：taps 为 {截图编号: 拍}，shows 为不经点击就变化的画面，rings 为 [起拍, 止拍, 目标]，拍都是镜头内的相对拍。
 * cuts 把镜头分成几段机位，写后面各段开始的拍；目标离得远时用它，免得镜头拉得太远。
 */
const shots = lay([
  { id: 'intro', beats: 8, caption: ['纪实', '把聊天导出成小说'], shows: { home: 0 } },
  { id: 'install', beats: 20, caption: ['安装', '粘贴地址，刷新网页就能用'], cuts: [5, 14], taps: { extOpen: 1, extAdd: 4, install: 9, confirm: 12 }, shows: { url: 6, reloaded: 17 }, rings: [[6, 8, 'address'], [10, 12, 'confirm'], [14, 16, 'installed']] },
  { id: 'open', beats: 8, caption: ['打开', '入口在魔法棒里'], taps: { wandOpen: 1, panelOpen: 5 } },
  { id: 'preview', beats: 8, caption: ['导出预览', '导出前先看到成品'], shows: { previewEnd: 4 }, rings: [[1, 4, 'thinking'], [5, 7, 'status']] },
  { id: 'tags', beats: 24, caption: ['整理标签', '思维链和状态栏一次清掉'], cuts: [3, 20], taps: { tagOpen: 1, thinkingOpen: 4, thinkingPick: 6, contentOpen: 8, contentPick: 10, statusOpen: 12, statusPick: 14, tagDone: 17 }, rings: [[20, 23, 'preview']] },
  { id: 'export', beats: 12, caption: ['导出', '点一下，文件就下载好'], taps: { settingsOpen: 1, settingsDone: 6, exportGo: 8 }, rings: [[3, 5, 'format'], [9, 11, 'exported']] },
  { id: 'preset', beats: 8, caption: ['预设', '换个聊天也能直接用'], taps: { presetNew: 1, presetSave: 4 }, shows: { presetName: 2 }, rings: [[5, 7, 'presetSelect']] },
  { id: 'epub', beats: 12, caption: ['电子书', '分好章节，手机上也能读'], cuts: [3], taps: { bookSettings: 1, epub: 3, namesOpen: 5, bookDone: 10 }, shows: { chapters: 7 }, rings: [[7, 9, 'chapterList']] },
  { id: 'polish', beats: 28, caption: ['润色', '先看第 1 段，满意再继续'], cuts: [5, 12, 17], taps: { toPolish: 1, polishSettings: 3, styleOpen: 5, stylePick: 7, polishDone: 9, polishRun: 11, polishMore: 21, polishExport: 26 }, shows: { firstDone: 13, feedback: 17, allDone: 23 }, rings: [[14, 16, 'polishList'], [18, 20, 'feedback']] },
  { id: 'theme', beats: 8, caption: ['主题', '十套配色随时换'], taps: { toSettings: 1, themeOpen: 2, christmas: 4, backToExport: 6 } },
  { id: 'outro', beats: 8 },
]);
const T = Object.fromEntries(shots.map(shot => [shot.id, shot.from]));
const BEATS = shots.at(-1).to;

/** 各镜头的相对拍换成全片的拍，写成 [拍, 编号]。 */
const collect = key => shots.flatMap(shot => Object.entries(shot[key] ?? {}).map(([id, beat]) => [shot.from + beat, id]));
const taps = collect('taps');
const shows = collect('shows');
const rings = shots.flatMap(shot => (shot.rings ?? []).map(([from, to, id]) => [shot.from + from, shot.from + to, id]));

// ───────── 机位 ─────────

const WINDOW = { x: 160, y: 40, bar: 36, w: 1600, h: 900 };
const SAFE = { w: 1720, top: 60, bottom: 890 }; // 目标要落在这个范围里，下面留给字幕
const CALM = { side: 620, up: 400, down: 280 }; // 目标离画面中心在这个距离内时，镜头不必移动
const PAPER_BELOW = 110; // 窗口下沿以下最多露出的纸面，字幕压在上面
const ZOOM = { min: 1.12, max: 1.5 };
const TRAVEL_BEATS = 2; // 两处之间最多用这么久移过去
const DRIFT = 1.025; // 同一机位里慢慢推近，画面不发呆

const clamp = (value, low, high) => (low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value)));

/** 一组目标的机位：缩放以装得下为准；从窗口中心出发，只移动到目标进入中间区域为止，镜头才不会来回晃。 */
function frameTargets(names) {
  const rects = names.map(name => capture.marks[name] ?? capture.taps[name]);
  const left = WINDOW.x + Math.min(...rects.map(rect => rect.x));
  const right = WINDOW.x + Math.max(...rects.map(rect => rect.x + rect.w));
  const top = WINDOW.y + WINDOW.bar + Math.min(...rects.map(rect => rect.y));
  const bottom = WINDOW.y + WINDOW.bar + Math.max(...rects.map(rect => rect.y + rect.h));
  const zoom = clamp(0.9 * Math.min(SAFE.w / (right - left), (SAFE.bottom - SAFE.top) / (bottom - top)), ZOOM.min, ZOOM.max);
  const x = clamp(WINDOW.x + WINDOW.w / 2, right - CALM.side / zoom, left + CALM.side / zoom);
  const calm = clamp(WINDOW.y + WINDOW.bar + WINDOW.h / 2, bottom - CALM.down / zoom, top + CALM.up / zoom);
  // 少露窗口下方的纸面，但不能让目标落进字幕里
  const y = Math.max(Math.min(calm, WINDOW.y + WINDOW.bar + WINDOW.h + (PAPER_BELOW - H / 2) / zoom), bottom - (SAFE.bottom - H / 2) / zoom);
  return [x, y, zoom];
}

/** 每段机位：第一个动作前半拍到位，停到该去下一处时才离开。 */
function buildCamera() {
  const holds = shots.flatMap(shot => {
    const events = [
      ...Object.entries(shot.taps ?? {}).map(([id, beat]) => ({ from: beat, to: beat, id })),
      ...(shot.rings ?? []).map(([from, to, id]) => ({ from, to, id })),
    ];
    const edges = [0, ...(shot.cuts ?? []), Infinity];
    const parts = edges.slice(0, -1).map((start, index) => events.filter(event => event.from >= start && event.from < edges[index + 1]));
    return parts.filter(part => part.length > 0).map(part => ({
      frame: frameTargets(part.map(event => event.id)),
      arrive: shot.from + Math.min(...part.map(event => event.from)) - 0.5,
      done: shot.from + Math.max(...part.map(event => event.to)) + 0.25,
    }));
  });
  const keys = holds.flatMap(({ frame: [x, y, zoom], arrive, done }, index) => {
    const next = holds[index + 1]?.arrive ?? T.outro;
    return [[arrive, x, y, zoom], [Math.max(done, next - TRAVEL_BEATS), x, y, zoom * DRIFT]];
  });
  return [[0, 960, 540, 0.96], [T.install - 1, 960, 540, 1], ...keys, [T.outro + 2, 960, 540, 0.96], [BEATS, 960, 540, 0.9]];
}

// ───────── 配乐：雨夜小酒馆的慢爵士，降 E 大调 ─────────

// 每 8 小节一轮，第 7、8 小节换成 Abmaj7 Gm7
const CHORDS = ['Ebmaj9', 'Cm9', 'Fm9', 'Bb13', 'Ebmaj9', 'Cm9', 'Abmaj7', 'Gm7'];

export const VIDEO = {
  beats: BEATS,
  shots,
  taps,
  shows,
  rings,
  window: WINDOW,
  camera: buildCamera(),
  at: {
    junkOut: 3,
    introOut: 7,
    checklist: [T.outro + 1, T.outro + 2, T.outro + 3],
    finalChord: T.outro + 4,
  },
  checklist: ['安装', '清理正文', '导出文件'],
  music: {
    genre: 'jazz',
    chords: Array.from({ length: BEATS / 4 }, (_, bar) => (bar >= BEATS / 4 - 1 ? 'Ebmaj9' : CHORDS[bar % CHORDS.length])),
    sections: [
      { from: 0, to: T.install, style: 'intro' },
      { from: T.install, to: T.preview, style: 'two' },
      { from: T.preview, to: T.export, style: 'walk' },
      { from: T.export, to: T.polish, style: 'vibes' },
      { from: T.polish, to: T.outro, style: 'walk' },
      { from: T.outro, to: T.outro + 4, style: 'two' },
      { from: T.outro + 4, to: BEATS, style: 'end' },
    ],
    // 动机是门铃的「叮咚」：G5 落到 Eb5，再换着音高应答；弱拍的短音按摇摆节奏放在三连音的末一格
    hook: {
      loop: 16,
      notes: [
        [0, 'G5', 1], [1, 'Eb5', 1.8], [3.67, 'D5', 0.33],
        [4, 'Eb5', 1], [5, 'G5', 1.5], [7, 'Bb5', 0.6], [7.67, 'C6', 0.33],
        [8, 'Ab5', 1], [9, 'F5', 1.8], [11.67, 'G5', 0.33],
        [12, 'F5', 0.6], [12.67, 'Eb5', 0.33], [13, 'D5', 1], [14, 'C5', 0.6], [14.67, 'D5', 1.3],
      ],
    },
    streams: [],
  },
};
