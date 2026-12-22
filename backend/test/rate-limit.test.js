// Лимиты считаются на человека. Сайт стоит за Cloudflare, и последний адрес в X-Forwarded-For —
// его сервер, а не посетитель: один человек получал новый счётчик с каждым новым сервером, а
// соседи по серверу делили один на всех (проверка 22 декабря 2026). Адрес посетителя Cloudflare
// кладёт в CF-Connecting-IP сам, и подделать его снаружи нельзя.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { authLimiter } = require('../src/rateLimit');

const app = express();
app.set('trust proxy', 1);
app.get('/', authLimiter, (_req, res) => res.json({ ok: true }));

let base = '';
let server;
test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/`;
});
test.after(() => server.close());

const left = async (visitor, proxy) => {
  const res = await fetch(base, { headers: { 'x-forwarded-for': proxy, ...(visitor ? { 'cf-connecting-ip': visitor } : {}) } });
  await res.arrayBuffer();
  return Number(res.headers.get('ratelimit-remaining'));
};

test('один человек через разные серверы Cloudflare — один счётчик', async () => {
  assert.equal(await left('203.0.113.7', '172.70.0.1'), 19);
  assert.equal(await left('203.0.113.7', '172.70.0.2'), 18);
  assert.equal(await left('203.0.113.7', '172.71.9.9'), 17);
});

test('два человека за одним сервером Cloudflare — у каждого свой', async () => {
  assert.equal(await left('203.0.113.8', '172.70.0.1'), 19);
  assert.equal(await left('203.0.113.9', '172.70.0.1'), 19);
});

test('IPv6 считаем подсетью: адресов в ней у одного человека миллиарды', async () => {
  assert.equal(await left('2001:db8:1:1::1', '172.70.0.1'), 19);
  assert.equal(await left('2001:db8:1:1::2', '172.70.0.1'), 18);
});

test('без Cloudflare или с мусором в заголовке — адрес соединения, как раньше', async () => {
  assert.equal(await left('', '198.51.100.1'), 19);
  assert.equal(await left('unknown', '198.51.100.1'), 18);
});
