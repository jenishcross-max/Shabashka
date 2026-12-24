// Услуги с прайсом (src/services.js): подсчёт «40 м² × 100 сом», текст в WhatsApp и подписи.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { AD_ART } from '../src/professions.js';
import { CATEGORY_LABELS, STATUS_LABELS, priceLabel } from '../src/ads.js';
import { GROUPS, findWork, groupHint, workOptions } from '../src/serviceWorks.js';
import { MAX_PRICES, SERVICE_CATEGORIES, TRADES, UNITS, estimate, initial, needText, ratingLine, parseQty, restNote, serviceMessage, servicePay } from '../src/services.js';

const require = createRequire(import.meta.url);
const server = require('../../backend/src/serviceRules.js');
const { STATUSES } = require('../../backend/src/adsRules.js');

const nbsp = (text) => text.replace(/[\u00a0\u202f]/g, ' ');
const AD = {
  kind: 'service',
  title: 'Шпаклёвка и покраска',
  price: 100,
  price_unit: 'm2',
  prices: [
    { name: 'Шпаклёвка стен', price: 100, unit: 'm2' },
    { name: 'Розетка', price: 250, unit: 'point' },
    { name: 'Выезд и замер', price: 500, unit: 'total' },
  ],
};

test('рубрики, единицы и статусы — те же, что на сервере, и у каждой рубрики есть рисунок', () => {
  assert.deepEqual(SERVICE_CATEGORIES.map(([id]) => id), server.CATEGORIES);
  assert.deepEqual(UNITS.map(([id]) => id), server.UNITS);
  for (const [id] of SERVICE_CATEGORIES) {
    assert.ok(AD_ART[id], id);
    assert.ok(CATEGORY_LABELS[id], id);
  }
  for (const status of STATUSES) assert.ok(STATUS_LABELS[status], status);
});

// Подписи видит и мастер в боте, и заказчик на сайте: «Ремонт и отделка» не должно быть там «Стройкой».
test('подписи рубрик и единиц в боте — те же, что на сайте', () => {
  assert.deepEqual(Object.fromEntries(SERVICE_CATEGORIES), server.CATEGORY_LABELS);
  assert.deepEqual(Object.fromEntries(UNITS), server.UNIT_LABELS);
  assert.equal(MAX_PRICES, server.MAX_PRICES);
});

// Владелец, 24 декабря 2026: «очень чётко сделать группировку: шпаклёвка, покраска, штукатурка».
test('группы и работы — те же, что у бота, и рубрики — это группы', () => {
  const { GROUPS: ours } = require('../../backend/src/serviceWorks.js');
  assert.deepEqual(GROUPS, ours.map(({ id, label, works }) => [id, label, works.map(({ code, label: name, unit }) => [code, name, unit])]));
  assert.deepEqual(SERVICE_CATEGORIES, GROUPS.map(([id, label]) => [id, label]));
});

test('в адресе — группа или работа, чужое слово ничего не выбирает', () => {
  assert.deepEqual(findWork('putty'), { group: 'repair', work: 'putty', label: 'Шпаклёвка' });
  assert.deepEqual(findWork('repair'), { group: 'repair', work: '', label: 'Ремонт и отделка' });
  for (const value of ['', 'constructor', null]) assert.deepEqual(findWork(value), { group: '', work: '', label: '' });
});

test('в фильтре — только работы, где что-то есть; выбранная остаётся', () => {
  const list = workOptions({ repair: 3, putty: 2, build: 5, welding: 1 }, 'roof');
  assert.deepEqual(list.map(({ id, count }) => [id, count]), [['build', 5], ['repair', 3]]);
  assert.deepEqual(list[0].works.map(({ code, count }) => [code, count]), [['roof', 0], ['welding', 1]]);
  assert.deepEqual(workOptions(null), []);
});

test('приглашаем тех же мастеров, что и бот', () => {
  const { TRADES: invited, SLUG } = require('../../backend/src/telegram/serviceInvite.js');
  assert.deepEqual([...TRADES].sort(), [...invited].sort());
  assert.equal(SLUG, 'usluga');
});

test('под группой — что в неё входит', () => {
  assert.equal(groupHint(GROUPS[0][2]), 'Шпаклёвка, штукатурка, покраска и побелка');
  assert.equal(groupHint([]), '');
});

test('количество набирают как удобно, мусор — не количество', () => {
  assert.equal(parseQty('40'), 40);
  assert.equal(parseQty('12,5'), 12.5);
  assert.equal(parseQty(' 1 200 '), 1200);
  for (const bad of ['', '0', '-3', 'сорок', '1e9', '99999999']) assert.equal(parseQty(bad), 0, bad);
});

test('сумма — по каждой строке и вместе', () => {
  const { rows, total } = estimate(AD.prices, ['40', '', '1']);
  assert.equal(total, 4500);
  assert.deepEqual(rows.map((r) => [r.name, r.qty, r.sum]), [['Шпаклёвка стен', 40, 4000], ['Выезд и замер', 1, 500]]);
  assert.equal(estimate(AD.prices, ['12,5']).total, 1250);
  assert.deepEqual(estimate(AD.prices, []), { rows: [], total: 0 });
});

test('в WhatsApp уходит, что нужно и сколько вышло', () => {
  const text = nbsp(serviceMessage(AD, estimate(AD.prices, ['40', '', '1'])));
  assert.match(text, /«Шпаклёвка и покраска»/);
  assert.match(text, /Шпаклёвка стен, 40 м²/);
  assert.match(text, /Выезд и замер/);
  assert.match(text, /4 500 сом/);
  // Ничего не посчитали — просто здороваемся, без «0 сом».
  assert.doesNotMatch(serviceMessage(AD, { rows: [], total: 0 }), /сом/);
});

test('подпись количества: за всё — без числа', () => {
  assert.equal(needText({ name: 'Розетка', qty: 5, unit: 'point' }), 'Розетка, 5 точек');
  assert.equal(needText({ name: 'Розетка', qty: 1, unit: 'point' }), 'Розетка, 1 точка');
  assert.equal(needText({ name: 'Стяжка', qty: 12.5, unit: 'm2' }), 'Стяжка, 12,5 м²');
  assert.equal(needText({ name: 'Замер', qty: 1, unit: 'total' }), 'Замер');
});

test('строка списка: точная цена с прайсом, «от» — без него, договорная — если цены нет', () => {
  assert.deepEqual(servicePay(AD), { edge: '', sum: '100', unit: 'сом за м²' });
  assert.deepEqual(servicePay({ ...AD, prices: [] }), { edge: 'от', sum: '100', unit: 'сом за м²' });
  assert.deepEqual(servicePay({ ...AD, prices: [], price_unit: 'total' }), { edge: 'от', sum: '100', unit: 'сом' });
  assert.deepEqual(servicePay({ ...AD, prices: [], price: null }), { edge: '', sum: '', unit: 'договорная' });
  assert.equal(restNote(AD), 'Шпаклёвка стен и ещё 2 работы');
  assert.equal(restNote({ ...AD, prices: AD.prices.slice(0, 1) }), 'Шпаклёвка стен');
  assert.equal(restNote({ ...AD, prices: [] }), '');
});

test('цена словами: услуга с прайсом — без «от», из чата — с «от»', () => {
  assert.equal(nbsp(priceLabel(AD)), '100 сом за м²');
  assert.equal(nbsp(priceLabel({ ...AD, prices: [] })), 'от 100 сом за м²');
  assert.equal(nbsp(priceLabel({ kind: 'rent_out', price: 2500, price_unit: 'day' })), '2 500 сом за сутки');
});

test('оценка мастера: с запятой и числом отзывов, без отзывов — честно', () => {
  assert.equal(ratingLine({ rating: 4.8, reviews: 12 }), '4,8 · 12 отзывов');
  assert.equal(ratingLine({ rating: 5, reviews: 1 }), '5,0 · 1 отзыв');
  assert.equal(ratingLine({ rating: null, reviews: 0 }), 'Отзывов пока нет');
  assert.equal(initial(' нурлан '), 'Н');
  assert.equal(initial(''), '?');
});
