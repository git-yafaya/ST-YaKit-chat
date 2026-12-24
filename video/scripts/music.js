// 编曲：按时间表的段落铺底（钢琴、低音提琴、鼓刷），再给每个画面动作配音效，输出 public/music.wav。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { BPM, FPS, VIDEO, frameOf } from '../src/timeline.js';
import { SR, STYLES, arrangeBed, chime, chordOf, createMix, master, sec, writeWav } from './synth.js';

assert.equal(frameOf(1) / FPS, 60 / BPM, '一拍的帧数与秒数对不上');

const DOORBELL = ['G5', 'Eb5']; // 书店门铃的「叮咚」，用在有结果的时候
const DONE = ['confirm', 'exportGo', 'presetSave', 'polishExport'];

function music() {
  const { at, beats, rings, taps, shots } = VIDEO;
  const mix = createMix(beats);
  const startOf = Object.fromEntries(shots.map(shot => [shot.id, shot.from]));
  arrangeBed(mix, VIDEO, STYLES[VIDEO.music.genre]);

  // 片头片尾是下雨的夜里
  mix.play('rain', 0, [sec(startOf.install + 4)], { bus: 'fx', gain: 0.3 });
  mix.play('rain', startOf.theme + 4, [sec(beats - startOf.theme - 4)], { bus: 'fx', gain: 0.22 });
  // 标签一行行收走
  mix.play('whoosh', at.junkOut, [sec(2)], { bus: 'fx', gain: 0.16, send: 0.2 });

  for (const [beat, id] of taps) {
    mix.play('click', beat, [], { bus: 'fx', gain: 0.6 });
    if (DONE.includes(id)) chime(mix, beat + 0.67, DOORBELL, 0.2, 0.67);
  }
  for (const [from] of rings) mix.play('pop', from, [], { bus: 'fx', gain: 0.22, send: 0.2 });
  at.checklist.forEach((beat, i) => chime(mix, beat, [['Eb5', 'G5', 'Bb5'][i]], 0.2));

  // 收尾和弦从低到高滚上去，再响一次门铃
  const chord = chordOf(VIDEO.music.chords.at(-1));
  mix.play('upright', at.finalChord, [chord.root, sec(3.5)], { bus: 'keys', gain: 0.7 });
  chord.tones.forEach((m, i) => mix.play('piano', at.finalChord + i * 0.09, [m, sec(3.6)], { bus: 'keys', gain: 0.24, pan: -0.3 + i * 0.15, send: 0.5 }));
  mix.play('ride', at.finalChord, [], { bus: 'drums', gain: 0.3, pan: 0.3, send: 0.3 });
  chime(mix, at.finalChord + 1, DOORBELL, 0.22, 0.67);
  return master(mix, { drums: 0.9, duck: 0.8, keys: 0.95, fx: 0.8, verb: 0.9 });
}

mkdirSync(new URL('../public/', import.meta.url), { recursive: true });
const audio = music();
writeWav(new URL('../public/music.wav', import.meta.url), audio);
console.log(`music.wav  ${(audio.L.length / SR).toFixed(2)} 秒`);
