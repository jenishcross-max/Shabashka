// Группы и виды работ (src/serviceWorks.js) и поиск по ним в услугах, заказах и вакансиях (src/worksRepo.js).
// Владелец, 24 декабря 2026: «очень чётко сделать группировку: шпаклёвка, покраска, штукатурка… чтобы
// каждый мог по ним искать вакансии и искать самих исполнителей».
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const { GROUPS, GROUP_IDS, WORKS, byCode, plain, worksOf, groupOf } = require('../src/serviceWorks');
const { UNITS, CATEGORIES, MAX_PRICES } = require('../src/serviceRules');

const codes = (text) => worksOf(text).map(({ code }) => code);

test('список цел: коды не повторяются, единицы настоящие, в группе не больше, чем строк в прайсе', () => {
  assert.equal(byCode.size, WORKS.length);
  assert.deepEqual(GROUP_IDS.filter((id) => byCode.has(id)), [], 'в адресе ?work= стоит и группа, и работа');
  assert.deepEqual(CATEGORIES, GROUP_IDS);
  assert.equal(GROUP_IDS.at(-1), 'other');
  for (const { code, unit } of WORKS) {
    assert.match(code, /^[a-z]+$/);
    assert.ok(UNITS.includes(unit), code);
  }
  for (const { id, works } of GROUPS) assert.ok(works.length <= MAX_PRICES, id);
});

// Название работы уходит в WhatsApp словами заказчика и в прайс мастера: не узнать его самим нельзя.
test('каждая работа узнаёт своё название, и группа у него та же', () => {
  for (const { code, label, group } of WORKS) {
    assert.ok(codes(label).includes(code), `${label}: ${codes(label)}`);
    assert.equal(groupOf(label), group, label);
  }
});

test('работы узнаём по-русски и по-кыргызски, с ошибками и без ё', () => {
  const cases = [
    ['Нужны 10 парней на шпатлёвку и покраску', ['putty', 'paint']],
    ['Стенаны жана потолокту крастеткенге 2 бала керек', ['paint']],
    ['Штукатурка кылабыз аппарат менен', ['plaster']],
    ['Кафел койгонго бала керек', ['tile']],
    ['Газоблоко адамдар керек', ['masonry']],
    ['Нужны 50 клатчик', ['masonry']],
    ['Крыша жабуу үчүн бригада керек', ['roof']],
    ['Траншей казыш керек', ['digging']],
    ['Жүк ташуу, көчүү', ['truck', 'moving']],
    ['Аяз Ата үйгө келет', ['animators']],
    ['Мойка окон', ['winwash']],
    ['Покраска бампера', ['carbody']],
    ['Тротуарная плитка', ['paving']],
    ['Бишкек, Ош жана Каракол шаарларында', []],
    ['Төрт бала керек', []],
    ['Консультант, знание русского языка', []],
    ['Нужны 2 парня на завтра', []],
  ];
  for (const [text, expected] of cases) assert.deepEqual(codes(text), expected, text);
});

test('группа: где работ больше; поровну — что названо первым; работ нет — общее слово', () => {
  const cases = [
    ['Кафель, гипсокартон, розетки', 'repair'],
    ['Розетки, обои', 'electric'],
    ['Нужен сантехник', 'plumbing'],
    ['Ремонт бытовой техники', 'appliance'],
    ['РЕМОНТ', 'repair'],
    ['Гадаю на картах', 'other'],
    ['', 'other'],
  ];
  for (const [text, expected] of cases) assert.equal(groupOf(text), expected, text);
});

// ---------- База ----------

const db = memoryDb();
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('telegram/notify.js')]: { ADMIN_IDS: new Set(), isAllowed: () => false, notifyAdmins: async () => {} },
});
const adsRepo = requireSrc('adsRepo.js');
const mastersRepo = requireSrc('mastersRepo.js');
const app = express();
for (const name of ['orders', 'vacancies', 'ads', 'masters', 'works']) app.use(`/api/${name}`, requireSrc(`routes/${name}.js`));

let base = '';
let server;
const get = async (path) => {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: await res.json() };
};
const titles = (list) => list.map((one) => one.title).sort();

test.before(async () => {
  for (const table of ['orders', 'vacancies']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS bumped_at TIMESTAMPTZ`);
  }
  const { rows } = await db.query(
    "INSERT INTO users (name, email, phone, city, password_hash) SELECT 'Человек ' || n, 'g' || n || '@demo.test', '+99670020000' || n, 'Бишкек', 'x' FROM generate_series(1, 3) n RETURNING id"
  );
  const [first, second, third] = rows.map((row) => row.id);
  for (const [title, description, status = 'open'] of [
    ['Нужны 3 парня', 'Шпатлёвка, Асанбай'],
    ['Шпаклёвка стен', 'Две комнаты'],
    ['Нужен сантехник', 'Срочно'],
    ['Течёт смеситель', 'Кухня'],
    ['Шпаклёвка', 'Уже нашли', 'closed'],
  ]) {
    await db.query("INSERT INTO orders (user_id, title, description, category, city, status) VALUES ($1, $2, $3, 'Другое', 'Бишкек', $4)", [first, title, description, status]);
  }
  for (const [title, description] of [
    ['Штукатуркага бир бала керек', 'Айлык жакшы'],
    ['Продавец в магазин', 'Продаём обои, кафель и шпаклёвку'],
  ]) {
    await db.query(
      "INSERT INTO vacancies (user_id, title, description, category, employment_type, city) VALUES ($1, $2, $3, 'Другое', 'full', 'Бишкек')",
      [first, title, description]
    );
  }
  const service = async (userId, category, title, works, extra = {}) => {
    const id = await adsRepo.create(
      userId,
      { kind: 'service', category, title, description: 'Штукатурку не делаю', city: 'Бишкек', address: 'Центр', price: 100, price_unit: 'm2', photos: [], prices: works.map((name) => (name === 'Замена розеток' ? { name, price: 250, unit: 'point' } : { name, price: 100, unit: 'm2' })), ...extra },
      'pending'
    );
    if (!extra.waiting) await adsRepo.approve(id, 0);
  };
  await service(second, 'repair', 'Отделка', ['Шпатлёвка', 'Замена розеток']);
  await service(third, 'plumbing', 'Сантехник', ['Смеситель']);
  await service(third, 'plumbing', 'Ждёт проверки', ['Унитаз'], { waiting: true });
  await adsRepo.createImported({ userId: first, kind: 'service', category: 'other', title: 'Кызмат', description: 'Штукатурка кылабыз', price: 370, city: 'Бишкек', whatsappPhone: '+996700200009' });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

test('база понимает те же выражения, что и код', async () => {
  const texts = [...WORKS.map(({ label }) => label), 'Жүк ташуу', 'Төрт бала', 'Мойка окон, окна', 'Знание русского языка', 'Покраска бампера и стен'];
  const { sqlText } = requireSrc('serviceWorks.js');
  const { rows } = await db.query(
    `SELECT p.code, array_agg(t.body ORDER BY t.n) FILTER (WHERE ${sqlText('t.body')} ~ p.re) AS found
       FROM unnest($1::text[], $2::text[]) AS p(code, re) CROSS JOIN unnest($3::text[]) WITH ORDINALITY AS t(body, n) GROUP BY p.code`,
    [WORKS.map(({ code }) => code), WORKS.map(({ source }) => source), texts]
  );
  assert.equal(rows.length, WORKS.length);
  for (const { code, found } of rows) assert.deepEqual(found || [], texts.filter((text) => byCode.get(code).re.test(plain(text))), code);
});

test('заказы: по работе — где бы её ни назвали, по группе — и «нужен сантехник»', async () => {
  assert.deepEqual(titles((await get('/orders?work=putty')).body.orders), ['Нужны 3 парня', 'Шпаклёвка стен']);
  const plumbing = (await get('/orders?work=plumbing')).body;
  assert.deepEqual(titles(plumbing.orders), ['Нужен сантехник', 'Течёт смеситель']);
  assert.equal(plumbing.total, 2);
  assert.equal((await get('/orders?work=ерунда')).body.total, 4, 'незнакомое слово в адресе — как будто фильтра нет');
  assert.equal((await get('/orders?work=putty&q=Асанбай')).body.total, 1);
});

test('вакансии: только по названию — «продавец обоев» обои не клеит', async () => {
  assert.deepEqual(titles((await get('/vacancies?work=plaster')).body.vacancies), ['Штукатуркага бир бала керек']);
  assert.deepEqual((await get('/vacancies?work=putty')).body.vacancies, []);
});

test('услуги: работа из прайса, группа — и по работам, и по рубрике мастера', async () => {
  const list = async (query) => titles((await get(`/ads?kind=service&${query}`)).body.ads);
  assert.deepEqual(await list('category=repair&work=putty'), ['Отделка']);
  assert.deepEqual(await list('category=electric'), ['Отделка'], 'розетки есть — найдут и среди электриков');
  assert.deepEqual(await list('category=plumbing'), ['Сантехник']);
  assert.deepEqual(await list('work=plaster'), ['Кызмат'], 'у объявления из чата читаем текст, у мастера — прайс: «не делаю» — не работа');
  assert.deepEqual(await list('q=шпаклевка'), ['Отделка'], '«шпатлёвка» и «шпаклевка» — одно и то же');
  assert.deepEqual(await list('q=смесител'), ['Сантехник']);
});

test('в списке по работе — цена этой работы, а не первой в прайсе', async () => {
  const [ad] = (await get('/ads?kind=service&work=sockets')).body.ads;
  assert.deepEqual([ad.price, ad.price_unit], [250, 'point']);
  assert.deepEqual(ad.prices.map((row) => row.name), ['Замена розеток', 'Шпатлёвка']);
  assert.equal((await get(`/ads?kind=service&q=${encodeURIComponent('розетки')}`)).body.ads[0].price, 250, 'и по словам в поиске');
  assert.equal((await get('/ads?kind=service&category=repair&q=Отделка')).body.ads[0].price, 100, 'работу не назвали — всё как в прайсе');
});

test('мастера: так же', async () => {
  const names = async (query) => (await get(`/masters?${query}`)).body.masters.map((one) => one.name);
  assert.deepEqual(await names('category=electric'), ['Человек 2']);
  assert.deepEqual(await names('work=putty'), ['Человек 2']);
  assert.deepEqual(await names('work=faucet'), ['Человек 3']);
  assert.deepEqual(await names('q=шпаклевка'), ['Человек 2']);
  assert.ok(mastersRepo);
});

test('сколько где открыто: по работам и по группам, одно объявление в группе — один раз', async () => {
  const orders = (await get('/works/orders')).body.counts;
  assert.equal(orders.putty, 2);
  assert.equal(orders.repair, 2);
  assert.equal(orders.plumbing, 2);
  assert.equal(orders.faucet, 1);
  assert.equal(orders.roof, undefined, 'нулей не шлём');
  const services = (await get('/works/services')).body.counts;
  assert.equal(services.repair, 2);
  assert.equal(services.electric, 1);
  assert.equal(services.plumbing, 1);
  assert.equal(services.toilet, undefined, 'ждёт проверки — на сайте её ещё нет');
  assert.equal(services.other, 1, 'рубрика стоит как стояла');
  assert.equal((await get('/works/vacancies')).body.counts.repair, 1);
  assert.equal((await get('/works/users')).status, 404);
});
