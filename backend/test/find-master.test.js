// «Нужен мастер» в WhatsApp (src/findMaster.js): заказчик пишет, какая работа нужна, бот спрашивает мастеров в
// Telegram, кто свободен, и сводит их. База — PGlite в памяти, WhatsApp и Telegram — списки сообщений.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const find = requireSrc('findMaster.js');
const adsRepo = requireSrc('adsRepo.js');

const wa = []; // что бот написал заказчикам
const tg = []; // и мастерам
let broken = null; // мастер, который заблокировал бота
const deps = {
  customer: async (chat, text, extra = {}) => void wa.push({ chat, text, ...extra }),
  send: async (chatId, html, extra) => {
    if (chatId === broken) throw new Error('bot was blocked by the user');
    tg.push({ chatId, html, buttons: (extra?.reply_markup?.inline_keyboard || []).flat() });
    return { message_id: tg.length };
  },
  edit: async (chatId, id, html) => void Object.assign(tg[id - 1], { html, buttons: [] }),
  answer: async () => {},
  photoUrl: (path) => `https://cdn.test/${path}`,
  siteUrl: 'https://site.test',
};

let seq = 0;
async function master(name, { telegram = null, category = 'repair', prices, city = 'Бишкек', photos = [] }) {
  seq += 1;
  const phone = `+9967001000${String(seq).padStart(2, '0')}`;
  const { rows } = await db.query(
    "INSERT INTO users (name, email, phone, city, password_hash, telegram_id) VALUES ($1, $2, $3, 'Бишкек', 'x', $4) RETURNING *",
    [name, `m${seq}@demo.test`, phone, telegram]
  );
  const id = await adsRepo.create(
    rows[0].id,
    {
      kind: 'service', category, title: prices[0][0], description: 'Работаю давно', city, address: 'Центр', whatsapp_phone: phone, photos,
      price: prices[0][1], price_unit: 'm2', prices: prices.map(([work, price]) => ({ name: work, price, unit: 'm2' })),
    },
    'pending'
  );
  await adsRepo.approve(id, 0);
  return { user: rows[0], ad: id, phone, telegram };
}

const person = (n) => ({ chat: `wa:99655500000${n}`, phone: `+99655500000${n}`, name: 'Айгуль' });
const write = (who, text) => find.onMessage({ ...who, text }, deps);
const told = (who) => wa.filter((m) => m.chat === who.chat);
const last = (who) => told(who).at(-1)?.text || '';
const asks = (chatId) => tg.filter((m) => m.chatId === chatId);
// Где есть номер мастера, там и предупреждение (владелец, 24 декабря 2026: «проверять самим, риски — на себя»).
const RULES = /только сводим[\s\S]*не отвечаем[\s\S]*Проверьте его сами[\s\S]*деньги вперёд не отправляйте/;
const press = (chatId, re, message = asks(chatId).at(-1)) =>
  find.onCallback({ id: 'q', data: message.buttons.find((b) => re.test(b.text)).callback_data, from: { id: chatId }, message: { chat: { id: chatId }, message_id: tg.indexOf(message) + 1 } }, deps);

test('весь путь: рубрика цифрой, работа, район — мастер свободен — выбрали — у каждого номер другого', async () => {
  const azamat = await master('Азамат', { telegram: 71, prices: [['Поклейка обоев', 150], ['Шпаклёвка', 100]], photos: ['u1/a.jpg'] });
  const nurlan = await master('Нурлан', { telegram: 72, prices: [['Поклейка обоев', 200]] });
  const who = person(1);

  await write(who, 'Здравствуйте');
  assert.match(last(who), /1\. Ремонт и отделка\n2\. Стройка/);
  assert.match(last(who), /18\. Другое/);
  assert.match(last(who), /тестовом режиме/);
  await write(who, '1');
  assert.match(last(who), /Ремонт и отделка[\s\S]*1\. Шпаклёвка\n2\. Штукатурка/);
  await write(who, 'Поклеить обои, 18 м²');
  assert.match(last(who), /город и район/);
  assert.equal(tg.length, 0, 'пока не знаем где, никого не спрашиваем');
  await write(who, 'Бишкек, Джал');
  assert.match(last(who), /Спросил мастеров: 2/);
  assert.match(last(who), /10 минут/);
  assert.match(last(who), /соглашаетесь с условиями: https:\/\/site\.test\/terms/);
  assert.match(last(who), /тестовом режиме/, 'кто начал сразу с заявки, приветствия не видел');

  const [ask] = asks(71);
  assert.match(ask.html, /Поклеить обои, 18 м²/);
  assert.match(ask.html, /Бишкек, Джал/);
  assert.match(ask.html, /Поклейка обоев — 150 сом за м²/);
  assert.doesNotMatch(ask.html, /555000|Айгуль/, 'номер и имя — только тому, кого выбрали');

  await press(72, /Свободен/);
  await press(71, /Свободен/);
  assert.match(told(who).at(-2).text, /^\*1\. Нурлан\*/);
  const card = told(who).at(-1);
  assert.match(card.text, /^\*2\. Азамат\*/);
  assert.match(card.text, /Поклейка обоев — 150 сом за м²/);
  assert.match(card.text, new RegExp(`https://site.test/ads/${azamat.ad}`));
  assert.match(card.text, /ответьте 2/);
  assert.equal(card.photo, 'https://cdn.test/u1/a.jpg');

  await write(who, '2');
  assert.match(last(who), /Азамат/);
  assert.match(last(who), new RegExp(`wa\\.me/${azamat.phone.slice(1)}`));
  assert.match(last(who), RULES);
  const won = asks(71).at(-1);
  assert.match(won.html, /Вас выбрали/);
  assert.match(won.html, /Айгуль/);
  assert.match(won.buttons[0].url, /^https:\/\/wa\.me\/996555000001\?text=/);
  assert.match(asks(72).at(-1).html, /другого мастера/);
  assert.doesNotMatch(asks(72).at(-1).html, /555000/);
  assert.ok(nurlan.ad);

  const before = wa.length;
  await write(who, 'Спасибо большое!');
  assert.equal(wa.length, before, 'на «спасибо» бот не отвечает');

  // Не сошлись — «другой»: остаётся Нурлан, он уже сказал, что свободен.
  await write(who, 'другой');
  assert.match(last(who), /1 — Нурлан/);
  assert.doesNotMatch(last(who), /Азамат/);
  await write(who, '1');
  assert.match(asks(72).at(-1).html, /Вас выбрали/);
  await write(who, 'стоп');
});

test('написал всё сразу — лишних вопросов нет', async () => {
  const who = person(2);
  await write(who, 'Здравствуйте, нужно поклеить обои 18 м² в Бишкеке, Джал');
  assert.equal(told(who).length, 1);
  assert.match(last(who), /Спросил мастеров: 2/);
  assert.doesNotMatch(last(who), /Джал\. Бишкек/, 'город второй раз не повторяем');
  await write(who, 'стоп');
  assert.match(last(who), /отменил/i);
  await press(71, /Свободен/);
  assert.match(asks(71).at(-1).html, /уже не нужен|передумал/i);
  assert.match(last(who), /отменил/i, 'после «стоп» заказчику не пишем');
});

// Владелец, 24 декабря 2026: «очень чётко сделать группировку: шпаклёвка, покраска, штукатурка…»
test('группа и работа — цифрами; работу меряют метрами — спрашиваем и объём', async () => {
  const who = person(3);
  await write(who, 'Нужен мастер: Ремонт и отделка');
  await write(who, '99');
  assert.match(last(who), /цифрой/, 'такой цифры в списке нет — спрашиваем снова');
  await write(who, '1');
  assert.match(last(who), /18 м²/);
  await write(who, '40 м², Бишкек, Джал');
  assert.match(last(who), /Принял: Ремонт и отделка\. Шпаклёвка\. 40 м², Бишкек, Джал/);
  assert.match(last(who), /Спросил мастеров: 1/, 'шпаклёвка в прайсе у одного');
  assert.match(asks(71).at(-1).html, /Шпаклёвка — 100 сом за м²/);
  await write(who, 'стоп');
});

test('две работы сразу: «1 и 4»; работа с сайта — вопрос только «где»', async () => {
  const who = person(3);
  await write(who, 'Нужен мастер: Ремонт и отделка');
  await write(who, '1 и 4');
  await write(who, 'Бишкек');
  assert.match(last(who), /Шпаклёвка, обои/);
  assert.match(last(who), /Спросил мастеров: 2/);
  assert.match(asks(71).at(-1).html, /Поклейка обоев — 150 сом за м²; Шпаклёвка — 100 сом за м²/);
  await press(71, /Свободен/);
  assert.match(last(who), /Поклейка обоев — 150 сом за м²\nШпаклёвка — 100 сом за м²/, 'просили две работы — цены на обе');
  await write(who, 'стоп');
  await write(who, 'Нужен мастер: Шпаклёвка');
  assert.match(last(who), /город и район/);
  await write(who, 'стоп');
});

test('пришёл с сайта по рубрике — сразу спрашиваем про работу', async () => {
  const who = person(3);
  await write(who, 'Нужен мастер: Ремонт и отделка');
  assert.match(last(who), /Что нужно сделать/);
  await write(who, 'Нужен мастер: Сантехника');
  assert.match(last(who), /Сантехника/, 'вернулся на сайт и выбрал другую');
  await write(who, 'стоп');
});

test('десять минут никто не ответил — контакты, чтобы написать самому; один раз', async () => {
  const who = person(4);
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  await find.tick(deps);
  assert.match(last(who), /Спросил мастеров/, 'рано');
  await find.tick(deps, { minutes: 0 });
  assert.match(last(who), /свободным никто не отметился/i);
  assert.match(last(who), /wa\.me\/996700100001/);
  assert.match(last(who), RULES);
  const before = wa.length;
  await find.tick(deps, { minutes: 0 });
  assert.equal(wa.length, before);
  // Мастер ответил позже — всё равно пишем.
  await press(72, /Свободен/);
  assert.match(last(who), /Нурлан/);
  await write(who, 'стоп');
});

test('мастер занят — заказчику об этом не пишем', async () => {
  const who = person(5);
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  const before = told(who).length;
  await press(71, /Не могу/);
  assert.equal(told(who).length, before);
  assert.match(asks(71).at(-1).html, /Понял/);
  await write(who, 'стоп');
});

test('мастер без Telegram: спросить нельзя — сразу даём его контакт', async () => {
  const bakyt = await master('Бакыт', { category: 'plumbing', prices: [['Замена смесителя', 800]] });
  const who = person(6);
  await write(who, 'нужен сантехник поменять смеситель, Бишкек');
  assert.match(last(who), /Напишите/);
  assert.match(last(who), new RegExp(`wa\\.me/${bakyt.phone.slice(1)}`));
  assert.match(last(who), RULES);
  assert.doesNotMatch(last(who), /Спросил/);
});

test('мастеров нет — говорим честно, а когда появится, спрашиваем его', async () => {
  const who = person(7);
  await write(who, 'нужен электрик, поменять розетки 3 штуки, Бишкек');
  assert.match(last(who), /пока нет/);
  const timur = await master('Тимур', { telegram: 73, category: 'electric', prices: [['Замена розетки', 300]] });
  await find.offer(await adsRepo.get(timur.ad), deps);
  assert.match(asks(73).at(-1).html, /розетки 3 штуки/);
  await find.offer(await adsRepo.get(timur.ad), deps);
  assert.equal(asks(73).length, 1, 'второй раз об одном не спрашиваем');
  await press(73, /Свободен/);
  assert.match(last(who), /Тимур/);
  await write(who, 'стоп');
});

test('нажать «Свободен» за другого нельзя', async () => {
  const who = person(8);
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  const ask = asks(71).at(-1);
  const before = told(who).length;
  await find.onCallback({ id: 'q', data: ask.buttons[0].callback_data, from: { id: 999 }, message: { chat: { id: 999 }, message_id: 1 } }, deps);
  assert.equal(told(who).length, before);
  await write(who, 'стоп');
});

test('мастер заблокировал бота — в счёт не идёт', async () => {
  broken = 72;
  const who = person(1);
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  assert.match(last(who), /Спросил мастеров: 1/);
  broken = null;
  await write(who, 'стоп');
});

test('запрещённое и заблокированный номер не принимаем', async () => {
  const who = { chat: 'wa:996555000011', phone: '+996555000011', name: 'К' };
  await write(who, 'Нужны люди оформить авто на свое имя, по паспорту, оплата сразу, Бишкек');
  assert.match(last(who), /не могу/i);
  const count = tg.length;
  await requireSrc('telegram/blocklist.js').add(['+996555000011'], 'спам');
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  assert.match(last(who), /не могу/i);
  assert.equal(tg.length, count);
});

test('все заняты — через десять минут занятых в контакты не ставим', async () => {
  const who = person(5);
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  await press(71, /Не могу/);
  await press(72, /Не могу/);
  await find.tick(deps, { minutes: 0 });
  assert.match(last(who), /заняты/);
  assert.doesNotMatch(last(who), /wa\.me/);
  await write(who, 'стоп');
});

test('отказались от единственного — его больше не предлагаем; «новая» его не беспокоит', async () => {
  const who = { chat: 'wa:996555000014', phone: '+996555000014', name: 'Э' };
  await write(who, 'нужно поменять две розетки в зале, Бишкек');
  await press(73, /Свободен/);
  await write(who, '1');
  await write(who, 'другой');
  assert.match(asks(73).at(-1).html, /другого мастера/);
  assert.match(last(who), /больше никого/i);
  assert.doesNotMatch(last(who), /wa\.me/);
  await write(who, 'стоп');

  await write(who, 'нужно поменять две розетки в зале, Бишкек');
  await press(73, /Свободен/);
  await write(who, '1');
  const count = asks(73).length;
  await write(who, 'новая');
  assert.match(last(who), /1\. Ремонт и отделка/);
  assert.equal(asks(73).length, count, 'заявка в силе, просто нужна ещё одна работа');
  await write(who, 'стоп');
});

test('«спасибо, но…» — это уже просьба, а «стоп» без заявки ничего не начинает', async () => {
  const who = { chat: 'wa:996555000013', phone: '+996555000013', name: 'Н' };
  await write(who, 'Стоп');
  await write(who, 'Спасибо!');
  assert.equal(told(who).length, 0);
  await write(who, 'Спасибо, а нужно ещё поклеить обои в зале, Бишкек');
  assert.match(last(who), /Спросил мастеров/);
  await write(who, 'стоп');
});

test('работа есть в чьём-то прайсе — остальных из раздела не беспокоим', async () => {
  const who = person(1);
  const count = asks(72).length;
  await write(who, 'нужно сделать шпаклёвку стен, 40 м², Бишкек');
  assert.match(last(who), /Спросил мастеров: 1/);
  assert.match(asks(71).at(-1).html, /Шпаклёвка — 100 сом за м²/);
  assert.equal(asks(72).length, count);
  await write(who, 'стоп');
});

test('такой работы ни у кого нет — спрашиваем раздел, но чужую цену не показываем', async () => {
  const who = person(1);
  await write(who, 'нужно постелить ламинат, 20 метров, Бишкек');
  assert.match(last(who), /не нашёл/);
  assert.match(last(who), /Спросил мастеров: 2/);
  assert.match(asks(71).at(-1).html, /в вашем прайсе нет/);
  assert.doesNotMatch(asks(71).at(-1).html, /сом/);
  await press(71, /Свободен/);
  assert.match(last(who), /цену спросите/i);
  assert.doesNotMatch(last(who), /обоев/);
  await write(who, 'стоп');
});

test('нужную работу делает только тот, кого не спросить, — его контакт сразу, остальных спрашиваем', async () => {
  await master('Из чата', { prices: [['Гипсокартон', 370]] });
  const who = person(1);
  await write(who, 'нужны перегородки из гипсокартона, 40 м², Бишкек');
  assert.match(last(who), /Гипсокартон — 370 сом за м²/);
  assert.match(last(who), /wa\.me/);
  assert.doesNotMatch(last(who), /обоев/);
  assert.match(last(who), /Спросил мастеров: 2/);
  await write(who, 'стоп');
});

test('дописал к заявке — увидит тот, кого выберут', async () => {
  const who = person(9);
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  await write(who, 'и ещё плинтус поставить');
  assert.match(last(who), /Добавил/);
  await press(71, /Свободен/);
  await write(who, '1');
  assert.match(asks(71).at(-1).html, /плинтус/);
});

test('пять заявок в сутки — больше не принимаем', async () => {
  const who = { chat: 'wa:996555000012', phone: '+996555000012', name: 'М' };
  for (let i = 0; i < 5; i += 1) {
    await write(who, 'нужно поклеить обои в комнате, Бишкек');
    await write(who, 'стоп');
  }
  const count = tg.length;
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  assert.match(last(who), /завтра/);
  assert.equal(tg.length, count);
});

test('через сутки заявка закрывается, через три месяца удаляется', async () => {
  const who = person(3);
  await write(who, 'нужно поклеить обои в комнате, Бишкек');
  await db.query("UPDATE service_requests SET created_at = NOW() - INTERVAL '25 hours' WHERE chat = $1 AND step = 'search'", [who.chat]);
  await find.tick(deps);
  await press(71, /Свободен/);
  assert.doesNotMatch(last(who), /Азамат/);
  await db.query("UPDATE service_requests SET created_at = NOW() - INTERVAL '91 days' WHERE chat = $1", [who.chat]);
  await find.tick(deps);
  assert.equal((await db.query('SELECT 1 FROM service_requests WHERE chat = $1', [who.chat])).rows.length, 0);
});
