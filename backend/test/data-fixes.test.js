// Правки данных при старте (src/dataFixes.js) — ревью 3 декабря 2026:
// - июльские примеры (is_example) закрываем: на них держались страница «Онлайн и
//   на дому», посадочные городов и поддельная разметка вакансий для Google;
// - вакансия с сайта — не «из чата»: каждый старт её помечал, и через 21 день
//   бот закрывал вакансию живого работодателя;
// - номера с сайта без +996 («0500 98 26 35») — кнопка WhatsApp с ними не открывалась.
// - номера карточек из чата сверяются с самим постом (21 декабря 2026).
// PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');

const { memoryDb } = require('./helpers/pglite');
const dataFixes = require('../src/dataFixes');

const db = memoryDb();
let admin;
let boss;

test.before(async () => {
  // Эти колонки добавляет не schema.sql, а db/index.js при старте.
  for (const table of ['orders', 'vacancies']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
  }
  const user = async (email, phone, role) =>
    (
      await db.query(
        `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
         VALUES ('Человек', $1, $2, 'x', true, $3) RETURNING id`,
        [email, phone, role]
      )
    ).rows[0].id;
  admin = await user('admin@test.kg', '+996700000001', 'admin');
  boss = await user('boss@test.kg', '+996700000002', 'customer');
});

const vacancy = async ({ owner = boss, phone = null, example = false, imported = false } = {}) =>
  (
    await db.query(
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, whatsapp_phone, is_example, is_imported)
       VALUES ($1, 'Повар', 'Описание', 'Общепит', 'full_time', 'Бишкек', $2, $3, $4) RETURNING id`,
      [owner, phone, example, imported]
    )
  ).rows[0].id;

const order = async ({ phone = null, example = false } = {}) =>
  (
    await db.query(
      `INSERT INTO orders (user_id, title, description, category, city, whatsapp_phone, is_example)
       VALUES ($1, 'Собрать шкаф', 'Описание', 'Ремонт', 'Бишкек', $2, $3) RETURNING id`,
      [boss, phone, example]
    )
  ).rows[0].id;

const imported = (vacancyId, source) =>
  db.query(`INSERT INTO imported_listings (source, status, vacancy_id) VALUES ($1, 'published', $2)`, [source, vacancyId]);

const get = async (table, id) => (await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0];
const run = () => dataFixes.run(db.query);

test('примеры закрываются, настоящие объявления остаются', async (t) => {
  t.mock.method(console, 'log', () => {});
  const fakeVacancy = await vacancy({ example: true });
  const fakeOrder = await order({ example: true });
  const real = await vacancy();
  await run();
  assert.equal((await get('vacancies', fakeVacancy)).status, 'closed');
  assert.equal((await get('orders', fakeOrder)).status, 'closed');
  assert.equal((await get('vacancies', real)).status, 'open');
});

test('вакансия с сайта не «из чата», у помеченной раньше пометка снимается', async (t) => {
  t.mock.method(console, 'log', () => {});
  const site = await vacancy({ imported: true });
  await imported(site, 'site');
  const fresh = await vacancy();
  await imported(fresh, 'site');
  const chat = await vacancy({ owner: admin });
  await imported(chat, 'group');
  // К карточке из чата прицепилась строка сайта (см. closeRepeats в staleListings.js).
  const merged = await vacancy({ owner: admin, imported: true });
  await imported(merged, 'group');
  await imported(merged, 'site');
  await run();
  assert.equal((await get('vacancies', site)).is_imported, false);
  assert.equal((await get('vacancies', fresh)).is_imported, false);
  assert.equal((await get('vacancies', chat)).is_imported, true, 'старые объявления из чатов помечаем, как раньше');
  assert.equal((await get('vacancies', merged)).is_imported, true, 'владелец — бот, значит, из чата');
});

test('номер без +996 приводится к нему, чужой и непонятный не трогаем', async (t) => {
  t.mock.method(console, 'log', () => {});
  const ids = {};
  for (const phone of ['0500 98-26-35', '996704112233', '704112233', '+996 555 11 22 33', '+77051234567', '12345', '']) {
    ids[phone] = [await vacancy({ phone }), await order({ phone })];
  }
  await run();
  const expected = {
    '0500 98-26-35': '+996500982635',
    996704112233: '+996704112233',
    704112233: '+996704112233',
    '+996 555 11 22 33': '+996555112233',
    '+77051234567': '+77051234567',
    12345: '12345',
    '': '',
  };
  for (const [phone, [v, o]] of Object.entries(ids)) {
    assert.equal((await get('vacancies', v)).whatsapp_phone, expected[phone], `вакансия ${phone}`);
    assert.equal((await get('orders', o)).whatsapp_phone, expected[phone], `заказ ${phone}`);
  }
});

// 20 декабря 2026: «бала» — парень, а на сайте стояло «ребенка» и «мальчик»; двое соискателей
// вышли заказом и вакансией. Правим ровно эти карточки и только пока заголовок прежний.
test('неверные заголовки из чата правятся, «Ищу работу» закрывается — только по списку', async (t) => {
  t.mock.method(console, 'log', () => {});
  const put = (table, id, title, description = 'Срочно нужен мальчик, рядом', fromChat = true) =>
    db.query(
      table === 'vacancies'
        ? `INSERT INTO vacancies (id, user_id, title, description, category, employment_type, city, is_imported)
           VALUES ($1, $2, $3, $4, 'Другое', 'gig', 'Бишкек', $5)`
        : `INSERT INTO orders (id, user_id, title, description, category, city, is_imported)
           VALUES ($1, $2, $3, $4, 'Другое', 'Бишкек', $5)`,
      [id, admin, title, description, fromChat]
    );
  await put('vacancies', 9528, 'Нужны 1-2 ребенка для приготовления еды');
  await put('vacancies', 9524, 'Автомойка: нужен мойщик');
  await put('vacancies', 9527, 'Подработка', 'Мага жумуж керек');
  await put('orders', 1563, 'Срочно нужен мальчик (старый толчок)');
  // Серия «продавец бытовой техники» (владелец: «да, убери их»). Платную рекламу не трогаем.
  await put('vacancies', 9526, 'Продавец-консультант', 'Турмуш-тиричилик техникаларын сатуу');
  await put('vacancies', 9563, 'Продавец-консультант (бытовая техника)', 'Реклама, за неё заплачено');
  await db.query("INSERT INTO imported_listings (source, raw_text, status, vacancy_id, is_ad) VALUES ('group', 'текст', 'published', 9563, true)");
  await put('vacancies', 9234, 'Продавец бытовой техники', 'Опыт работы. График с 9-00/17-00');
  await put('orders', 1567, 'Срочно нужен сантехник', 'Ассаламу алейкум, срочно жумуш керек');
  // Поданные людьми на сайте (владелец: «убери «Ищу работу» из заказов»).
  await put('orders', 1446, 'Ищу работу', 'На долгий срок', false);
  await put('orders', 1433, 'Нужна швея', 'Автор переписал в настоящий заказ', false);
  await put('orders', 7001, 'Ищу работу', 'Не из списка — решает форма, а не правка при старте', false);
  await run();
  assert.equal((await get('vacancies', 9528)).title, 'Нужны 1–2 парня разгрузить товар');
  assert.equal((await get('vacancies', 9524)).title, 'Автомойка: нужен мойщик', 'заголовок уже другой — не наше дело');
  assert.equal((await get('orders', 1563)).title, 'Срочно нужен парень (старый толчок)');
  assert.equal((await get('orders', 1563)).description, 'Срочно нужен парень, рядом');
  assert.equal((await get('vacancies', 9527)).status, 'closed');
  assert.equal((await get('vacancies', 9526)).status, 'closed');
  assert.equal((await get('vacancies', 9563)).status, 'open', 'оплаченная реклама остаётся');
  assert.equal((await get('vacancies', 9234)).status, 'open', 'обычный магазин остаётся');
  assert.equal((await get('orders', 1567)).status, 'closed');
  assert.equal((await get('orders', 1446)).status, 'closed');
  assert.equal((await get('orders', 1433)).status, 'open');
  assert.equal((await get('orders', 7001)).status, 'open');
});

// 21 декабря 2026: «люди часто пишут, что номера неправильные». Номера придуманные.
test('номер карточки из чата сверяется с постом: чужой правим, невозможный закрываем', async (t) => {
  t.mock.method(console, 'log', () => {});
  const card = async (phone, raw, { parsed = phone, ad = false, title = 'Повар', at = '2026-12-18' } = {}) => {
    const id = await vacancy({ owner: admin, phone, imported: true });
    await db.query('UPDATE vacancies SET created_at = $2 WHERE id = $1', [id, at]);
    await db.query(
      `INSERT INTO imported_listings (source, raw_text, parsed, status, vacancy_id, is_ad) VALUES ('channel', $1, $2, 'published', $3, $4)`,
      [raw, { title, phone: parsed }, id, ad]
    );
    return id;
  };
  const two = 'Повар керек, байланыш номер 0507 123 456, ватсап номер 0990 654 321';
  const typo = await card('+996700123457', 'Нужен повар 0700 123 456');
  const call = await card('+996507123456', two);
  const broken = await card('+996099655501', 'Повар. Писать на Вотсап до 21:00 +99655501');
  const right = await card('+996700123456', 'Нужен повар, 0700 123 456');
  const byAdmin = await card('+996555000111', 'Нужна повар 0700 123 456', { parsed: '+996700123456' });
  const paid = await card('+996700123457', 'Реклама: повар 0700 123 456', { ad: true });
  const list = 'Повар 0507 222 333, официант ватсап 0990 222 333';
  const cook = await card('+996507222333', list);
  await card('+996990222333', list, { title: 'Официант' });
  await run();
  await run();
  const phone = async (id) => (await get('vacancies', id)).whatsapp_phone;
  assert.equal(await phone(typo), '+996700123456');
  assert.equal(await phone(call), '+996990654321', 'кнопка на сайте — WhatsApp');
  assert.equal((await get('vacancies', call)).description, 'Описание\nТел.: 0507 123 456', 'второй раз не приписываем');
  assert.equal((await get('vacancies', broken)).status, 'closed');
  for (const id of [typo, call, right, cook]) assert.equal((await get('vacancies', id)).status, 'open');
  assert.equal(await phone(right), '+996700123456');
  assert.equal(await phone(byAdmin), '+996555000111', 'номер поправил админ');
  assert.equal(await phone(paid), '+996700123457', 'рекламу не трогаем');
  assert.equal(await phone(cook), '+996507222333', 'в посте две вакансии — у каждой свой номер');
});

// Владелец, 24 декабря 2026: услуги из чатов на сайте не нужны, их подают сами мастера.
test('услуги из чатов закрываем один раз; рекламу, свои услуги и другие объявления не трогаем', async () => {
  const add = async (kind, imported, { ad = null, updated = '2026-12-10' } = {}) => {
    const { rows } = await db.query(
      `INSERT INTO ads (user_id, kind, category, title, description, city, is_imported, updated_at)
       VALUES ((SELECT id FROM users LIMIT 1), $1, 'other', 'Объявление', 'текст', 'Бишкек', $2, $3) RETURNING id`,
      [kind, imported, updated]
    );
    if (ad !== null)
      await db.query(
        `INSERT INTO imported_listings (source, raw_text, parsed, status, is_ad, ad_id) VALUES ('telegram', 'текст', '{}', 'published', $1, $2)`,
        [ad, rows[0].id]
      );
    return rows[0].id;
  };
  const statusOf = async (id) => (await db.query('SELECT status FROM ads WHERE id = $1', [id])).rows[0].status;
  const chat = await add('service', true, { ad: false });
  const paid = await add('service', true, { ad: true });
  const own = await add('service', false);
  const flat = await add('rent_out', true, { ad: false });

  await dataFixes.run(db.query);
  assert.equal(await statusOf(chat), 'closed');
  assert.equal(await statusOf(paid), 'open', 'рекламу не трогаем');
  assert.equal(await statusOf(own), 'open');
  assert.equal(await statusOf(flat), 'open');

  // Владелец открыл снова — следующий старт не закрывает.
  await db.query("UPDATE ads SET status = 'open', updated_at = NOW() + INTERVAL '30 days' WHERE id = $1", [chat]);
  await dataFixes.run(db.query);
  assert.equal(await statusOf(chat), 'open');
});

// Услуги, вышедшие до 23 декабря 2026, лежали в рубриках для вещей («Дом и стройка», «Транспорт»).
test('старым услугам — рубрики услуг и единица цены; второй проход ничего не меняет', async () => {
  const add = async (kind, category, title, price) =>
    (
      await db.query(
        `INSERT INTO ads (user_id, kind, category, title, description, price, price_unit, city, is_imported)
         VALUES ((SELECT id FROM users LIMIT 1), $1, $2, $3, $4, $5, 'total', 'Бишкек', true) RETURNING id`,
        [kind, category, title, `${title}, ${price} сом кв метр`, price]
      )
    ).rows[0].id;
  const tiles = await add('service', 'home', 'Кафель', 370);
  const cargo = await add('service', 'transport', 'Портер, грузчики', 900);
  const sell = await add('sell', 'home', 'Кафель', 370);
  const rowOf = async (id) => (await db.query('SELECT category, price_unit FROM ads WHERE id = $1', [id])).rows[0];
  for (let i = 0; i < 2; i += 1) {
    await dataFixes.run(db.query);
    assert.deepEqual(await rowOf(tiles), { category: 'repair', price_unit: 'm2' });
    assert.deepEqual(await rowOf(cargo), { category: 'cargo', price_unit: 'm2' });
    assert.deepEqual(await rowOf(sell), { category: 'home', price_unit: 'total' });
  }
});
