// Формы на сайте: заказ, вакансия, записка на доске. Посты из групп фильтр
// (src/spam.js) проверял всегда, а поданное прямо на сайте — нет: так в августе
// 2026 вышел заказ «съездить в Алматы и открыть Kaspi на загранпаспорт».
// Здесь форма отказывает только в запрещённом — оформлении на чужие документы;
// обычная подача проходит как раньше. База — PGlite в памяти.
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
app.use('/api/board', requireSrc('routes/board.js'));
app.use('/api/ads', requireSrc('routes/ads.js'));
app.use('/api/tasks', requireSrc('routes/tasks.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

const SCAM =
  'Подработка 1000 сом, 15 минут. Нотариус, доверенность на авто. Без ЗАГСа. Только паспорт или Тундук. Возраст 18+. Парни и девушки.';
const KASPI = 'Подработка на день. Алматага барып каспи ачтырабыз, загранпаспорт керек болот. Оплата 10000';

let base = '';
let server;
let author;
test.before(async () => {
  // Эти колонки добавляет не schema.sql, а db/index.js при старте.
  for (const table of ['orders', 'vacancies']) {
    for (const column of ['for_students', 'is_example', 'is_imported']) {
      await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} BOOLEAN NOT NULL DEFAULT false`);
    }
  }
  await db.query("INSERT INTO categories (name) VALUES ('Другое') ON CONFLICT DO NOTHING");
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Автор', 'forms@test.kg', '+996700003001', 'x', true, 'customer') RETURNING *`
  );
  author = rows[0];
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

async function call(path, body, method = 'POST') {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signToken(author)}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const ORDER = { title: 'Подработка', category: 'Другое', city: 'Бишкек', work_format: 'offline' };
const VACANCY = {
  title: 'Подработка',
  description: 'Работа на день',
  category: 'Другое',
  employment_type: 'gig',
  city: 'Бишкек',
  work_format: 'offline',
  experience: 'no_experience',
};

test('заказ: схему не принимает ни при подаче, ни при правке', async () => {
  for (const description of [SCAM, KASPI]) {
    const res = await call('/orders', { ...ORDER, description });
    assert.equal(res.status, 400, description);
    assert.match(res.body.error, /на чужое имя/);
  }

  const ok = await call('/orders', { ...ORDER, description: 'Нужно перевезти диван с 5 мкр на Восток-5, 1500 сом' });
  assert.equal(ok.status, 201);
  // Подал безобидное, потом переписал — правка проверяется так же.
  const edit = await call(`/orders/${ok.body.order.id}`, { description: SCAM }, 'PATCH');
  assert.equal(edit.status, 400);
  assert.match(edit.body.error, /на чужое имя/);
});

// Владелец, 20 декабря 2026: «убери «Ищу работу» из заказов». Люди подавали «заказ» на самих себя:
// звонить по нему некому, а подсказать, куда им, форма не умела.
test('заказ: кто сам ищет работу, того форма отправляет в «Объявления»', async () => {
  for (const [title, description] of [
    ['Ищу работу', 'На долгий срок, любую'],
    ['Стройка', 'Жумуш керек 2 бала любой жумуш'],
  ]) {
    const res = await call('/orders', { ...ORDER, title, description });
    assert.equal(res.status, 400, title);
    assert.match(res.body.error, /ищете работу.*«Объявления».*«Ищу работу».*«Требуется/);
  }
  const ok = await call('/orders', { ...ORDER, title: 'Требуется грузчик', description: 'Нужна работа на два часа, 1000 сом' });
  assert.equal(ok.status, 201, 'подсказку из ошибки форма принимает');

  const { id } = ok.body.order;
  const edit = await call(`/orders/${id}`, { title: 'Ищу работу' }, 'PATCH');
  assert.equal(edit.status, 400, 'и при правке');

  // Закрыть свой старый «Ищу работу» можно, открыть заново — нет.
  await db.query("UPDATE orders SET title = 'Ищу работу', description = 'Любую' WHERE id = $1", [id]);
  assert.equal((await call(`/orders/${id}`, { status: 'closed' }, 'PATCH')).status, 200);
  assert.equal((await call(`/orders/${id}`, { status: 'open' }, 'PATCH')).status, 400);
  // А переписал в настоящий заказ — открывай.
  const fixed = await call(`/orders/${id}`, { title: 'Нужен грузчик', description: 'На два часа', status: 'open' }, 'PATCH');
  assert.equal(fixed.status, 200);
  assert.equal(fixed.body.order.status, 'open');
});

test('вакансия: схема в требованиях — тоже схема', async () => {
  const res = await call('/vacancies', { ...VACANCY, requirements: SCAM });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /на чужое имя/);

  const ok = await call('/vacancies', { ...VACANCY, requirements: 'Паспорт, опыт не нужен, кыздар жана балдар' });
  assert.equal(ok.status, 201);
});

test('доска: записку со схемой не вешает', async () => {
  const res = await call('/board', { text: SCAM, city: 'Бишкек' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /на чужое имя/);

  const ok = await call('/board', { text: 'Нужен грузчик на 2 часа, 1000 сом', city: 'Бишкек' });
  assert.equal(ok.status, 201);
});

// Раздел «Объявления» и биржа задач открылись позже фильтра, и форма их не проверяла: схема, которую
// не берёт «Вакансия», спокойно выходила услугой или задачей (проверка 22 декабря 2026).
const AD = {
  kind: 'service',
  category: 'other',
  title: 'Подработка',
  prices: [{ name: 'Выезд', price: 500, unit: 'total' }],
  city: 'Бишкек',
  address: 'Асанбай',
  whatsapp_phone: '0700 123 456',
};
test('объявление: схему и работу за границей не принимает ни при подаче, ни при правке', async () => {
  const res = await call('/ads', { ...AD, description: SCAM });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /на чужое имя/);
  const abroad = await call('/ads', { ...AD, description: 'Требуются рабочие на стройку в Россию, вахта, оклад высокий' });
  assert.equal(abroad.status, 400);
  assert.match(abroad.body.error, /только работу в Кыргызстане/);

  const ok = await call('/ads', { ...AD, description: 'Ремонт стиральных машин на дому, запчасти из Турции' });
  assert.equal(ok.status, 201);
  const edit = await call(`/ads/${ok.body.ad.id}`, { ...AD, description: SCAM }, 'PATCH');
  assert.equal(edit.status, 400);
  assert.match(edit.body.error, /на чужое имя/);
});

test('задача биржи: схему не принимает ни при подаче, ни при правке', async () => {
  const task = { title: 'Подработка', category: 'Другое', city: 'Бишкек', work_format: 'offline' };
  const res = await call('/tasks', { ...task, description: SCAM });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /на чужое имя/);

  const ok = await call('/tasks', { ...task, description: 'Собрать шкаф, дома есть инструмент' });
  assert.equal(ok.status, 201);
  const edit = await call(`/tasks/${ok.body.task.id}`, { description: SCAM }, 'PATCH');
  assert.equal(edit.status, 400);
  assert.match(edit.body.error, /на чужое имя/);
});

// Меняют одно поле, а сравнивать надо с тем, что уже записано.
test('вакансия: одной правкой «от» не сделать больше «до»', async () => {
  const ok = await call('/vacancies', { ...VACANCY, salary_min: 20000, salary_max: 30000 });
  assert.equal(ok.status, 201);
  const { id } = ok.body.vacancy;
  assert.equal((await call(`/vacancies/${id}`, { salary_min: 90000 }, 'PATCH')).status, 400);
  assert.equal((await call(`/vacancies/${id}`, { salary_max: 1000 }, 'PATCH')).status, 400);
  assert.equal((await call(`/vacancies/${id}`, { salary_min: 25000 }, 'PATCH')).status, 200);
  assert.equal((await call(`/vacancies/${id}`, { salary_min: 90000, salary_max: 95000 }, 'PATCH')).status, 200);
});
