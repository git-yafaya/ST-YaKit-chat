// 配乐合成引擎：乐器、混音、混响、总线和 wav 输出，以及按段落风格铺底的编曲器。各视频的编曲写在 music.js，这里一般不用改。
// 所有音符都从拍算起（速度取自时间表的 BPM），镜头切换和动作才能踩在拍点上。
import { writeFileSync } from 'node:fs';
import { BPM } from '../src/timeline.js';

export const SR = 44100;
const SPB = 60 / BPM;

export const sec = beats => beats * SPB;
const hz = midi => 440 * 2 ** ((midi - 69) / 12);
const TAU = Math.PI * 2;

// ───────── 基础：随机数、滤波器、振荡器 ─────────

/** 可复现的随机数，每次生成结果一致。 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const random = rng(20261206);
const noise = () => random() * 2 - 1;

/** 状态变量滤波器（TPT）：返回逐样本处理函数，cutoff 可逐样本变化。 */
function svf(type, q = 0.707) {
  let ic1 = 0;
  let ic2 = 0;
  const k = 1 / q;
  return (x, cutoff) => {
    const g = Math.tan((Math.PI * Math.min(cutoff, SR * 0.45)) / SR);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    if (type === 'lp') return v2;
    if (type === 'bp') return v1;
    return x - k * v1 - v2;
  };
}

/** 带限锯齿波（polyBLEP），phase 为 0–1。 */
function saw(phase, dt) {
  let v = 2 * phase - 1;
  if (phase < dt) {
    const t = phase / dt;
    v -= t + t - t * t - 1;
  } else if (phase > 1 - dt) {
    const t = (phase - 1) / dt;
    v -= t * t + t + t + 1;
  }
  return v;
}

/** 生成一段 dur 秒的单声道样本，fn(t, i) 返回每个样本。 */
function synth(dur, fn) {
  const out = new Float32Array(Math.ceil(dur * SR));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / SR, i);
  return out;
}

/** 起音、衰减与释放：到 hold 秒后开始按 release 秒释放。 */
const release = (t, hold, rel) => (t < hold ? 1 : Math.max(0, 1 - (t - hold) / rel));
const attack = (t, a) => Math.min(1, t / a);
const clampUnit = v => Math.min(1, Math.max(0, v));

/** Karplus-Strong 拨弦：噪声激励的延时线，一阶全通补足小数延时让音准；cutoff 管拨弦亮度，decay 越接近 1 余音越长。 */
function pluckString(f, dur, { decay = 0.996, cutoff = 6000, gain = 0.5 } = {}) {
  const period = SR / f - 0.5;
  const n = Math.floor(period);
  const c = (1 - (period - n)) / (1 + (period - n));
  const lp = svf('lp', 0.7);
  const buf = new Float32Array(n);
  for (let k = 0; k < n; k++) buf[k] = lp(noise(), cutoff);
  let i = 0;
  let apIn = 0;
  let apOut = 0;
  return synth(dur, t => {
    const out = buf[i];
    const x = decay * 0.5 * (out + buf[(i + 1) % n]);
    apOut = c * x + apIn - c * apOut;
    apIn = x;
    buf[i] = apOut;
    i = (i + 1) % n;
    return out * gain * attack(t, 0.0015) * release(t, dur - 0.15, 0.15);
  });
}

// ───────── 乐器 ─────────

export const INSTRUMENTS = {
  kick: () => {
    let phase = 0;
    return synth(0.42, t => {
      phase += (TAU * (48 + 120 * Math.exp(-t * 32))) / SR;
      return Math.sin(phase) * Math.exp(-t * 8) + noise() * Math.exp(-t * 320) * 0.25;
    });
  },
  softKick: () => {
    let phase = 0;
    return synth(0.35, t => {
      phase += (TAU * (52 + 70 * Math.exp(-t * 28))) / SR;
      return Math.sin(phase) * Math.exp(-t * 10) * 0.9;
    });
  },
  snare: () => {
    const hp = svf('hp');
    return synth(0.25, t => Math.sin(TAU * 185 * t) * Math.exp(-t * 28) * 0.45 + hp(noise(), 1800) * Math.exp(-t * 17) * 0.75);
  },
  rim: () => {
    const bp = svf('bp', 4);
    return synth(0.08, t => bp(noise(), 1700) * Math.exp(-t * 70) * 1.6 + Math.sin(TAU * 820 * t) * Math.exp(-t * 90) * 0.3);
  },
  clap: () => {
    const bp = svf('bp', 1.1);
    return synth(0.3, t => {
      const bursts = [0, 0.011, 0.023].reduce((sum, start) => sum + (t >= start ? Math.exp(-(t - start) * 90) : 0), 0);
      return bp(noise(), 1250) * (bursts * 0.7 + Math.exp(-t * 13) * 0.45);
    });
  },
  hat: (open = false) => {
    const hp = svf('hp', 0.9);
    const freqs = [205.3, 304.4, 369.6, 522.7, 540, 800].map(f => f * 1.7);
    return synth(open ? 0.32 : 0.07, t => {
      const metal = freqs.reduce((sum, f) => sum + (Math.sin(TAU * f * t) > 0 ? 1 : -1), 0) / 6;
      return hp(metal * 0.6 + noise() * 0.5, 7200) * Math.exp(-t * (open ? 11 : 60));
    });
  },
  shaker: () => {
    const hp = svf('hp');
    return synth(0.09, t => hp(noise(), 5200) * attack(t, 0.012) * Math.exp(-t * 40) * 0.6);
  },
  bass: (midi, dur) => {
    const f = hz(midi);
    const lp = svf('lp', 1.3);
    let phase = 0;
    return synth(dur + 0.06, t => {
      phase = (phase + f / SR) % 1;
      const body = saw(phase, f / SR) * 0.55 + Math.sin(TAU * phase) * 0.7;
      return lp(body, 220 + 900 * Math.exp(-t * 9)) * attack(t, 0.004) * release(t, dur, 0.06);
    });
  },
  pad: (midis, dur) => {
    const voices = midis.flatMap(m => [-0.11, 0, 0.12].map(d => ({ f: hz(m + d), phase: random() })));
    const lp = svf('lp', 0.8);
    return synth(dur + 0.5, t => {
      let sum = 0;
      for (const v of voices) {
        v.phase = (v.phase + v.f / SR) % 1;
        sum += saw(v.phase, v.f / SR);
      }
      return (lp(sum / voices.length, 1500 + 500 * Math.sin(t * 1.3)) * attack(t, 0.35) * release(t, dur, 0.5)) * 0.9;
    });
  },
  ep: (midi, dur) => {
    const f = hz(midi);
    return synth(dur + 0.4, t => {
      const index = 1.6 * Math.exp(-t * 3.5);
      const tine = Math.sin(TAU * f * 14 * t) * 0.35 * Math.exp(-t * 40);
      return (Math.sin(TAU * f * t + index * Math.sin(TAU * f * t)) + tine) * Math.exp(-t * 1.4) * release(t, dur, 0.35) * 0.5;
    });
  },
  pluck: midi => {
    const f = hz(midi);
    const lp = svf('lp', 2);
    let phase = 0;
    return synth(0.32, t => {
      phase = (phase + f / SR) % 1;
      const pulse = phase < 0.28 ? 1 : -1;
      return lp(pulse * 0.6 + saw(phase, f / SR) * 0.4, 500 + 3800 * Math.exp(-t * 11)) * Math.exp(-t * 9) * 0.5;
    });
  },
  bell: midi => {
    const f = hz(midi);
    return synth(1.6, t => Math.sin(TAU * f * t + 2.4 * Math.exp(-t * 4) * Math.sin(TAU * f * 3.5 * t)) * Math.exp(-t * 2.4) * attack(t, 0.002) * 0.5);
  },
  kalimba: midi => {
    const f = hz(midi);
    return synth(1.1, t => (Math.sin(TAU * f * t) + Math.sin(TAU * f * 5.4 * t) * 0.22 * Math.exp(-t * 25)) * Math.exp(-t * 5) * attack(t, 0.002) * 0.6);
  },
  marimba: midi => {
    const f = hz(midi);
    return synth(0.6, t => (Math.sin(TAU * f * t) + Math.sin(TAU * f * 4 * t) * 0.3 * Math.exp(-t * 30)) * Math.exp(-t * 9) * 0.6);
  },
  boing: midi => {
    const f = hz(midi);
    let phase = 0;
    return synth(0.35, t => {
      phase += (TAU * f * (0.75 + 0.5 * Math.min(1, t / 0.12))) / SR;
      return Math.sin(phase) * Math.exp(-t * 9) * 0.6;
    });
  },
  crash: () => {
    const hp = svf('hp', 0.7);
    return synth(1.8, t => hp(noise(), 5000) * attack(t, 0.002) * Math.exp(-t * 2.5) * 0.55);
  },
  tom: midi => {
    const f = hz(midi);
    let phase = 0;
    return synth(0.45, t => {
      phase += (TAU * f * (1 + 0.5 * Math.exp(-t * 25))) / SR;
      return Math.sin(phase) * Math.exp(-t * 8) * 0.8 + noise() * Math.exp(-t * 200) * 0.15;
    });
  },
  /** 方波（两个带限锯齿相减），芯片风的主音和贝斯。 */
  square: (midi, dur = 0.2) => {
    const f = hz(midi);
    const dt = f / SR;
    let phase = 0;
    return synth(dur + 0.04, t => {
      phase = (phase + dt) % 1;
      return (saw(phase, dt) - saw((phase + 0.5) % 1, dt)) * 0.18 * attack(t, 0.003) * release(t, dur, 0.04);
    });
  },
  // 中国乐器
  guzheng: midi => pluckString(hz(midi), 1.8, { decay: 0.997, cutoff: 7000, gain: 0.55 }),
  /** 琵琶：短促明亮；长音（半秒以上）用轮指，连续快弹。 */
  pipa: (midi, dur = 0.2) => {
    const f = hz(midi);
    const hits = dur >= 0.45 ? Math.floor(dur / 0.06) : 1;
    const out = new Float32Array(Math.ceil((dur + 0.7) * SR));
    for (let h = 0; h < hits; h++) {
      const pluck = pluckString(f, 0.7, { decay: 0.992, cutoff: 5000, gain: h === 0 ? 0.5 : 0.28 });
      const start = Math.round(h * 0.06 * SR);
      for (let i = 0; i < pluck.length && start + i < out.length; i++) out[start + i] += pluck[i];
    }
    return out;
  },
  /** 笛子：基音加几个泛音和气声，起音后渐入颤音。 */
  dizi: (midi, dur = 0.5) => {
    const f = hz(midi);
    const breath = svf('bp', 2);
    let phase = 0;
    return synth(dur + 0.1, t => {
      const freq = f * (1 + clampUnit((t - 0.12) / 0.2) * 0.008 * Math.sin(TAU * 5.8 * t));
      phase = (phase + freq / SR) % 1;
      const tone = Math.sin(TAU * phase) + 0.35 * Math.sin(2 * TAU * phase) + 0.18 * Math.sin(3 * TAU * phase) + 0.06 * Math.sin(5 * TAU * phase);
      const air = breath(noise(), freq * 2) * (0.25 + 0.5 * Math.exp(-t * 18));
      return (tone * 0.5 + air * 0.4) * attack(t, 0.04) * release(t, dur, 0.08) * 0.4;
    });
  },
  /** 二胡：弓弦的锯齿波过共鸣，起音从下方小二度滑上来，再渐入较宽的颤音。 */
  erhu: (midi, dur = 0.5) => {
    const f = hz(midi);
    const lp = svf('lp', 1.2);
    const bp = svf('bp', 3);
    let phase = 0;
    return synth(dur + 0.15, t => {
      const slide = Math.max(0, 1 - t / 0.08);
      const freq = f * (1 - 0.06 * slide) * (1 + clampUnit((t - 0.15) / 0.25) * 0.012 * Math.sin(TAU * 5.5 * t));
      phase = (phase + freq / SR) % 1;
      const bow = saw(phase, freq / SR) + noise() * 0.04;
      return (lp(bow, 2600) * 0.6 + bp(bow, 1100) * 0.5) * attack(t, 0.08) * release(t, dur, 0.12) * 0.32;
    });
  },
  // 爵士小乐队
  /** 柔和的钢琴：几个略微偏高的泛音，高音衰减更快，起音带一点毡锤声。 */
  piano: (midi, dur = 1) => {
    const f = hz(midi);
    const felt = svf('lp', 0.7);
    const partials = [1, 2, 3, 4, 5, 6].map(n => ({ f: f * n * Math.sqrt(1 + 0.0004 * n * n), amp: 0.9 / n ** 1.7, decay: 1.1 + n * 0.75 + f / 700 }));
    return synth(dur + 0.5, t => {
      let sum = 0;
      for (const p of partials) sum += p.amp * Math.sin(TAU * p.f * t) * Math.exp(-t * p.decay);
      return (sum + felt(noise(), 700) * Math.exp(-t * 60) * 0.3) * attack(t, 0.004) * release(t, dur, 0.45) * 0.55;
    });
  },
  /** 低音提琴拨奏。 */
  upright: (midi, dur = 0.6) => {
    const f = hz(midi);
    const string = pluckString(f, dur + 0.2, { decay: 0.994, cutoff: 900, gain: 0.9 });
    return string.map((v, i) => v + Math.sin((TAU * f * i) / SR) * 0.45 * Math.exp((-i / SR) * 3) * attack(i / SR, 0.006) * release(i / SR, dur, 0.18));
  },
  /** 鼓刷在鼓皮上扫一圈。 */
  brush: dur => {
    const bp = svf('bp', 0.6);
    return synth(dur, t => bp(noise(), 3200) * Math.sin(Math.PI * (t / dur)) ** 1.5 * 0.3);
  },
  brushTap: () => {
    const bp = svf('bp', 0.8);
    return synth(0.18, t => bp(noise(), 2300) * attack(t, 0.003) * Math.exp(-t * 26) * 0.7);
  },
  ride: () => {
    const hp = svf('hp', 0.8);
    const freqs = [412, 587, 845, 1190, 1733, 2310].map(f => f * 2.1);
    return synth(0.9, t => hp(freqs.reduce((sum, f) => sum + Math.sin(TAU * f * t), 0) / 6 + noise() * 0.12, 4200) * Math.exp(-t * 5.5) * attack(t, 0.002) * 0.5);
  },
  /** 雨声：低沉的沙沙声加零星雨点，两头淡入淡出。 */
  rain: dur => {
    const lp = svf('lp', 0.6);
    const bp = svf('bp', 5);
    let drop = 0;
    return synth(dur, t => {
      if (random() < 9 / SR) drop = 1;
      drop *= 0.9985;
      return (lp(noise(), 1500) * 0.35 + bp(noise() * drop, 2600) * 0.8) * Math.min(1, t / 1.5, (dur - t) / 2);
    });
  },
  muyu: () => {
    const bp = svf('bp', 8);
    return synth(0.18, t => (bp(noise(), 880) * 2.2 + Math.sin(TAU * 880 * t) * 0.6) * Math.exp(-t * 38) * 0.6);
  },
  /** 堂鼓：低沉的鼓皮，可当底鼓用，也能按音高做过门。 */
  tanggu: (midi = 45) => {
    const f = hz(midi);
    const bp = svf('bp', 1.5);
    let phase = 0;
    return synth(0.7, t => {
      phase += (TAU * f * (1 + 0.35 * Math.exp(-t * 18))) / SR;
      return Math.sin(phase) * Math.exp(-t * 5.5) * 0.9 + bp(noise(), 400) * Math.exp(-t * 30) * 0.4;
    });
  },
  /** 锣：几个不成整数倍的泛音，音高缓缓下沉，余音很长。 */
  gong: () => {
    const partials = [[1, 1], [1.52, 0.6], [2.18, 0.45], [2.9, 0.3], [3.7, 0.2]];
    const noiseBand = svf('bp', 0.8);
    return synth(3.5, t => {
      const glide = 1 - 0.04 * Math.min(1, t / 1.5);
      let sum = 0;
      for (const [ratio, amp] of partials) sum += amp * Math.sin(TAU * 110 * ratio * glide * t) * Math.exp(-t * (0.9 + ratio * 0.35));
      return (sum * 0.35 + noiseBand(noise(), 2500) * Math.exp(-t * 6) * 0.25) * attack(t, 0.005);
    });
  },
  // 音效
  riser: dur => {
    const bp = svf('bp', 2);
    let phase = 0;
    return synth(dur, t => {
      const p = t / dur;
      phase += (TAU * (200 + 900 * p * p)) / SR;
      return (bp(noise(), 300 * 30 ** p) * 0.8 + Math.sin(phase) * 0.15) * p * p;
    });
  },
  impact: () => {
    const lp = svf('lp');
    let phase = 0;
    return synth(1.8, t => {
      phase += (TAU * (40 + 30 * Math.exp(-t * 6))) / SR;
      return Math.sin(phase) * Math.exp(-t * 2.6) + lp(noise(), 900) * Math.exp(-t * 7) * 0.6;
    });
  },
  whoosh: (dur, up = true) => {
    const bp = svf('bp', 1.4);
    return synth(dur, t => {
      const p = t / dur;
      return bp(noise(), up ? 400 * 8 ** p : 3200 / 8 ** p) * Math.sin(Math.PI * p) * 0.7;
    });
  },
  click: () => synth(0.03, t => Math.sin(TAU * 2300 * t) * Math.exp(-t * 260) * 0.5 + noise() * Math.exp(-t * 900) * 0.25),
  tick: () => {
    const bp = svf('bp', 3);
    const f = 2600 + random() * 1400;
    return synth(0.025, t => bp(noise(), f) * Math.exp(-t * 300) * 1.4);
  },
  pop: () => {
    let phase = 0;
    return synth(0.12, t => {
      phase += (TAU * (520 + 900 * Math.min(1, t / 0.04))) / SR;
      return Math.sin(phase) * Math.exp(-t * 32) * 0.6;
    });
  },
  blip: midi => {
    const f = hz(midi);
    return synth(0.07, t => ((t * f) % 1 < 0.5 ? 1 : -1) * Math.exp(-t * 45) * 0.22);
  },
  thud: () => synth(0.25, t => Math.sin(TAU * (90 + 60 * Math.exp(-t * 30)) * t) * Math.exp(-t * 16) * 0.8),
};

// ───────── 混音 ─────────

/** 一次混音：各轨道两声道缓冲、混响发送，以及踩在底鼓上的侧链压缩。 */
export function createMix(beats) {
  const length = Math.ceil(sec(beats) * SR);
  const bus = () => ({ L: new Float32Array(length), R: new Float32Array(length) });
  const mix = { length, buses: { drums: bus(), duck: bus(), keys: bus(), fx: bus() }, verb: new Float32Array(length), kicks: [] };
  /** 在某拍放一段样本：bus 为轨道，pan 为 -1（左）到 1（右），send 为混响发送量。 */
  mix.put = (samples, beat, { bus: name = 'keys', gain = 1, pan = 0, send = 0 } = {}) => {
    const target = mix.buses[name];
    const l = gain * Math.cos(((pan + 1) * Math.PI) / 4);
    const r = gain * Math.sin(((pan + 1) * Math.PI) / 4);
    const start = Math.round(sec(beat) * SR);
    for (let i = 0; i < samples.length; i++) {
      const j = start + i;
      if (j < 0 || j >= length) continue;
      target.L[j] += samples[i] * l;
      target.R[j] += samples[i] * r;
      if (send) mix.verb[j] += samples[i] * gain * send;
    }
  };
  mix.play = (name, beat, args = [], options = {}) => mix.put(INSTRUMENTS[name](...args), beat, options);
  return mix;
}

/** 简化的 Freeverb：四组梳状滤波加两级全通，左右声道延时略错开。 */
function reverb(input) {
  const out = { L: new Float32Array(input.length), R: new Float32Array(input.length) };
  for (const [channel, spread] of [['L', 0], ['R', 23]]) {
    const combs = [1116, 1188, 1277, 1356].map(d => ({ buf: new Float32Array(d + spread), i: 0, store: 0 }));
    const passes = [556, 441].map(d => ({ buf: new Float32Array(d + spread), i: 0 }));
    for (let n = 0; n < input.length; n++) {
      let sum = 0;
      for (const c of combs) {
        const y = c.buf[c.i];
        c.store = y * 0.78 + c.store * 0.22;
        c.buf[c.i] = input[n] * 0.4 + c.store * 0.84;
        c.i = (c.i + 1) % c.buf.length;
        sum += y;
      }
      for (const a of passes) {
        const y = a.buf[a.i];
        a.buf[a.i] = sum + y * 0.5;
        a.i = (a.i + 1) % a.buf.length;
        sum = y - sum;
      }
      out[channel][n] = sum * 0.25;
    }
  }
  return out;
}

/** 总线：侧链、混响、轻度饱和，峰值压到 -1 dBFS，结尾 0.4 秒淡出防止爆音。 */
export function master(mix, levels) {
  const { length, buses, kicks } = mix;
  const wet = reverb(mix.verb);
  const L = new Float32Array(length);
  const R = new Float32Array(length);
  const sorted = [...kicks].sort((a, b) => a - b).map(b => sec(b));
  let k = -1;
  for (let i = 0; i < length; i++) {
    const t = i / SR;
    while (k + 1 < sorted.length && sorted[k + 1] <= t) k++;
    const duck = k >= 0 ? 1 - 0.55 * Math.exp(-(t - sorted[k]) / 0.12) : 1;
    for (const [out, ch] of [[L, 'L'], [R, 'R']]) {
      const v = buses.drums[ch][i] * levels.drums + buses.duck[ch][i] * levels.duck * duck + buses.keys[ch][i] * levels.keys + buses.fx[ch][i] * levels.fx + wet[ch][i] * levels.verb;
      out[i] = Math.tanh(v * 1.15);
    }
  }
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const gain = 0.89 / peak;
  const fade = Math.round(0.4 * SR);
  for (let i = 0; i < length; i++) {
    const g = gain * Math.min(1, (length - i) / fade);
    L[i] *= g;
    R[i] *= g;
  }
  return { L, R };
}

export function writeWav(path, { L, R }) {
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  const clip = v => Math.max(-1, Math.min(1, v));
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(clip(L[i]) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(clip(R[i]) * 32767), 46 + i * 4);
  }
  writeFileSync(path, buf);
}

// ───────── 音名与和弦 ─────────

const PITCH = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACCIDENTAL = { '': 0, '#': 1, b: -1 };

/** 音名换 MIDI 音高：'E5' → 76，'Bb3' → 58；数字原样返回。 */
export function midiOf(note) {
  if (typeof note === 'number') return note;
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(note);
  if (!m) throw new Error(`看不懂的音名：${note}`);
  return 12 * (Number(m[3]) + 1) + PITCH[m[1]] + ACCIDENTAL[m[2]];
}

const QUALITIES = {
  '': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], sus2: [0, 2, 7], sus4: [0, 5, 7], '6': [0, 4, 7, 9], m6: [0, 3, 7, 9],
  '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], add9: [0, 4, 7, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14], '13': [0, 4, 10, 14, 21],
};

/** 和弦记号换成音：根音落在 C2–B2 给贝斯，和弦音从 E3–D#4 起排给垫音和电钢。例：'Am7'、'F#m'、'Bbmaj7'。 */
export function chordOf(symbol) {
  const m = /^([A-G])([#b]?)(.*)$/.exec(symbol);
  const intervals = m && QUALITIES[m[3]];
  if (!intervals) throw new Error(`看不懂的和弦：${symbol}，支持的写法：${Object.keys(QUALITIES).map(q => `C${q}`).join('、')}`);
  const pc = (PITCH[m[1]] + ACCIDENTAL[m[2]] + 12) % 12;
  const base = pc < 4 ? 60 + pc : 48 + pc;
  return { root: 36 + pc, tones: intervals.map(i => base + i) };
}

/** 五声音阶：key 写宫音（如 'D'，宫调式）或羽音加 m（如 'Bm'，羽调式），从 G3–F#4 之间起排两个八度，给古筝刮奏用。 */
export function pentatonic(key) {
  const m = /^([A-G])([#b]?)(.*)$/.exec(key);
  if (!m) throw new Error(`看不懂的调：${key}`);
  const steps = /^m(?!aj)/.test(m[3]) ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];
  const root = 55 + ((PITCH[m[1]] + ACCIDENTAL[m[2]] + 5) % 12);
  return [0, 12].flatMap(octave => steps.map(step => root + octave + step)).concat(root + 24);
}

// ───────── 编曲 ─────────

/** 段落风格按小节取：小节第一拍落在哪段就用哪段，换段总在小节线上。 */
const styleOf = (sections, beat) => {
  const barStart = Math.floor(beat / 4) * 4;
  return sections.find(s => barStart >= s.from && barStart < s.to)?.style ?? sections.at(-1).style;
};
const chordAt = (chords, beat) => chordOf(chords[Math.min(chords.length - 1, Math.floor(beat / 4))]);
const inWindows = (windows, beat) => windows.some(([from, to]) => beat >= from && beat < to);
/** 力度起伏：每一下轻重略有不同，听起来不像机器。 */
const vary = gain => gain * (0.85 + random() * 0.3);

/**
 * 按段落风格铺鼓、贝斯、和声、琶音和主旋律，每拍判断一次。
 * 每四小节和换段前一小节的末拍加过门，进入有鼓的新段落时加一记镲（国风换成锣），带 gliss 的段落开头有古筝刮奏。
 * 主旋律取自 video.music.hook，没有就不放；刮奏的音阶取自 video.music.key，没写就按第一个和弦。
 */
export function arrangeBed(mix, video, styles) {
  const { chords, sections, streams = [], hook, key } = video.music;
  const scale = pentatonic(key ?? chords[0]);
  for (let beat = 0; beat < video.beats; beat++) {
    const name = styleOf(sections, beat);
    const style = styles[name];
    if (!style) throw new Error(`没有 ${name} 这种段落风格，可选：${Object.keys(styles).join('、')}`);
    const chord = chordAt(chords, beat);
    const inBar = beat % 4;
    const sectionStart = inBar === 0 && (beat === 0 || styleOf(sections, beat - 4) !== name);
    if (sectionStart && beat > 0 && (style.kick || style.accent)) mix.play(style.accent ?? 'crash', beat, [], { bus: 'drums', gain: 0.3, pan: -0.2, send: 0.25 });
    if (sectionStart && style.gliss) scale.forEach((m, i) => mix.play('guzheng', Math.max(0, beat - 0.55) + i * 0.05, [m], { bus: 'keys', gain: 0.1 + i * 0.008, pan: -0.5 + i / scale.length, send: 0.35 }));
    if (style.kick) for (const off of style.kick(inBar)) {
      mix.play(style.drum ?? (style.softKick ? 'softKick' : 'kick'), beat + off, [], { bus: 'drums', gain: style.kickGain ?? 1 });
      mix.kicks.push(beat + off);
    }
    if (style.clap && (inBar === 1 || inBar === 3)) mix.play(style.clap, beat, [], { bus: 'drums', gain: vary(style.clapGain ?? 0.55), send: 0.15 });
    if (style.hats) for (const [off, open] of style.hats) mix.play('hat', beat + off + (random() - 0.5) * 0.02, [open], { bus: 'drums', gain: vary((open ? 0.22 : 0.16) * (style.hatGain ?? 1)), pan: 0.25 });
    if (style.muyu) for (const off of style.muyu) mix.play('muyu', beat + off, [], { bus: 'drums', gain: vary(0.3), pan: 0.35 });
    if (style.shaker) for (const off of [0, 0.25, 0.5, 0.75]) mix.play('shaker', beat + off + (off % 0.5 ? 0.03 : 0), [], { bus: 'drums', gain: vary(off % 0.5 ? 0.1 : 0.06), pan: -0.3 });
    if (style.fill && inBar === 3 && (beat % 16 === 15 || styleOf(sections, beat + 1) !== name)) {
      [50, 47, 45, 43].forEach((m, i) => mix.play(style.fillWith ?? 'tom', beat + i * 0.25, [m], { bus: 'drums', gain: vary(0.45), pan: 0.3 - i * 0.2 }));
    }
    if (style.bass) style.bass(mix, beat, inBar, chord);
    if (style.comp) style.comp(mix, beat, inBar, chord);
    if (inBar === 0 && style.pad) mix.play('pad', beat, [chord.tones, sec(4)], { bus: 'duck', gain: style.pad, send: 0.35 });
    if (style.ep) for (const [off, len] of style.ep(inBar)) chord.tones.forEach((m, i) => mix.play('ep', beat + off + i * 0.012, [m, sec(len)], { bus: 'keys', gain: 0.16, pan: (i - 1.5) * 0.2, send: 0.25 }));
    if (style.arp) {
      const { instrument, gain, step, octave } = style.arp;
      for (let off = 0; off < 1 - 1e-9; off += step) {
        const i = Math.round((beat + off) / step);
        mix.play(instrument, beat + off, [chord.tones[i % chord.tones.length] + octave, sec(step * 0.9)], { bus: 'keys', gain: vary(gain), pan: i % 2 ? 0.4 : -0.4, send: 0.3 });
      }
    }
    if (style.hook && hook) {
      const loop = hook.loop ?? 16;
      for (const [b, note, len] of hook.notes) if (Math.floor(b) === beat % loop) mix.play(style.hook, beat + (b - Math.floor(b)), [midiOf(note), sec(len)], { bus: 'keys', gain: style.hookGain ?? 0.3, send: 0.35 });
    }
    // 文字逐字出现时的琶音，停了就收
    if (inWindows(streams, beat)) for (const off of [0, 0.25, 0.5, 0.75]) {
      const m = chord.tones[(beat * 4 + off * 4) % chord.tones.length] + 12;
      mix.play('pluck', beat + off, [m], { bus: 'keys', gain: 0.2, pan: off % 0.5 ? 0.4 : -0.4, send: 0.15 });
      mix.play('pluck', beat + off + 0.75, [m], { bus: 'keys', gain: 0.07, pan: off % 0.5 ? -0.5 : 0.5 });
    }
  }
}

const bassRoot = gain => (mix, beat, inBar, chord) => {
  if (inBar === 0 || inBar === 2) mix.play('bass', beat, [chord.root + (inBar === 2 ? 7 : 0), sec(1.8)], { bus: 'duck', gain });
};
const bassEighths = gain => (mix, beat, inBar, chord) => {
  for (const off of [0, 0.5]) mix.play('bass', beat + off, [chord.root + (off ? 12 : 0), sec(0.42)], { bus: 'duck', gain });
};
const bassSquare = gain => (mix, beat, inBar, chord) => {
  for (const off of [0, 0.5]) mix.play('square', beat + off, [chord.root + 12 + (off && inBar % 2 ? 7 : 0), sec(0.4)], { bus: 'duck', gain });
};
const fourOnFloor = () => [0];
const halfTime = inBar => (inBar === 0 || inBar === 2 ? [0] : []);
const lofiKick = inBar => (inBar === 0 ? [0] : inBar === 1 ? [0.5] : inBar === 2 ? [0.5] : []);
const offbeatHats = [[0.5, false]];
const busyHats = [[0.5, false], [0.25, false], [0.75, false]];
const swingHats = [[0, false], [0.58, false]];
const epHalf = inBar => (inBar === 0 || inBar === 2 ? [[0, 1.8]] : []);
const epLofi = inBar => (inBar === 0 ? [[0, 1.2]] : inBar === 1 ? [[0.5, 0.9]] : inBar === 2 ? [[0.5, 1.3]] : []);
/** 琶音：乐器、音量、步长（拍）、比和弦音高几个半音。 */
const arp = (instrument, gain, step = 0.25, octave = 12) => ({ instrument, gain, step, octave });

/** 电子流行：intro → build → drop → peak → end，四拍底鼓加拍手，peak 有钟声琶音和主旋律。 */
const UPBEAT = {
  intro: { ep: epHalf, pad: 0.22, shaker: true },
  build: { ep: epHalf, pad: 0.26, kick: halfTime, hats: offbeatHats, bass: bassRoot(0.5), fill: true },
  drop: { kick: fourOnFloor, clap: 'clap', hats: busyHats, bass: bassEighths(0.55), pad: 0.3, ep: epHalf, fill: true },
  peak: { kick: fourOnFloor, clap: 'clap', hats: [[0.5, true], [0.25, false], [0.75, false]], bass: bassEighths(0.6), pad: 0.32, arp: arp('bell', 0.07, 0.25, 24), hook: 'bell', hookGain: 0.26 },
  end: {},
};
/** Lo-fi：chill → chill2 → chill3 逐段加料，finale 换成四拍底鼓和钟声主旋律收尾，适合讲解为主的教程。 */
const CHILL = {
  intro: { ep: epHalf, pad: 0.2, shaker: true },
  chill: { kick: lofiKick, softKick: true, kickGain: 0.75, clap: 'rim', clapGain: 0.4, hats: swingHats, hatGain: 0.7, ep: epLofi, pad: 0.14 },
  chill2: { kick: lofiKick, softKick: true, kickGain: 0.8, clap: 'rim', clapGain: 0.42, hats: swingHats, hatGain: 0.75, ep: epLofi, pad: 0.14, bass: bassRoot(0.42) },
  chill3: { kick: lofiKick, softKick: true, kickGain: 0.8, clap: 'snare', clapGain: 0.3, hats: swingHats, hatGain: 0.8, ep: epLofi, pad: 0.16, bass: bassRoot(0.45), shaker: true, fill: true },
  finale: { kick: fourOnFloor, clap: 'clap', clapGain: 0.45, hats: busyHats, bass: bassEighths(0.5), pad: 0.26, hook: 'bell', hookGain: 0.26, fill: true },
  end: {},
};
/** 芯片风：方波琶音、方波贝斯、四拍底鼓，轻快、带游戏感。 */
const CHIP = {
  intro: { arp: arp('square', 0.07), hats: offbeatHats, hatGain: 0.8 },
  build: { arp: arp('square', 0.08), kick: halfTime, hats: busyHats, bass: bassSquare(0.22), fill: true },
  drop: { arp: arp('square', 0.07), kick: fourOnFloor, clap: 'snare', clapGain: 0.4, hats: busyHats, bass: bassSquare(0.25), hook: 'square', hookGain: 0.22, fill: true },
  end: {},
};
/** 原声风：卡林巴、木琴、拨弦和沙锤，鼓很轻，温和、有手作感。 */
const ACOUSTIC = {
  intro: { arp: arp('kalimba', 0.13, 0.5), shaker: true, pad: 0.08 },
  verse: { arp: arp('marimba', 0.14, 0.5), kick: halfTime, softKick: true, kickGain: 0.6, clap: 'rim', clapGain: 0.35, shaker: true, bass: bassRoot(0.38), pad: 0.1 },
  chorus: { arp: arp('kalimba', 0.11), kick: fourOnFloor, softKick: true, kickGain: 0.7, clap: 'clap', clapGain: 0.38, shaker: true, bass: bassEighths(0.36), ep: epHalf, hook: 'pluck', hookGain: 0.34, fill: true },
  end: {},
};
/** 氛围：垫音和稀疏的钟声，没有鼓，安静、适合慢节奏讲解。 */
const AMBIENT = {
  calm: { pad: 0.26, arp: arp('bell', 0.05, 1, 24) },
  glow: { pad: 0.3, arp: arp('bell', 0.06, 0.5, 24), bass: bassRoot(0.3), hook: 'kalimba', hookGain: 0.25 },
  end: {},
};

/** 国风：古筝琶音和刮奏、堂鼓和木鱼，二胡和笛子轮流拉主旋律，换段时一声锣。和弦和主旋律尽量只用五声音阶里的音。 */
const GUOFENG = {
  intro: { arp: arp('guzheng', 0.16, 0.5), pad: 0.08, gliss: true },
  verse: { arp: arp('guzheng', 0.15, 0.5), drum: 'tanggu', kick: halfTime, kickGain: 0.7, muyu: [0.5], bass: bassRoot(0.3), pad: 0.1, hook: 'erhu', hookGain: 0.24, accent: 'gong' },
  chorus: { arp: arp('pipa', 0.1), drum: 'tanggu', kick: fourOnFloor, kickGain: 0.75, muyu: [0.5, 0.75], bass: bassEighths(0.3), pad: 0.14, hook: 'dizi', hookGain: 0.28, fill: true, fillWith: 'tanggu', accent: 'gong', gliss: true },
  end: {},
};

const SWING = 0.67; // 摇摆：反拍落在三连音的末一格
/** 低音提琴：每小节两下，根音和五音。 */
const bassTwo = (mix, beat, inBar, chord) => {
  if (inBar === 0 || inBar === 2) mix.play('upright', beat, [chord.root + (inBar ? 7 : 0), sec(1.7)], { bus: 'keys', gain: vary(0.62) });
};
/** 低音提琴：每拍一个音，根、三、五、六地走。 */
const bassWalk = (mix, beat, inBar, chord) => {
  const steps = [0, (chord.tones[1] - chord.tones[0] + 12) % 12, 7, 9];
  mix.play('upright', beat, [chord.root + steps[inBar], sec(0.92)], { bus: 'keys', gain: vary(0.58) });
};
/** 和弦去掉根音，收进中音区，给钢琴或颤音琴伴奏用。 */
const voicing = chord => chord.tones.slice(1).map(m => 55 + ((m - 55) % 12 + 12) % 12).sort((a, b) => a - b);
const chordHit = (mix, instrument, beat, chord, len, gain) => voicing(chord).forEach((m, i) => mix.play(instrument, beat + i * 0.015, [m, sec(len)], { bus: 'keys', gain: vary(gain), pan: -0.25 + i * 0.12, send: 0.3 }));
/** 鼓刷：一三拍扫，二四拍点；ride 为真时加叮叮镲。 */
const brushes = (mix, beat, inBar, ride) => {
  if (inBar % 2 === 0) mix.play('brush', beat, [sec(1.9)], { bus: 'drums', gain: 0.55, pan: 0.15 });
  else mix.play('brushTap', beat, [], { bus: 'drums', gain: vary(0.5), pan: 0.1, send: 0.12 });
  if (!ride) return;
  mix.play('ride', beat, [], { bus: 'drums', gain: vary(0.2), pan: 0.35, send: 0.1 });
  if (inBar % 2) mix.play('ride', beat + SWING, [], { bus: 'drums', gain: vary(0.13), pan: 0.35, send: 0.1 });
};
/** 慢爵士：钢琴、低音提琴和鼓刷。intro 只有长和弦，two 贝斯两拍一下，walk 贝斯走起来，vibes 把主旋律换给卡林巴。 */
const JAZZ = {
  intro: { comp: (mix, beat, inBar, chord) => inBar === 0 && chordHit(mix, 'piano', beat, chord, 3.6, 0.2), hook: 'piano', hookGain: 0.3 },
  two: {
    bass: bassTwo,
    comp: (mix, beat, inBar, chord) => {
      brushes(mix, beat, inBar, false);
      if (inBar === 0) chordHit(mix, 'piano', beat, chord, 1.4, 0.17);
      if (inBar === 1) chordHit(mix, 'piano', beat + SWING, chord, 1.6, 0.14);
    },
  },
  walk: {
    bass: bassWalk,
    comp: (mix, beat, inBar, chord) => {
      brushes(mix, beat, inBar, true);
      if (inBar === 0) chordHit(mix, 'piano', beat + SWING, chord, 0.7, 0.13);
      if (inBar === 2) chordHit(mix, 'piano', beat + SWING, chord, 1.1, 0.14);
    },
    hook: 'piano',
    hookGain: 0.32,
  },
  vibes: {
    bass: bassTwo,
    comp: (mix, beat, inBar, chord) => {
      brushes(mix, beat, inBar, true);
      if (inBar === 0 || inBar === 2) chordHit(mix, 'ep', beat, chord, 1.7, 0.11);
    },
    hook: 'kalimba',
    hookGain: 0.3,
  },
  end: {},
};

/** 段落风格预设：时间表 music.sections 里的 style 填所选预设里的键。 */
export const STYLES = { upbeat: UPBEAT, chill: CHILL, chip: CHIP, acoustic: ACOUSTIC, ambient: AMBIENT, guofeng: GUOFENG, jazz: JAZZ };

/** 结尾的和弦：一记底鼓加冲击，再把收尾和弦铺成长音。 */
export function finalChord(mix, beat, symbol = 'C') {
  const chord = chordOf(symbol);
  mix.play('impact', beat, [], { bus: 'fx', gain: 0.6, send: 0.4 });
  mix.play('kick', beat, [], { bus: 'drums' });
  mix.play('pad', beat, [chord.tones, sec(3.5)], { bus: 'keys', gain: 0.3, send: 0.5 });
  chord.tones.forEach((m, i) => mix.play('ep', beat + i * 0.03, [m, sec(3)], { bus: 'keys', gain: 0.2, send: 0.4 }));
  mix.play('bass', beat, [chord.root + 12, sec(3)], { bus: 'keys', gain: 0.4 });
}

export const chime = (mix, beat, notes, gain = 0.26, step = 0.12) => notes.forEach((m, i) => mix.play('bell', beat + i * step, [midiOf(m)], { bus: 'fx', gain, pan: (i - (notes.length - 1) / 2) * 0.3, send: 0.4 }));
