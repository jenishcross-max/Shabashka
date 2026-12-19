// «⚠️ Ошибка: fetch failed» в чате админа (20 декабря 2026: 24 раза за полтора
// месяца, чаще всего — «видео не скачалось из Telegram»). Node на установку
// соединения даёт 250 мс, потом пробует IPv6, которого на Render нет, и сдаётся —
// хотя Telegram работает. См. src/connection.js и request в src/telegram/api.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const connection = require('../src/connection');
process.env.TELEGRAM_BOT_TOKEN = 'токен-для-теста';
const api = require('../src/telegram/api');

// Как это выглядит у Node 20+: обе попытки соединиться не удались.
const syscallError = (code, syscall) => Object.assign(new Error(code), { code, syscall });
const cantConnect = () =>
  Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new AggregateError([syscallError('ETIMEDOUT', 'connect'), syscallError('ENETUNREACH', 'connect')]), {
      code: 'ETIMEDOUT',
    }),
  });
// Соединение было, но оборвалось: дошёл ли запрос — неизвестно.
const broken = () => Object.assign(new TypeError('fetch failed'), { cause: syscallError('ECONNRESET', 'read') });

const ok = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });

async function withFetch(steps, run) {
  const saved = global.fetch;
  const asked = [];
  global.fetch = async (url) => {
    asked.push(String(url).split('/').pop());
    const step = steps.shift();
    if (step instanceof Error) throw step;
    return step;
  };
  const delays = api.RETRY_DELAYS_MS.splice(0, 2, 0, 0);
  try {
    return { asked, result: await run().catch((err) => err) };
  } finally {
    global.fetch = saved;
    api.RETRY_DELAYS_MS.splice(0, 2, ...delays);
  }
}

test('на соединение — секунды, а не 250 мс, и включено это до всего остального', () => {
  const before = net.getDefaultAutoSelectFamilyAttemptTimeout();
  try {
    connection.allowSlowConnect();
    assert.ok(net.getDefaultAutoSelectFamilyAttemptTimeout() >= 5000);
  } finally {
    net.setDefaultAutoSelectFamilyAttemptTimeout(before);
  }
  const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  assert.ok(server.indexOf('allowSlowConnect()') > 0);
  assert.ok(server.indexOf('allowSlowConnect()') < server.indexOf("require('./telegram')"), 'до первого запроса');
});

test('не соединились — повторяем любой вызов: запрос до Telegram не дошёл', async () => {
  const { asked, result } = await withFetch([cantConnect(), cantConnect(), ok({ message_id: 5 })], () =>
    api.sendMessage(1, 'привет')
  );
  assert.deepEqual(result, { message_id: 5 });
  assert.deepEqual(asked, ['sendMessage', 'sendMessage', 'sendMessage']);
});

test('оборвалось на полпути — сообщение второй раз не шлём, а чтение повторяем', async () => {
  const sent = await withFetch([broken(), ok({ message_id: 6 })], () => api.sendMessage(1, 'привет'));
  assert.equal(sent.asked.length, 1, 'иначе одно и то же сообщение пришло бы дважды');
  assert.match(sent.result.message, /^fetch failed \(ECONNRESET\)$/, 'по коду в логах видно причину');

  const read = await withFetch([broken(), ok(410)], () => api.call('getChatMemberCount', { chat_id: 1 }));
  assert.equal(read.result, 410);
});

test('файл из Telegram докачивается со второй попытки', async () => {
  const file = { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('видео').buffer };
  const torn = { ok: true, status: 200, arrayBuffer: async () => Promise.reject(new TypeError('terminated')) };
  const { asked, result } = await withFetch([cantConnect(), ok({ file_path: 'videos/1.mp4' }), torn, file], () =>
    api.downloadFile('id')
  );
  assert.equal(String(result), 'видео');
  assert.deepEqual(asked, ['getFile', 'getFile', '1.mp4', '1.mp4']);
});

test('отказ самого Telegram не повторяем', async () => {
  const refused = { ok: false, status: 400, json: async () => ({ ok: false, description: 'Bad Request: chat not found' }) };
  const { asked, result } = await withFetch([refused], () => api.sendMessage(1, 'привет'));
  assert.equal(asked.length, 1);
  assert.match(result.message, /chat not found/);
});

test('админу — словами, а не «fetch failed»', () => {
  assert.equal(connection.failText(cantConnect()), 'связь оборвалась (ETIMEDOUT)');
  assert.equal(connection.failText(new Error('fetch failed (ECONNRESET)')), 'связь оборвалась (ECONNRESET)');
  assert.equal(connection.failText(new Error('Telegram: chat not found')), 'Telegram: chat not found');
  assert.ok(connection.isBroken(broken()));
  assert.ok(!connection.isBroken(new Error('не хватает заголовка')));
});
