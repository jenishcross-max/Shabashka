// Услуга прямо в боте, без регистрации (src/telegram/serviceForm.js): работы с ценами одним сообщением,
// город, район, фото, свой номер кнопкой — и на проверку. База — PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const uploaded = [];
let uploadFails = false;
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('photoStorage.js')]: {
    configured: true,
    newPath: (userId) => `u${userId}/123e4567-e89b-42d3-a456-${String(uploaded.length).padStart(12, '0')}.jpg`,
    publicUrl: (path) => `https://cdn.test/${path}`,
    put: async (path, body) => {
      if (uploadFails) throw new Error('хранилище не ответило');
      uploaded.push({ path, body: String(body) });
    },
    remove: async () => {},
  },
});
const form = requireSrc('telegram/serviceForm.js');
const repo = requireSrc('adsRepo.js');
const serviceEvents = requireSrc('serviceEvents.js');

const submitted = [];
serviceEvents.onSubmitted((ad) => submitted.push(ad));

const sent = [];
const deps = {
  send: async (chatId, text, extra) => sent.push({ chatId, text, extra }),
  answer: async () => {},
  download: async (fileId) => Buffer.from(fileId),
  siteUrl: 'https://site.test',
  pretty: (link) => link.replace('https://site.test', 'шабашка.com'),
};
const from = (id) => ({ id, first_name: 'Нурлан' });
const say = (id, extra) =>
  form.onMessage({ chat: { id, type: 'private' }, from: from(id), message_id: 1, ...(typeof extra === 'string' ? { text: extra } : extra) }, deps);
const press = (id, data) => form.onCallback({ id: 'q', data, from: from(id), message: { chat: { id }, message_id: 9 } }, deps);
const last = () => sent.at(-1);
const buttons = (message = last()) => (message.extra?.reply_markup?.inline_keyboard || []).flat();
const tap = (id, re) => press(id, buttons([...sent].reverse().find((m) => buttons(m).some((b) => re.test(b.text)))).find((b) => re.test(b.text)).callback_data);
const photo = (id, extra = {}) => ({ photo: [{ file_id: `${id}-мал`, width: 90, height: 60 }, { file_id: id, width: 1280, height: 850 }, { file_id: `${id}-огр`, width: 2560, height: 1700 }], ...extra });
const contact = (id, phone, owner = id) => ({ contact: { phone_number: phone, first_name: 'Нурлан', user_id: owner } });

const WORKS = 'Шпаклёвка стен — 100 сом за м²\nПокраска — 80 сом за м²\nРаботаю 7 лет, инструмент свой';
async function fill(id, { phone = '996700555001', works = WORKS } = {}) {
  await say(id, '/usluga');
  await say(id, works);
  await tap(id, /Бишкек/);
  await say(id, 'Асанбай');
  await say(id, photo('ф1'));
  await tap(id, /Готово/);
  await say(id, contact(id, phone));
}
const accounts = async () => (await db.query('SELECT * FROM users WHERE telegram_id IS NOT NULL ORDER BY id')).rows;

test('весь путь: пять ответов — и услуга ждёт проверки', async () => {
  assert.equal(await say(101, 'привет'), false, 'без /usluga бот отвечает как раньше');
  await fill(101);
  for (const part of ['Шпаклёвка стен, покраска', '100 сом за м²', 'Работаю 7 лет', 'Бишкек, Асанбай', 'Нурлан', '+996 700 555 001', 'Ремонт и отделка', 'увидят все']) {
    assert.ok(last().text.replace(/\u00a0/g, ' ').includes(part), `${part}: ${last().text}`);
  }
  assert.match(last().text, /тестовом режиме/);
  assert.match(last().text, /расскажем о ней в наших соцсетях[\s\S]*имя, район, работы и цены[\s\S]*без номера и без фото/, 'о соцсетях — до отправки');
  assert.match(last().text, /https:\/\/site\.test\/terms[\s\S]*https:\/\/site\.test\/privacy[\s\S]*за работу перед заказчиком отвечаете вы/);
  assert.deepEqual(await accounts(), [], 'пока не отправил, аккаунта нет');
  assert.equal(uploaded.length, 0, 'и фото в хранилище тоже');

  await tap(101, /Отправить на проверку/);
  await new Promise((r) => setImmediate(r));
  const [user] = await accounts();
  assert.equal(user.name, 'Нурлан');
  assert.equal(Number(user.telegram_id), 101);
  assert.equal(user.telegram_phone, '+996700555001');
  assert.deepEqual(uploaded.map((u) => u.body), ['ф1'], 'берём снимок до 1280 точек, а не самый большой');

  assert.equal(submitted.length, 1);
  const ad = await repo.get(submitted[0].id);
  assert.equal(ad.status, 'pending');
  assert.equal(ad.category, 'repair');
  assert.equal(ad.prices.length, 2);
  assert.equal(ad.whatsapp_phone, '+996700555001');
  assert.equal(ad.phone_confirmed, true);
  assert.equal(submitted[0].photos[0].url, `https://cdn.test/${ad.photos[0]}`);
  assert.match(last().text, /проверк/i);
  assert.equal(await say(101, 'спасибо'), false, 'дальше бот снова обычный');
});

test('спросим о заказах — обещаем, только когда бот «Нужен мастер» подключён', async () => {
  await fill(110, { phone: '996700555010' });
  assert.doesNotMatch(last().text, /спросит вас здесь/);
  process.env.WA_MASTER_PHONE = '996700000010';
  try {
    await say(110, 'Нурлан');
    assert.match(last().text, /спросит вас здесь/);
  } finally {
    delete process.env.WA_MASTER_PHONE;
  }
  await tap(110, /Отменить/);
});

test('отправить дважды нельзя: второе нажатие ничего не подаёт', async () => {
  await fill(102, { phone: '996700555002' });
  const before = submitted.length;
  const send = buttons().find((b) => /Отправить/.test(b.text)).callback_data;
  await Promise.all([press(102, send), press(102, send)]);
  await press(102, send);
  await new Promise((r) => setImmediate(r));
  assert.equal(submitted.length, before + 1);
});

test('непонятно — бот переспрашивает и подсказывает, а не идёт дальше', async () => {
  await say(103, '/start sub_usluga');
  await say(103, 'Делаю ремонт');
  assert.match(last().text, /цен/i);
  await say(103, 'Плитка 800-1000 сом за м²');
  assert.match(last().text, /одну цену/i);
  await say(103, WORKS);
  await tap(103, /Другой/);
  await say(103, 'Кант');
  await say(103, 'центр');
  await tap(103, /Готово/).catch(() => {});
  await say(103, 'вот фото');
  assert.match(last().text, /фото/i);
  await press(103, 'sf:photos');
  assert.match(last().text, /хотя бы одно фото/i);
  await say(103, photo('а'));
  await tap(103, /Готово/);
  await say(103, contact(103, '996700555003', 999));
  assert.match(last().text, /свой/i, 'чужой контакт не берём');
  await say(103, '12345');
  assert.match(last().text, /0700 123 456/);
  await say(103, '0700 555 003');
  assert.match(last().text, /Кант, центр/);
  await tap(103, /Отправить/);
  await new Promise((r) => setImmediate(r));
  const ad = await repo.get(submitted.at(-1).id);
  assert.equal(ad.city, 'Кант');
  assert.equal(ad.phone_confirmed, false, 'набранный руками номер — не подтверждён');
});

test('альбом: фото складываются, лишние не берём, отвечаем на альбом один раз', async () => {
  await say(104, '/usluga');
  await say(104, WORKS);
  await tap(104, /Ош/);
  await say(104, 'Черёмушки');
  const before = sent.length;
  await Promise.all(Array.from({ length: 8 }, (_, i) => say(104, photo(`к${i}`, { media_group_id: 'г1' }))));
  assert.equal(sent.length - before, 1);
  const { rows } = await db.query('SELECT data FROM service_drafts WHERE chat_id = 104');
  assert.equal(rows[0].data.photos.length, 6);
});

// Владелец, 24 декабря 2026: группы и виды работ. Мастер выбирает группу и получает готовый список: вписать цены
// и стереть лишнее быстрее, чем вспоминать всё самому.
test('готовый список: выбрал группу — вписал цены, пустые строки в прайс не попадают', async () => {
  await say(109, '/usluga');
  await tap(109, /^Электрика$/);
  assert.match(last().text, /<pre>Розетки и выключатели — \? сом за точку\nПроводка и кабель — \? сом за метр/);
  const list = last().text.match(/<pre>([\s\S]*)<\/pre>/)[1];
  await say(109, list);
  assert.match(last().text, /вместо «\?»/, 'ни одной цены не вписал');
  await say(109, `${list.replace('выключатели — ?', 'выключатели — 250').replace('кабель — ?', 'кабель — 80?')}\nОбои — 150 сом за м²\nШпаклёвка — 100 сом за м²\nКафель — 900 сом за м²`);
  const { rows } = await db.query('SELECT data FROM service_drafts WHERE chat_id = 109');
  assert.deepEqual(rows[0].data.prices.map(({ name, price, unit }) => [name, price, unit]), [
    ['Розетки и выключатели', 250, 'point'],
    ['Проводка и кабель', 80, 'meter'],
    ['Обои', 150, 'm2'],
    ['Шпаклёвка', 100, 'm2'],
    ['Кафель', 900, 'm2'],
  ]);
  assert.equal(rows[0].data.about, '');
  assert.equal(rows[0].data.category, 'electric', 'группу он выбрал сам — она и главная');
  await tap(109, /Ош/);
  await say(109, 'Центр');
  await say(109, photo('ф9'));
  await tap(109, /Готово/);
  await say(109, contact(109, '996700555009'));
  assert.match(last().text, /📂 Электрика, Ремонт и отделка/, 'найдут в обеих группах');
  await tap(109, /Отменить/);
});

test('раздел и имя поправить можно, «Отменить» всё забывает', async () => {
  await fill(105, { phone: '996700555005', works: 'Дрессировка собак — 900 сом за час' });
  assert.match(last().text, /Другое/);
  await tap(105, /Сменить раздел/);
  await tap(105, /Репетиторы/);
  assert.match(last().text, /Репетиторы/);
  await say(105, 'Нурлан Асанов');
  assert.match(last().text, /Нурлан Асанов/);
  await tap(105, /Отменить/);
  assert.equal(await say(105, 'ещё слово'), false);
  assert.equal((await db.query('SELECT 1 FROM service_drafts WHERE chat_id = 105')).rows.length, 0);
});

test('номер уже у другого мастера — говорим сразу и не подаём', async () => {
  const [user] = await accounts();
  await db.query("INSERT INTO masters (user_id, phones) VALUES ($1, ARRAY['+996700555001']) ON CONFLICT (user_id) DO UPDATE SET phones = EXCLUDED.phones", [user.id]);
  await fill(106, { phone: '996700555001' });
  assert.match(last().text, /уже у другого мастера/);
});

test('хранилище не ответило — черновик цел, можно нажать ещё раз', async () => {
  await fill(107, { phone: '996700555007' });
  const before = submitted.length;
  uploadFails = true;
  await tap(107, /Отправить/);
  uploadFails = false;
  assert.match(last().text, /ещё раз/);
  assert.equal(submitted.length, before);
  await tap(107, /Отправить/);
  await new Promise((r) => setImmediate(r));
  assert.equal(submitted.length, before + 1);
});

test('/usluga с услугами показывает их: закрыть, открыть, подать ещё; чужую не закрыть', async () => {
  const [user] = await accounts();
  const [ad] = await repo.mine(user.id);
  await repo.approve(ad.id, ad.review_round);
  await say(101, '/usluga');
  assert.match(last().text, /На сайте/);
  assert.match(last().text, new RegExp(`шабашка.com/ads/${ad.id}`));
  await press(102, `sf:close:${ad.id}`);
  assert.equal((await repo.get(ad.id)).status, 'open');
  await tap(101, /Закрыть/);
  assert.equal((await repo.get(ad.id)).status, 'closed');
  assert.match(last().text, /Закрыта/);
  await tap(101, /Открыть/);
  assert.equal((await repo.get(ad.id)).status, 'open');
  await tap(101, /Ещё одна/);
  assert.match(last().text, /что вы делаете/i);
});

test('больше трёх на проверке не берём; заблокированному отказываем', async () => {
  const [user] = await accounts();
  for (let i = 0; i < 3; i += 1) {
    await repo.create(user.id, { kind: 'service', category: 'repair', title: `Услуга ${i}`, description: '-', price: 1, price_unit: 'hour', city: 'Ош', prices: [] }, 'pending');
  }
  await press(101, 'sf:new');
  assert.match(last().text, /на проверке/);
  await db.query('UPDATE users SET is_blocked = 1 WHERE id = $1', [user.id]);
  await press(101, 'sf:new');
  assert.match(last().text, /заблокирован/);
});

test('команды и группы — мимо формы: /start отвечает подпиской, черновик остаётся', async () => {
  await say(108, '/usluga');
  assert.equal(await say(108, '/start'), false);
  assert.equal(await form.onMessage({ chat: { id: -5, type: 'supergroup' }, from: from(108), text: '/usluga' }, deps), false);
  assert.equal(await say(108, WORKS), true);
});

test('решение владельца приходит мастеру в бот', async () => {
  const review = requireSrc('telegram/serviceReview.js');
  const ad = submitted.find((s) => s.whatsapp_phone === '+996700555002');
  const told = [];
  const reviewDeps = { ...deps, edit: async () => {}, link: (id) => `шабашка.com/ads/${id}`, tell: async (chatId, text) => told.push({ chatId, text }) };
  const decide = (data) => review.onCallback({ id: 'q', data, message: { chat: { id: 1 }, message_id: 1, text: 'Карточка' } }, reviewDeps);
  await decide(`sr:no:${ad.id}:0:photo`);
  assert.equal(Number(told[0].chatId), 102);
  assert.match(told[0].text, /На фото не видно ваших работ/);
  await decide(`sr:ok:${ad.id}:0`);
  assert.match(told[1].text, new RegExp(`шабашка.com/ads/${ad.id}`));
});

// Владелец, 24.12.2026: «нужно предупреждать этих людей, что мы будем публиковать в социальных сетях».
test('соцсети: по умолчанию да, но мастер может отказаться и передумать', async () => {
  const shareOf = async () => (await db.query('SELECT share_ok FROM ads ORDER BY id DESC LIMIT 1')).rows[0].share_ok;
  await fill(171, { phone: '996700555171' });
  await tap(171, /Не публиковать в соцсетях/);
  assert.match(last().text, /В соцсетях не публикуем/);
  await tap(171, /Отправить на проверку/);
  assert.equal(await shareOf(), false);

  await fill(172, { phone: '996700555172' });
  await tap(172, /Не публиковать в соцсетях/);
  await tap(172, /Можно и в соцсетях/);
  assert.match(last().text, /расскажем о ней в наших соцсетях/);
  await tap(172, /Отправить на проверку/);
  assert.equal(await shareOf(), true);
});
