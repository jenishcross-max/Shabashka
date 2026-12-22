// Мусор в адресе — ошибка того, кто прислал, а не сервера: 400, а не пятисотая со стеком в логах.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { memoryDb } = require('./helpers/pglite');
const onError = require('../src/onError');

const db = memoryDb();
const app = express();
app.use(express.json());
app.post('/json', (req, res) => res.json(req.body));
app.get('/id', (req, res, next) => db.query('SELECT 1 FROM users WHERE id = $1', [req.query.id]).then(() => res.json({}), next));
app.get('/q', (req, res, next) =>
  next(Object.assign(new Error('invalid byte sequence for encoding "UTF8": 0x00'), { code: '22021' }))
);
app.get('/bug', (_req, _res, next) => next(new Error('секретная подробность')));
app.use(onError);

let base = '';
let server;
const logged = [];
const realError = console.error;
test.before(async () => {
  console.error = (...args) => logged.push(args);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  console.error = realError;
  server.close();
});

test('число больше int, не число и нулевой байт — 400', async () => {
  for (const path of ['/id?id=99999999999', '/id?id=abc', '/q']) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 400, path);
    assert.deepEqual(await res.json(), { error: 'Некорректный запрос' });
  }
  assert.equal(logged.length, 0, 'и лог не засоряем');
});

test('битый JSON и слишком большое тело — 400 и 413', async () => {
  const post = (body) => fetch(`${base}/json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal((await post('{"a":')).status, 400);
  assert.equal((await post(JSON.stringify({ a: 'x'.repeat(200000) }))).status, 413);
});

test('наша ошибка — 500, без подробностей наружу, но в логе', async () => {
  const res = await fetch(`${base}/bug`);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Внутренняя ошибка сервера' });
  assert.equal(logged.length, 1);
});
