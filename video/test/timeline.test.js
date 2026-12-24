// 时间表自检：镜头首尾相接，切换和动作落在整拍上，机位与配乐段落覆盖全片。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEAT, VIDEO } from '../src/timeline.js';
import { STYLES, chordOf, midiOf, pentatonic } from '../scripts/synth.js';

const numbers = value => (typeof value === 'number' ? [value] : Array.isArray(value) ? value.flatMap(numbers) : []);

test('一拍正好是整数帧', () => {
  assert.ok(Number.isInteger(BEAT), `一拍 ${BEAT} 帧，换个 BPM`);
});

test('镜头首尾相接，切换在整拍上', () => {
  let expected = 0;
  for (const shot of VIDEO.shots) {
    assert.equal(shot.from, expected, shot.id);
    assert.ok(Number.isInteger(shot.from) && Number.isInteger(shot.to), shot.id);
    expected = shot.to;
  }
  assert.equal(expected, VIDEO.beats);
});

test('关键动作都在整拍上且在片长内', () => {
  for (const [key, value] of Object.entries(VIDEO.at)) {
    for (const n of numbers(value)) {
      assert.ok(Number.isInteger(n), `${key} = ${n} 不在整拍上`);
      assert.ok(n >= 0 && n <= VIDEO.beats, `${key} = ${n} 超出片长`);
    }
  }
});

test('机位关键帧递增且在片长内', () => {
  const beats = VIDEO.camera.map(key => key[0]);
  beats.forEach((b, i) => i > 0 && assert.ok(b > beats[i - 1], `机位第 ${i} 帧没有递增`));
  assert.ok(beats.at(-1) <= VIDEO.beats);
});

test('配乐段落覆盖全片，换段在小节线上，和弦每小节一个', () => {
  const { sections, chords, streams } = VIDEO.music;
  assert.equal(sections[0].from, 0);
  sections.forEach((s, i) => {
    assert.equal(s.from % 4, 0, `${s.style} 段没从小节线开始`);
    if (i > 0) assert.equal(s.from, sections[i - 1].to);
  });
  assert.equal(sections.at(-1).to, VIDEO.beats);
  assert.equal(chords.length, VIDEO.beats / 4);
  for (const [from, to] of streams) assert.ok(Number.isInteger(from) && Number.isInteger(to) && from < to);
});

test('配乐的风格、和弦和主旋律都认得', () => {
  const { genre, sections, chords, hook, key } = VIDEO.music;
  const styles = STYLES[genre];
  assert.ok(styles, `没有 ${genre} 这套风格`);
  for (const s of sections) assert.ok(styles[s.style], `${genre} 里没有 ${s.style} 段`);
  for (const c of chords) chordOf(c);
  if (key) pentatonic(key);
  if (hook) for (const [beat, note] of hook.notes) {
    midiOf(note);
    assert.ok(beat >= 0 && beat < (hook.loop ?? 16), `主旋律的 ${beat} 拍超出循环`);
  }
});
