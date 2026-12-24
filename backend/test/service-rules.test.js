// Услуги с прайсом (src/serviceRules.js): что примет форма мастера и когда
// объявление снова уходит на проверку в бот.
const test = require('node:test');
const assert = require('node:assert/strict');

const rules = require('../src/adsRules');
const service = require('../src/serviceRules');

const photo = (userId, n = 0) => `u${userId}/123e4567-e89b-42d3-a456-42661417400${n}.jpg`;
const OK = {
  kind: 'service',
  category: 'repair',
  title: 'Шпаклёвка и покраска стен',
  description: 'Работаю один, инструмент свой',
  prices: [
    { name: 'Шпаклёвка стен', price: '100', unit: 'm2' },
    { name: 'Покраска', price: '1 200', unit: 'day' },
  ],
  city: 'Бишкек',
  address: 'Асанбай',
  whatsapp_phone: '0700 123 456',
  photos: [photo(7)],
};
const errorsOf = (patch, opts) => rules.validateAd({ ...OK, ...patch }, { userId: 7, ...opts }).errors;

test('прайс проходит, цена объявления — первая строка', () => {
  const { errors, result } = rules.validateAd(OK, { userId: 7 });
  assert.deepEqual(errors, []);
  assert.deepEqual(result.prices, [
    { name: 'Шпаклёвка стен', price: 100, unit: 'm2' },
    { name: 'Покраска', price: 1200, unit: 'day' },
  ]);
  assert.equal(result.price, 100);
  assert.equal(result.price_unit, 'm2');
});

test('цена из старого поля у услуги не в счёт: только прайс', () => {
  const { result } = rules.validateAd({ ...OK, price: 5, price_unit: 'hour' }, { userId: 7 });
  assert.equal(result.price, 100);
  assert.equal(result.price_unit, 'm2');
});

test('пустые строки прайса пропускаем, неполные — объясняем', () => {
  const { errors, result } = rules.validateAd({ ...OK, prices: [...OK.prices, { name: ' ', price: '', unit: 'm2' }] }, { userId: 7 });
  assert.deepEqual(errors, []);
  assert.equal(result.prices.length, 2);
  assert.match(errorsOf({ prices: [] })[0], /хотя бы одну/);
  assert.match(errorsOf({ prices: 'сто' })[0], /хотя бы одну/);
  assert.match(errorsOf({ prices: [null, 5] })[0], /хотя бы одну/);
  assert.match(errorsOf({ prices: [{ name: 'Обои', price: '', unit: 'm2' }] })[0], /«Обои»/);
  assert.match(errorsOf({ prices: [{ name: '', price: '100', unit: 'm2' }] })[0], /за какую работу/);
  assert.match(errorsOf({ prices: [{ name: 'Обои', price: '100', unit: 'пачка' }] })[0], /«Обои»/);
  assert.match(errorsOf({ prices: [{ name: 'я'.repeat(81), price: '100', unit: 'm2' }] })[0], /длинн/);
  assert.match(errorsOf({ prices: Array.from({ length: 21 }, () => OK.prices[0]) })[0], /20/);
});

test('мастеру нужны фото работ, район и WhatsApp', () => {
  assert.match(errorsOf({ photos: [] })[0], /фото/);
  // Хранилище не настроено — требовать фото нельзя: подать услугу было бы невозможно.
  assert.deepEqual(errorsOf({ photos: [] }, { needPhotos: false }), []);
  assert.match(errorsOf({ address: '' })[0], /район/);
  assert.match(errorsOf({ whatsapp_phone: '' })[0], /WhatsApp/);
});

test('рубрики у услуг свои, у остальных объявлений — прежние', () => {
  assert.equal(errorsOf({ category: 'housing' }).length, 1);
  assert.deepEqual(errorsOf({ category: 'cargo' }), []);
  const sell = { ...OK, kind: 'sell', category: 'repair', price: 100 };
  assert.equal(rules.validateAd(sell, { userId: 7 }).errors.length, 1);
  const { result } = rules.validateAd({ ...sell, category: 'tech' }, { userId: 7 });
  assert.deepEqual(result.prices, []);
  // «за метр» — только у услуг: квартиру так не сдают.
  assert.equal(rules.validateAd({ ...sell, category: 'tech', price_unit: 'm2' }, { userId: 7 }).errors.length, 1);
});

test('запреты общие: «работа за границей» в строке прайса не проходит', () => {
  assert.match(errorsOf({ prices: [{ name: 'Работа в Корее, вахта', price: '100', unit: 'day' }] })[0], /Кыргызстан/);
});

test('на проверку снова — только если изменились слова, фото или номер', () => {
  const { result } = rules.validateAd(OK, { userId: 7 });
  const before = { ...result, status: 'open' };
  const after = (patch) => ({ ...result, ...patch });
  assert.equal(service.needsReview(before, after({})), false);
  assert.equal(service.needsReview(before, after({ city: 'Ош', address: 'Центр' })), false);
  assert.equal(service.needsReview(before, after({ prices: [{ name: 'Шпаклёвка стен', price: 150, unit: 'm2' }] })), false);
  assert.equal(service.needsReview(before, after({ title: 'Другое' })), true);
  assert.equal(service.needsReview(before, after({ description: 'Другое' })), true);
  assert.equal(service.needsReview(before, after({ whatsapp_phone: '+996555000111' })), true);
  assert.equal(service.needsReview(before, after({ photos: [photo(7, 1)] })), true);
  assert.equal(service.needsReview(before, after({ prices: [{ name: 'Пишите @nik', price: 150, unit: 'm2' }] })), true);
  // Ждёт или отклонена — любая правка идёт владельцу заново.
  for (const status of ['pending', 'rejected']) assert.equal(service.needsReview({ ...before, status }, after({})), true);
});

test('ждущую и отклонённую видят только автор и админ', () => {
  const ad = (status) => ({ user_id: 7, status });
  for (const status of ['open', 'closed']) assert.equal(rules.visibleTo(ad(status), null), true);
  for (const status of ['pending', 'rejected', 'removed']) {
    assert.equal(rules.visibleTo(ad(status), null), false);
    assert.equal(rules.visibleTo(ad(status), { id: 8, role: 'customer' }), false);
    assert.equal(rules.visibleTo(ad(status), { id: 7, role: 'customer' }), true);
  }
  assert.equal(rules.visibleTo(ad('pending'), { id: 8, role: 'admin' }), true);
  assert.equal(rules.visibleTo(ad('removed'), { id: 8, role: 'admin' }), false);
});
