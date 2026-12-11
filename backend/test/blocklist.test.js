// Чёрный список номеров (src/telegram/blocklist.js) после аудита 10.12, п.6:
// без админа бот блокирует только за дроп-схемы, на неделю и не трогая
// номера, у которых на сайте открыто объявление.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

const added = [];
const open = new Set(); // последние 9 цифр номеров с открытыми объявлениями
let failLookup = false;
const db = {
  query: async (sql, params) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('SELECT whatsapp_phone AS phone FROM vacancies')) {
      if (failLookup) throw new Error('база недоступна');
      return { rows: params[0].filter((tail) => open.has(tail)).map((tail) => ({ phone: `0${tail}` })) };
    }
    if (q.startsWith('INSERT INTO blocked_phones')) {
      added.push({ phone: params[0], reason: params[1], days: params[2] });
      return { rows: [] };
    }
    throw new Error(`неожиданный запрос: ${q}`);
  },
};

const requireSrc = install({ [at('db/index.js')]: db });
const blocklist = requireSrc('telegram/blocklist.js');

test('сетевой найм без админа номер не блокирует', async () => {
  assert.equal(await blocklist.addAuto(['+996700123456'], 'сетевой маркетинг', 'mlm'), 0);
  assert.equal(added.length, 0);
});

test('дроп-схема блокирует номер на 7 дней', async () => {
  assert.equal(await blocklist.addAuto(['+996555987654'], 'доверенность', 'drop'), 1);
  assert.deepEqual(added.pop(), { phone: '+996555987654', reason: 'доверенность', days: '7' });
  assert.ok(await blocklist.blockedIn('звоните 0555 987 654'));
});

test('номер с открытым объявлением бот сам не блокирует', async () => {
  open.add('777000111');
  assert.equal(await blocklist.addAuto(['+996777000111', '+996777000222'], 'доверенность', 'drop'), 1);
  assert.deepEqual(
    added.splice(0).map((row) => row.phone),
    ['+996777000222']
  );
});

test('не удалось проверить объявления — не блокируем', async () => {
  failLookup = true;
  assert.equal(await blocklist.addAuto(['+996500111222'], 'доверенность', 'drop'), 0);
  assert.equal(added.length, 0);
  failLookup = false;
});

test('кнопка админа «🚫 Спам» блокирует как раньше, на 30 дней', async () => {
  await blocklist.add(['+996700999888'], 'админ отметил спамом');
  assert.equal(added.pop().days, '30');
});
