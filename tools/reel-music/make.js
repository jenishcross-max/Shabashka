// Музыка для роликов бота: 120 ударов в минуту, 32 секунды, написана этим файлом — поэтому
// ничья, и автора в подписи к посту называть не нужно. Владелец послушал оба стиля 24 декабря
// 2026 и выбрал «оба по очереди»: komuz — щипковая струна поверх бита, klub — ровный клубный бит.
//
//   node tools/reel-music/make.js          пересобрать все треки в backend/assets/music
//
// Темп менять нельзя: появления на кадре стоят на той же сетке (BEAT в backend/src/social/draw.js).
// Первые полсекунды — раскатка, бит вступает на 0,5 с: ровно тогда на кадре встаёт сумма.
const { spawnSync } = require('child_process');
const path = require('path');

const RATE = 44100;
const BEAT = 0.5;
const SECONDS = 32;
const DROP = 0.5;
const LOUDNESS = -15;
const OUT = path.join(__dirname, '..', '..', 'backend', 'assets', 'music');

// Аккорды — по такту на каждый, числа — ноты MIDI. key сдвигает весь трек в другую тональность.
const AM_F_C_G = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
const F_G_AM_AM = [[53, 57, 60], [55, 59, 62], [57, 60, 64], [57, 60, 64]];
const AM_C_G_F = [[57, 60, 64], [48, 52, 55], [55, 59, 62], [53, 57, 60]];
const TRACKS = [
  // komuz-1, komuz-2 и klub-1 владелец слышал в пробных роликах — seed у них не меняем.
  { name: 'komuz-1', style: 'komuz', seed: 7, chords: AM_F_C_G, key: 0 },
  { name: 'komuz-2', style: 'komuz', seed: 21, chords: AM_F_C_G, key: 0 },
  { name: 'komuz-3', style: 'komuz', seed: 44, chords: F_G_AM_AM, key: -2 },
  { name: 'komuz-4', style: 'komuz', seed: 90, chords: AM_C_G_F, key: 2 },
  { name: 'klub-1', style: 'klub', seed: 7, chords: AM_F_C_G, key: 0 },
  { name: 'klub-2', style: 'klub', seed: 33, chords: F_G_AM_AM, key: 1 },
  { name: 'klub-3', style: 'klub', seed: 58, chords: AM_C_G_F, key: -3 },
  { name: 'klub-4', style: 'klub', seed: 102, chords: AM_F_C_G, key: 3 },
];
const PENTATONIC = [69, 72, 74, 76, 79, 81, 84];

// Случайность с зерном: трек пересобирается тем же самым.
const random = (seed) => {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const saw = (phase) => 2 * (phase - Math.floor(phase + 0.5));

const sound = (seconds, f) => {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i += 1) out[i] = f(i / RATE);
  return out;
};

class Layer {
  constructor(seconds) {
    this.length = Math.ceil(seconds * RATE);
    this.left = new Float32Array(this.length);
    this.right = new Float32Array(this.length);
  }

  // pan: −1 — слева, 1 — справа.
  add(at, buffer, gain = 1, pan = 0) {
    const start = Math.round(at * RATE);
    const [l, r] = Array.isArray(buffer) ? buffer : [buffer, buffer];
    const gl = gain * Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
    const gr = gain * Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
    for (let i = Math.max(0, -start); i < l.length && start + i < this.length; i += 1) {
      this.left[start + i] += l[i] * gl;
      this.right[start + i] += r[i] * gr;
    }
  }
}

// Фильтр второго порядка: lp — снизу, hp — сверху, bp — полоса.
function filter(a, type, freq, q = 0.707) {
  const w = (2 * Math.PI * freq) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const [b0, b1, b2] =
    type === 'lp' ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
      : type === 'hp' ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]
        : [alpha, 0, -alpha];
  const a0 = 1 + alpha;
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 + 2 * cos * y1 - (1 - alpha) * y2) / a0;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    a[i] = y;
  }
  return a;
}

function kick() {
  let phase = 0;
  return sound(0.42, (t) => {
    phase += (2 * Math.PI * (46 + 120 * Math.exp(-t * 38))) / RATE;
    return Math.tanh(1.7 * Math.sin(phase) * Math.exp(-t * 7.5)) * Math.min(1, t * 1500) + (t < 0.004 ? 0.25 * (1 - t / 0.004) : 0);
  });
}
function clap(r) {
  const noise = sound(0.3, (t) => {
    const burst = t < 0.03 ? Math.exp(-(t % 0.01) * 260) : 0;
    const tail = t >= 0.022 ? Math.exp(-(t - 0.022) * 26) : 0;
    return (r() * 2 - 1) * (burst + tail);
  });
  return filter(filter(noise, 'bp', 1700, 0.8), 'hp', 700).map((x) => x * 2.4);
}
const hat = (r, decay) => filter(sound(decay * 4, (t) => (r() * 2 - 1) * Math.exp(-t / decay)), 'hp', 8200);
const shaker = (r) =>
  filter(
    sound(0.09, (t) => (r() * 2 - 1) * Math.sin((Math.min(1, t / 0.045) * Math.PI) / 2) * Math.exp(-Math.max(0, t - 0.03) * 60)),
    'bp', 6200, 0.9
  );

// Щипок струны (Карплус — Стронг): шум бегает по кольцу длиной в период ноты и глохнет.
function string(r, note, seconds, bright) {
  const period = RATE / hz(note) - 0.5;
  const size = Math.floor(period);
  const part = period - size;
  const ring = new Float32Array(size + 1);
  for (let i = 0; i <= size; i += 1) ring[i] = r() * 2 - 1;
  let soft = 0;
  for (let i = 0; i <= size; i += 1) {
    soft += bright * (ring[i] - soft);
    ring[i] = soft;
  }
  const loss = 0.9965 ** (220 / hz(note) + 0.4);
  const out = new Float32Array(Math.round(seconds * RATE));
  let previous = 0;
  let peak = 0;
  for (let i = 0, k = 0; i < out.length; i += 1, k = (k + 1) % (size + 1)) {
    const y = ring[k] * (1 - part) + ring[(k + 1) % (size + 1)] * part;
    out[i] = y;
    ring[k] = loss * 0.5 * (y + previous);
    previous = y;
    peak = Math.max(peak, Math.abs(y));
  }
  const release = 0.04 * RATE;
  return out.map((x, i) => (x / peak) * Math.min(1, (out.length - i) / release));
}
const stab = (notes, seconds, cutoff) =>
  [1, -1].map((side) =>
    filter(
      filter(
        sound(seconds, (t) => {
          let v = 0;
          for (const note of notes) for (const detune of [-0.09, 0.05, 0.11]) v += saw(hz(note + detune * -side) * t + note * 0.37);
          return (v / (notes.length * 3)) * Math.min(1, t * 300) * Math.exp(-t * 5.5);
        }),
        'lp', cutoff, 0.9
      ),
      'hp', 220
    )
  );
const bass = (note, seconds) =>
  filter(
    sound(seconds, (t) =>
      Math.tanh(1.5 * (Math.sin(2 * Math.PI * hz(note) * t) + 0.45 * saw(hz(note) * t))) *
      Math.min(1, t * 400) * Math.min(1, (seconds - t) * 60) * Math.exp(-t * 1.4)),
    'lp', 620, 0.8
  );
const bell = (note, seconds) =>
  sound(seconds, (t) => {
    const w = 2 * Math.PI * hz(note) * t;
    return (Math.sin(w + 1.8 * Math.exp(-t * 9) * Math.sin(w * 3.01)) * 0.8 + 0.2 * Math.sin(w * 2)) * Math.exp(-t * 6) * Math.min(1, t * 900);
  });

// Зал: четыре гребёнки и два фазовых звена на канал.
function room(layer, amount) {
  const wet = (x, shift) => {
    const y = new Float32Array(x.length);
    for (const [delay, feedback] of [[1557, 0.74], [1617, 0.73], [1491, 0.75], [1422, 0.76]]) {
      const ring = new Float32Array(delay + shift);
      let soft = 0;
      for (let i = 0, k = 0; i < x.length; i += 1, k = (k + 1) % ring.length) {
        const o = ring[k];
        soft += 0.55 * (o - soft);
        ring[k] = x[i] + soft * feedback;
        y[i] += o * 0.25;
      }
    }
    for (const delay of [225, 556]) {
      const ring = new Float32Array(delay + shift);
      for (let i = 0, k = 0; i < y.length; i += 1, k = (k + 1) % ring.length) {
        const o = ring[k];
        const v = y[i] + o * 0.5;
        ring[k] = v;
        y[i] = o - v * 0.5;
      }
    }
    return y;
  };
  const left = wet(layer.left, 0);
  const right = wet(layer.right, 23);
  for (let i = 0; i < layer.length; i += 1) {
    layer.left[i] += left[i] * amount;
    layer.right[i] += right[i] * amount;
  }
}

// Восемь шагов мелодии на два удара такта: номера нот пентатоники или пауза.
function motifOf(r) {
  return Array.from({ length: 8 }, (_, i) => (r() < (i % 2 ? 0.62 : 0.9) ? Math.floor(r() * 5) : -1));
}

function compose({ style, seed, chords, key }) {
  const r = random(seed);
  const komuz = style === 'komuz';
  const [drums, tone, low] = [new Layer(SECONDS), new Layer(SECONDS), new Layer(SECONDS)];
  const [KICK, CLAP] = [kick(), clap(r)];
  const motif = motifOf(r);

  for (let beat = 0; beat < SECONDS / BEAT; beat += 1) {
    const t = beat * BEAT;
    if (t < DROP) {
      for (let s = 0; s < 4; s += 1) drums.add(t + (s * BEAT) / 4, CLAP, 0.1 + 0.08 * s);
      continue;
    }
    const bar = Math.floor(beat / 4);
    const quarter = beat % 4;
    const chord = chords[bar % 4].map((note) => note + key);

    if (!komuz || quarter % 2 === 0) drums.add(t, KICK, 0.95);
    if (komuz && quarter === 1) drums.add(t + BEAT / 2, KICK, 0.7);
    if (quarter % 2) drums.add(t, CLAP, 0.55);
    drums.add(t + BEAT / 2, hat(r, komuz ? 0.035 : 0.07), 0.3, 0.2);
    for (let s = 0; s < 4; s += 1) drums.add(t + (s * BEAT) / 4, shaker(r), s % 2 ? 0.12 : 0.19, -0.35);

    const root = chords[bar % 4][0] < 50 ? chord[0] : chord[0] - 12;
    if (komuz) {
      low.add(t, bass(root, BEAT * (quarter === 2 ? 0.45 : 0.9)), 0.52);
      if (quarter === 2) low.add(t + BEAT * 0.75, bass(root, BEAT * 0.24), 0.4);
      if (quarter === 0) tone.add(t, stab(chord.map((n) => n + 12), 0.9, 1500), 0.36);
    } else {
      low.add(t + BEAT / 2, bass(root, BEAT * 0.46), 0.5);
      tone.add(t + BEAT / 2, stab(chord.map((n) => n + 12), 0.34, 2600), 0.62);
      if (quarter === 3) tone.add(t + BEAT * 0.75, stab(chord.map((n) => n + 12), 0.2, 2000), 0.4);
    }

    for (let s = 0; s < 2; s += 1) {
      const step = motif[(beat * 2 + s) % 8];
      if (step < 0) continue;
      const note = PENTATONIC[step + (bar % 2 && quarter > 1 ? 1 : 0)] + key;
      const at = t + (s * BEAT) / 2;
      if (!komuz) {
        tone.add(at, bell(note, 0.5), 0.2, 0.3);
        continue;
      }
      tone.add(at, string(r, note - 12, 0.7, 0.62), 0.5, -0.15);
      tone.add(at + 0.012, string(r, note - 24 + (step % 2 ? 7 : 0), 0.7, 0.45), 0.24, 0.25);
      if (s === 1 && quarter % 2) tone.add(at + BEAT / 4, string(r, note - 12, 0.4, 0.7), 0.34, 0.1);
    }
  }
  room(tone, 0.3);

  // Бочка «прижимает» мелодию и бас — от этого бит качает.
  const pcm = Buffer.alloc(drums.length * 8);
  const kickEvery = komuz ? 2 * BEAT : BEAT;
  for (let i = 0; i < drums.length; i += 1) {
    const t = i / RATE;
    const duck = t < DROP ? 1 : 1 - 0.5 * Math.exp((-(t % kickEvery) / BEAT) * 5);
    const master = (d, m, b) => Math.tanh((d * 0.8 + (m + b) * duck) * 0.59);
    pcm.writeFloatLE(master(drums.left[i], tone.left[i], low.left[i]), i * 8);
    pcm.writeFloatLE(master(drums.right[i], tone.right[i], low.right[i]), i * 8 + 4);
  }
  return { pcm, motif };
}

const RAW = ['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0'];
const ffmpeg = (args, input) => {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-y', ...args], { input, maxBuffer: 1 << 26 });
  if (run.status !== 0) throw new Error(String(run.stderr).slice(-600));
  return String(run.stderr);
};

for (const track of TRACKS) {
  const { pcm, motif } = compose(track);
  // Громкость у всех одна: поправка постоянная, без сжатия.
  const measured = Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold/.exec(ffmpeg([...RAW, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], pcm))[1]);
  const file = path.join(OUT, `${track.name}.mp3`);
  ffmpeg([...RAW, '-af', `volume=${LOUDNESS - measured}dB,alimiter=limit=0.9:level=0`, '-c:a', 'libmp3lame', '-b:a', '128k', file], pcm);
  console.log(track.name, `${measured} → ${LOUDNESS} LUFS`, `мелодия ${motif.join(' ')}`);
}
