// «Опубликовать» и «Отклонить» под новой услугой в боте (src/telegram/serviceReview.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const review = requireSrc('telegram/serviceReview.js');
const repo = requireSrc('adsRepo.js');

function makeDeps(extra = {}) {
  const log = { sent: [], albums: [], answers: [], edits: [] };
  return {
    log,
    adminIds: ['11', '22'],
    send: async (chatId, text, opts) => log.sent.push({ chatId, text, opts }),
    album: async (chatId, urls) => log.albums.push({ chatId, urls }),
    answer: async (_id, text) => log.answers.push(text),
    edit: async (_chatId, _messageId, text, opts) => log.edits.push({ text, opts }),
    link: (id) => `https://site.test/ads/${id}`,
    ...extra,
  };
}

let userId;
test.before(async () => {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Нурлан', 'review@test.kg', '+996700006201', 'x', true, 'customer') RETURNING id`
  );
  userId = rows[0].id;
});

async function pending(extra = {}) {
  const id = await repo.create(
    userId,
    {
      kind: 'service',
      category: 'repair',
      title: 'Шпаклёвка <b>стен</b>',
      description: 'Инструмент свой',
      price: 100,
      price_unit: 'm2',
      prices: [
        { name: 'Шпаклёвка', price: 100, unit: 'm2' },
        { name: 'Выезд', price: 1500, unit: 'total' },
      ],
      city: 'Бишкек',
      address: 'Асанбай',
      whatsapp_phone: '+996700123456',
      photos: ['u1/a.jpg', 'u1/b.jpg'],
      ...extra,
    },
    'pending'
  );
  const ad = await repo.get(id);
  return { ...ad, photos: ad.photos.map((path) => ({ path, url: `https://cdn.test/${path}` })) };
}
const buttons = (opts) => opts.reply_markup.inline_keyboard.flat();
const press = (data, deps) =>
  review.onCallback({ id: 'q', data, message: { chat: { id: 11 }, message_id: 5, text: 'Карточка' } }, deps);
const find = (opts, re) => buttons(opts).find((b) => re.test(b.text)).callback_data;

test('карточка: фото, прайс, район, номер и две кнопки — каждому админу', async () => {
  const deps = makeDeps();
  const ad = await pending();
  await review.announce(ad, deps);
  assert.deepEqual(deps.log.albums.map((a) => a.chatId), ['11', '22']);
  assert.deepEqual(deps.log.albums[0].urls, ['https://cdn.test/u1/a.jpg', 'https://cdn.test/u1/b.jpg']);
  const { text, opts } = deps.log.sent[0];
  for (const part of ['Шпаклёвка', '100 сом за м²', '1 500 сом за всё', 'Бишкек, Асанбай', '+996700123456', 'Нурлан', '&lt;b&gt;']) {
    assert.ok(text.replace(/\u00a0/g, ' ').includes(part), `${part}: ${text}`);
  }
  assert.deepEqual(buttons(opts).map((b) => b.text), ['✅ Опубликовать', '❌ Отклонить']);
  for (const b of buttons(opts)) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
});

test('фото не ушли — карточка всё равно приходит, со ссылками на них', async () => {
  const deps = makeDeps({
    album: async () => {
      throw new Error('wrong file');
    },
  });
  await review.announce(await pending(), deps);
  assert.equal(deps.log.sent.length, 2);
  assert.match(deps.log.sent[0].text, /cdn\.test\/u1\/a\.jpg/);
});

test('«Опубликовать» — на сайте, со ссылкой и возможностью снять', async () => {
  const deps = makeDeps();
  const ad = await pending();
  await review.announce(ad, deps);
  assert.equal(await press(find(deps.log.sent[0].opts, /Опубликовать/), deps), true);
  assert.equal((await repo.get(ad.id)).status, 'open');
  const { text, opts } = deps.log.edits.at(-1);
  assert.match(text, /На сайте/);
  assert.match(text, new RegExp(`ads/${ad.id}`));
  assert.ok(find(opts, /Снять/));
});

test('«Отклонить» спрашивает причину; её увидит мастер; можно вернуться назад', async () => {
  const deps = makeDeps();
  const ad = await pending();
  await review.announce(ad, deps);
  await press(find(deps.log.sent[0].opts, /Отклонить/), deps);
  assert.equal((await repo.get(ad.id)).status, 'pending');
  const ask = deps.log.edits.at(-1);
  assert.ok(buttons(ask.opts).length >= 4);
  await press(find(ask.opts, /Назад/), deps);
  assert.deepEqual(buttons(deps.log.edits.at(-1).opts).map((b) => b.text), ['✅ Опубликовать', '❌ Отклонить']);

  await press(find(ask.opts, /фото/i), deps);
  const row = await repo.get(ad.id);
  assert.equal(row.status, 'rejected');
  assert.match(row.review_note, /фото/);
  // 27 декабря 2026, владелец: «нажимаешь «Отклонить», снизу сразу «Опубликовать», и не понимаешь, подтвердить
  // отказ или вернуть». Под отказом кнопка говорит, что будет, а не «подтвердить».
  const after = deps.log.edits.at(-1);
  assert.match(after.text, /Отклонена, на сайте её нет/);
  assert.deepEqual(buttons(after.opts).map((b) => b.text), ['↩️ Вернуть и опубликовать']);
  await press(find(after.opts, /Вернуть/), deps);
  assert.equal((await repo.get(ad.id)).status, 'open');
});

test('мастер успел поменять услугу — старая карточка ничего не публикует', async () => {
  const deps = makeDeps();
  const ad = await pending();
  await review.announce(ad, deps);
  await repo.update(ad.id, { title: 'Другое' }, { review: true });
  await press(find(deps.log.sent[0].opts, /Опубликовать/), deps);
  assert.equal((await repo.get(ad.id)).status, 'pending');
  assert.match(deps.log.edits.at(-1).text, /изменил/);
});

test('удалённая услуга и чужие кнопки', async () => {
  const deps = makeDeps();
  const ad = await pending();
  await repo.remove(ad.id, userId);
  assert.equal(await press(`sr:ok:${ad.id}:${ad.review_round}`, deps), true);
  assert.match(deps.log.edits.at(-1).text, /удалил/);
  assert.equal(await press('sv:share:5', deps), false);
});

// Раньше нерешённая услуга приходила заново после каждой сводки, одна — девять раз. Теперь в сводке строка с
// кнопкой, а карточки — только по нажатию и только тому, кто нажал.
test('нерешённые услуги: счёт для сводки и карточки по кнопке', async () => {
  await db.query('DELETE FROM ads');
  const deps = makeDeps({ photoUrl: (path) => `https://cdn.test/${path}` });
  assert.equal(await review.waiting(), 0);
  assert.equal(await press('sr:show:0:0', deps), true);
  assert.match(deps.log.answers.at(-1), /Всё решено/);
  assert.equal(deps.log.sent.length, 0);

  for (let i = 0; i < 6; i += 1) await pending();
  await repo.approve((await pending()).id, 0);
  assert.equal(await review.waiting(), 6);
  await press('sr:show:0:0', deps);
  assert.match(deps.log.answers.at(-1), /5 из 6/);
  assert.equal(deps.log.sent.length, 5);
  assert.ok(deps.log.sent.every((s) => String(s.chatId) === '11'), 'второму админу не шлём');
  assert.match(deps.log.sent[0].text, /ждёт/i);
  assert.deepEqual(deps.log.albums[0].urls[0], 'https://cdn.test/u1/a.jpg');
  assert.equal(deps.log.edits.length, 0, 'сводка с кнопкой остаётся как была');
});

// Заявки «Нужен мастер», которым никто не нашёлся, ждут новых мастеров (src/findMaster.js).
test('подтвердили — сообщаем, что появился мастер; отклонили — нет', async () => {
  const approved = [];
  const deps = makeDeps({ approved: async (ad) => approved.push(ad) });
  const [good, bad] = [await pending(), await pending()];
  await press(`sr:ok:${good.id}:${good.review_round}`, deps);
  await press(`sr:no:${bad.id}:${bad.review_round}:photo`, deps);
  assert.deepEqual(approved.map((ad) => [ad.id, ad.status]), [[good.id, 'open']]);
});

test('соцсети: владелец видит до решения, выйдет ли пост, а мастер узнаёт после', async () => {
  const told = [];
  const deps = makeDeps({ tell: async (_chat, text) => told.push(text) });
  await db.query('UPDATE users SET telegram_id = 900 WHERE id = $1', [userId]);
  const yes = await pending({ share_ok: true });
  await review.announce(yes, deps);
  assert.match(deps.log.sent.at(-1).text, /После «Опубликовать» выйдет и в соцсетях/);
  await review.announce(await pending(), deps);
  assert.match(deps.log.sent.at(-1).text, /Только на сайт/);

  await press(`sr:ok:${yes.id}:${yes.review_round}`, deps);
  assert.match(told.at(-1), /расскажем о ней в наших соцсетях/);
  // Пост был — ни владельцу, ни мастеру второй раз его не обещаем.
  await repo.claimShare(yes.id);
  await repo.update(yes.id, { title: 'Другое' }, { review: true });
  const again = await repo.get(yes.id);
  await review.announce({ ...again, photos: [] }, deps);
  assert.doesNotMatch(deps.log.sent.at(-1).text, /соцсет/);
  await press(`sr:ok:${yes.id}:${again.review_round}`, deps);
  assert.doesNotMatch(told.at(-1), /соцсет/);
});

// Threads ждёт своей очереди до десяти минут, а кнопка — нет.
test('«Опубликовать» отвечает сразу, не дожидаясь постов; сбой поста её не роняет', async () => {
  const ad = await pending({ share_ok: true });
  let posted = () => {};
  const posting = new Promise((resolve) => (posted = resolve));
  let done = false;
  const pressed = press(`sr:ok:${ad.id}:${ad.review_round}`, makeDeps({ approved: () => posting.then(() => (done = true)) }));
  await Promise.race([pressed, new Promise((resolve) => setTimeout(resolve, 2000))]);
  assert.equal(done, false);
  posted();
  assert.equal(await pressed, true);

  const other = await pending();
  assert.equal(await press(`sr:ok:${other.id}:${other.review_round}`, makeDeps({ approved: async () => { throw new Error('Meta'); } })), true);
});
