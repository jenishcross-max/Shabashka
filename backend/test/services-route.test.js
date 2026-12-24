// Услуги через HTTP: подача с прайсом, проверка в боте и кто что видит, пока её нет
// (routes/ads.js, adsRepo.js). База — PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const storage = {
  configured: true,
  newPath: (userId) => `u${userId}/x.jpg`,
  publicUrl: (path) => `https://cdn.test/${path}`,
  signUpload: async () => '',
  remove: async () => {},
};
const pass = (_req, _res, next) => next();
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('photoStorage.js')]: storage,
  [at('rateLimit.js')]: new Proxy({}, { get: (_t, key) => (key === 'visitor' ? () => '' : pass) }),
  [at('telegram/notify.js')]: { ADMIN_IDS: new Set(), isAllowed: () => false, notifyAdmins: async () => {} },
});

const { signToken } = requireSrc('middleware/auth.js');
const repo = requireSrc('adsRepo.js');
const serviceEvents = requireSrc('serviceEvents.js');
const submitted = [];
serviceEvents.onSubmitted((ad) => submitted.push(ad));

const app = express();
app.use(express.json());
app.use('/api/ads', requireSrc('routes/ads.js'));
app.use('/api/conversations', requireSrc('routes/conversations.js'));
app.use('/api/home', requireSrc('routes/home.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
let master;
let guest;
let admin;
test.before(async () => {
  await db.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false');
  await db.query('ALTER TABLE vacancies ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false');
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
  const user = async (name, n, role = 'customer') =>
    (
      await db.query(
        `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
         VALUES ($1, $2, $3, 'x', true, $4) RETURNING *`,
        [name, `srv${n}@test.kg`, `+99670000200${n}`, role]
      )
    ).rows[0];
  master = await user('Нурлан', 1);
  guest = await user('Айгуль', 2);
  admin = await user('Админ', 3, 'admin');
});
test.after(() => server.close());

async function call(path, { as, method, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: `Bearer ${signToken(as)}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
}

const photo = (n = 0) => `u${master.id}/123e4567-e89b-42d3-a456-00000000000${n}.jpg`;
const service = (extra = {}) => ({
  kind: 'service',
  category: 'repair',
  title: 'Шпаклёвка и покраска',
  description: 'Инструмент свой',
  prices: [
    { name: 'Шпаклёвка стен', price: 100, unit: 'm2' },
    { name: 'Покраска', price: 80, unit: 'm2' },
  ],
  city: 'Бишкек',
  address: 'Асанбай',
  whatsapp_phone: '0700 123 456',
  photos: [photo()],
  ...extra,
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function submit(extra) {
  const res = await call('/ads', { as: master, body: service(extra) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await tick();
  return res.body.ad;
}
const inFeed = async (id) => (await call('/ads?kind=service&limit=48')).body.ads.some((ad) => ad.id === id);

test('новая услуга ждёт проверки: её видит автор и админ, остальные — нет', async () => {
  submitted.length = 0;
  const ad = await submit();
  assert.equal(ad.status, 'pending');
  assert.equal(ad.price, 100);
  assert.equal(ad.price_unit, 'm2');
  assert.equal(ad.prices.length, 2);
  assert.deepEqual(submitted.map((s) => s.id), [ad.id]);
  assert.equal(submitted[0].photos[0].url, `https://cdn.test/${photo()}`);

  assert.equal(await inFeed(ad.id), false);
  assert.equal((await call(`/ads/${ad.id}`)).status, 404);
  assert.equal((await call(`/ads/${ad.id}`, { as: guest })).status, 404);
  assert.equal((await call(`/ads/${ad.id}`, { as: master })).status, 200);
  assert.equal((await call(`/ads/${ad.id}`, { as: admin })).status, 200);
  assert.deepEqual((await call(`/ads/batch?ids=${ad.id}`)).body.ads, []);
  assert.equal((await call('/ads/mine', { as: master })).body.ads.some((a) => a.id === ad.id), true);
  assert.equal((await call('/conversations', { as: guest, body: { adId: ad.id, message: 'Здравствуйте' } })).status, 400);
  // Закрыть и поднять нечего: её ещё нет на сайте.
  assert.equal((await call(`/ads/${ad.id}/close`, { as: master, method: 'POST' })).status, 409);
  assert.equal((await call(`/ads/${ad.id}/bump`, { as: master, method: 'POST' })).status, 409);
});

test('работу находят и по строке прайса, а не только по заголовку', async () => {
  const ad = await submit({ title: 'Мастер на час', prices: [{ name: 'Повесить карниз', price: 300, unit: 'piece' }] });
  await repo.approve(ad.id, ad.review_round);
  const found = (await call(`/ads?kind=service&q=${encodeURIComponent('карниз')}`)).body.ads;
  assert.deepEqual(found.map((a) => a.id), [ad.id]);
});

// Мастер из бота (telegram/serviceForm.js) на сайт не заходит: сообщение там он не прочитал бы.
test('мастеру из бота на сайте не пишут — только в WhatsApp', async () => {
  const { rows } = await db.query(
    "INSERT INTO users (name, email, phone, password_hash, telegram_id) VALUES ('Из бота', 'bot@demo.test', '+996700999111', 'telegram', 5551) RETURNING id"
  );
  const id = await repo.create(rows[0].id, { ...service(), price: 100, price_unit: 'm2', whatsapp_phone: '+996700999111' }, 'pending');
  await repo.approve(id, 0);
  assert.equal((await call(`/ads/${id}`)).body.ad.from_bot, true);
  const res = await call('/conversations', { as: guest, body: { adId: id, message: 'Здравствуйте' } });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /WhatsApp/);
});

test('подтвердили — услуга в ленте; цену мастер потом меняет сам, слова — через проверку', async () => {
  const ad = await submit();
  assert.equal((await repo.approve(ad.id, ad.review_round)).status, 'open');
  assert.equal(await inFeed(ad.id), true);
  const seen = (await call(`/ads/${ad.id}`)).body.ad;
  assert.ok(seen.approved_at);

  submitted.length = 0;
  const cheaper = service({ prices: [{ name: 'Шпаклёвка стен', price: 90, unit: 'm2' }] });
  const repriced = await call(`/ads/${ad.id}`, { as: master, method: 'PATCH', body: cheaper });
  assert.equal(repriced.body.ad.status, 'open');
  assert.equal(repriced.body.ad.price, 90);
  await tick();
  assert.deepEqual(submitted, []);

  const renamed = await call(`/ads/${ad.id}`, { as: master, method: 'PATCH', body: { ...cheaper, title: 'Пишите в Telegram' } });
  assert.equal(renamed.body.ad.status, 'pending');
  assert.equal(renamed.body.ad.approved_at, null);
  assert.equal(await inFeed(ad.id), false);
  await tick();
  assert.deepEqual(submitted.map((s) => s.id), [ad.id]);
});

test('отклонили — автор видит причину, чужие ничего; исправил — снова на проверке', async () => {
  const ad = await submit();
  assert.equal((await repo.reject(ad.id, ad.review_round, 'На фото нет ваших работ')).status, 'rejected');
  assert.equal((await call(`/ads/${ad.id}`)).status, 404);
  const own = (await call(`/ads/${ad.id}`, { as: master })).body.ad;
  assert.equal(own.status, 'rejected');
  assert.equal(own.review_note, 'На фото нет ваших работ');
  assert.equal((await call(`/ads/${ad.id}/reopen`, { as: master, method: 'POST' })).status, 409);

  const fixed = await call(`/ads/${ad.id}`, { as: master, method: 'PATCH', body: service({ photos: [photo(1)] }) });
  assert.equal(fixed.body.ad.status, 'pending');
  assert.equal(fixed.body.ad.review_note, null);
});

test('решение по старой карточке не проходит: мастер успел всё поменять', async () => {
  const ad = await submit();
  await call(`/ads/${ad.id}`, { as: master, method: 'PATCH', body: service({ title: 'Совсем другое' }) });
  assert.equal(await repo.approve(ad.id, ad.review_round), null);
  assert.equal(await repo.reject(ad.id, ad.review_round, 'нет'), null);
  assert.equal((await call(`/ads/${ad.id}`, { as: master })).body.ad.status, 'pending');
});

test('передумать можно в обе стороны: снять подтверждённую и вернуть отклонённую', async () => {
  const ad = await submit();
  await repo.approve(ad.id, ad.review_round);
  assert.equal((await repo.reject(ad.id, ad.review_round, 'похоже на обман')).status, 'rejected');
  assert.equal(await inFeed(ad.id), false);
  assert.equal((await repo.approve(ad.id, ad.review_round)).status, 'open');
  // Второе нажатие той же кнопки ничего не меняет.
  assert.equal(await repo.approve(ad.id, ad.review_round), null);
});

test('закрыл, поменял слова, открыл — в ленту мимо проверки не попасть', async () => {
  const ad = await submit();
  await repo.approve(ad.id, ad.review_round);
  await call(`/ads/${ad.id}/close`, { as: master, method: 'POST' });
  // Без правок — открывается сразу.
  assert.equal((await call(`/ads/${ad.id}/reopen`, { as: master, method: 'POST' })).body.ad.status, 'open');

  await call(`/ads/${ad.id}/close`, { as: master, method: 'POST' });
  const edited = await call(`/ads/${ad.id}`, { as: master, method: 'PATCH', body: service({ description: 'Пишите @nik' }) });
  assert.equal(edited.body.ad.status, 'closed');
  submitted.length = 0;
  assert.equal((await call(`/ads/${ad.id}/reopen`, { as: master, method: 'POST' })).body.ad.status, 'pending');
  await tick();
  assert.equal(submitted.length, 1);
});

test('продажу в услугу и обратно не переделать: проверку так не обойти', async () => {
  const sell = { kind: 'sell', category: 'things', title: 'Куртка', description: 'Новая', price: 500, city: 'Бишкек' };
  const ad = (await call('/ads', { as: master, body: sell })).body.ad;
  assert.equal(ad.status, 'open');
  assert.equal((await call(`/ads/${ad.id}`, { as: master, method: 'PATCH', body: service() })).status, 400);
  const waiting = await submit();
  assert.equal((await call(`/ads/${waiting.id}`, { as: master, method: 'PATCH', body: sell })).status, 400);
  assert.equal((await call(`/ads/${waiting.id}`, { as: master })).body.ad.status, 'pending');
});

test('жалоба снимает и ждущую услугу, а подтвердить снятую нельзя', async () => {
  const ad = await submit();
  assert.equal(await repo.removeByModerator(ad.id), true);
  assert.equal(await repo.approve(ad.id, ad.review_round), null);
});

test('фильтр по рубрике услуг работает, главная считает только открытые', async () => {
  const cargo = await submit({ category: 'cargo', title: 'Портер по городу' });
  const before = (await call('/home')).body.counts.services;
  await repo.approve(cargo.id, cargo.review_round);
  const { ads } = (await call('/ads?kind=service&category=cargo')).body;
  assert.deepEqual(ads.map((a) => a.id), [cargo.id]);
  assert.equal(ads[0].whatsapp_phone, null);
  requireSrc('cache.js').invalidate('home:');
  assert.equal((await call('/home')).body.counts.services, before + 1);
});
