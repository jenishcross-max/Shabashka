// Автоответчик директа Instagram целиком (src/dm/instagram.js): кому отвечает, когда молчит и что говорит владельцу.
// Meta и база — в памяти, часы — свои.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryStore } = require('./helpers/dmStore');

process.env.PUBLIC_URL = 'https://xn--80aaac0cyed.com';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const store = memoryStore();
const settings = new Map();
const counters = {};
let conversations = [];
const inbox = new Map();
const sent = [];
let sendFails = null;
let listFails = null;
let seq = 0;

const iso = (ms) => new Date(ms).toISOString();
const api = {
  isConfigured: () => true,
  isDenied: (err) => err.code === 10,
  isBusy: (err) => err.code === 4,
  self: async () => ({ id: 'app-1', user_id: '222', username: 'shabashka' }),
  conversations: async () => {
    if (listFails) throw listFails;
    return conversations.map((c) => ({ id: c.id, updated_time: c.updated_time }));
  },
  messageIds: async (id) => [...inbox.get(id)].reverse().map(({ id: mid, created_time }) => ({ id: mid, created_time })),
  message: async (mid) => [...inbox.values()].flat().find((m) => m.id === mid),
  send: async (to, text) => {
    if (sendFails) throw sendFails;
    sent.push({ to, text });
    const conv = conversations.find((c) => c.with === to);
    return put(conv.id, { from: { id: '222', username: 'shabashka' }, message: text }, now).id;
  },
  mediaByCodes: async () => [],
};
function put(convId, message, ms) {
  const m = { id: `m${(seq += 1)}`, created_time: iso(ms), ...message };
  inbox.get(convId).push(m);
  conversations.find((c) => c.id === convId).updated_time = iso(ms) + seq;
  return m;
}
function person(name) {
  const id = `conv-${name}`;
  conversations.push({ id, with: `id-${name}`, updated_time: '' });
  inbox.set(id, []);
  return {
    id,
    write: (text, ago = MIN, extra = {}) => put(id, { from: { id: `id-${name}`, username: name }, message: text, ...extra }, now - ago),
    owner: (text, ago = MIN) => put(id, { from: { id: '222', username: 'shabashka' }, message: text }, now - ago),
    got: () => sent.filter((s) => s.to === `id-${name}`).map((s) => s.text),
    chat: () => store.chats.find((c) => c.peer === id),
  };
}

let model = () => ({ intent: 'human' });
const requireSrc = install({
  [at('dm/store.js')]: store,
  [at('dm/igFind.js')]: { byRefs: async () => [], byWork: async () => [] },
  [at('social/instagramDm.js')]: api,
  [at('telegram/extract.js')]: { complete: async () => model() },
  [at('telegram/feedStats.js')]: {
    getSetting: async (key) => settings.get(key) ?? null,
    setSetting: async (key, value) => settings.set(key, String(value)),
    bump: async (key, n = 1) => {
      counters[key] = (counters[key] || 0) + n;
    },
    day: async () => ({ ...counters }),
  },
});
const ig = requireSrc('dm/instagram.js');
const admin = [];
ig.use({ admin: async (event) => admin.push(event) });

let now = Date.now();
const realNow = Date.now;
Date.now = () => now;
test.after(() => {
  Date.now = realNow;
});
const later = (ms) => {
  now += ms;
};

test('Meta не показывает ни одной переписки — это не «готов», а закрытый доступ', async () => {
  await ig.tick();
  assert.deepEqual(admin.map((e) => e.type), ['igEmpty']);
  assert.equal((await ig.status()).access, 'empty');
  admin.length = 0;
  later(HOUR);
});

test('пока владелец не включил, бот никому не пишет, а только говорит, что готов', async () => {
  const early = person('early');
  early.write('номер?');
  await ig.tick();
  await ig.tick();
  assert.deepEqual(sent, []);
  assert.deepEqual(admin.map((e) => e.type), ['igReady'], 'спросили один раз');
});

test('включили — на старые сообщения не отвечаем, на новые отвечаем', async () => {
  await ig.turn(true);
  await ig.tick();
  assert.deepEqual(sent, [], 'написанное до включения остаётся владельцу');
  later(5 * MIN);
  const aida = person('aida');
  aida.write('Здравствуйте, номер можно?');
  await ig.tick();
  assert.equal(aida.got().length, 1);
  assert.match(aida.got()[0], /автоответчик Шабашки/);
  assert.match(aida.got()[0], /\/day\?s=i/);
  assert.equal(aida.chat().peer_name, 'aida');
  await ig.tick();
  await ig.tick();
  assert.equal(aida.got().length, 1, 'второй раз на то же не отвечает и своё сообщение за чужое не принимает');
  assert.equal(aida.chat().paused_until, null);
});

test('человек ещё пишет — ждём и отвечаем один раз на всё сразу', async () => {
  later(5 * MIN);
  const beka = person('beka');
  beka.write('Салам', 10 * 1000);
  await ig.tick();
  assert.equal(beka.got().length, 0);
  beka.write('жумуш барбы', 5 * 1000);
  later(MIN);
  await ig.tick();
  assert.equal(beka.got().length, 1);
  assert.match(beka.got()[0], /Кечээ жана бүгүн чыккан/);
});

test('владелец ответил сам — бот молчит полсуток', async () => {
  later(5 * MIN);
  const vip = person('vip');
  vip.write('Сколько стоит реклама?', 4 * MIN);
  vip.owner('Здравствуйте, сейчас расскажу', 3 * MIN);
  vip.write('жду', 2 * MIN);
  await ig.tick();
  assert.deepEqual(vip.got(), []);
  assert.deepEqual(vip.chat().history, [], 'переписку владельца не храним');
  assert.equal(vip.chat().stage, 'owner');
  later(HOUR);
  vip.write('номер?');
  await ig.tick();
  assert.deepEqual(vip.got(), []);
  later(12 * HOUR);
  vip.write('номер?');
  await ig.tick();
  assert.equal(vip.got().length, 1);
  assert.equal(vip.chat().stage, 'new', 'снова ведёт бот');
});

test('реклама — условия человеку, разговор владельцу, дальше бот не мешает', async () => {
  later(5 * MIN);
  admin.length = 0;
  const shop = person('shop');
  shop.write('Сколько стоит реклама?');
  await ig.tick();
  assert.match(shop.got()[0], /администратор/i);
  assert.deepEqual(admin.map((e) => [e.type, e.chat.peer_name, e.intent]), [['igHandoff', 'shop', 'ad']]);
  later(5 * MIN);
  shop.write('Вот текст: ищем продавца');
  await ig.tick();
  assert.equal(shop.got().length, 1);
  assert.equal(shop.chat().stage, 'handoff');
  assert.equal(shop.chat().history.at(-1).text, 'Вот текст: ищем продавца', 'владелец увидит в боте всё, что человек дописал');

  const waiting = await ig.chats({ waiting: true });
  assert.deepEqual(waiting.rows.map((c) => c.peer_name), ['shop']);
  assert.equal(waiting.waiting, 1);
  const all = await ig.chats();
  assert.ok(all.total > 1 && all.rows.every((c) => c.history.length), 'переписки владельца в списке нет');
  assert.equal((await ig.chat(shop.chat().id)).peer_name, 'shop');

  later(5 * MIN);
  shop.owner('Здравствуйте, 1000 сом');
  shop.write('ок, спасибо', 30 * 1000);
  await ig.tick();
  assert.equal(shop.chat().stage, 'owner', 'владелец ответил — больше не ждёт');
  assert.equal(shop.chat().history.at(-1).text, 'Вот текст: ищем продавца', 'дальше это переписка владельца, её не храним');
  assert.equal((await ig.chats({ waiting: true })).total, 0);
});

test('старше суток Meta отвечать не даёт — и мы не пробуем', async () => {
  const slept = person('slept');
  slept.write('номер?', 0);
  later(24 * HOUR);
  await ig.tick();
  assert.deepEqual(slept.got(), []);
});

test('ответ не ушёл — владелец узнаёт, бот не повторяет', async () => {
  later(5 * MIN);
  admin.length = 0;
  sendFails = Object.assign(new Error('ответ: не доставлено'), { code: 551 });
  const lost = person('lost');
  lost.write('номер?');
  await ig.tick();
  await ig.tick();
  sendFails = null;
  await ig.tick();
  assert.deepEqual(lost.got(), []);
  assert.deepEqual(admin.map((e) => e.type), ['igSendFailed']);
});

test('больше восьми ответов в сутки одному человеку не шлём', async () => {
  later(2 * HOUR);
  admin.length = 0;
  const bot = person('spam');
  model = () => ({ intent: 'question', lang: 'ru', answer: `Ответ ${(seq += 1)}` });
  for (let i = 0; i < 12; i += 1) {
    bot.write(`А почему так и не иначе ${i}`);
    await ig.tick();
    later(2 * MIN);
  }
  assert.equal(bot.got().length, 8);
  assert.deepEqual(admin, [], 'владельца ради этого не зовём');
  assert.equal(bot.chat().stage, 'new');
  bot.write('Сколько стоит реклама?');
  await ig.tick();
  assert.equal(bot.got().length, 8);
  assert.deepEqual(admin.map((e) => [e.type, e.intent]), [['igHandoff', 'ad']], 'а реклама не теряется');
});

test('не получилось убрать объявление — владельцу, с причиной', async () => {
  later(5 * MIN);
  admin.length = 0;
  const gulya = person('gulya');
  gulya.write('Уберите мой номер');
  await ig.tick();
  assert.deepEqual(admin, [], 'сначала бот даёт ссылку сам');
  later(5 * MIN);
  gulya.write('не получается, уберите номер');
  await ig.tick();
  assert.deepEqual(admin.map((e) => [e.type, e.intent]), [['igHandoff', 'remove']]);
  assert.equal(gulya.chat().history.at(-1).why, 'remove');
});

test('право на сообщения пропало — один раз говорим владельцу и не дёргаем Meta', async () => {
  later(5 * MIN);
  admin.length = 0;
  let asked = 0;
  const denied = Object.assign(new Error('нет права'), { code: 10 });
  listFails = denied;
  const real = api.conversations;
  api.conversations = async () => {
    asked += 1;
    return real();
  };
  for (let i = 0; i < 5; i += 1) {
    await ig.tick();
    later(MIN);
  }
  assert.deepEqual(admin.map((e) => e.type), ['igDenied']);
  assert.equal(asked, 1, 'следующая попытка — через час');
  listFails = null;
  later(HOUR);
  await ig.tick();
  api.conversations = real;
  assert.deepEqual(admin.map((e) => e.type), ['igDenied', 'igBack']);
});

test('пишут по-кыргызски — отвечает по-кыргызски, и просьбу к владельцу передаёт', async () => {
  later(5 * MIN);
  admin.length = 0;
  const jyldyz = person('jyldyz');
  jyldyz.write('Жарнама канча турат');
  await ig.tick();
  assert.match(jyldyz.got()[0], /^Саламатсызбы! Мен Шабашканын ботумун/);
  assert.equal(jyldyz.chat().lang, 'ky');
  assert.equal(admin[0].type, 'igHandoff');
  assert.equal(admin[0].text, 'Жарнама канча турат');
});

test('сбой базы при подборе ответа — ответим при следующем обходе, один раз', async () => {
  later(5 * MIN);
  const retry = person('retry');
  retry.write('номер?');
  const { save } = store;
  store.save = async () => {
    throw new Error('база не ответила');
  };
  await ig.tick();
  store.save = save;
  assert.deepEqual(retry.got(), []);
  await ig.tick();
  await ig.tick();
  assert.equal(retry.got().length, 1);
});

test('кнопка «Вернуть боту» снимает паузу', async () => {
  const chat = store.chats.find((c) => c.peer_name === 'jyldyz');
  chat.paused_until = null;
  later(5 * MIN);
  inbox.get('conv-jyldyz').push({ id: 'back', created_time: iso(now - MIN), from: { id: 'id-jyldyz', username: 'jyldyz' }, message: 'номерин бериниз' });
  conversations.find((c) => c.id === 'conv-jyldyz').updated_time = 'back';
  await ig.tick();
  assert.match(sent.at(-1).text, /Посттордо номер жазбайбыз/);
});

test('выключили — молчит', async () => {
  await ig.turn(false);
  later(5 * MIN);
  const off = person('off');
  off.write('номер?');
  await ig.tick();
  assert.deepEqual(off.got(), []);
});

test('/dm показывает, включён ли бот и сколько ответил', async () => {
  const status = await ig.status();
  assert.equal(status.on, false);
  assert.equal(status.access, 'ok');
  assert.ok(status.answered >= 10);
  assert.ok(status.model >= 8, 'сколько раз понадобилась модель');
});
