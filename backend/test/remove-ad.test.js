// «🗑 Удалить все посты» у рекламы (см. src/telegram/adRemoval.js и src/social/removal.js). Владелец,
// 24 декабря 2026: «реклама выходила 6 дней, они нашли человека — и чтобы одной кнопкой всё удалить».
// В тот день бот оставил оба поста в Threads и промолчал про второй ролик в Instagram: он вышел при
// поднятии, а удаление знало только о первом.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at, chat, statsStub } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

process.env.THREADS_USER_ID = '111';
process.env.INSTAGRAM_USER_ID = '222';
process.env.INSTAGRAM_DELETE_TOKEN = 'ключ-facebook';

const db = memoryDb();
const tg = chat();

// Что ответит Meta: по умолчанию удаляет всё.
const calls = [];
const ok = (body) => ({ body });
const denied = { status: 403, body: { error: { message: 'Application does not have permission for this action', code: 10 } } };
const absent = { status: 400, body: { error: { message: 'Unsupported get request. Object does not exist', code: 100, error_subcode: 33 } } };
let respond = () => ok({ success: true });
global.fetch = async (url, options = {}) => {
  const u = new URL(String(url));
  const call = {
    method: options.method || 'GET',
    host: u.host,
    id: u.pathname.split('/').pop(),
    token: (options.body ? new URLSearchParams(String(options.body)) : u.searchParams).get('access_token'),
  };
  calls.push(call);
  const { status = 200, body = {} } = respond(call);
  return { ok: status < 400, status, json: async () => body };
};

const social = {};
const requireSrc = install({
  [at('social/index.js')]: social,
  [at('db/index.js')]: db,
  [at('social/tokens.js')]: { get: (platform) => (platform === 'threads' ? 'th' : 'ig') },
  [at('telegram/api.js')]: tg.api,
  [at('telegram/feedStats.js')]: statsStub().feedStats,
  [at('telegram/adGroups.js')]: { firstPost: async () => null, repeat: async () => ({ queued: 0 }) },
});
const removal = requireSrc('social/removal.js');
const instagram = requireSrc('social/instagram.js');
Object.assign(social, removal, { adTracker: requireSrc('social/adTracker.js') });
const raises = requireSrc('telegram/adRaises.js');
const adRemoval = requireSrc('telegram/adRemoval.js');
const keys = requireSrc('social/removalKeys.js');

const text = (lines) => lines.join('\n');
const deleted = () => calls.filter((c) => c.method === 'DELETE').map((c) => `${c.host}/${c.id}`);

// Реклама, как она лежит в базе после шести поднятий: первый пост — у объявления, посты Threads — в кампании,
// ролики поднятий — только в результате поднятия.
async function raisedAd(prefix, count = 6) {
  const { rows } = await db.query(
    `INSERT INTO imported_listings (source, raw_text, parsed, status, is_ad, tg_chat_id, threads_post_id, instagram_media_id, published_at)
     VALUES ('telegram', 'Промоутер', '{"title":"Промоутер"}', 'published', true, 42, $1, $2, NOW()) RETURNING *`,
    [`${prefix}t0`, `${prefix}i0`]
  );
  const [ad] = rows;
  const campaign = await db.query(
    "INSERT INTO ad_campaigns (chat_id, import_id, title, threads_text) VALUES (42, $1, 'Промоутер', 'т') RETURNING id",
    [ad.id]
  );
  for (let i = 0; i <= count; i += 1) {
    await db.query('INSERT INTO ad_posts (campaign_id, threads_post_id) VALUES ($1, $2)', [campaign.rows[0].id, `${prefix}t${i}`]);
    if (!i) continue;
    await db.query("INSERT INTO ad_raises (import_id, chat_id, due_at, status, result) VALUES ($1, 42, NOW(), 'done', $2)", [
      ad.id,
      JSON.stringify({ site: true, threads: { posted: true, id: `${prefix}t${i}` }, instagram: { posted: true, id: `${prefix}i${i}` } }),
    ]);
  }
  await db.query("INSERT INTO ad_raises (import_id, chat_id, due_at, status) VALUES ($1, 42, NOW(), 'cancelled')", [ad.id]);
  return ad;
}

test('одна кнопка удаляет все посты рекламы: первый и шесть поднятий, в Threads и в Instagram', async () => {
  const ad = await raisedAd('a');
  calls.length = 0;
  const { lines, left } = await adRemoval.run(ad);
  assert.equal(left, 0);
  assert.deepEqual(
    deleted().sort(),
    [
      ...Array.from({ length: 7 }, (_, i) => `graph.facebook.com/ai${i}`),
      ...Array.from({ length: 7 }, (_, i) => `graph.threads.net/at${i}`),
    ],
    'каждый пост — один раз'
  );
  assert.equal(calls.find((c) => c.host === 'graph.facebook.com').token, 'ключ-facebook', 'в Instagram — своим ключом');
  assert.equal(calls.find((c) => c.host === 'graph.threads.net').token, 'th');
  assert.equal(text(lines), '🧵 Threads: удалил все посты — 7.\n📸 Instagram: удалил все посты — 7.');
});

test('пост уже убрали руками — это не ошибка, и так и говорим', async () => {
  const ad = await raisedAd('b', 1);
  respond = (c) => (c.id.endsWith('0') ? absent : ok({ success: true }));
  const { lines, left } = await adRemoval.run(ad);
  respond = () => ok({ success: true });
  assert.equal(left, 0);
  assert.equal(text(lines), '🧵 Threads: удалил 1, ещё 1 уже не было.\n📸 Instagram: удалил 1, ещё 1 уже не было.');
});

test('ключу не дали права: ссылка на каждый оставшийся пост и что с этим делать', async () => {
  const ad = await raisedAd('c', 2);
  respond = (c) => {
    if (c.method === 'DELETE') return c.host === 'graph.threads.net' ? denied : ok({ success: true });
    return ok({ permalink: `https://www.threads.com/post/${c.id}` });
  };
  const { lines, left } = await adRemoval.run(ad);
  respond = () => ok({ success: true });
  assert.equal(left, 3);
  assert.match(text(lines), /⚠️ 🧵 Threads: удалил 0 из 3\. У ключа нет права удалять/);
  for (const i of [0, 1, 2]) assert.ok(text(lines).includes(`<a href="https://www.threads.com/post/ct${i}">${i + 1}</a>`));
  assert.match(text(lines), /📸 Instagram: удалил все посты — 3\./);
});

test('ключа Facebook нет — в Instagram не ходим удалять, а даём ссылки на все ролики', async () => {
  const ad = await raisedAd('d', 1);
  delete process.env.INSTAGRAM_DELETE_TOKEN;
  assert.equal(instagram.canRemove(), false);
  respond = (c) => (c.method === 'DELETE' ? ok({ success: true }) : ok({ permalink: `https://www.instagram.com/reel/${c.id}/` }));
  calls.length = 0;
  const { lines, left } = await adRemoval.run(ad);
  process.env.INSTAGRAM_DELETE_TOKEN = 'ключ-facebook';
  respond = () => ok({ success: true });
  assert.equal(left, 2);
  assert.ok(!deleted().some((d) => d.startsWith('graph.facebook.com')));
  assert.match(text(lines), /⚠️ 📸 Instagram: удалил 0 из 2\. Нет ключа Facebook/);
  assert.ok(text(lines).includes('https://www.instagram.com/reel/di0/') && text(lines).includes('https://www.instagram.com/reel/di1/'));
});

// Поднятие ждёт очереди Threads десятки минут. Рекламу за это время могли снять — и пост вышел бы после
// удаления, уже без единой кнопки, которая его убирает.
test('рекламу сняли, пока поднятие было в пути, — вышедшее сразу удаляется', async () => {
  const ad = await raisedAd('e', 0);
  await db.query("INSERT INTO ad_raises (import_id, chat_id, due_at) VALUES ($1, 42, NOW())", [ad.id]);
  const reports = [];
  social.raiseAd = async () => {
    await db.query("UPDATE imported_listings SET status = 'rejected' WHERE id = $1", [ad.id]);
    return { threads: { posted: true, id: 'поздний-тред' }, instagram: { posted: true, id: 'поздний-ролик' } };
  };
  calls.length = 0;
  await (await raises.tick({ report: async (chatId, t) => reports.push(t), siteLink: () => 'x' })).done;
  assert.deepEqual(deleted().map(decodeURIComponent).sort(), ['graph.facebook.com/поздний-ролик', 'graph.threads.net/поздний-тред']);
  assert.deepEqual(reports, [], 'о поднятии снятой рекламы не пишем');
});

// Обычное объявление по «🗑»: пост в Threads — всегда, ролик — только если он целиком про это объявление.
test('обычное объявление: ролик с соседями остаётся и даём ссылку, свой ролик удаляется', async () => {
  respond = (c) => (c.method === 'DELETE' ? ok({ success: true }) : ok({ permalink: 'https://www.instagram.com/reel/X/' }));
  calls.length = 0;
  const shared = await removal.unpublish({ threadsPostId: '5', instagramMediaId: '6', keepReel: true });
  assert.deepEqual(deleted(), ['graph.threads.net/5']);
  assert.equal(shared.threads.removed, true);
  assert.deepEqual([shared.instagram.removed, shared.instagram.link], [false, 'https://www.instagram.com/reel/X/']);

  calls.length = 0;
  const own = await removal.unpublish({ instagramMediaId: '6' });
  assert.deepEqual(deleted(), ['graph.facebook.com/6']);
  assert.equal(own.instagram.removed, true);
  assert.equal(own.threads, null);
});

test('отчёт за сутки по снятой рекламе не приходит, а просмотры перед удалением сохранены', async () => {
  const ad = await raisedAd('f', 0);
  const open = async () => {
    const seen = [];
    await db.query("UPDATE ad_campaigns SET created_at = NOW() - INTERVAL '25 hours' WHERE import_id = $1", [ad.id]);
    social.adTracker.start({ onReport: async (c) => seen.push(c.import_id), onWarn: async () => {}, onDenied: async () => {} });
    await social.adTracker.tick();
    return seen;
  };
  respond = (c) => (c.id === 'insights' ? ok({ data: [{ name: 'views', values: [{ value: 840 }] }] }) : ok({ success: true }));
  calls.length = 0;
  await adRemoval.run(ad);
  assert.ok(calls.findIndex((c) => c.id === 'insights') < calls.findIndex((c) => c.method === 'DELETE'), 'сначала числа, потом удаление');
  const { rows } = await db.query('SELECT p.views FROM ad_posts p JOIN ad_campaigns c ON c.id = p.campaign_id WHERE c.import_id = $1', [ad.id]);
  assert.equal(rows[0].views, 840);
  await db.query("UPDATE imported_listings SET status = 'rejected' WHERE id = $1", [ad.id]);
  assert.ok(!(await open()).includes(ad.id));
  respond = () => ok({ success: true });
});

// Первый пост рекламы тоже ждёт очереди: сняли раньше, чем он вышел, — убираем вслед.
test('пост вышел уже после снятия — late удаляет его, а у живой рекламы не трогает', async () => {
  const ad = await raisedAd('g', 0);
  calls.length = 0;
  assert.equal(await adRemoval.late(ad.id, { threads: ['новый'] }), null);
  assert.deepEqual(deleted(), []);
  await db.query("UPDATE imported_listings SET status = 'rejected' WHERE id = $1", [ad.id]);
  const late = await adRemoval.late(ad.id, { threads: ['новый'] });
  assert.equal(text(late.lines), '🧵 Threads: удалил пост.');
  assert.deepEqual(deleted().map(decodeURIComponent), ['graph.threads.net/новый']);
});

// Проверить ключи удалением нельзя, поэтому спрашиваем права — и тем же путём узнаём, что ключ Facebook видит
// наш Instagram: номера постов у двух ключей должны совпадать.
test('ключи: бот сам узнаёт, что удаление заработало, и пишет об этом один раз', async () => {
  const store = {};
  const settings = { getSetting: async (k) => store[k] || null, setSetting: async (k, v) => (store[k] = v) };
  const sent = [];
  const notify = async (t) => sent.push(t);
  const answers = (threadsScopes, igPermission, seesMedia = true) => (c) => {
    if (c.id === 'debug_token') return ok({ data: { scopes: threadsScopes } });
    if (c.id === 'media') return ok({ data: [{ id: '1801' }] });
    if (c.id === '1801') return seesMedia ? ok({ id: '1801' }) : absent;
    if (c.id === 'permissions') return ok({ data: [{ permission: 'instagram_manage_contents', status: igPermission }] });
    return {};
  };
  delete process.env.INSTAGRAM_DELETE_TOKEN;
  respond = answers(['threads_basic'], 'granted');
  await keys.announce(settings, notify);
  assert.deepEqual(sent, [], 'удалять нечем, как и раньше, — молчим');
  assert.match(text(await keys.lines()), /🧵 Threads — ⚠️ у ключа нет права удалять\n📸 Instagram — ⚠️ нет ключа Facebook/);

  process.env.INSTAGRAM_DELETE_TOKEN = 'ключ-facebook';
  respond = answers(['threads_basic', 'threads_delete'], 'granted', false);
  assert.match(text(await keys.lines()), /📸 Instagram — ⚠️ ключ Facebook не видит наш Instagram/);
  respond = answers(['threads_basic', 'threads_delete'], 'declined');
  assert.match(text(await keys.lines()), /📸 Instagram — ⚠️ у ключа нет права удалять/);

  respond = answers(['threads_basic', 'threads_delete'], 'granted');
  await keys.announce(settings, notify);
  await keys.announce(settings, notify);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /🧵 Threads — ✅ удаляю сам\n📸 Instagram — ✅ удаляю сам/);

  respond = () => ({ status: 500, body: { error: { message: 'сбой', code: 999 } } });
  await keys.announce(settings, notify);
  assert.equal(sent.length, 1, 'Meta не ответила — не повод пугать');
  respond = answers(['threads_basic'], 'granted');
  await keys.announce(settings, notify);
  assert.match(sent[1], /🧵 Threads — ⚠️ у ключа нет права удалять/);
  assert.ok(!sent.join().includes('ключ-facebook'));
  respond = () => ok({ success: true });
});
