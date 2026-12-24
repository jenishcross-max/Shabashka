// Жалобы с сайта (владелец, 23 декабря 2026: «чтобы люди могли пожаловаться: это их номер, уже давно
// нашли работников»). Объявление из чата человек снимает сам, остальное решает админ кнопкой в боте.
// База — PGlite в памяти, Telegram — копилка сообщений.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const pass = (_req, _res, next) => next();
const told = [];
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('rateLimit.js')]: new Proxy({}, { get: (_t, key) => (key === 'visitor' ? (req) => req.headers['x-who'] : pass) }),
  [at('telegram/notify.js')]: { ADMIN_IDS: new Set(['1']), isAllowed: () => true, notifyAdmins: async (text, extra) => told.push({ text, extra }) },
});
const reports = requireSrc('telegram/reports.js');
const closed = [];
requireSrc('staleListings.js').setOnClosed(async (ids) => closed.push(ids));

const app = express();
app.use(express.json());
app.use('/vacancies', requireSrc('routes/vacancies.js'));
app.use('/orders', requireSrc('routes/orders.js'));
app.use('/ads', requireSrc('routes/ads.js'));
app.use('/mine', requireSrc('routes/mine.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
let userId;
test.before(async () => {
  for (const table of ['vacancies', 'orders']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
  }
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash) VALUES ('Админ', 'a@test.kg', '', 'x') RETURNING id`
  );
  userId = rows[0].id;
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => {
  told.length = 0;
  closed.length = 0;
});

const PHONE = '+996700123456';
const make = async (table, { imported = true, pinned = 0, ad = false } = {}) => {
  const vacancy = table === 'vacancies';
  const { rows } = await db.query(
    `INSERT INTO ${table} (user_id, title, description, category, city, work_format, whatsapp_phone, is_imported, pinned
       ${vacancy ? ', employment_type, experience' : ''})
     VALUES ($1, 'Повар <в кафе>', 'Нужен повар', 'Общепит', 'Бишкек', 'offline', $2, $3, $4
       ${vacancy ? ", 'full_time', 'no_experience'" : ''}) RETURNING id`,
    [userId, PHONE, imported, pinned]
  );
  const { id } = rows[0];
  if (imported) {
    await db.query(
      `INSERT INTO imported_listings (status, parsed, ${vacancy ? 'vacancy_id' : 'order_id'}, is_ad)
       VALUES ('published', '{}', $1, $2)`,
      [id, ad]
    );
  }
  return id;
};
const send = async (path, body, who = 'гость') => {
  const res = await fetch(`${base}/${path}/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-who': encodeURIComponent(who) },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
};
const statusOf = async (table, id) => (await db.query(`SELECT status FROM ${table} WHERE id = $1`, [id])).rows[0].status;
const openReports = async (type, id) =>
  (await db.query('SELECT reason FROM reports WHERE listing_type = $1 AND listing_id = $2 AND resolved = 0', [type, id])).rows;
const buttonsOf = (message) => (message.extra?.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data);

test('«это мой номер» и «работника нашли»: объявление из чата закрывается сразу', async () => {
  for (const [table, type] of [['vacancies', 'vacancy'], ['orders', 'order']]) {
    for (const kind of ['mine', 'filled']) {
      told.length = 0;
      closed.length = 0;
      const id = await make(table);
      const { status, data } = await send(`${table}/${id}`, { kind }, `${type}-${kind}`);
      assert.equal(status, 201);
      assert.deepEqual(data, { ok: true, closed: true });
      assert.equal(await statusOf(table, id), 'closed');
      assert.deepEqual(closed, [{ vacancy: [], order: [], [type]: [id] }], 'пост в группе — «Набор закрыт»');
      assert.equal((await openReports(type, id)).length, 0, 'разбирать админу нечего');
      assert.equal(told.length, 1);
      assert.match(told[0].text, /^🔒 <b>Закрыл по жалобе<\/b>/);
      assert.match(told[0].text, /Повар &lt;в кафе&gt;/);
      assert.ok(buttonsOf(told[0]).some((data) => /^rp:back:\d+$/.test(data)), 'вернуть можно одной кнопкой');
      const log = await db.query('SELECT action, actor FROM moderation_log WHERE listing_type = $1 AND listing_id = $2', [type, id]);
      assert.deepEqual(log.rows, [{ action: 'closed', actor: 'bot' }]);
    }
  }
});

test('«мой номер, объявления не давал» — рядом кнопка «закрыть всё с номера и больше не брать»', async () => {
  await send(`vacancies/${await make('vacancies')}`, { kind: 'mine' }, 'а1');
  assert.ok(buttonsOf(told[0]).includes('fd:ban:700123456'));
  await send(`vacancies/${await make('vacancies')}`, { kind: 'filled' }, 'а2');
  assert.ok(!buttonsOf(told[1]).some((data) => data.startsWith('fd:ban')), 'работодателя, который нашёл людей, не блокируем');
});

test('поданное на сайте, закреплённое и платную рекламу одна жалоба не снимает', async () => {
  for (const options of [{ imported: false }, { pinned: 1 }, { ad: true }]) {
    told.length = 0;
    const id = await make('vacancies', options);
    const { data } = await send(`vacancies/${id}`, { kind: 'mine' }, `х${JSON.stringify(options)}`);
    assert.deepEqual(data, { ok: true, closed: false }, JSON.stringify(options));
    assert.equal(await statusOf('vacancies', id), 'open');
    assert.match(told[0].text, /^⚑ <b>Жалоба<\/b>/);
    assert.deepEqual(buttonsOf(told[0]).map((data) => data.replace(/\d+$/, 'N')), ['rp:hide:N', 'rp:keep:N', 'fd:ban:N']);
  }
});

test('один человек за сутки сам снимает не больше трёх: дальше решает админ', async () => {
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await send(`vacancies/${await make('vacancies')}`, { kind: 'filled' }, 'вредитель')).data.closed, true);
  }
  const id = await make('vacancies');
  assert.equal((await send(`vacancies/${id}`, { kind: 'mine' }, 'вредитель')).data.closed, false);
  assert.equal(await statusOf('vacancies', id), 'open');
  assert.equal((await send(`vacancies/${id}`, { kind: 'mine' }, 'другой')).data.closed, true, 'у другого человека свой счёт');
});

test('«место занято» и «номер не тот»: закрываем, когда так сказали двое', async () => {
  const id = await make('vacancies');
  assert.equal((await send(`vacancies/${id}`, { kind: 'taken' }, 'первый')).data.closed, false);
  assert.equal((await send(`vacancies/${id}`, { kind: 'wrong' }, 'первый')).data.closed, false, 'тот же человек второй раз');
  assert.equal(await statusOf('vacancies', id), 'open');
  assert.equal((await send(`vacancies/${id}`, { kind: 'wrong' }, 'второй')).data.closed, true);
  assert.equal(await statusOf('vacancies', id), 'closed');
  assert.equal((await openReports('vacancy', id)).length, 0);
});

test('об одном и том же объявлении от одного человека админу пишем один раз', async () => {
  const id = await make('vacancies');
  await send(`vacancies/${id}`, { kind: 'taken' }, 'повтор');
  await send(`vacancies/${id}`, { kind: 'taken' }, 'повтор');
  assert.equal(told.length, 1);
  assert.equal((await openReports('vacancy', id)).length, 1);
});

test('обман и «другое» решает админ, свои слова человека — в сообщении', async () => {
  const id = await make('vacancies');
  assert.equal((await send(`vacancies/${id}`, { kind: 'scam', reason: 'просят <500> сом' }, 'о1')).data.closed, false);
  assert.match(told[0].text, /Просят деньги вперёд или обманывают: просят &lt;500&gt; сом/);
  assert.equal((await send(`vacancies/${id}`, { kind: 'scam' }, 'о2')).data.closed, false, 'и вдвоём обман сам не закрывает');
  assert.equal((await send(`vacancies/${id}`, { kind: 'other' }, 'о3')).status, 400, '«другое» без слов — не жалоба');
  assert.equal((await send(`vacancies/${id}`, {}, 'о3')).status, 400);
  assert.equal((await send(`vacancies/${id}`, { kind: 'constructor' }, 'о3')).status, 400);
  // Старая вкладка шлёт одну причину без вида.
  assert.equal((await send(`vacancies/${id}`, { reason: 'грубят' }, 'о4')).status, 201);
  assert.match(told.at(-1).text, /Причина: грубят/);
  assert.equal((await send('vacancies/999999', { kind: 'mine' }, 'о5')).status, 404);
});

test('админ вернул закрытое по жалобе — само оно больше не закроется', async () => {
  const id = await make('vacancies');
  await send(`vacancies/${id}`, { kind: 'mine' }, 'в1');
  const back = buttonsOf(told[0]).find((data) => data.startsWith('rp:back'));
  const said = [];
  const deps = { answer: async (_id, text) => said.push(text), edit: async (_chat, _message, extra) => said.push(extra) };
  const press = (data) => reports.onCallback({ id: 'q', data, message: { chat: { id: 1 }, message_id: 5 } }, deps);
  assert.equal(await press(back), true);
  assert.equal(await statusOf('vacancies', id), 'open');
  assert.match(said[0], /Вернул/);
  assert.equal((await send(`vacancies/${id}`, { kind: 'mine' }, 'в2')).data.closed, false);
  assert.equal(await statusOf('vacancies', id), 'open');

  // «Оставить» и «Закрыть» под сообщением о жалобе.
  const [hide, keep] = buttonsOf(told.at(-1));
  assert.equal(await press(keep), true);
  assert.equal(await statusOf('vacancies', id), 'open');
  assert.equal((await openReports('vacancy', id)).length, 0);
  await press(hide);
  assert.equal(await statusOf('vacancies', id), 'open', 'уже решённую жалобу старая кнопка не перерешает');

  const other = await make('vacancies', { imported: false });
  await send(`vacancies/${other}`, { kind: 'scam' }, 'в3');
  await press(buttonsOf(told.at(-1))[0]);
  assert.equal(await statusOf('vacancies', other), 'closed');
  const { hiddenByAdmin } = requireSrc('moderation.js');
  assert.equal(await hiddenByAdmin('vacancy', other), true, 'автор сам уже не откроет');
  assert.equal(await press('zz:1'), false, 'чужая кнопка');
});

test('в базе не адрес человека, а отпечаток', async () => {
  const id = await make('vacancies');
  await send(`vacancies/${id}`, { kind: 'taken' }, '203.0.113.7');
  const { rows } = await db.query('SELECT visitor, kind FROM reports WHERE listing_id = $1', [id]);
  assert.equal(rows[0].kind, 'taken');
  assert.match(rows[0].visitor, /^[0-9a-f]{24}$/);
});

// Страница «Как убрать объявление» (/ubrat): человеку звонят по объявлению, которого он не давал, — он
// вводит свой номер и видит, что с ним висит на сайте (владелец, 25 декабря 2026).
test('по номеру находятся его открытые объявления, и видно, какое закроется сразу', async () => {
  const find = async (phone) => {
    const res = await fetch(`${base}/mine/find`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-who': 'n' },
      body: JSON.stringify({ phone }),
    });
    return { status: res.status, data: await res.json() };
  };
  await db.query("UPDATE vacancies SET status = 'closed'");
  await db.query("UPDATE orders SET status = 'closed'");
  const own = await make('vacancies');
  const order = await make('orders');
  const site = await make('vacancies', { imported: false });
  const ad = await make('vacancies', { ad: true });
  await db.query("UPDATE vacancies SET whatsapp_phone = '0700 12-34-56' WHERE id = $1", [own]);
  const other = await make('vacancies');
  await db.query("UPDATE vacancies SET whatsapp_phone = '+996555000111' WHERE id = $1", [other]);

  const { status, data } = await find('0700 123 456');
  assert.equal(status, 200);
  assert.deepEqual(
    data.listings.map((l) => [l.type, l.id, l.instant]).sort(),
    [['order', order, true], ['vacancy', own, true], ['vacancy', site, false], ['vacancy', ad, false]].sort()
  );
  assert.ok(data.listings.every((l) => l.title && l.city && l.created_at));
  assert.ok(!JSON.stringify(data).includes('700123456'), 'сам номер в ответе не повторяем');
  assert.deepEqual((await find('+996 777 777 777')).data.listings, []);
  assert.equal((await find('12345')).status, 400);
  assert.equal((await find({ $ne: 1 })).status, 400);
});

test('«объявление не моё» — номер месяц не берём из групп; «вернуть» снимает запрет, «нашли людей» не запрещает', async () => {
  const blocked = async () => (await db.query('SELECT phone FROM blocked_phones WHERE expires_at > NOW()')).rows.map((r) => r.phone);
  await db.query('DELETE FROM blocked_phones');
  await send(`vacancies/${await make('vacancies')}`, { kind: 'filled' }, 'б1');
  assert.deepEqual(await blocked(), []);
  await send(`vacancies/${await make('vacancies')}`, { kind: 'mine' }, 'б2');
  assert.deepEqual(await blocked(), [PHONE]);
  assert.match(told.at(-1).text, /Из групп посты с этим номером 30 дней не беру\./);
  const deps = { answer: async () => {}, edit: async () => {} };
  const back = buttonsOf(told.at(-1)).find((data) => data.startsWith('rp:back'));
  await reports.onCallback({ id: 'q', data: back, message: { chat: { id: 1 }, message_id: 5 } }, deps);
  assert.deepEqual(await blocked(), []);
  // Не закрылось само — и запрета нет: сначала решит админ.
  await send(`vacancies/${await make('vacancies', { imported: false })}`, { kind: 'mine' }, 'б3');
  assert.deepEqual(await blocked(), []);
});
