// Пометка повтора (аудит 10.12, п.8): тот же работодатель снова ищет людей.
// 27% постов бота в группе были повтором той же карточки и выглядели дублями.
const test = require('node:test');
const assert = require('node:assert/strict');

const { repeatLine, shortDate } = require('../src/telegram/format');

test('повтор подписан датой первой публикации по Бишкеку', () => {
  // 5 дек. 20:00 UTC — это уже 6 декабря в Бишкеке.
  assert.equal(shortDate('2026-12-05T20:00:00Z'), '6 дек.');
  assert.equal(repeatLine('2026-12-05T20:00:00Z'), '🔁 Снова ищут · впервые 6 дек.');
});

test('без даты — просто «Снова ищут»', () => {
  assert.equal(repeatLine(null), '🔁 Снова ищут');
});
