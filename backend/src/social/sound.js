// Дорожка звуков ролика: удар, когда встаёт сумма, щелчок на каждой строке, вжух на склейке.
// Метки ставит тот же код, что рисует кадр (poster.js), поэтому звук не разъезжается с картинкой.
//
// Записи — библиотека HyperFrames, Pixabay Content License (assets/sfx/CREDITS.md). Самодельные
// эффекты владелец 31 октября 2026 назвал «странными», поэтому тут только настоящие.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'assets', 'sfx');
const RATE = 44100;
const HEADER = 44;

// Где у записи пик: вжух нарастает, и на склейку должен попасть он, а не начало файла.
const LEAD = { whoosh: 0.161 };

const loaded = {};
function load(name) {
  if (!loaded[name]) {
    const file = fs.readFileSync(path.join(DIR, `${name}.wav`));
    loaded[name] = new Float32Array((file.length - HEADER) / 2).map((_, i) => file.readInt16LE(HEADER + i * 2) / 32768);
  }
  return loaded[name];
}

function header(bytes) {
  const h = Buffer.alloc(HEADER);
  h.write('RIFF', 0);
  h.writeUInt32LE(HEADER - 8 + bytes, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // моно
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(bytes, 40);
  return h;
}

// cues — [[имя записи, секунда, громкость], …]. Отдаёт готовый WAV.
function effects(cues, seconds) {
  const mix = new Float32Array(Math.round(seconds * RATE));
  for (const [name, at, gain] of cues) {
    const sample = load(name);
    const start = Math.round((at - (LEAD[name] || 0)) * RATE);
    for (let i = Math.max(0, -start); i < sample.length && start + i < mix.length; i += 1) mix[start + i] += sample[i] * gain;
  }
  const wav = Buffer.alloc(HEADER + mix.length * 2);
  header(mix.length * 2).copy(wav);
  // tanh, а не обрезка: два звука в одной точке не хрипят.
  for (let i = 0; i < mix.length; i += 1) wav.writeInt16LE(Math.round(Math.tanh(mix[i]) * 32767), HEADER + i * 2);
  return wav;
}

module.exports = { effects };
