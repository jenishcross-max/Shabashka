// «Закрыть», а не удалить (владелец, 21 декабря 2026: «мне пишут, типа, можешь убрать объявление,
// то я писал не удалить, а просто закрыть его, типа вакансия закрыта, чтобы мне не пришлось удалять
// видео или тред»). Карточка остаётся по ссылке из поста, но номера в ней больше нет — ни в поле,
// ни в тексте. База — PGlite в памяти.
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
const moderation = requireSrc('moderation.js');
const imports = requireSrc('telegram/imports.js');
const { signToken } = requireSrc('middleware/auth.js');

const announced = [];
requireSrc('staleListings.js').setOnClosed(async (ids) => announced.push(ids));

const app = express();
app.use(express.json());
app.use('/api/vacancies', requireSrc('routes/vacancies.js'));
app.use('/api/orders', requireSrc('routes/orders.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
const users = {};
test.before(async () => {
  for (const table of ['vacancies', 'orders']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
  }
  for (const [name, role] of [['owner', 'customer'], ['stranger', 'customer'], ['admin', 'admin']]) {
    const { rows } = await db.query(
      `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
       VALUES ($1, $1 || '@test.kg', '+996700000001', 'x', true, $2) RETURNING *`,
      [name, role]
    );
    users[name] = signToken(rows[0]);
    users[`${name}Id`] = rows[0].id;
  }
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const PHONE = '+996700123456';
async function vacancy() {
  const { rows } = await db.query(
    `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience,
                            requirements, conditions, whatsapp_phone)
     VALUES ($1, 'Повар в кафе', 'Нужен повар. Тел: 0700 123 456', 'Общепит', 'full_time', 'Бишкек', 'offline',
             'no_experience', 'Опыт от года', 'Звоните 0700123456', $2) RETURNING id`,
    [users.ownerId, PHONE]
  );
  return rows[0].id;
}
async function order() {
  const { rows } = await db.query(
    `INSERT INTO orders (user_id, title, description, category, city, whatsapp_phone)
     VALUES ($1, 'Требуется грузчик', 'Разгрузить фуру. Тел: 0700 123 456', 'Грузчики', 'Бишкек', $2) RETURNING id`,
    [users.ownerId, PHONE]
  );
  return rows[0].id;
}
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
};
const logOf = async (type, id) =>
  (await db.query('SELECT action, actor, snapshot FROM moderation_log WHERE listing_type = $1 AND listing_id = $2', [type, id])).rows;

test('closeWithLog: закрывает один раз, строка остаётся, в журнале — снимок', async () => {
  const id = await vacancy();
  const row = await moderation.closeWithLog({ listingType: 'vacancy', listingId: id, actor: 'bot', reason: 'попросили' });
  assert.equal(row.title, 'Повар в кафе');
  assert.equal((await db.query('SELECT status FROM vacancies WHERE id = $1', [id])).rows[0].status, 'closed');
  const [entry, ...rest] = await logOf('vacancy', id);
  assert.equal(rest.length, 0);
  assert.equal(entry.action, 'closed');
  assert.equal(entry.snapshot.whatsapp_phone, PHONE, 'номер остаётся у нас: спросят — есть чем ответить');
  assert.equal(await moderation.closeWithLog({ listingType: 'vacancy', listingId: id, actor: 'bot' }), null, 'второй раз нечего');
  assert.equal((await logOf('vacancy', id)).length, 1);
});

test('закрытая карточка: номера нет ни в поле, ни в тексте; автор и админ его видят', async () => {
  for (const [path, key, id, type] of [
    ['vacancies', 'vacancy', await vacancy(), 'vacancy'],
    ['orders', 'order', await order(), 'order'],
  ]) {
    const open = (await call('GET', `/${path}/${id}`)).data[key];
    assert.equal(open.whatsapp_phone, PHONE, 'пока открыта — как всегда');
    assert.match(open.description, /0700 123 456/);

    await moderation.closeWithLog({ listingType: type, listingId: id, actor: 'bot' });
    const closed = (await call('GET', `/${path}/${id}`)).data[key];
    assert.equal(closed.status, 'closed');
    assert.equal(closed.whatsapp_phone, null);
    assert.doesNotMatch(JSON.stringify(closed), /700\s?123\s?456/);
    assert.match(closed.description, /повар|фуру/, 'сам текст на месте');

    // Избранное — тем же правилом.
    const batch = (await call('GET', `/${path}/batch?ids=${id}`)).data[path];
    assert.doesNotMatch(JSON.stringify(batch), /700\s?123\s?456/);

    // Правка закрытой: форма сохраняет то, что получила, и без номера стёрла бы его.
    for (const who of ['owner', 'admin']) {
      assert.equal((await call('GET', `/${path}/${id}`, { token: users[who] })).data[key].whatsapp_phone, PHONE, who);
    }
    assert.equal((await call('GET', `/${path}/${id}`, { token: users.stranger })).data[key].whatsapp_phone, null);
  }
});

test('кнопка на сайте: закрывает автор и админ, чужой — нет; пост в Telegram правится', async () => {
  for (const [path, type, make] of [['vacancies', 'vacancy', vacancy], ['orders', 'order', order]]) {
    announced.length = 0;
    const own = await make();
    assert.equal((await call('PATCH', `/${path}/${own}`, { token: users.stranger, body: { status: 'closed' } })).status, 403);
    assert.equal((await call('PATCH', `/${path}/${own}`, { token: users.owner, body: { status: 'closed' } })).status, 200);
    assert.deepEqual(announced.at(-1)[type], [own], 'бот поправит пост на «Набор закрыт»');

    const other = await make();
    const byAdmin = await call('PATCH', `/${path}/${other}`, { token: users.admin, body: { status: 'closed' } });
    assert.equal(byAdmin.status, 200);
    assert.equal(byAdmin.data[type].status, 'closed');
    assert.equal((await logOf(type, other))[0].actor, `admin:${users.adminId}`);

    const text = await call('PATCH', `/${path}/${other}`, { token: users.admin, body: { title: 'Чужой заголовок' } });
    assert.equal(text.status, 403, 'править чужой текст админ через сайт не может, только закрыть');
    announced.length = 0;
    await call('PATCH', `/${path}/${own}`, { token: users.owner, body: { status: 'open' } });
    assert.equal(announced.length, 0, 'открыли заново — поста это не касается');
  }
});

test('imports.postsOf: все посты объявления — и повторов тоже', async () => {
  const id = await vacancy();
  const add = (values) =>
    db.query(
      `INSERT INTO imported_listings (source, status, vacancy_id, channel_message_id, threads_post_id, instagram_media_id)
       VALUES ('channel', $1, $2, $3, $4, $5)`,
      values
    );
  await add(['published', id, 10, '901', null]);
  await add(['published', id, 11, null, '801']);
  await add(['published', id, null, null, null]);
  await add(['rejected', id, 12, '902', null]);
  const posts = await imports.postsOf('vacancy', id);
  assert.deepEqual(
    posts.map((p) => [p.channel_message_id && Number(p.channel_message_id), p.threads_post_id, p.instagram_media_id]),
    [[11, null, '801'], [10, '901', null]],
    'сначала новое; снятое и никуда не ушедшее — не посты'
  );
  assert.deepEqual(await imports.postsOf('ad', 999), []);
});
