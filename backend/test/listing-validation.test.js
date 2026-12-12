// Проверка полей заказа и вакансии с сайта (12 декабря 2026). Раньше:
// - длина заголовка, описания и города не проверялась — в базу ложились тексты
//   по 100 КБ и ломали посты в Telegram (лимит 4096 знаков);
// - число или объект вместо строки роняли .trim() — пятисотая вместо ошибки формы;
// - page=1e18 переполнял OFFSET в Postgres — тоже пятисотая.
// Настоящий SQL — PGlite в памяти.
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
});

const { signToken } = requireSrc('middleware/auth.js');
const app = express();
app.use(express.json());
app.use('/api/orders', requireSrc('routes/orders.js'));
app.use('/api/vacancies', requireSrc('routes/vacancies.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
let token = '';
test.before(async () => {
  for (const table of ['orders', 'vacancies']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
  }
  await db.query("INSERT INTO categories (name) VALUES ('Сантехника') ON CONFLICT DO NOTHING");
  const { rows } = await db.query(
    "INSERT INTO users (name, email, phone, password_hash) VALUES ('Айбек', 'a@test', '0700000000', 'x') RETURNING *"
  );
  token = signToken(rows[0]);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const ORDER = {
  title: 'Поменять смеситель',
  description: 'На кухне течёт смеситель',
  category: 'Сантехника',
  city: 'Бишкек',
  work_format: 'offline',
};

const post = (path, body) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

test('обычный заказ проходит', async () => {
  const res = await post('/orders', ORDER);
  assert.equal(res.status, 201, await res.clone().text());
});

test('слишком длинные заголовок, описание и город — понятная ошибка, а не запись в базу', async () => {
  for (const [field, value] of [
    ['title', 'а'.repeat(201)],
    ['description', 'б'.repeat(10001)],
    ['city', 'в'.repeat(101)],
  ]) {
    const res = await post('/orders', { ...ORDER, [field]: value });
    assert.equal(res.status, 400, field);
    assert.match((await res.json()).error, /слишком длинн/, field);
  }
});

test('не строка вместо текста — 400, а не пятисотая', async () => {
  for (const body of [
    { ...ORDER, title: 123 },
    { ...ORDER, description: { a: 1 } },
    { ...ORDER, city: ['Бишкек'] },
  ]) {
    const res = await post('/orders', body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  const vacancy = await post('/vacancies', { title: 5, description: 'x', city: 'Бишкек' });
  assert.equal(vacancy.status, 400);
});

test('жалоба с причиной-не-строкой — 400', async () => {
  const res = await fetch(`${base}/orders/1/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: 42 }),
  });
  assert.equal(res.status, 400);
});

test('огромный номер страницы — пустая страница, а не ошибка', async () => {
  for (const path of ['/orders?page=1000000000000000000', '/vacancies?page=1e18']) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 200, path);
  }
});
