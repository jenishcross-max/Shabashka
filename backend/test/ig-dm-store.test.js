// Список переписок автоответчика Instagram для бота (page и counts в src/dm/store.js) — на настоящем Postgres в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const store = requireSrc('dm/store.js');

const HOUR = 60 * 60 * 1000;
async function add(peer, { channel = 'instagram', stage = 'new', history = [{ from: 'them', text: peer, at: 1 }], ago = 1 } = {}) {
  await db.query(
    'INSERT INTO dm_chats (channel, peer, peer_name, stage, history, updated_at) VALUES ($1, $2, $2, $3, $4, $5)',
    [channel, peer, stage, JSON.stringify(history), new Date(Date.now() - ago * HOUR)]
  );
}

test('список: только переписки, где отвечал бот, сначала свежие, страницами', async () => {
  await add('old', { ago: 5 });
  await add('new', { ago: 1 });
  await add('waits', { ago: 3, stage: 'handoff' });
  await add('forgotten', { ago: 24 * 10, stage: 'handoff' });
  await add('owner-only', { history: [], stage: 'owner' });
  await add('seller', { channel: 'threads' });

  const names = async (options) => (await store.page('instagram', options)).map((c) => c.peer);
  assert.deepEqual(await names({}), ['new', 'waits', 'old', 'forgotten']);
  assert.deepEqual(await names({ limit: 2, offset: 1 }), ['waits', 'old']);
  assert.deepEqual(await names({ waiting: true }), ['waits'], 'забытое неделю назад уже никого не ждёт');
  assert.deepEqual(await store.counts('instagram'), { total: 4, waiting: 1 });

  const [first] = await store.page('instagram', { limit: 1 });
  assert.equal(first.history[0].text, 'new', 'с репликами — их и показываем');
});
