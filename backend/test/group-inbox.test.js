// Посты из групп, которые ждут разбора (src/telegram/groupInbox.js). Очередь была
// только в памяти: Render перезапустился — и всё, что ждало модель, пропадало
// (ревью 3 декабря 2026, docs/research/2026-12-03-audit.md). PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const inbox = requireSrc('telegram/groupInbox.js');

const HOUR = 3600 * 1000;

test('пост ждёт в базе, пока его не заберут; забрать можно один раз', async () => {
  const postedAt = Date.now() - HOUR;
  const id = await inbox.add({ text: 'Нужен сантехник 0700 111 222', postedAt });
  const [row] = await inbox.restorable(12 * HOUR);
  assert.equal(row.id, id);
  assert.equal(row.text, 'Нужен сантехник 0700 111 222');
  assert.equal(Math.round(row.postedAt / 1000), Math.round(postedAt / 1000));

  // При деплое Render пару минут держит два экземпляра: выкладывает один.
  assert.equal(await inbox.claim(id), true);
  assert.equal(await inbox.claim(id), false);
  assert.deepEqual(await inbox.restorable(12 * HOUR), []);
});

test('протухшее не возвращается и убирается из базы; порядок — как писали', async () => {
  await inbox.add({ text: 'Вчерашнее', postedAt: Date.now() - 13 * HOUR });
  await inbox.add({ text: 'Второе', postedAt: Date.now() - HOUR });
  await inbox.add({ text: 'Первое', postedAt: Date.now() - 2 * HOUR });
  assert.deepEqual((await inbox.restorable(12 * HOUR)).map((r) => r.text), ['Первое', 'Второе']);
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM group_inbox');
  assert.equal(rows[0].n, 2);
});
