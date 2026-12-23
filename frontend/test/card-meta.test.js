// Строка под заголовком в списках (src/cardMeta.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { termsOf, whereLine } from '../src/cardMeta.js';

test('город, условия и дата — одной строкой', () => {
  assert.equal(whereLine({ city: 'Бишкек', terms: 'без опыта', date: 'сегодня' }), 'Бишкек, без опыта, сегодня');
  assert.equal(whereLine({ city: 'Ош', date: '3 дня назад' }), 'Ош, 3 дня назад');
});

test('без города — с заглавной буквы и без лишней запятой', () => {
  assert.equal(whereLine({ city: '', date: 'вчера' }), 'Вчера');
  assert.equal(whereLine({ city: null, date: '01.12.2026' }), '01.12.2026');
});

// Полная занятость — у большинства, и места в строке на телефоне мало: говорим о том, что отличает.
test('условия — только то, что отличает вакансию', () => {
  assert.equal(termsOf({ employment_type: 'full_time', experience: 'no_experience' }), 'без опыта');
  assert.equal(termsOf({ employment_type: 'shift', experience: 'no_experience' }), 'сменный график, без опыта');
  assert.equal(termsOf({ employment_type: 'full_time', experience: '1-3' }), 'опыт от года');
  assert.equal(termsOf({ employment_type: 'part_time', experience: '3-6' }), 'частичная занятость, опыт от 3\u00a0лет');
  assert.equal(termsOf({ employment_type: 'gig', experience: '6+' }), 'подработка, опыт от 6\u00a0лет');
  assert.equal(termsOf({}), '');
});
