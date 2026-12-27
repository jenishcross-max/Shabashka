// Мастера: страница человека, отзывы и «один номер — один аккаунт» (routes/masters.js,
// mastersRepo.js, telegram/masterReviews.js). База — PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const removed = [];
const storage = {
  configured: true,
  newPath: (userId) => `u${userId}/x.jpg`,
  publicUrl: (path) => `https://cdn.test/${path}`,
  signUpload: async () => '',
  remove: async (paths) => removed.push(...paths),
};
const pass = (_req, _res, next) => next();
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('photoStorage.js')]: storage,
  [at('rateLimit.js')]: new Proxy({}, { get: (_t, key) => (key === 'visitor' ? () => '' : pass) }),
  [at('telegram/notify.js')]: { ADMIN_IDS: new Set(), isAllowed: () => false, notifyAdmins: async () => {} },
});

const { signToken } = requireSrc('middleware/auth.js');
const adsRepo = requireSrc('adsRepo.js');
const masters = requireSrc('mastersRepo.js');
const serviceEvents = requireSrc('serviceEvents.js');
const bot = requireSrc('telegram/masterReviews.js');
const serviceReview = requireSrc('telegram/serviceReview.js');
const reviewed = [];
serviceEvents.onReviewed((review) => reviewed.push(review));

const app = express();
app.use(express.json());
app.use('/api/ads', requireSrc('routes/ads.js'));
app.use('/api/masters', requireSrc('routes/masters.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
let seq = 0;
const person = async (name, phone) => {
  seq += 1;
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, city)
     VALUES ($1, $2, $3, 'x', true, 'Бишкек') RETURNING *`,
    [name, `m${seq}@test.kg`, phone || `+99670011${String(seq).padStart(4, '0')}`]
  );
  return rows[0];
};
test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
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

const path = (user, n) => `u${user.id}/123e4567-e89b-42d3-a456-00000000000${n}.jpg`;
const service = (user, extra = {}) => ({
  kind: 'service',
  category: 'repair',
  title: 'Шпаклёвка и покраска',
  description: 'Инструмент свой',
  prices: [{ name: 'Шпаклёвка стен', price: 100, unit: 'm2' }],
  city: 'Бишкек',
  address: 'Асанбай',
  whatsapp_phone: user.phone,
  photos: [path(user, 1)],
  owner_photo: path(user, 0),
  ...extra,
});
async function submit(user, extra) {
  const res = await call('/ads', { as: user, body: service(user, extra) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.ad;
}
// Мастер с одной подтверждённой услугой.
async function newMaster(name, extra) {
  const user = await person(name);
  const ad = await submit(user, extra);
  assert.ok(await adsRepo.approve(ad.id, ad.review_round));
  return { user, ad };
}
const review = (as, id, body) => call(`/masters/${id}/review`, { as, method: 'PUT', body });
const profile = async (id, as) => (await call(`/masters/${id}`, { as })).body;

test('своё фото — по желанию: без него мастер тоже выходит', async () => {
  const { user } = await newMaster('Без фото', { owner_photo: undefined });
  const { master } = await profile(user.id);
  assert.equal(master.photo, null);
  assert.equal(master.name, 'Без фото');
});

test('фото мастера видно всем только после «Опубликовать»', async () => {
  const user = await person('Нурлан');
  // Снимок работы вместо лица и чужой файл не годятся.
  assert.equal((await call('/ads', { as: user, body: service(user, { owner_photo: path(user, 1) }) })).status, 400);
  assert.equal((await call('/ads', { as: user, body: service(user, { owner_photo: 'u999/x.jpg' }) })).status, 400);

  const ad = await submit(user);
  assert.equal(ad.owner_photo.url, `https://cdn.test/${path(user, 0)}`);
  assert.equal((await call(`/masters/${user.id}`)).status, 404);
  assert.equal((await call('/masters/me', { as: user })).body.photo, null);

  await adsRepo.approve(ad.id, ad.review_round);
  const { master, ads } = await profile(user.id);
  assert.equal(master.name, 'Нурлан');
  assert.equal(master.photo, `https://cdn.test/${path(user, 0)}`);
  assert.equal(master.reviews, 0);
  assert.equal(master.rating, null);
  assert.deepEqual(ads.map((a) => a.id), [ad.id]);
  // Ни номера, ни почты в профиле нет: номер — на странице услуги.
  assert.equal(JSON.stringify({ master, ads }).includes(user.phone), false);
  assert.equal(JSON.stringify({ master, ads }).includes('@test.kg'), false);

  // Вторая услуга: фото уже стоит, слать его снова не нужно.
  assert.equal((await call('/masters/me', { as: user })).body.photo.path, path(user, 0));
  assert.equal((await submit(user, { owner_photo: undefined, title: 'Обои' })).owner_photo, null);
});

test('новое фото мастера — через проверку, прежнее до неё остаётся', async () => {
  const { user, ad } = await newMaster('Самат');
  const same = await call(`/ads/${ad.id}`, { as: user, method: 'PATCH', body: service(user, { owner_photo: undefined }) });
  assert.equal(same.body.ad.status, 'open');
  const fresh = await call(`/ads/${ad.id}`, { as: user, method: 'PATCH', body: service(user, { owner_photo: path(user, 2) }) });
  assert.equal(fresh.body.ad.status, 'pending');
  assert.equal((await masters.own(user.id)).photo, path(user, 0));
  await adsRepo.approve(ad.id, fresh.body.ad.review_round);
  assert.equal((await masters.own(user.id)).photo, path(user, 2));
});

test('убрать своё фото можно сразу и без проверки — вместе с тем, что ещё ждёт', async () => {
  const { user, ad } = await newMaster('Алмаз');
  const waiting = await submit(user, { title: 'Обои', owner_photo: path(user, 4) });
  removed.length = 0;
  assert.equal((await call('/masters/me/photo', { as: user, method: 'DELETE' })).status, 204);
  assert.equal((await profile(user.id)).master.photo, null);
  assert.equal((await adsRepo.get(waiting.id)).owner_photo, null);
  assert.deepEqual([...removed].sort(), [path(user, 0), path(user, 4)]);
  assert.equal((await adsRepo.get(ad.id)).status, 'open');
  // Убирать нечего — не ошибка.
  assert.equal((await call('/masters/me/photo', { as: user, method: 'DELETE' })).status, 204);
});

test('новое фото у закрытой услуги чужим не видно', async () => {
  const { user, ad } = await newMaster('Тимур');
  await call(`/ads/${ad.id}/close`, { as: user, method: 'POST' });
  await call(`/ads/${ad.id}`, { as: user, method: 'PATCH', body: service(user, { owner_photo: path(user, 3) }) });
  assert.equal((await call(`/ads/${ad.id}`)).body.ad.owner_photo, null);
  assert.ok((await call(`/ads/${ad.id}`, { as: user })).body.ad.owner_photo);
});

test('один номер — один аккаунт: со второго услугу не подать, и удалением услуг номер не освободить', async () => {
  const { user, ad } = await newMaster('Азамат');
  const twin = await person('Азиз');
  const busy = await call('/ads', { as: twin, body: service(twin, { whatsapp_phone: user.phone }) });
  assert.equal(busy.status, 409);
  assert.match(busy.body.error, /другого мастера/);

  // Сменить номер на занятый — тоже нельзя.
  const other = await newMaster('Эрлан');
  const moved = await call(`/ads/${other.ad.id}`, { as: other.user, method: 'PATCH', body: service(other.user, { owner_photo: undefined, whatsapp_phone: user.phone }) });
  assert.equal(moved.status, 409);

  removed.length = 0;
  assert.equal((await call(`/ads/${ad.id}`, { as: user, method: 'DELETE' })).status, 204);
  // Услуг не осталось — фото лица больше не храним, а номер помним: отзывы так не сбросить.
  assert.ok(removed.includes(path(user, 0)));
  assert.equal((await masters.own(user.id)).photo, null);
  assert.equal((await call('/ads', { as: twin, body: service(twin, { whatsapp_phone: user.phone }) })).status, 409);
});

test('два аккаунта подали с одним номером до проверки — второй не подтвердить', async () => {
  const a = await person('Канат');
  const b = await person('Кубан');
  const first = await submit(a);
  const second = await submit(b, { whatsapp_phone: a.phone });
  const alike = await masters.lookalikes(await adsRepo.get(second.id));
  assert.deepEqual(alike.map((x) => [x.name, x.phone]), [['Канат', true]]);
  assert.ok(await adsRepo.approve(first.id, first.review_round));
  assert.equal(await adsRepo.approve(second.id, second.review_round), null);
  assert.equal((await adsRepo.get(second.id)).status, 'pending');
});

test('карточка в боте: фото мастера первым и предупреждение о похожем аккаунте', async () => {
  const { user } = await newMaster('Бекзат');
  const twin = await person('бекзат ');
  const ad = await submit(twin);
  const log = { albums: [], sent: [], edits: [] };
  const deps = {
    adminIds: ['1'],
    album: async (_id, urls) => log.albums.push(urls),
    send: async (_id, text, extra) => log.sent.push({ text, extra }),
    answer: async () => {},
    edit: async (_c, _m, text) => log.edits.push(text),
    link: (id) => `site/ads/${id}`,
    masterLink: (id) => `site/mastera/${id}`,
  };
  await serviceReview.announce(ad, deps);
  assert.deepEqual(log.albums[0], [`https://cdn.test/${path(twin, 0)}`, `https://cdn.test/${path(twin, 1)}`]);
  assert.match(log.sent[0].text, /Первое фото — сам мастер/);
  assert.match(log.sent[0].text, /Есть мастер с таким именем/);
  assert.ok(log.sent[0].text.includes(`site/mastera/${user.id}`));

  // Тот же номер в другом аккаунте — «Опубликовать» объясняет, почему не вышло.
  const c = await person('Марат');
  const d = await person('Мирлан');
  const one = await submit(c);
  const two = await submit(d, { whatsapp_phone: c.phone });
  await adsRepo.approve(one.id, one.review_round);
  const query = { id: 'q', data: `sr:ok:${two.id}:${two.review_round}`, message: { chat: { id: 1 }, message_id: 1, text: 'x' } };
  await serviceReview.onCallback(query, deps);
  assert.match(log.edits.at(-1), /номер уже у другого мастера/);
});

test('отзыв: один от человека, оценка считается, бот узнаёт', async () => {
  const { user } = await newMaster('Улан');
  const aigul = await person('Айгуль');
  const bakyt = await person('Бакыт');
  reviewed.length = 0;
  assert.equal((await call(`/masters/${user.id}/review`, { method: 'PUT', body: { rating: 5, text: 'Отлично сделал' } })).status, 401);
  assert.equal((await review(aigul, user.id, { rating: 5, text: 'Сделал ровно и в срок' })).status, 200);
  assert.equal((await review(bakyt, user.id, { rating: 2, text: 'Опоздал на два дня' })).status, 200);
  let page = await profile(user.id, aigul);
  assert.equal(page.master.reviews, 2);
  assert.equal(page.master.rating, 3.5);
  assert.deepEqual(page.reviews.map((r) => [r.author_name, r.rating]), [['Бакыт', 2], ['Айгуль', 5]]);
  assert.equal(page.mine.rating, 5);
  assert.equal(page.can_review, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reviewed.length, 2);
  assert.equal(reviewed[1].master_name, 'Улан');

  // Второй раз — правка своего, а не ещё один голос.
  await review(aigul, user.id, { rating: 4, text: 'Сделал ровно, но убирать пришлось самой' });
  page = await profile(user.id);
  assert.equal(page.master.reviews, 2);
  assert.equal(page.master.rating, 3);
  assert.equal(page.mine, null);

  assert.equal((await call(`/masters/${user.id}/review`, { as: aigul, method: 'DELETE' })).status, 204);
  assert.equal((await profile(user.id)).master.reviews, 1);
});

test('отзыв не примет: себе, со своего второго аккаунта, без слов, с номером и ссылкой', async () => {
  const { user } = await newMaster('Данияр');
  const ok = { rating: 5, text: 'Хороший мастер, советую' };
  assert.equal((await review(user, user.id, ok)).status, 403);
  assert.equal((await profile(user.id, user)).can_review, false);
  const twin = await person('Данияр 2', user.phone.replace('+996', '0'));
  assert.equal((await review(twin, user.id, ok)).status, 403);

  const guest = await person('Гость');
  for (const [body, why] of [
    [{ ...ok, rating: 6 }, /от 1 до 5/],
    [{ ...ok, rating: '4.5' }, /от 1 до 5/],
    [{ ...ok, text: 'ок' }, /подробнее/],
    [{ ...ok, text: 'я'.repeat(1001) }, /длинный/],
    [{ ...ok, text: 'Звоните лучше мне 0555 123 456' }, /номер/],
    [{ ...ok, text: 'Смотрите тут https://spam.test/x' }, /ссылк/],
  ]) {
    const res = await review(guest, user.id, body);
    assert.equal(res.status, 400);
    assert.match(res.body.error, why);
  }
  assert.equal((await review(guest, 999999, ok)).status, 404);
});

test('мастер отвечает на отзыв, чужой — нет', async () => {
  const { user } = await newMaster('Руслан');
  const guest = await person('Жылдыз');
  await review(guest, user.id, { rating: 2, text: 'Опоздал на два дня' });
  const [{ id }] = (await profile(user.id)).reviews;
  const reply = (as, text) => call(`/masters/${user.id}/reviews/${id}/reply`, { as, method: 'PUT', body: { text } });
  assert.equal((await reply(guest, 'Сам такой')).status, 403);
  assert.equal((await reply(user, 'Ждал материал, предупредил заранее')).status, 200);
  assert.equal((await profile(user.id)).reviews[0].reply, 'Ждал материал, предупредил заранее');
  // Пустой ответ — убрать свой.
  await reply(user, '');
  assert.equal((await profile(user.id)).reviews[0].reply, null);
});

test('владелец убирает отзыв в боте и возвращает; убранный автор заново не напишет', async () => {
  const { user } = await newMaster('Адилет');
  const guest = await person('Нурбек');
  await review(guest, user.id, { rating: 1, text: 'Ужасно, <b>никому</b> не советую' });
  const [{ id }] = (await profile(user.id)).reviews;
  const log = { sent: [], edits: [] };
  const deps = {
    adminIds: ['1'],
    send: async (_id, text, extra) => log.sent.push({ text, extra }),
    answer: async () => {},
    edit: async (_c, _m, text, extra) => log.edits.push({ text, extra }),
    masterLink: (n) => `site/mastera/${n}`,
  };
  await bot.announce(await masters.review(id), deps);
  assert.match(log.sent[0].text, /1 из 5/);
  assert.match(log.sent[0].text, /&lt;b&gt;/);
  assert.match(log.sent[0].text, /Аккаунт создан сегодня/);
  const press = (data) => bot.onCallback({ id: 'q', data, message: { chat: { id: 1 }, message_id: 1, text: 'Отзыв' } }, deps);
  const button = (opts) => opts.reply_markup.inline_keyboard.flat()[0];

  assert.equal(await press(button(log.sent[0].extra).callback_data), true);
  assert.equal((await profile(user.id)).master.reviews, 0);
  assert.equal((await review(guest, user.id, { rating: 1, text: 'Ещё раз: не советую' })).status, 409);
  assert.match(button(log.edits.at(-1).extra).text, /Вернуть/);
  await press(button(log.edits.at(-1).extra).callback_data);
  assert.equal((await profile(user.id)).master.reviews, 1);
  assert.equal(await press('sr:ok:1:0'), false);
});

test('список мастеров: рубрика, поиск, без открытых услуг и заблокированных — нет', async () => {
  const { user: plumber } = await newMaster('Сантехник Марат', { category: 'plumbing', title: 'Краны и трубы' });
  const { user: gone, ad } = await newMaster('Закрылся', { category: 'plumbing' });
  await call(`/ads/${ad.id}/close`, { as: gone, method: 'POST' });
  const { user: blocked } = await newMaster('Обманщик', { category: 'plumbing' });
  await db.query('UPDATE users SET is_blocked = 1 WHERE id = $1', [blocked.id]);

  const list = async (q) => (await call(`/masters?${q}`)).body;
  const found = await list('category=plumbing');
  assert.deepEqual(found.masters.map((m) => m.id), [plumber.id]);
  assert.equal(found.total, 1);
  assert.deepEqual(found.masters[0].categories, ['plumbing']);
  assert.equal(found.masters[0].services, 1);
  assert.deepEqual((await list(`q=${encodeURIComponent('краны')}`)).masters.map((m) => m.id), [plumber.id]);
  assert.deepEqual((await list(`q=${encodeURIComponent('марат')}&category=plumbing`)).masters.map((m) => m.id), [plumber.id]);
  assert.equal((await list(`category=plumbing&city=${encodeURIComponent('Ош')}`)).total, 0);
  // Закрыл все услуги — из списка ушёл, но страница с отзывами живёт. Заблокированного нет нигде.
  assert.equal((await call(`/masters/${gone.id}`)).status, 200);
  assert.equal((await call(`/masters/${blocked.id}`)).status, 404);
});

test('отклонили после «Опубликовать» — страницы мастера тоже нет', async () => {
  const { user, ad } = await newMaster('Подозрительный');
  await adsRepo.reject(ad.id, ad.review_round, 'похоже на обман');
  assert.equal((await call(`/masters/${user.id}`)).status, 404);
});

test('в услугах видно мастера и его оценку, у чужого объявления из групп — нет', async () => {
  const { user, ad } = await newMaster('Чынгыз', { category: 'beauty' });
  const guest = await person('Асель');
  await review(guest, user.id, { rating: 4, text: 'Аккуратная работа' });
  const [listed] = (await call('/ads?kind=service&category=beauty')).body.ads;
  assert.deepEqual(listed.master, { id: user.id, name: 'Чынгыз', photo: `https://cdn.test/${path(user, 0)}`, rating: 4, reviews: 1 });
  assert.equal((await call(`/ads/${ad.id}`)).body.ad.master.reviews, 1);
  const imported = await adsRepo.createImported({ userId: user.id, kind: 'service', category: 'lessons', title: 'Английский', description: 'Урок', price: 300, city: 'Бишкек' });
  assert.equal((await call(`/ads/${imported.id}`)).body.ad.master, null);
});
