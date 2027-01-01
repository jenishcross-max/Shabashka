// Закрытие копий (src/staleListings.js, closeRepeats). 12 ноября 2026 из 2104
// открытых вакансий 961 были копиями: тот же номер и тот же заголовок, по
// 20–40 штук с одного номера. В разделе «Для студентов» 21 из 51 — одно и то
// же «Продавец-консультант». Повтор теперь поднимает старую карточку (см.
// repeatOf в telegram/imports.js), а копии, что уже висят, закрывает этот проход.
// PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const stale = requireSrc('staleListings.js');

let owner;
test.before(async () => {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Бот', 'bot@test.kg', '+996700000001', 'x', true, 'admin') RETURNING id`
  );
  owner = rows[0].id;
});

async function vacancy(title, phone, { daysAgo = 0, imported = true, pinned = 0 } = {}) {
  const { rows } = await db.query(
    `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience,
                            whatsapp_phone, is_imported, pinned, created_at)
     VALUES ($1, $2, 'Описание', 'Другое', 'full_time', 'Бишкек', 'offline', 'no_experience', $3, $4, $5,
             NOW() - make_interval(days => $6::int)) RETURNING id`,
    [owner, title, phone, imported, pinned, daysAgo]
  );
  return rows[0].id;
}

const linked = async (vacancyId, { isAd = false } = {}) =>
  (
    await db.query(
      `INSERT INTO imported_listings (source, raw_text, status, vacancy_id, is_ad)
       VALUES ('group', 'текст', 'published', $1, $2) RETURNING id`,
      [vacancyId, isAd]
    )
  ).rows[0].id;

const status = async (id) => (await db.query('SELECT status FROM vacancies WHERE id = $1', [id])).rows[0].status;

test('копии с того же номера и с тем же заголовком закрываются, свежая остаётся', async () => {
  const oldest = await vacancy('Продавец-консультант', '+996 500 000 104', { daysAgo: 9 });
  const older = await vacancy('ПРОДАВЕЦ консультант!', '0500000104', { daysAgo: 5 });
  const newest = await vacancy('Продавец-консультант', '+996500000104', { daysAgo: 1 });
  const importOld = await linked(oldest);
  // Другой заголовок у того же номера — другая вакансия.
  const cashier = await vacancy('Кассир', '+996500000104', { daysAgo: 3 });
  // Поданное на сайте и закреплённое (за него заплатили) не трогаем.
  const site = await vacancy('Продавец-консультант', '+996500000104', { daysAgo: 4, imported: false });
  const pinned = await vacancy('Продавец-консультант', '+996500000104', { daysAgo: 6, pinned: 1 });
  // Платная реклама поднимается и снимается по-своему (adRaises.js).
  const paidA = await vacancy('Официант', '+996700999888', { daysAgo: 4 });
  const paidB = await vacancy('Официант', '+996700999888', { daysAgo: 2 });
  await linked(paidA, { isAd: true });
  // Без номера — не знаем, тот ли это работодатель.
  const noPhoneA = await vacancy('Грузчик', '', { daysAgo: 4 });
  const noPhoneB = await vacancy('Грузчик', '', { daysAgo: 2 });

  assert.equal(await stale.closeRepeats(), 2);
  assert.equal(await status(oldest), 'closed');
  assert.equal(await status(older), 'closed');
  assert.equal(await status(newest), 'open');
  for (const id of [cashier, site, pinned, paidA, paidB, noPhoneA, noPhoneB]) assert.equal(await status(id), 'open', `#${id}`);

  // «🔎 Найти» по старому посту найдёт оставшуюся карточку.
  const { rows } = await db.query('SELECT vacancy_id FROM imported_listings WHERE id = $1', [importOld]);
  assert.equal(rows[0].vacancy_id, newest);

  assert.equal(await stale.closeRepeats(), 0, 'второй проход ничего не трогает');
  // Строка «🧹 Убрано сегодня» в сводке (см. summary.js).
  const { rows: counted } = await db.query("SELECT SUM(n)::int AS n FROM bot_counters WHERE key = 'tidy.repeats'");
  assert.equal(counted[0].n, 2);
});

test('свежей считается поднятая, а не созданная последней', async () => {
  const bumped = await vacancy('Курьерлерди жумушка алабыз', '0700000205', { daysAgo: 15 });
  await db.query("UPDATE vacancies SET bumped_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [bumped]);
  const created = await vacancy('Курьерлерди жумушка алабыз', '0700000205', { daysAgo: 2 });
  assert.equal(await stale.closeRepeats(), 1);
  assert.equal(await status(bumped), 'open');
  assert.equal(await status(created), 'closed');
});

// Ревью 3 декабря 2026: копии заказов и старой рекламы висели дальше — у одного
// номера 25 открытых объявлений.
test('копии заказов закрываются так же', async () => {
  const order = async (daysAgo) =>
    (
      await db.query(
        `INSERT INTO orders (user_id, title, description, category, city, whatsapp_phone, is_imported, created_at)
         VALUES ($1, 'Керек жумушчу', 'Описание', 'Другое', 'Бишкек', '0555 100 200', true, NOW() - make_interval(days => $2::int))
         RETURNING id`,
        [owner, daysAgo]
      )
    ).rows[0].id;
  const old = await order(3);
  const fresh = await order(1);
  const { rows } = await db.query(
    "INSERT INTO imported_listings (source, status, order_id) VALUES ('channel', 'published', $1) RETURNING id",
    [old]
  );
  assert.equal(await stale.closeRepeats(), 1);
  const statuses = await db.query('SELECT id, status FROM orders ORDER BY id');
  assert.deepEqual(statuses.rows, [{ id: old, status: 'closed' }, { id: fresh, status: 'open' }]);
  assert.equal((await db.query('SELECT order_id FROM imported_listings WHERE id = $1', [rows[0].id])).rows[0].order_id, fresh);
});

test('копия платной рекламы — только старше недели, без поднятий впереди и когда есть свежее', async () => {
  const ad = async (title, daysAgo) => {
    const id = await vacancy(title, '+996500160633', { daysAgo });
    const importId = await linked(id, { isAd: true });
    await db.query('UPDATE imported_listings SET created_at = NOW() - make_interval(days => $2::int) WHERE id = $1', [importId, daysAgo]);
    return { id, importId };
  };
  const old = await ad('Бариста в кофейню', 12);
  const raised = await ad('Бариста в кофейню', 9);
  const week = await ad('Бариста в кофейню', 5);
  const fresh = await ad('Бариста в кофейню', 1);
  const only = await ad('Повар в кофейню', 15);
  await db.query(
    "INSERT INTO ad_raises (import_id, chat_id, due_at) VALUES ($1, 1, NOW() + INTERVAL '1 day')",
    [raised.importId]
  );

  assert.equal(await stale.closeRepeats(), 1);
  assert.equal(await status(old.id), 'closed');
  for (const { id } of [raised, week, fresh, only]) assert.equal(await status(id), 'open', `#${id}`);
  const { rows } = await db.query('SELECT vacancy_id FROM imported_listings WHERE id = $1', [old.importId]);
  assert.equal(rows[0].vacancy_id, old.id, 'у рекламы своя карточка: в «📣 Реклама» она остаётся собой');
});

// 21 декабря 2026 владелец: «там очень много старых вакансий». Из 461 открытой 141 была старше двух
// недель. Закрываем порциями: бот за проход правит не больше 40 постов в группе (PER_PASS).
test('старое из чатов закрывается: вакансия — через две недели, заказ — через неделю, порциями', async () => {
  for (const table of ['vacancies', 'orders']) await db.query(`UPDATE ${table} SET status = 'closed'`); // из тестов выше
  const closedIds = [];
  stale.setOnClosed(async (ids) => closedIds.push(ids));
  const old = [];
  for (let i = 0; i < 32; i += 1) old.push(await vacancy(`Старая ${i}`, `07770000${10 + i}`, { daysAgo: 60 - i }));
  const fresh = await vacancy('Свежая', '0777000099', { daysAgo: 13 });
  const bumped = await vacancy('Поднятая', '0777000098', { daysAgo: 40 });
  await db.query("UPDATE vacancies SET bumped_at = NOW() - INTERVAL '3 days' WHERE id = $1", [bumped]);
  const site = await vacancy('С сайта', '0777000097', { daysAgo: 40, imported: false });
  const pinned = await vacancy('Закреплённая', '0777000096', { daysAgo: 40, pinned: 1 });
  const order = async (daysAgo) =>
    (
      await db.query(
        `INSERT INTO orders (user_id, title, description, category, city, whatsapp_phone, is_imported, created_at)
         VALUES ($1, 'Разгрузить', 'Описание', 'Другое', 'Бишкек', $3, true, NOW() - make_interval(days => $2::int)) RETURNING id`,
        [owner, daysAgo, `05550000${10 + daysAgo}`]
      )
    ).rows[0].id;
  const oldOrder = await order(8);
  const freshOrder = await order(6);

  assert.deepEqual(await stale.closeStale(), { vacancies: 30, orders: 1 });
  assert.deepEqual([...closedIds[0].vacancy].sort((a, b) => a - b), old.slice(0, 30), 'сначала самые старые');
  assert.deepEqual(closedIds[0].order, [oldOrder]);
  assert.deepEqual(await stale.closeStale(), { vacancies: 2, orders: 0 }, 'остальные — следующим проходом');
  for (const id of [fresh, bumped, site, pinned]) assert.equal(await status(id), 'open', `#${id}`);
  assert.equal((await db.query('SELECT status FROM orders WHERE id = $1', [freshOrder])).rows[0].status, 'open');
  stale.setOnClosed(null);
});

// 19 декабря 2026 владелец оставил три группы; вышедшее из убранных висело дальше, и по номерам
// отвечали «я такого не выкладывал» (21 декабря: «многие номера неправильные»).
test('объявления из убранных групп закрываются, если их нет в оставшихся', async () => {
  const from = (id, link, isAd = false) =>
    db.query(
      `INSERT INTO imported_listings (source, raw_text, status, vacancy_id, source_link, is_ad) VALUES ('channel', 'текст', 'published', $1, $2, $3)`,
      [id, link, isAd]
    );
  const card = async (phone, links, opts = {}) => {
    const id = await vacancy('Швея', phone, opts);
    for (const link of links) await from(id, link, opts.ad);
    return id;
  };
  const alien = await card('+996700300001', ['https://t.me/shveyiabishkek/10']);
  const twice = await card('+996700300002', ['https://t.me/Jumush_BishkekKg/11', 'https://t.me/shveya_bishkekkg/12']);
  const both = await card('+996700300003', ['https://t.me/Jumush_BishkekKg/13', 'https://t.me/bishkek_jumush/14']);
  const good = await card('+996700300004', ['https://t.me/Rabota_Bishkeke/15']);
  const channel = await card('+996700300005', ['https://t.me/bishkekfoodwork/16']);
  const unknown = await card('+996700300006', [null]);
  const paid = await card('+996700300007', ['https://t.me/Jumush_BishkekKg/17'], { ad: true });
  const pinned = await card('+996700300008', ['https://t.me/Jumush_BishkekKg/18'], { pinned: 1 });
  let told = null;
  stale.setOnClosed(async (closed) => {
    told = closed;
  });
  assert.equal(await stale.closeRemoved(), 2);
  stale.setOnClosed(null);
  assert.deepEqual([...told.vacancy].sort((a, b) => a - b), [alien, twice], 'пост в группе станет «Набор закрыт»');
  for (const id of [both, good, channel, unknown, paid, pinned]) assert.equal(await status(id), 'open', `#${id}`);
  assert.equal(await stale.closeRemoved(), 0);
});

// 1 января 2027: «жумуш керек» вышло заказом с номером человека, который сам ищет работу. Вышедшее
// раньше сверяем с самим сообщением (seekers.js).
test('вакансии и заказы, вышедшие из просьбы о работе, закрываются', async () => {
  const from = async (raw, { isAd = false, ...opts } = {}) => {
    const id = await vacancy('Подработка', '+996700400001', opts);
    await db.query(
      `INSERT INTO imported_listings (source, raw_text, status, vacancy_id, is_ad) VALUES ('channel', $2, 'published', $1, $3)`,
      [id, raw, isAd]
    );
    return id;
  };
  const turned = await from('Эртенкиге жумуш керек 3 балабыз 0700400001');
  const real = await from('Эртенкиге 3 бала керек 0700400002');
  const paid = await from('Ищу работу поваром 0700400003', { isAd: true });
  const pinned = await from('Ищу работу поваром 0700400004', { pinned: 1 });
  const site = await vacancy('Ищу работу', '+996700400005', { imported: false });
  let told = null;
  stale.setOnClosed(async (closed) => {
    told = closed;
  });
  assert.equal(await stale.closeSeekers(), 1);
  stale.setOnClosed(null);
  assert.deepEqual(told.vacancy, [turned], 'пост в группе станет «Набор закрыт»');
  assert.equal(await status(turned), 'closed');
  for (const id of [real, paid, pinned, site]) assert.equal(await status(id), 'open', `#${id}`);

  // Админ открыл снова — второй раз не закрываем.
  await db.query(`UPDATE vacancies SET status = 'open' WHERE id = $1`, [turned]);
  assert.equal(await stale.closeSeekers(), 0);
});
