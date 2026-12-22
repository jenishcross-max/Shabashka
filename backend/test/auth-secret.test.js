const test = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const { install, at } = require('./helpers/stub');

// Ключ, которым подписан вход на сайт. Кто его знает, тот входит под любым именем, поэтому
// известного из кода ключа быть не должно ни при каких настройках сервера.
const load = install({ [at('db/index.js')]: { query: async () => ({ rows: [{ id: 1, role: 'admin' }] }) } });
const { jwtSecret, requireAuth, signToken } = load('middleware/auth.js');

const PUBLIC = ['dev-secret-change-me', 'change-me-to-a-long-random-string'];
const SERVER = { TELEGRAM_BOT_TOKEN: '1:made-up-token', DATABASE_URL: 'postgres://u:made-up@host/db' };

test('ключ из переменной — как есть', () => {
  assert.equal(jwtSecret({ JWT_SECRET: 'свой длинный ключ', ...SERVER }), 'свой длинный ключ');
});

test('переменной нет или в ней слова из примера — ключ выводится из секретов сервера', () => {
  const derived = jwtSecret(SERVER);
  assert.match(derived, /^[0-9a-f]{64}$/);
  for (const value of ['', '  ', ...PUBLIC]) assert.equal(jwtSecret({ JWT_SECRET: value, ...SERVER }), derived);
  // Старый и новый процесс при выкладке подписывают одинаково, а другой сервер — иначе.
  assert.equal(jwtSecret({ ...SERVER }), derived);
  assert.notEqual(jwtSecret({ ...SERVER, TELEGRAM_BOT_TOKEN: '2:other' }), derived);
  assert.notEqual(jwtSecret({ ...SERVER, DATABASE_URL: 'postgres://u:other@host/db' }), derived);
});

test('секретов нет совсем — ключ случайный, а не общий для всех', () => {
  const a = jwtSecret({});
  assert.ok(a.length >= 64);
  assert.notEqual(a, jwtSecret({}));
});

test('токен, подписанный ключом из открытого кода, не пускает', async () => {
  const enter = async (token) => {
    let status = 200;
    const res = { status: (code) => ((status = code), res), json: () => res };
    let passed = false;
    await requireAuth({ headers: { authorization: `Bearer ${token}` } }, res, () => (passed = true));
    return { status, passed };
  };
  for (const key of PUBLIC) assert.deepEqual(await enter(jwt.sign({ id: 1 }, key)), { status: 401, passed: false });
  assert.deepEqual(await enter(signToken({ id: 1 })), { status: 200, passed: true });
});
