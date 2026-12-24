// Звук ролика: музыка своя, по очереди струна и клубный бит (решение владельца 24.12.2026), а
// удары, вжухи и щелчки стоят по меткам кадра (src/social/sound.js, src/social/music.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const music = require('../src/social/music');
const sound = require('../src/social/sound');

test('мелодии идут по очереди: струна, клубный бит, снова струна', () => {
  const styles = Array.from({ length: 8 }, () => music.pick().style);
  styles.slice(1).forEach((style, i) => assert.notEqual(style, styles[i], styles.join(' ')));
  assert.deepEqual([...new Set(styles)].sort(), ['klub', 'komuz']);
});

test('у своей музыки автора в подписи нет, файл на месте', () => {
  for (let i = 0; i < 12; i += 1) {
    const track = music.pick();
    assert.equal(track.credit, null);
    assert.ok(fs.existsSync(track.file));
  }
});

const RATE = 44100;
const sample = (wav, t) => {
  let peak = 0;
  const from = 44 + Math.round(t * RATE) * 2;
  for (let i = from; i < from + 0.03 * RATE * 2; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  return peak;
};

test('дорожка звуков — WAV длиной с ролик, звук стоит на своей секунде', () => {
  const wav = sound.effects([['hit', 1, 1], ['pop', 2, 1]], 3);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.length, 44 + 3 * RATE * 2);
  assert.ok(sample(wav, 0.5) < 50, 'до удара тихо');
  assert.ok(sample(wav, 1) > 5000, 'удар на первой секунде');
  assert.ok(sample(wav, 2) > 5000, 'щелчок на второй');
});

test('вжух начинается раньше склейки: его пик попадает ровно в неё', () => {
  const wav = sound.effects([['whoosh', 1, 1]], 2);
  assert.ok(sample(wav, 0.97) > sample(wav, 0.86));
});

test('громкие звуки в одной точке не хрипят: волна не выходит за край', () => {
  const wav = sound.effects(Array.from({ length: 6 }, () => ['hit', 0.5, 1]), 2);
  let peak = 0;
  for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  assert.ok(peak <= 32767 && peak > 20000);
});
