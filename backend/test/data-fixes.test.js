// Правки данных при старте (src/dataFixes.js) — ревью 3 декабря 2026:
// - июльские примеры (is_example) закрываем: на них держались страница «Онлайн и
//   на дому», посадочные городов и поддельная разметка вакансий для Google;
// - вакансия с сайта — не «из чата»: каждый старт её помечал, и через 21 день
//   бот закрывал вакансию живого работодателя;
// - номера с сайта без +996 («0500 98 26 35») — кнопка WhatsApp с ними не открывалась.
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
