// Номера — только на странице объявления. Список отдавал телефоны всех открытых объявлений разом
// (22 декабря 2026 — больше 450), и собрать базу номеров можно было за пару запросов. В карточке
// списка номера и так не видно. База — PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const pass = (_req, _res, next) => next();
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('rateLimit.js')]: new Proxy({}, { get: () => pass }),
  [at('dayFeed.js')]: { current: async () => ({ digests: [] }) },
});
const { signToken } = requireSrc('middleware/auth.js');

const app = express();
app.use('/api/vacancies', requireSrc('routes/vacancies.js'));
app.use('/api/orders', requireSrc('routes/orders.js'));
app.use('/api/ads', requireSrc('routes/ads.js'));
app.use('/api/home', requireSrc('routes/home.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

const PHONE = '+996700123456';
const DIGITS = /700\s?123\s?456/;
const ids = { vacancies: [], orders: [], ads: [] };
let base = '';
let server;
let owner;
test.before(async () => {
  for (const table of ['vacancies', 'orders']) {
    for (const column of ['for_students', 'is_example', 'is_imported']) {
      await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} BOOLEAN NOT NULL DEFAULT false`);
    }
  }
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified) VALUES ('Автор', 'a@test.kg', '', 'x', true) RETURNING *`
  );
  owner = rows[0];
  const text = 'Звоните сами. Тел: 0700 123 456';
  const add = async (table, sql, phone) => ids[table].push((await db.query(sql, [owner.id, text, phone])).rows[0].id);
  for (let i = 0; i < 11; i += 1) {
    const phone = i === 0 ? null : PHONE;
    await add(
      'vacancies',
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, whatsapp_phone)
       VALUES ($1, 'Повар', $2, 'Общепит', 'full_time', 'Бишкек', 'offline', 'no_experience', $3) RETURNING id`,
      phone
    );
    await add(
      'orders',
      `INSERT INTO orders (user_id, title, description, category, city, whatsapp_phone)
       VALUES ($1, 'Нужен грузчик', $2, 'Грузчики', 'Бишкек', $3) RETURNING id`,
      phone
    );
    await add(
      'ads',
      `INSERT INTO ads (user_id, kind, category, title, description, city, whatsapp_phone)
       VALUES ($1, 'sell', 'things', 'Диван', $2, 'Бишкек', $3) RETURNING id`,
      phone
    );
  }
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const get = async (path, token) =>
  (await fetch(`${base}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })).json();

test('в списках номера нет ни полем, ни в тексте — только отметка, что он есть', async () => {
  for (const table of Object.keys(ids)) {
    const items = (await get(`/${table}?limit=48`))[table];
    assert.equal(items.length, 11, table);
    assert.doesNotMatch(JSON.stringify(items), DIGITS, table);
    assert.ok(items.every((item) => item.whatsapp_phone === null));
    assert.equal(items.filter((item) => item.has_phone).length, 10);
    assert.match(items[0].description, /Звоните сами/);
  }
});

test('в «Похожих» под карточкой — тоже', async () => {
  for (const table of ['vacancies', 'orders']) {
    const items = (await get(`/${table}/${ids[table][0]}/similar`))[table];
    assert.equal(items.length, 4, table);
    assert.doesNotMatch(JSON.stringify(items), DIGITS, table);
    assert.ok(items.every((item) => item.has_phone));
  }
});

test('на главной — тоже', async () => {
  const home = await get('/home');
  assert.ok(home.vacancies.length && home.orders.length && home.ads.length);
  assert.doesNotMatch(JSON.stringify(home), DIGITS);
});

test('на странице объявления и в подборке из поста номер есть, в большой пачке — нет', async () => {
  for (const [table, key] of [['vacancies', 'vacancy'], ['orders', 'order'], ['ads', 'ad']]) {
    const [, id] = ids[table];
    assert.equal((await get(`/${table}/${id}`))[key].whatsapp_phone, PHONE, table);
    const ten = (await get(`/${table}/batch?ids=${ids[table].slice(1).join(',')}`))[table];
    assert.equal(ten.filter((item) => item.whatsapp_phone === PHONE).length, 10, 'страница поста показывает до десяти');
    const all = (await get(`/${table}/batch?ids=${ids[table].join(',')}`))[table];
    assert.equal(all.length, 11);
    assert.doesNotMatch(JSON.stringify(all), DIGITS, 'избранному номера не нужны');
    // Свои — всегда целиком: из них открывают правку.
    assert.match(JSON.stringify((await get(`/${table}/mine`, signToken(owner)))[table]), DIGITS);
  }
});
