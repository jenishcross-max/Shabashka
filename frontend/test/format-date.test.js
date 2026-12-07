// «Когда опубликовано» на карточках (src/formatDate.js). До 6 декабря 2026 писали
// «5 дня назад» — ревью, docs/research/2026-12-03-audit.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeDate } from '../src/formatDate.js';

const ago = (days) => relativeDate(new Date(Date.now() - days * 86400000 - 60000).toISOString());

test('дни склоняются: 2 дня, 5 дней', () => {
  assert.equal(ago(0), 'сегодня');
  assert.equal(ago(1), 'вчера');
  assert.deepEqual([2, 3, 4, 5, 6].map(ago), ['2 дня назад', '3 дня назад', '4 дня назад', '5 дней назад', '6 дней назад']);
  assert.match(ago(7), /^\d{2}\.\d{2}\.\d{4}$/, 'старше недели — датой');
});
