// Сообщения директа Instagram через API Meta (src/social/instagramDm.js): какие запросы уходят и как читаются отказы.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

process.env.INSTAGRAM_USER_ID = '222';
const requireSrc = install({ [at('social/tokens.js')]: { get: () => 'ключ-для-теста' } });

const calls = [];
let respond = () => ({});
global.fetch = async (url, options = {}) => {
  const u = new URL(String(url));
  const json = (options.headers || {})['Content-Type'] === 'application/json';
  calls.push({
    method: options.method || 'GET',
    host: u.host,
    path: u.pathname.replace(/^\/v[\d.]+/, ''),
    query: Object.fromEntries(u.searchParams),
    body: json ? JSON.parse(options.body) : null,
    headers: options.headers || {},
  });
  const { status = 200, body = {} } = respond(calls.at(-1)) || {};
  return { ok: status < 400, status, json: async () => body };
};
const api = requireSrc('social/instagramDm.js');

test('переписки и сообщения — по документации Meta, в два шага', async () => {
  calls.length = 0;
  respond = ({ path }) => {
    if (path === '/me/conversations') return { body: { data: [{ id: 'c1', updated_time: '2026-12-27T05:00:00+0000' }] } };
    if (path === '/c1') return { body: { messages: { data: [{ id: 'm1', created_time: '2026-12-27T05:00:00+0000' }] } } };
    return { body: { id: 'm1', message: 'номер?', from: { id: '9', username: 'aida' } } };
  };
  assert.deepEqual((await api.conversations()).map((c) => c.id), ['c1']);
  assert.deepEqual((await api.messageIds('c1')).map((m) => m.id), ['m1']);
  assert.equal((await api.message('m1')).message, 'номер?');
  assert.ok(calls.every((c) => c.host === 'graph.instagram.com' && c.method === 'GET'));
  assert.equal(calls[0].query.platform, 'instagram');
  assert.equal(calls[1].query.fields, 'messages');
});

test('ответ уходит JSON-ом на id человека, ключ — в заголовке, а не в адресе', async () => {
  calls.length = 0;
  respond = () => ({ body: { recipient_id: '9', message_id: 'm2' } });
  assert.equal(await api.send('9', 'Здравствуйте!'), 'm2');
  const [post] = calls;
  assert.equal(post.method, 'POST');
  assert.equal(post.path, '/me/messages');
  assert.deepEqual(post.body, { recipient: { id: '9' }, message: { text: 'Здравствуйте!' } });
  assert.equal(post.headers.Authorization, 'Bearer ключ-для-теста');
  assert.deepEqual(post.query, {});
});

test('ответ не повторяем: повтор прислал бы человеку два одинаковых сообщения', async () => {
  calls.length = 0;
  respond = () => ({ status: 500, body: { error: { code: 2, message: 'An unknown error occurred' } } });
  await assert.rejects(api.send('9', 'Здравствуйте!'));
  assert.equal(calls.length, 1);
});

test('лишних полей сообщения Meta не знает — дальше просим только основные', async () => {
  calls.length = 0;
  respond = ({ query }) =>
    /shares/.test(query.fields)
      ? { status: 400, body: { error: { code: 100, message: 'Tried accessing nonexisting field (shares)' } } }
      : { body: { id: 'm1', message: 'привет' } };
  assert.equal((await api.message('m1')).message, 'привет');
  assert.equal((await api.message('m2')).message, 'привет');
  assert.equal(calls.length, 3, 'второй раз лишнее уже не просим');
});

test('нет права на сообщения — отличаем от сбоя', async () => {
  for (const code of [3, 10, 190, 200]) assert.equal(api.isDenied(Object.assign(new Error('x'), { code })), true);
  assert.equal(api.isDenied(new Error('fetch failed')), false);
  assert.equal(api.isBusy(Object.assign(new Error('x'), { code: 4 })), true);
});

test('короткий адрес поста — к его id', async () => {
  calls.length = 0;
  respond = () => ({
    body: { data: [{ id: '1789', permalink: 'https://www.instagram.com/reel/DAbc_1-x/' }, { id: '1790', permalink: 'https://www.instagram.com/p/XYZ/' }] },
  });
  assert.deepEqual(await api.mediaByCodes(['XYZ', 'нет']), ['1790']);
  await api.mediaByCodes(['DAbc_1-x']);
  assert.equal(calls.length, 1, 'список постов помним');
  assert.deepEqual(await api.mediaByCodes([]), []);
});
