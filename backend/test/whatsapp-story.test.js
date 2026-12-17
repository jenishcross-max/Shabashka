// Истории в WhatsApp (см. story в src/whatsapp/channel.js и group.js). Сообщение собирает
// настоящий Baileys, подключение — поддельное: оно запоминает, что ушло, и отвечает за сервер.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { install, at, statsStub } = require('./helpers/stub');

const stats = statsStub();
const settings = new Map();
stats.feedStats.getSetting = async (key) => settings.get(key) || null;
const requireSrc = install({ [at('telegram/feedStats.js')]: stats.feedStats });
const { createChannel } = requireSrc('whatsapp/channel.js');
const { createGroup } = requireSrc('whatsapp/group.js');

const CHANNEL = '120363777@newsletter';
const GROUP = '120363@g.us';
const STORY = { image: Buffer.from('jpeg'), thumbnail: Buffer.from('mini'), width: 1080, height: 1920, caption: 'Телефоны: шабашка.com' };

let lib;
test.before(async () => {
  lib = await import('@whiskeysockets/baileys');
});

// answer — что сервер ответит на сообщение: атрибуты ack или ошибка ожидания.
function fakeSocket(answer = {}) {
  const uploads = [];
  const nodes = [];
  const relayed = [];
  const waits = new Map();
  const reply = (id) => {
    const waiter = waits.get(id);
    if (!waiter) return;
    if (answer instanceof Error) waiter.reject(answer);
    else waiter.resolve({ tag: 'ack', attrs: { id, t: '1', ...answer } });
  };
  return {
    uploads,
    nodes,
    relayed,
    ev: new EventEmitter(),
    user: { id: '996700123456:7@s.whatsapp.net', lid: '555:7@lid' },
    newsletterMetadata: async () => ({ id: CHANNEL, thread_metadata: {}, viewer_metadata: { role: 'ADMIN' } }),
    waUploadToServer: async (file, opts) => {
      uploads.push(opts);
      return { mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x', handle: 'ручка' };
    },
    waitForMessage: (id) => new Promise((resolve, reject) => waits.set(id, { resolve, reject })),
    sendNode: async (node) => {
      nodes.push(node);
      reply(node.attrs.id);
    },
    relayMessage: async (jid, message, options) => {
      relayed.push({ jid, message, options });
      reply(options.messageId);
    },
    end() {},
  };
}

async function channelWith(sock, { invite = '0029VbDkFgd90x2sGL6f6m0p' } = {}) {
  const channel = createChannel({
    invite,
    phone: '996700123456',
    load: async () => ({ ...lib, makeWASocket: () => sock, fetchLatestBaileysVersion: async () => null }),
    authState: async () => ({ state: { creds: { registered: true } }, saveCreds: async () => {} }),
  });
  if (!invite) return channel;
  channel.start();
  await new Promise((resolve) => setImmediate(resolve));
  sock.ev.emit('connection.update', { connection: 'open' });
  await new Promise((resolve) => setImmediate(resolve));
  return channel;
}

function groupWith(sock) {
  settings.set('wa:group', JSON.stringify({ jid: GROUP, link: 'https://chat.whatsapp.com/ABC' }));
  return createGroup({ use: async (fn) => fn(sock), load: async () => lib });
}

// Так же историю канала отправляет сам WhatsApp Web (WASmaxStatusPublishPostNewsletterStatusRPC):
// узел status с незашифрованной картинкой. Своей команды в Baileys 7.2.3 нет.
test('история канала — узел status с картинкой, подписью и пометкой «история канала»', async () => {
  const sock = fakeSocket({ class: 'status', server_id: '130' });
  const channel = await channelWith(sock);
  assert.equal(await channel.story(STORY), true);
  const [{ tag, attrs, content }] = sock.nodes;
  assert.equal(tag, 'status');
  assert.deepEqual([attrs.to, attrs.type, attrs.media_id], [CHANNEL, 'media', 'ручка']);
  assert.ok(attrs.id);
  const [plain] = content;
  assert.deepEqual([content.length, plain.tag, plain.attrs], [1, 'plaintext', { mediatype: 'image' }]);

  const message = lib.proto.Message.decode(plain.content);
  const { imageMessage } = message;
  assert.equal(imageMessage.caption, 'Телефоны: шабашка.com');
  assert.deepEqual([imageMessage.width, imageMessage.height, imageMessage.directPath], [1080, 1920, '/x']);
  assert.equal(Buffer.from(imageMessage.jpegThumbnail).toString(), 'mini');
  assert.ok(!imageMessage.mediaKey || !imageMessage.mediaKey.length, 'в канале картинка не шифруется');
  const { NEWSLETTER_STATUS } = lib.proto.StatusAttribution.Type;
  assert.deepEqual(imageMessage.contextInfo.statusAttributions.map((a) => a.type), [NEWSLETTER_STATUS]);
  assert.equal(message.messageContextInfo, null, 'ключа сообщения в канале нет');
  assert.equal(sock.uploads[0].newsletter, true, 'загрузка — как для канала');
});

// origin — пометка, с которой истории группы доходят у автора
// github.com/WhiskeySockets/Baileys/issues/2903; наша первая, без неё, 17.12.2026 не дошла.
test('история группы — обёртка статуса и обе пометки', async () => {
  const sock = fakeSocket({ class: 'message' });
  assert.equal(await groupWith(sock).story(STORY), true);
  const [{ jid, message, options }] = sock.relayed;
  assert.equal(jid, GROUP);
  const { imageMessage } = message.groupStatusMessageV2.message;
  assert.equal(imageMessage.caption, 'Телефоны: шабашка.com');
  assert.equal(Buffer.from(imageMessage.jpegThumbnail).toString(), 'mini');
  assert.deepEqual([imageMessage.width, imageMessage.height], [1080, 1920]);
  assert.equal(imageMessage.contextInfo.isGroupStatus, true);
  assert.equal(options.groupStatus, true);
  assert.deepEqual(options.additionalNodes, [{ tag: 'meta', attrs: { is_group_status: 'true', origin: 'group_status' } }]);
});

// 17.12.2026 бот сказал «✅ вышла», а истории в группе не было: Baileys не ждёт ответа сервера.
test('сервер отказал или промолчал — это ошибка, а не «вышла»', async () => {
  const refused = fakeSocket({ error: '479' });
  await assert.rejects(groupWith(refused).story(STORY), /не принял.*479/);
  await assert.rejects((await channelWith(refused)).story(STORY), /не принял.*479/);

  const silent = fakeSocket(new Error('Timed out waiting for response to query 3EB0'));
  await assert.rejects(groupWith(silent).story(STORY), /не подтвердил/);
  await assert.rejects((await channelWith(silent)).story(STORY), /не подтвердил/);
});

test('отправка сорвалась — её причина, а не «не подтвердил»', async () => {
  const sock = fakeSocket();
  sock.relayMessage = async () => {
    throw new Error('not-acceptable');
  };
  await assert.rejects(groupWith(sock).story(STORY), /not-acceptable/);
});

test('группы нет или канал выключен — истории нет', async () => {
  settings.delete('wa:group');
  assert.equal(await createGroup({ use: async (fn) => fn(fakeSocket()), load: async () => lib }).story(STORY), null);
  assert.equal(await (await channelWith(fakeSocket(), { invite: '' })).story(STORY), null);
});
