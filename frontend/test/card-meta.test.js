// Строка «где и когда» на карточке (src/cardMeta.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { whereLine } from '../src/cardMeta.js';

test('город, дата и пометка «из чатов» — одной строкой', () => {
  assert.equal(whereLine({ city: 'Бишкек', date: 'сегодня', imported: true }), 'Бишкек, сегодня, из чатов');
  assert.equal(whereLine({ city: 'Ош', date: '3 дня назад' }), 'Ош, 3 дня назад');
});

test('без города — с заглавной буквы и без лишней запятой', () => {
  assert.equal(whereLine({ city: '', date: 'вчера', imported: true }), 'Вчера, из чатов');
  assert.equal(whereLine({ city: null, date: '01.12.2026' }), '01.12.2026');
});
