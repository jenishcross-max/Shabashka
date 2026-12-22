// Что делает админ на сайте: снял по жалобе, закрыл, удалил, сбросил пароль. До 22 декабря 2026
// снятое по жалобе автор открывал снова одной кнопкой, а пост в Telegram-группе после закрытия или
// удаления из админки так и висел открытым — с номером. База — PGlite в памяти.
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
const { cached } = requireSrc('cache.js');

// Хук бота (см. staleListings.setOnClosed): что закрыли и была ли карточка ещё на месте — после
// удаления по ней уже не найти пост.
const TABLES = { vacancy: 'vacancies', order: 'orders' };
const announced = [];
requireSrc('staleListings.js').setOnClosed(async (ids) => {
  for (const [type, [id]] of Object.entries(ids).filter(([, list]) => list.length)) {
    const { rows } = await db.query(`SELECT id FROM ${TABLES[type]} WHERE id = $1`, [id]);
    announced.push({ type, id, found: rows.length === 1 });
  }
});

const app = express();
app.use(express.json());
app.use('/api/auth', requireSrc('routes/auth.js'));
app.use('/api/vacancies', requireSrc('routes/vacancies.js'));
app.use('/api/orders', requireSrc('routes/orders.js'));
app.use('/api/admin', requireSrc('routes/admin.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
const users = {};
test.before(async () => {
  for (const table of ['vacancies', 'orders']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
  }
  for (const [name, role] of [['owner', 'customer'], ['admin', 'admin']]) {
    const { rows } = await db.query(
      `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
       VALUES ($1, $1 || '@test.kg', '+996700000001', 'x', true, $2) RETURNING *`,
      [name, role]
    );
    users[name] = { id: rows[0].id, token: signToken(rows[0]) };
  }
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const call = async (method, path, who, body) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${users[who].token}` },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: res.status === 204 ? null : await res.json() };
};

const make = {
  vacancy: async () =>
    (
      await db.query(
        `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience)
         VALUES ($1, 'Повар в кафе', 'Нужен повар', 'Общепит', 'full_time', 'Бишкек', 'offline', 'no_experience') RETURNING id`,
        [users.owner.id]
      )
    ).rows[0].id,
  order: async () =>
    (
      await db.query(
        `INSERT INTO orders (user_id, title, description, category, city)
         VALUES ($1, 'Требуется грузчик', 'Разгрузить фуру', 'Грузчики', 'Бишкек') RETURNING id`,
        [users.owner.id]
      )
    ).rows[0].id,
};
const KINDS = [['vacancies', 'vacancy'], ['orders', 'order']];
const statusOf = async (type, id) => (await db.query(`SELECT status FROM ${TABLES[type]} WHERE id = $1`, [id])).rows[0]?.status;
const actions = async (type, id) =>
  (
    await db.query('SELECT action, actor FROM moderation_log WHERE listing_type = $1 AND listing_id = $2 ORDER BY id', [type, id])
  ).rows.map((row) => `${row.action} ${row.actor}`);
// Помнит ли главная старое: сброшенный кэш считает заново.
const homeIsFresh = async () => (await cached('home:probe', 60000, async () => 'новое')) === 'новое';
const fillHome = async () => {
  requireSrc('cache.js').invalidate('home:probe');
  await cached('home:probe', 60000, async () => 'старое');
};

async function hide(type, id) {
  const { rows } = await db.query(
    `INSERT INTO reports (listing_type, listing_id, reason, snapshot) VALUES ($1, $2, 'мошенники', '{}') RETURNING id`,
    [type, id]
  );
  return call('PATCH', `/admin/reports/${rows[0].id}`, 'admin', { action: 'hide' });
}

test('снятое по жалобе автор обратно не откроет, а админ — может', async () => {
  for (const [path, type] of KINDS) {
    const id = await make[type]();
    announced.length = 0;
    await fillHome();
    assert.equal((await hide(type, id)).status, 200);
    assert.equal(await statusOf(type, id), 'closed');
    assert.deepEqual(announced, [{ type, id, found: true }], 'пост в группе — «Набор закрыт»');
    assert.ok(await homeIsFresh(), 'и с главной сразу');

    const again = await call('PATCH', `/${path}/${id}`, 'owner', { status: 'open' });
    assert.equal(again.status, 403);
    assert.match(again.data.error, /снял модератор/);
    assert.equal(await statusOf(type, id), 'closed');
    // Заодно с правкой текста — тоже нет, а сам текст править можно.
    assert.equal((await call('PATCH', `/${path}/${id}`, 'owner', { status: 'open', title: 'Нужен повар' })).status, 403);
    assert.equal((await call('PATCH', `/${path}/${id}`, 'owner', { title: 'Нужен работник' })).status, 200);

    // Жалоба была зря: админ открыл — и дальше автор снова распоряжается сам.
    assert.equal((await call('PATCH', `/admin/${path}/${id}`, 'admin', { status: 'open' })).status, 200);
    assert.equal(await statusOf(type, id), 'open');
    assert.equal((await call('PATCH', `/${path}/${id}`, 'owner', { status: 'closed' })).status, 200);
    assert.equal((await call('PATCH', `/${path}/${id}`, 'owner', { status: 'open' })).status, 200);
  }
});

test('закрытое самим автором он открывает, как и раньше', async () => {
  for (const [path, type] of KINDS) {
    const id = await make[type]();
    assert.equal((await call('PATCH', `/${path}/${id}`, 'owner', { status: 'closed' })).status, 200);
    assert.equal((await call('PATCH', `/${path}/${id}`, 'owner', { status: 'open' })).status, 200);
    assert.equal(await statusOf(type, id), 'open');
  }
});

test('закрыл из админки — пост в группе правится, в журнале запись, главная свежая', async () => {
  for (const [path, type] of KINDS) {
    const id = await make[type]();
    announced.length = 0;
    await fillHome();
    assert.equal((await call('PATCH', `/admin/${path}/${id}`, 'admin', { status: 'closed' })).status, 200);
    assert.deepEqual(announced, [{ type, id, found: true }]);
    assert.deepEqual(await actions(type, id), [`closed admin:${users.admin.id}`]);
    assert.ok(await homeIsFresh());

    // Второй раз закрывать нечего, а закрепить — не закрытие.
    await call('PATCH', `/admin/${path}/${id}`, 'admin', { status: 'closed' });
    await call('PATCH', `/admin/${path}/${id}`, 'admin', { pinned: true });
    assert.equal(announced.length, 1);
    assert.equal((await actions(type, id)).length, 1);
  }
});

test('удалил админ или автор — пост ищем до удаления, пока карточка на месте', async () => {
  for (const [path, type] of KINDS) {
    for (const [prefix, who] of [['/admin', 'admin'], ['', 'owner']]) {
      const id = await make[type]();
      announced.length = 0;
      await fillHome();
      assert.equal((await call('DELETE', `${prefix}/${path}/${id}`, who)).status, 204);
      assert.equal(await statusOf(type, id), undefined);
      assert.deepEqual(announced, [{ type, id, found: true }], `${who}, ${type}`);
      assert.ok(await homeIsFresh());
    }
  }
});

test('админ сбросил пароль — прежние входы этого человека погасли', async () => {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash) VALUES ('Взломанный', 'hacked@test.kg', '', 'x') RETURNING *`
  );
  users.hacked = { id: rows[0].id, token: signToken(rows[0]) };
  assert.equal((await call('GET', '/auth/me', 'hacked')).status, 200);
  const reset = await call('POST', `/admin/users/${users.hacked.id}/reset-password`, 'admin');
  assert.equal((await call('GET', '/auth/me', 'hacked')).status, 401);
  const login = await call('POST', '/auth/login', 'hacked', { email: 'hacked@test.kg', password: reset.data.password });
  assert.equal(login.status, 200);
  users.hacked.token = login.data.token;
  assert.equal((await call('GET', '/auth/me', 'hacked')).status, 200);
});

// Спрашивает очередь соцсетей перед публикацией (см. setOpenCheck в social/index.js).
test('открыто ли объявление — по разделу сайта и номеру', async () => {
  const { isOpen } = requireSrc('moderation.js');
  const id = await make.vacancy();
  assert.equal(await isOpen('vacancies', id), true);
  await db.query("UPDATE vacancies SET status = 'closed' WHERE id = $1", [id]);
  assert.equal(await isOpen('vacancies', id), false);
  assert.equal(await isOpen('orders', 999999), false, 'удалено — тоже не открыто');
  assert.equal(await isOpen('users', 1), true, 'чужого раздела не знаем — не мешаем');
});
