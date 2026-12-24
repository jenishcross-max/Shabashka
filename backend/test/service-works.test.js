// Услуга одним сообщением (src/serviceText.js, parseWorks): мастер пишет боту работы с ценами как в чат,
// а программа раскладывает их по строкам прайса.
const test = require('node:test');
const assert = require('node:assert/strict');

const { parseWorks, titleOf } = require('../src/serviceText');

const rows = (text) => parseWorks(text).prices.map((r) => [r.name, r.price, r.unit]);

test('работы с ценами — в прайс, остальное — в описание', () => {
  const found = parseWorks('Шпаклёвка стен — 100 сом за м²\nпокраска 80 сом кв метр\nРаботаю 7 лет, инструмент свой');
  assert.deepEqual(found.prices, [
    { name: 'Шпаклёвка стен', price: 100, unit: 'm2' },
    { name: 'Покраска', price: 80, unit: 'm2' },
  ]);
  assert.equal(found.about, 'Работаю 7 лет, инструмент свой');
  assert.deepEqual(found.ranges, []);
});

test('цену пишут по-разному', () => {
  assert.deepEqual(rows('Розетка: 250 за точку'), [['Розетка', 250, 'point']]);
  assert.deepEqual(rows('Переезд по городу 1 200 сом за рейс'), [['Переезд по городу', 1200, 'trip']]);
  assert.deepEqual(rows('100 сом за м2 шпаклевка'), [['Шпаклевка', 100, 'm2']]);
  assert.deepEqual(rows('Грузчик саатына 400 сом'), [['Грузчик', 400, 'hour']]);
  assert.deepEqual(rows('Кафель коебуз 700с квадрат'), [['Кафель коебуз', 700, 'm2']]);
  assert.deepEqual(rows('Замена смесителя - 800'), [['Замена смесителя', 800, 'total']]);
  assert.deepEqual(rows('Маникюр от 600 сом'), [['Маникюр', 600, 'total']]);
  assert.deepEqual(rows('• Стяжка 150 сом/м²; Обои 120 сом/м²'), [['Стяжка', 150, 'm2'], ['Обои', 120, 'm2']]);
});

test('число без цены — не цена: стаж, размеры, время и номер телефона', () => {
  for (const text of ['Работаю 10 лет', 'Кузов 3 метра', 'Работаем 24/7', '0700 123 456', 'WhatsApp: 0700 123 456', 'Сантехник', '500 сом']) {
    assert.deepEqual(rows(text), [], text);
  }
});

test('номер в описании не остаётся: заказчики пишут по кнопке', () => {
  const { about } = parseWorks('Плитка 700 сом за м²\nОпыт 5 лет. Звоните 0700 123 456');
  assert.doesNotMatch(about, /0700/);
  assert.match(about, /Опыт 5 лет/);
});

test('«от и до» — не цена: просим назвать одну', () => {
  const found = parseWorks('Плитка 800-1000 сом за м²\nОбои 120 сом за м²');
  assert.deepEqual(found.ranges, ['Плитка 800-1000 сом за м²']);
  assert.equal(found.prices.length, 1);
});

test('заголовок — из первых работ и не длиннее положенного', () => {
  assert.equal(titleOf([{ name: 'Шпаклёвка стен' }, { name: 'Покраска' }]), 'Шпаклёвка стен, покраска');
  assert.equal(titleOf([{ name: 'SMM' }, { name: 'SMM' }]), 'SMM');
  assert.equal(titleOf(['Стяжка', 'Плитка', 'Обои', 'Ламинат'].map((name) => ({ name }))), 'Стяжка, плитка, обои');
  assert.ok(titleOf([{ name: 'а'.repeat(80) }, { name: 'б'.repeat(80) }]).length <= 100);
});
