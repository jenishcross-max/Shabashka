// Вебхук Telegram (src/telegram/index.js). До 12 декабря 2026 без переменной
// TELEGRAM_WEBHOOK_SECRET он принимал любой POST: кто знал адрес, мог прислать
// «нажатие кнопки» от имени админа. Теперь секрет есть всегда — заданный или
// выведенный из токена бота.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.env.TELEGRAM_BOT_TOKEN = '123:test-token';
delete process.env.TELEGRAM_WEBHOOK_SECRET;

const { install, at } = require('./helpers/stub');

const handled = [];
const requireSrc = install({
  [at('telegram/bot.js')]: { handleUpdate: async (u) => handled.push(u.update_id), isConfigured: () => false },
  [at('telegram/api.js')]: { call: async () => ({}) },
});
const telegram = requireSrc('telegram/index.js');

const app = express();
app.use(express.json());
app.use('/api/telegram', telegram.router);

let base = '';
let server;
test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/telegram/webhook`;
});
test.after(() => server.close());

const send = (id, secret) =>
  fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Telegram-Bot-Api-Secret-Token': secret } : {}) },
    body: JSON.stringify({ update_id: id }),
  }).then((r) => r.status);

test('без переменной секрет выводится из токена, постоянный и не пустой', () => {
  const secret = telegram.webhookSecret({ TELEGRAM_BOT_TOKEN: '123:test-token' });
  assert.match(secret, /^[0-9a-f]{64}$/, 'Telegram принимает только A-Z, a-z, 0-9, _ и -');
  assert.equal(secret, telegram.webhookSecret({ TELEGRAM_BOT_TOKEN: '123:test-token' }));
  assert.notEqual(secret, telegram.webhookSecret({ TELEGRAM_BOT_TOKEN: '456:other' }));
  assert.equal(telegram.webhookSecret({ TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_WEBHOOK_SECRET: 'my-secret' }), 'my-secret');
  assert.equal(telegram.webhookSecret({}), '', 'без токена бот выключен');
});

test('апдейт без секрета или с чужим — 403, с правильным — принимается', async () => {
  const secret = telegram.webhookSecret();
  assert.equal(await send(1), 403);
  assert.equal(await send(2, 'wrong'), 403);
  assert.equal(await send(3, `${secret}x`), 403);
  assert.equal(await send(4, secret), 200);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(handled, [4]);
});
