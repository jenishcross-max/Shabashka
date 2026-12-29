// WhatsApp-группа для общения (см. src/whatsapp/group.js): бот создаёт её по
// команде, убирает мусор теми же правилами, что модератор Telegram-группы, и раз
// в день задаёт тему. Настоящий WhatsApp тесту не нужен — сокет поддельный.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at, statsStub } = require('./helpers/stub');

const HOUR = 3600 * 1000;
const stats = statsStub();
const settings = new Map();
stats.feedStats.getSetting = async (key) => (settings.has(key) ? settings.get(key) : null);
stats.feedStats.setSetting = async (key, value) => settings.set(key, String(value));
stats.feedStats.claimSetting = async (key, value) => {
  if (settings.get(key) === String(value)) return false;
  settings.set(key, String(value));
  return true;
};
stats.feedStats.today = (now = Date.now()) => new Date(now + 6 * HOUR).toISOString().slice(0, 10);
const requireSrc = install({ [at('telegram/feedStats.js')]: stats.feedStats });
const { createGroup, TOPICS } = requireSrc('whatsapp/group.js');
const groupGuard = requireSrc('telegram/groupGuard.js');

const GROUP = '120363@g.us';
const OWN_CHANNEL = '120363777@newsletter';
const CHANNEL_URL = 'https://whatsapp.com/channel/0029VbDkFgd90x2sGL6f6m0p';
const NOW = Date.UTC(2026, 11, 20, 6, 0); // 12:00 в Бишкеке

function setup({ orders } = {}) {
  settings.clear();
  groupGuard.reset();
  for (const key of Object.keys(stats.counters)) delete stats.counters[key];
  const calls = [];
  const sent = [];
  const reports = [];
  const sock = {
    user: { id: '996700123456:7@s.whatsapp.net', lid: '555:7@lid' },
    participants: [
      { id: '555@lid', phoneNumber: '996700123456@s.whatsapp.net', admin: 'superadmin' },
      { id: '777@lid', phoneNumber: '996700000777@s.whatsapp.net', admin: 'admin' },
      { id: '111@lid', phoneNumber: '996700000111@s.whatsapp.net', admin: null },
    ],
    fail: {},
    groupCreate: async (subject, people) => {
      calls.push(['create', subject, people]);
      if (sock.fail.create) throw new Error(sock.fail.create);
      return { id: GROUP, subject };
    },
    groupUpdateDescription: async (jid, text) => {
      calls.push(['description', jid, text]);
      if (sock.fail.description) throw new Error(sock.fail.description);
    },
    groupSettingUpdate: async (jid, value) => calls.push(['setting', jid, value]),
    groupInviteCode: async () => 'ABCDEFGHIJKLMNOPQRSTUV',
    groupGetInviteInfo: async (code) => ({ id: GROUP, subject: 'Своя группа', code }),
    groupMetadata: async () => {
      calls.push(['metadata']);
      if (sock.fail.metadata) throw new Error(sock.fail.metadata);
      return { id: GROUP, subject: 'Шабашка | Общение', size: sock.participants.length, participants: sock.participants };
    },
    sendMessage: async (jid, content) => {
      if (sock.fail.send) throw new Error(sock.fail.send);
      sent.push([jid, content]);
    },
  };
  const make = () =>
    createGroup({
      use: async (fn) => fn(sock),
      ownChannel: () => OWN_CHANNEL,
      channelUrl: CHANNEL_URL,
      report: async (text, extra) => reports.push({ text, extra }),
      allow: async () => ['Shabashkacom', 'shabashka_telegram_bot'],
      telegramUrl: () => 'шабашка.com/g/whatsapp',
      ...(orders ? { orders } : {}),
    });
  return { sock, calls, sent, reports, make };
}

let id = 0;
const message = (content, from = '111@lid', extra = {}) => ({
  key: { remoteJid: GROUP, id: `M${(id += 1)}`, participant: from, fromMe: false },
  pushName: 'Азамат',
  messageTimestamp: Math.floor(NOW / 1000),
  message: typeof content === 'string' ? { conversation: content } : content,
  ...extra,
});
const deleted = (sent) => sent.filter(([, content]) => content.delete).map(([, content]) => content.delete.id);

async function ready(options) {
  const s = setup(options);
  const group = s.make();
  await group.create();
  s.calls.length = 0;
  const say = async (...messages) => {
    s.sent.length = 0;
    await group.onMessages(s.sock, { type: 'notify', messages }, NOW);
    return deleted(s.sent);
  };
  return { ...s, group, say };
}

test('группа создаётся один раз: правила в описании, менять их могут только админы, ссылка запомнена', async () => {
  const { calls, make } = setup();
  const group = make();
  assert.equal(await group.link(), '');
  const first = await group.create();
  assert.deepEqual(first, { link: 'https://chat.whatsapp.com/ABCDEFGHIJKLMNOPQRSTUV', created: true });
  assert.deepEqual(calls[0], ['create', 'Шабашка | Общение', []]);
  const [, jid, text] = calls.find(([name]) => name === 'description');
  assert.equal(jid, GROUP);
  assert.match(text, /Нельзя/);
  assert.ok(text.includes(CHANNEL_URL), 'из группы — дорога в канал с вакансиями');
  assert.ok(text.length <= 512, `описание группы — до 512 знаков, а вышло ${text.length}`);
  assert.ok(calls.some(([name, , value]) => name === 'setting' && value === 'locked'));

  assert.equal((await group.create()).created, false, 'вторая команда новую группу не создаёт');
  assert.equal(calls.filter(([name]) => name === 'create').length, 1);

  // Перезапуск Render: группа — из базы.
  const again = make();
  assert.equal(await again.link(), 'https://chat.whatsapp.com/ABCDEFGHIJKLMNOPQRSTUV');
  assert.equal((await again.create()).created, false);
});

test('описание не принялось — группа всё равно есть и запомнена: иначе создали бы вторую', async () => {
  const { sock, calls, make } = setup();
  sock.fail.description = 'rate-overlimit';
  const group = make();
  assert.equal((await group.create()).created, true);
  assert.equal((await group.create()).created, false);
  assert.equal(calls.filter(([name]) => name === 'create').length, 1);
});

test('своя группа по ссылке — если второй номер в ней админ', async () => {
  const { sock, make } = setup();
  const group = make();
  await assert.rejects(group.attach('шабашка'), /ссылк/);
  const url = 'https://chat.whatsapp.com/ZZZZZZZZZZZZZZZZZZZZZZ?mode=ac_t';
  assert.deepEqual(await group.attach(url), { link: 'https://chat.whatsapp.com/ZZZZZZZZZZZZZZZZZZZZZZ', name: 'Шабашка | Общение' });

  const other = setup();
  other.sock.participants[0].admin = null;
  await assert.rejects(other.make().attach(url), /админ/);
  other.sock.fail.metadata = 'forbidden';
  await assert.rejects(other.make().attach(url), /добавьте второй номер/i);
  assert.ok(sock);
});

test('обычный разговор и объявления о работе не трогаем', async () => {
  const { say, calls } = await ready();
  const gone = await say(
    message('Салам! Кто сегодня свободен? Нужны двое на разгрузку, 2000 сом, район Ош базара'),
    message('Издеп жатам жумуш, айдоочумун. 0700 12 34 56', '222@lid'),
    message({ extendedTextMessage: { text: 'Смотрите вакансии: шабашка.com/vacancies?s=w и https://wa.me/996700111222' } }, '333@lid'),
    message({ extendedTextMessage: { text: `Наш канал ${CHANNEL_URL} и группа https://chat.whatsapp.com/ABCDEFGHIJKLMNOPQRSTUV` } }, '444@lid'),
    message({ extendedTextMessage: { text: 'Бот t.me/shabashka_telegram_bot' } }, '555555@lid')
  );
  assert.deepEqual(gone, []);
  assert.equal(calls.length, 0, 'админов группы спрашиваем, только когда есть что удалять');
});

test('чужие ссылки, займы и пересылка из чужого канала — удаляем, писать не запрещаем', async () => {
  const { say, reports } = await ready();
  const forward = (jid) => ({
    extendedTextMessage: { text: 'Новости дня', contextInfo: { forwardedNewsletterMessageInfo: { newsletterJid: jid } } },
  });
  const bad = [
    message('Вступайте https://chat.whatsapp.com/QQQQQQQQQQQQQQQQQQQQQQ', '1@lid'),
    message('Подпишитесь https://whatsapp.com/channel/0029VaAAAAAAAAAAAAAAAAAA', '2@lid'),
    message('Заходите t.me/chuzhaya_gruppa', '3@lid'),
    message('Займ без отказа за 5 минут', '4@lid'),
    message(forward('999@newsletter'), '5@lid'),
    message({ groupInviteMessage: { groupJid: '1@g.us', inviteCode: 'X' } }, '6@lid'),
    message({ ephemeralMessage: { message: { imageMessage: { caption: 'Займ под процент' } } } }, '7@lid'),
  ];
  assert.deepEqual(await say(...bad), bad.map((m) => m.key.id));
  assert.equal(reports.length, 0, 'админа по мелочам не дёргаем');
  assert.equal(stats.counters['wag.del'], 7);
  assert.deepEqual(await say(message(forward(OWN_CHANNEL), '8@lid')), [], 'пост нашего канала пересылать можно');
});

// Владелец, 11.12.2026: «не удалять и банить, а просто запрещать им писать». В
// WhatsApp одному человеку писать не запретить — поэтому бот сам убирает всё, что
// тот пишет дальше, и из группы никого не выгоняет.
test('наркотики и мошенники — убираем и всё следующее; «Разрешить писать» это снимает', async () => {
  const { say, reports, group, make, sock, sent } = await ready();
  const first = message('Закладки, мефедрон, пиши в лс', '666@lid');
  const next = message('Всем привет', '666@lid');
  assert.deepEqual(await say(first, next), [first.key.id, next.key.id]);
  assert.equal(reports.length, 1, 'отчёт — один, а не на каждое сообщение');
  assert.match(reports[0].text, /Азамат/);
  assert.match(reports[0].text, /наркотики/);
  const [[button]] = reports[0].extra.reply_markup.inline_keyboard;
  assert.equal(button.callback_data, 'wg:666@lid');
  assert.equal(stats.counters['wag.mute'], 1);

  // Перезапуск: запрет — в базе.
  const again = make();
  sent.length = 0;
  const later = message('Я снова тут', '666@lid');
  await again.onMessages(sock, { type: 'append', messages: [later] }, NOW);
  assert.deepEqual(deleted(sent), [later.key.id]);

  assert.equal(await group.allowAgain('666@lid'), true);
  assert.deepEqual(await say(message('Спасибо', '666@lid')), []);
  assert.equal(await group.allowAgain('666@lid'), false, 'второй раз снимать нечего');
});

test('админов группы и свои сообщения не трогаем', async () => {
  const { say, sock } = await ready();
  const own = message('Займ под процент');
  own.key.fromMe = true;
  assert.deepEqual(await say(message('Займ под процент', '777@lid'), own), []);
  assert.deepEqual(
    await say(message('Займ под процент', '996700000777@s.whatsapp.net')),
    [],
    'WhatsApp называет того же человека то номером, то lid'
  );
  sock.fail.metadata = 'timeout';
  assert.deepEqual(await say(message('Займ под процент', '777@lid')), [], 'список админов помним');
});

test('флуд — повтор того же текста; реакции, вступления и повторная доставка — не флуд', async () => {
  const { say } = await ready();
  const once = message('Керек 2 бала жукко');
  const twice = message('Керек 2 бала жукко');
  assert.deepEqual(await say(once, once, twice), [twice.key.id]);
  const noise = Array.from({ length: 10 }, () => message({ reactionMessage: { text: '👍' } }, '888@lid'));
  const joined = { ...message('', '888@lid'), message: null, messageStubType: 27 };
  assert.deepEqual(await say(...noise, joined, message('Салам', '888@lid')), []);
});

test('чужие чаты и давние сообщения — мимо; WhatsApp не удалил — бот не падает', async () => {
  const { say, group, sock } = await ready();
  const elsewhere = message('Мефедрон, закладки');
  elsewhere.key.remoteJid = '42@g.us';
  const old = message('Мефедрон, закладки', '9@lid', { messageTimestamp: Math.floor((NOW - 72 * HOUR) / 1000) });
  assert.deepEqual(await say(elsewhere, old), []);
  sock.fail.send = 'Connection Closed';
  await group.onMessages(sock, { type: 'notify', messages: [message('Займ под процент', '10@lid')] }, NOW);

  const empty = setup();
  await empty.make().onMessages(empty.sock, { type: 'notify', messages: [message('Мефедрон, закладки')] }, NOW);
  assert.deepEqual(empty.sent, [], 'группы ещё нет');
});

// Время по Бишкеку: 20 декабря 2026, 11:05 — 05:05 UTC.
test('тема дня — раз в день с 11:00, по кругу, с дорогой в канал', async () => {
  const { group, sent, make } = await ready();
  const when = (day, hh) => Date.UTC(2026, 11, day, hh - 6, 5);
  assert.equal(await group.tick(when(20, 10)), null, 'рано');
  assert.equal(await group.tick(when(20, 11)), 'ok');
  assert.equal(await group.tick(when(20, 12)), null, 'сегодня уже была');
  assert.equal(await make().tick(when(21, 13)), 'ok', 'после перезапуска — следующая');
  assert.equal(await group.tick(when(22, 16)), null, 'проспали до вечера — ждём завтра');
  const texts = sent.map(([jid, content]) => {
    assert.equal(jid, GROUP);
    return content.text;
  });
  assert.equal(texts.length, 2);
  assert.ok(texts[0].includes(TOPICS[0]) && texts[1].includes(TOPICS[1]));
  assert.ok(texts[0].endsWith(CHANNEL_URL));
  assert.ok(TOPICS.length >= 7, 'на неделю без повторов');
  assert.equal(await setup().make().tick(when(20, 11)), null, 'группы нет — и темы нет');
});

test('/whatsapp group off — бот группу отпускает; строка сводки — только когда группа есть', async () => {
  const { group, say } = await ready();
  stats.counters['wag.del'] = 3;
  stats.counters['wag.mute'] = 1;
  const n = (key) => stats.counters[key] || 0;
  assert.deepEqual(await group.summaryLines(n), ['💬 WhatsApp-группа: 3 участника · удалил 3 · запретил писать 1']);
  await group.off();
  assert.equal(await group.link(), '');
  assert.deepEqual(await say(message('Мефедрон, закладки')), []);
  assert.deepEqual(await group.summaryLines(n), []);
});

test('мусор в истории группы убираем так же, как в сообщениях', async () => {
  const { say } = await ready();
  const status = (text) => ({ groupStatusMessageV2: { message: { extendedTextMessage: { text } } } });
  assert.equal((await say(message(status('Закладки, клады, 24/7 — пиши в лс')))).length, 1);
  assert.equal((await say(message(status('Ищу работу поваром, Бишкек'), '112@lid'))).length, 0);
});

// Владелец, 18.12.2026: «если это группа в WhatsApp — пусть даёт ссылку в Telegram». До этого
// Telegram-группа была под темой через день, по очереди с каналом.
test('под темой дня каждый день — Telegram-группа и канал', async () => {
  const { group, sent } = await ready();
  for (const day of [21, 22, 23]) {
    sent.length = 0;
    assert.equal(await group.tick(Date.UTC(2026, 11, day, 5, 5)), 'ok');
    const { text } = sent[0][1];
    assert.match(text, /\n✈️ .*Telegram-групп.*: шабашка\.com\/g\/whatsapp\n/, text);
    assert.ok(text.split('\n').pop().includes(CHANNEL_URL), text);
  }
});

// Владелец, 20.12.2026: «Бүгүн ким бош… как будто мне будут писать, что за работа». В группе
// почти одни соискатели: на «кто свободен?» они ответили «мен бош», и работу никто не дал.
test('темы не спрашивают, кто свободен, и под темой сказано, что бот работу не подбирает', async () => {
  for (const topic of TOPICS) assert.doesNotMatch(topic, /свобод|бош\?|ким бош|что умеете|эмне иш кыла/iu, topic);
  const { group, sent } = await ready();
  const day = (d) => Date.UTC(2026, 11, d, 5, 5);
  for (let i = 0; i < TOPICS.length; i += 1) {
    assert.equal(await group.tick(day(1 + i)), 'ok');
    const { text } = sent.at(-1)[1];
    if (/[өүң]/i.test(TOPICS[i])) assert.match(text, /бот жумуш таап бербейт/, text);
    else assert.match(text, /бот работу не подбирает/, text);
  }
});

test('свежие заказы — в 9:00 и в 14:00, второй раз без уже показанных', async () => {
  const asked = [];
  const lists = [{ text: 'утро', ids: [1, 2, 3] }, { text: 'день', ids: [4, 5, 6] }, null];
  const { group, sent, sock } = await ready({
    orders: async ({ shown }) => {
      asked.push(shown);
      return lists.shift();
    },
  });
  const when = (day, hh, mm = 5) => Date.UTC(2026, 11, day, hh - 6, mm);
  assert.equal(await group.tick(when(21, 8)), null, 'рано');
  assert.equal(await group.tick(when(21, 9)), 'ok');
  assert.equal(await group.tick(when(21, 9, 15)), null, 'этот список уже вышел');
  assert.equal(await group.tick(when(21, 14)), 'ok');
  assert.equal(await group.tick(when(21, 17)), null);
  assert.deepEqual(sent.map(([jid, content]) => [jid, content.text]), [[GROUP, 'утро'], [GROUP, 'день']]);
  assert.deepEqual(asked, [[], [1, 2, 3]]);
  assert.equal(await group.tick(when(22, 9)), 'skip', 'новых мало — молчим');
  assert.equal(sent.length, 2);

  // WhatsApp не принял — второй раз в этот час не лезем, иначе список мог бы выйти дважды.
  lists.push({ text: 'ещё', ids: [7, 8, 9] }, { text: 'потом', ids: [7, 8, 9] });
  sock.fail.send = 'rate-overlimit';
  assert.equal(await group.tick(when(22, 14)), 'fail');
  sock.fail.send = '';
  assert.equal(await group.tick(when(22, 14, 15)), null);
});

test('база не ответила — список заказов пробуем на следующем обходе', async () => {
  let broken = true;
  const { group, sent } = await ready({
    orders: async () => {
      if (broken) throw new Error('база не ответила');
      return { text: 'заказы', ids: [1, 2, 3] };
    },
  });
  assert.equal(await group.tick(Date.UTC(2026, 11, 21, 3, 5)), 'fail');
  broken = false;
  assert.equal(await group.tick(Date.UTC(2026, 11, 21, 3, 15)), 'ok');
  assert.equal(sent.length, 1);
});

// 20.12.2026 в группе спросили: «Админ, неге өчүрүп атасың» — бот удалял молча.
test('удалил ссылку или пересылку — объясняет почему, но не чаще раза в шесть часов', async () => {
  const { group, sock, sent } = await ready();
  const why = () => sent.filter(([, content]) => content.text).map(([, content]) => content.text);
  const link = () => message('Заходите https://chat.whatsapp.com/ZZZZZZZZZZZZZZZZZZZZ');
  await group.onMessages(sock, { type: 'notify', messages: [link(), link()] }, NOW);
  assert.equal(why().length, 1, why().join(' | '));
  assert.match(why()[0], /ссылки на чужие группы/i);
  assert.match(why()[0], /шилтеме/i, 'и по-кыргызски');
  await group.onMessages(sock, { type: 'notify', messages: [link()] }, NOW + 5 * HOUR);
  assert.equal(why().length, 1);
  await group.onMessages(sock, { type: 'notify', messages: [link()] }, NOW + 7 * HOUR);
  assert.equal(why().length, 2);
  sent.length = 0;
  await group.onMessages(sock, { type: 'notify', messages: [message('Мефедрон, закладки')] }, NOW + 20 * HOUR);
  assert.deepEqual(why(), [], 'с наркоторговцем не разговариваем');
  await group.onMessages(sock, { type: 'notify', messages: [message('Займ без залога под проценты, деньги за 5 минут', '112@lid')] }, NOW + 20 * HOUR);
  assert.equal(sent.filter(([, content]) => content.delete).length, 2, 'займ удалён');
  assert.deepEqual(why(), [], 'за займы удаляем не из-за ссылок — про ссылки и не пишем');
});

test('post — текст в группу; группы нет — null', async () => {
  const { group, sent } = await ready();
  sent.length = 0;
  assert.equal(await group.post('У нас новый мастер'), true);
  assert.deepEqual(sent.map(([jid, content]) => [jid, content.text]), [[GROUP, 'У нас новый мастер']]);
  assert.equal(await setup().make().post('У нас новый мастер'), null);
});

test('post с картинкой — фото, а текст под ним', async () => {
  const { group, sent } = await ready();
  sent.length = 0;
  const image = Buffer.from('jpeg');
  assert.equal(await group.post('10 дней рекламы', { image, thumbnail: Buffer.from('mini'), width: 1080, height: 1350 }), true);
  assert.deepEqual(sent, [
    [GROUP, { image, caption: '10 дней рекламы', width: 1080, height: 1350, jpegThumbnail: Buffer.from('mini').toString('base64') }],
  ]);
});
