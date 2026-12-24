// Подбор мастера по словам заказчика (src/serviceMatch.js): «поклеить обои» находит «Поклейка обоев».
const test = require('node:test');
const assert = require('node:assert/strict');

const { read, rank } = require('../src/serviceMatch');

const ad = (id, title, works, extra = {}) => ({
  id,
  title,
  category: 'repair',
  description: '',
  city: 'Бишкек',
  approved_at: 'x',
  prices: works.map((name) => ({ name, price: 100, unit: 'm2' })),
  ...extra,
});

test('из слов заказчика — рубрика и город', () => {
  assert.deepEqual(read('Нужен сантехник, течёт смеситель'), { category: 'plumbing', city: null });
  assert.deepEqual(read('Поклеить обои в Оше, 18 м²'), { category: 'repair', city: 'Ош' });
  assert.deepEqual(read('Бишкекте шпаклевка'), { category: 'repair', city: 'Бишкек' });
  assert.deepEqual(read('ошол жумуш керек'), { category: null, city: null }, '«ошол» — не город Ош');
});

test('сначала те, у кого эта работа в прайсе, потом остальные в рубрике', () => {
  const ads = [ad(1, 'Плитка', ['Плитка на стену']), ad(2, 'Отделка', ['Шпаклёвка', 'Поклейка обоев']), ad(3, 'Стяжка', ['Стяжка'])];
  const found = rank(ads, { text: 'поклеить обои в квартире', category: 'repair' });
  assert.equal(found.ads[0].id, 2);
  assert.equal(found.ads[0].work.name, 'Поклейка обоев', 'в списке — цена именно этой работы');
  assert.equal(found.ads.length, 3);
  assert.deepEqual(found.ads.map((a) => a.fits), [true, false, false]);
});

test('одна работа разными словами: «шпатлёвка» — это «Шпаклёвка», «кафель» — «Укладка плитки»', () => {
  const ads = [ad(1, 'Отделка', ['Шпатлёвка стен', 'Обои']), ad(2, 'Мастер', ['Укладка плитки']), ad(3, 'Обои', ['Обои'])];
  const fits = (text) => rank(ads, { text, category: 'repair' }).ads.filter((a) => a.fits).map((a) => [a.id, a.work.name]);
  assert.deepEqual(fits('шпаклёвка, 40 м²'), [[1, 'Шпатлёвка стен']]);
  assert.deepEqual(fits('положить кафель в ванной'), [[2, 'Укладка плитки']]);
});

test('мастер другой группы, но работа у него в прайсе есть, — подходит', () => {
  const ads = [ad(1, 'Отделка', ['Обои', 'Замена розеток']), ad(2, 'Электрик', ['Проводка'], { category: 'electric' })];
  assert.deepEqual(rank(ads, { text: 'поменять 3 розетки', category: 'electric' }).ads.map((a) => [a.id, a.fits]), [[1, true], [2, false]]);
});

test('е и ё, падежи и общие слова поиску не мешают', () => {
  const ads = [ad(1, 'Уборка квартир', ['Уборка квартиры'], { category: 'cleaning' }), ad(2, 'Мастер', ['Шпаклёвка стен'])];
  assert.deepEqual(rank(ads, { text: 'нужен мастер, шпаклевку в квартире сделать' }).ads.map((a) => a.id), [2]);
});

test('в рубрике никого — ищем по словам везде; совсем никого — пусто', () => {
  const ads = [ad(1, 'Мастер на час', ['Повесить люстру'], { category: 'other' })];
  assert.deepEqual(rank(ads, { text: 'люстру повесить', category: 'electric' }).ads.map((a) => a.id), [1]);
  assert.deepEqual(rank(ads, { text: 'выгул собак', category: null }).ads, []);
});

test('город назвали — чужие города не показываем', () => {
  const ads = [ad(1, 'Обои', ['Обои']), ad(2, 'Обои', ['Обои'], { city: 'город Ош' })];
  assert.deepEqual(rank(ads, { text: 'обои', category: 'repair', city: 'Ош' }).ads.map((a) => a.id), [2]);
});

test('при равных проверенный мастер выше объявления из чата, а с отзывами — выше нового', () => {
  const ads = [ad(1, 'Обои', ['Обои'], { is_imported: true, approved_at: null }), ad(2, 'Обои', ['Обои']), ad(3, 'Обои', ['Обои'], { master: { rating: 4.8, reviews: 3 } })];
  assert.deepEqual(rank(ads, { text: 'обои', category: 'repair' }).ads.map((a) => a.id), [3, 2, 1]);
});

test('выбрали рубрику кнопкой, без слов — все из неё', () => {
  const ads = [ad(1, 'Обои', ['Обои']), ad(2, 'Кран', ['Кран'], { category: 'plumbing' })];
  const found = rank(ads, { text: '', category: 'repair' });
  assert.deepEqual(found.ads.map((a) => [a.id, a.fits]), [[1, true]]);
});
