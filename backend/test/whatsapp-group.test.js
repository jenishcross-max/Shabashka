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

// От Baileys группе нужна только сборка картинки: шифрует и грузит он сам.
const lib = {
  generateWAMessageContent: async ({ image, ...rest }, { upload }) => {
    await upload(image);
    return { imageMessage: { ...rest, url: 'https://mmg.whatsapp.net/x' }, messageContextInfo: { messageSecret: 'секрет' } };
  },
};

function setup() {
  settings.clear();
  groupGuard.reset();
  for (const key of Object.keys(stats.counters)) delete stats.counters[key];
  const calls = [];
  const sent = [];
  const reports = [];
  const relayed = [];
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
    waUploadToServer: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x' }),
    relayMessage: async (jid, content, options) => {
      if (sock.fail.relay) throw new Error(sock.fail.relay);
      relayed.push({ jid, content, options });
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
      load: async () => lib,
    });
  return { sock, calls, sent, reports, relayed, make };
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

async function ready() {
  const s = setup();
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

// История группы (статус, который 24 часа видят все участники): WhatsApp раздаёт их с
// конца октября 2026. Отдельной команды в Baileys нет — картинка заворачивается в
// groupStatusMessageV2 (владелец, 17.12.2026: «чтобы бот сам публиковал сторисы»).
const STORY = { image: Buffer.from('jpeg'), thumbnail: Buffer.from('mini'), width: 1080, height: 1920, caption: 'Телефоны: шабашка.com' };

test('история группы — картинка с подписью в обёртке статуса', async () => {
  const { group, relayed } = await ready();
  assert.equal(await group.story(STORY), true);
  const [{ jid, content, options }] = relayed;
  assert.equal(jid, GROUP);
  const inner = content.groupStatusMessageV2.message;
  assert.equal(inner.imageMessage.caption, 'Телефоны: шабашка.com');
  assert.equal(inner.imageMessage.jpegThumbnail, Buffer.from('mini').toString('base64'), 'превью — своё: sharp и jimp не стоят');
  assert.deepEqual([inner.imageMessage.width, inner.imageMessage.height], [1080, 1920]);
  assert.equal(inner.imageMessage.contextInfo.isGroupStatus, true);
  assert.deepEqual(content.messageContextInfo, { messageSecret: 'секрет' }, 'ключ сообщения — снаружи обёртки, как у самого WhatsApp');
  assert.deepEqual(options.additionalNodes, [{ tag: 'meta', attrs: { is_group_status: 'true' } }]);
});

test('группы нет — истории нет; WhatsApp не принял — ошибка уходит наверх', async () => {
  const none = setup();
  assert.equal(await none.make().story(STORY), null);
  const { group, sock } = await ready();
  sock.fail.relay = 'not-acceptable';
  await assert.rejects(group.story(STORY), /not-acceptable/);
});

test('мусор в истории группы убираем так же, как в сообщениях', async () => {
  const { say } = await ready();
  const status = (text) => ({ groupStatusMessageV2: { message: { extendedTextMessage: { text } } } });
  assert.equal((await say(message(status('Закладки, клады, 24/7 — пиши в лс')))).length, 1);
  assert.equal((await say(message(status('Ищу работу поваром, Бишкек'), '112@lid'))).length, 0);
});

// «Чтобы люди знали, что у нас есть Telegram-группа» — под темой дня, через день с каналом.
test('под темой дня по очереди — канал и Telegram-группа', async () => {
  const { group, sent } = await ready();
  const tails = [];
  for (const day of [21, 22, 23]) {
    sent.length = 0;
    assert.equal(await group.tick(Date.UTC(2026, 11, day, 5, 5)), 'ok');
    tails.push(sent[0][1].text.split('\n').pop());
  }
  assert.ok(tails[0].includes(CHANNEL_URL), tails[0]);
  assert.match(tails[1], /Telegram-групп.*шабашка\.com\/g\/whatsapp$/);
  assert.ok(tails[2].includes(CHANNEL_URL), tails[2]);
});
