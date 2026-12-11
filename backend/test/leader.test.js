// Главный процесс для фоновых задач (src/leader.js, аудит 10.12, п.10): при
// деплое старый и новый процесс живут вместе, и сводка приходила дважды.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

test.mock.method(console, 'log', () => {});

// Таблица leases из одной строки: кто держит и до какого времени.
let lease = null;
let clock = 0;
let broken = false;
const db = {
  query: async (sql, params) => {
    if (broken) throw new Error('база недоступна');
    assert.match(sql, /INSERT INTO leases/);
    const [, holder, ttl] = params;
    if (!lease || lease.holder === holder || lease.expires < clock) {
      lease = { holder, expires: clock + ttl };
      return { rows: [{ holder }] };
    }
    return { rows: [] };
  },
};

const requireSrc = install({ [at('db/index.js')]: db });
const leader = requireSrc('leader.js');

test('свободная аренда — задачи стартуют, и поздние тоже', async () => {
  leader.reset();
  lease = null;
  const ran = [];
  leader.whenLeader('сводка', () => ran.push('сводка'));
  await leader.step();
  assert.equal(leader.isLeader(), true);
  assert.deepEqual(ran, ['сводка']);
  leader.whenLeader('подписка', () => ran.push('подписка'));
  assert.deepEqual(ran, ['сводка', 'подписка'], 'задача после старта идёт сразу');
});

test('аренду держит живой процесс — ждём, умер — забираем', async () => {
  leader.reset();
  lease = { holder: 'старый процесс', expires: clock + 90 };
  const ran = [];
  leader.whenLeader('сводка', () => ran.push('сводка'));
  await leader.step();
  assert.equal(leader.isLeader(), false);
  assert.deepEqual(ran, [], 'пока старый жив, сводку шлёт он');
  clock += 120; // старый не продлил — Render его остановил
  await leader.step();
  assert.equal(leader.isLeader(), true);
  assert.deepEqual(ran, ['сводка']);
  await leader.step();
  assert.deepEqual(ran, ['сводка'], 'продление аренды задачи второй раз не запускает');
});

test('база не ответила — задачи всё равно стартуют', async () => {
  leader.reset();
  broken = true;
  const ran = [];
  leader.whenLeader('сводка', () => ran.push('сводка'));
  await leader.step();
  assert.deepEqual(ran, ['сводка']);
  broken = false;
});
