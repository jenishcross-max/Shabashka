// Регистрация и вход по паролю (12 декабря 2026): не строка вместо имени или
// пароля роняла .trim() и bcrypt — пятисотая вместо понятной ошибки; bcrypt
// стал асинхронным, а несуществующий email сверяется с пустышкой, чтобы по
// времени ответа нельзя было узнать, зарегистрирован ли адрес.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const pass = (_req, _res, next) => next();
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('rateLimit.js')]: new Proxy({}, { get: () => pass }),
});
const app = express();
app.use(express.json());
app.use('/api/auth', requireSrc('routes/auth.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/auth`;
});
test.after(() => server.close());

const post = (path, body) =>
  fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const PERSON = { name: 'Айбек', email: 'Aibek@Test.kg', phone: '+996 700 123 456', password: 'секретный-пароль' };

test('регистрация и вход по паролю работают', async () => {
  const reg = await post('/register', PERSON);
  assert.equal(reg.status, 201);
  const login = await post('/login', { email: 'aibek@test.kg', password: PERSON.password });
  assert.equal(login.status, 200);
  assert.ok((await login.json()).token);
});

test('неверный пароль и неизвестный email — один и тот же ответ', async () => {
  const wrong = await post('/login', { email: 'aibek@test.kg', password: 'не-тот' });
  const unknown = await post('/login', { email: 'nobody@test.kg', password: 'что-угодно' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());
});

test('не строка вместо пароля или имени — 400/401, а не пятисотая', async () => {
  assert.equal((await post('/login', { email: 'aibek@test.kg', password: 12345678 })).status, 401);
  assert.equal((await post('/login', { email: 'aibek@test.kg', password: { $ne: 1 } })).status, 401);
  assert.equal((await post('/register', { ...PERSON, email: 'x@test.kg', name: 42 })).status, 400);
  assert.equal((await post('/register', { ...PERSON, email: 'y@test.kg', password: 123456789 })).status, 400);
  assert.equal((await post('/register', { ...PERSON, email: 'z@test.kg', city: 7 })).status, 201, 'город необязателен');
});

test('слишком длинные имя и пароль отклоняются', async () => {
  assert.equal((await post('/register', { ...PERSON, email: 'n@test.kg', name: 'а'.repeat(81) })).status, 400);
  assert.equal((await post('/register', { ...PERSON, email: 'p@test.kg', password: 'п'.repeat(201) })).status, 400);
});
