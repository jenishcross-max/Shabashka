// «Вакансии дня» (src/dayFeed.js, GET /api/day). Владелец, 21 декабря 2026: «в самом сайте сделать
// типа вакансии дня, чтобы человек, который зашёл из Threads, мог быстро найти». Номеров в постах
// больше нет, поэтому страница должна знать, что вышло: выпуски строка в строку и все объявления,
// ушедшие в Threads и Instagram вчера и сегодня. База — PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const { dayFeed } = requireSrc('dayFeed.js');
const { remember } = requireSrc('telegram/rubricPosts.js');
const { invalidate } = requireSrc('cache.js');

// Понедельник, 21 декабря 2026, 15:00 по Бишкеку.
const NOW = Date.parse('2026-12-21T09:00:00Z');
const HOUR = 3600 * 1000;
let owner;
test.before(async () => {
  for (const table of ['vacancies', 'orders']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
  }
  const { rows } = await db.query(
    "INSERT INTO users (name, email, phone, password_hash) VALUES ('Бот', 'day@test.kg', '+996700000001', 'x') RETURNING id"
  );
  owner = rows[0].id;
});

const vacancy = async (title, status = 'open') =>
  (
    await db.query(
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, whatsapp_phone, salary_min, status)
       VALUES ($1, $2, 'Звоните 0700 123 456', 'Общепит', 'gig', 'Бишкек', 'offline', 'no_experience', '+996700123456', 2000, $3) RETURNING id`,
      [owner, title, status]
    )
  ).rows[0].id;
const order = async (title) =>
  (
    await db.query(
      `INSERT INTO orders (user_id, title, description, category, city, whatsapp_phone, budget)
       VALUES ($1, $2, 'Описание', 'Грузчики', 'Ош', '+996700123456', 1500) RETURNING id`,
      [owner, title]
    )
  ).rows[0].id;
const posted = (link, id, hoursAgo, { threads = '1', instagram = null } = {}) =>
  db.query(
    `INSERT INTO imported_listings (source, status, ${link}, threads_post_id, instagram_media_id, published_at)
     VALUES ('channel', 'published', $1, $2, $3, $4)`,
    [id, threads, instagram, new Date(NOW - hoursAgo * HOUR)]
  );

test('выпуски — строка в строку, посты — за вчера и сегодня, сначала новые', async () => {
  const cook = await vacancy('Повар');
  const barista = await vacancy('Бариста');
  const gone = await vacancy('Официант 0700 123 456', 'closed');
  const loader = await order('Разгрузить фуру');
  const old = await vacancy('Позавчерашняя');
  const quiet = await vacancy('Только на сайте');
  await posted('vacancy_id', cook, 30);
  await posted('vacancy_id', cook, 2); // повтор: карточка одна, время — последнее
  await posted('vacancy_id', gone, 5);
  await posted('order_id', loader, 1, { threads: null, instagram: '801' });
  await posted('vacancy_id', old, 50);
  await posted('vacancy_id', quiet, 1, { threads: null });

  await remember({ id: '1', title: 'Старая запись без времени', items: [`vacancy:${cook}`] });
  await remember({ key: 'evening', id: '2', title: '🌙 Вечер на Шабашке · 19 декабря', at: NOW - 43 * HOUR, items: [`vacancy:${cook}`] });
  await remember({ key: 'morning', id: '3', title: '☕ Утро на Шабашке · 21 декабря', at: NOW - 6 * HOUR, items: [`vacancy:${barista}`, `vacancy:${gone}`, 'vacancy:999999'] });
  await remember({ key: 'orders', id: '', title: '🧰 Свежая подработка · 21 декабря', at: NOW - 2 * HOUR, items: [`order:${loader}`] });

  const feed = await dayFeed(NOW);
  assert.deepEqual(
    feed.digests.map((d) => [d.title, d.rows.map((r) => [r.type, r.id, r.item && r.item.title])]),
    [
      ['🧰 Свежая подработка · 21 декабря', [['order', loader, 'Разгрузить фуру']]],
      ['☕ Утро на Шабашке · 21 декабря', [['vacancy', barista, 'Бариста'], ['vacancy', gone, null], ['vacancy', 999999, null]]],
    ],
    'снятое — на своём месте пустым: человек ищет «вторую»'
  );
  assert.deepEqual(
    feed.posts.map((p) => [p.type, p.item.title, p.item.status]),
    [['order', 'Разгрузить фуру', 'open'], ['vacancy', 'Повар', 'open'], ['vacancy', 'Официант', 'closed']],
    'закрытая — видно, что закрыта, и без номера в названии'
  );
  assert.equal(feed.posts[1].at, new Date(NOW - 2 * HOUR).toISOString());
  // Карточке описание не нужно, а с ним сто объявлений весили бы сотни килобайт.
  assert.doesNotMatch(JSON.stringify(feed), /whatsapp_phone|description|700\s?123\s?456/);
});

test('GET /api/day и главная: последний выпуск', async () => {
  const app = express();
  app.use('/api/day', requireSrc('routes/day.js'));
  app.use('/api/home', requireSrc('routes/home.js'));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    const cook = await vacancy('Повар в чайхану');
    await remember({ key: 'day', id: '9', title: '🔥 Топ', at: Date.now() - HOUR, items: [`vacancy:${cook}`] });
    invalidate('home:');
    const day = await (await fetch(`${base}/day`)).json();
    assert.equal(day.digests[0].title, '🔥 Топ');
    const home = await (await fetch(`${base}/home`)).json();
    assert.equal(home.digest.title, '🔥 Топ');
    assert.equal(home.digest.rows[0].item.title, 'Повар в чайхану');
    assert.equal(home.digest.rows[0].item.salary_min, 2000);
  } finally {
    server.close();
  }
});
