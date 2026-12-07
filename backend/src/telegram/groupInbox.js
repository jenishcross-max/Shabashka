const db = require('../db');

// Посты из групп, которые ждут разбора (см. sourceWatcher.js).
//
// Очередь разбора живёт в памяти, а ждать в ней, когда выбрана суточная норма
// модели, приходится часами. Render за это время перезапускается — сам, при
// выкате, после сна, — и всё ожидавшее пропадало молча (ревью 3 декабря 2026, см.
// docs/research/2026-12-03-audit.md). Поэтому пост, прошедший фильтры, лежит здесь,
// пока его не разберут, а после запуска бот дочитывает оставшееся.
//
// Хранится только текст: автора поста («Кому написать», см. outreach.js) после
// перезапуска не узнать, остальное достанет разбор.

// Столько разом не ждёт никогда, но запрос без потолка однажды вернёт всю таблицу.
const MAX_RESTORE = 500;

async function add({ text, postedAt }) {
  const { rows } = await db.query('INSERT INTO group_inbox (text, posted_at) VALUES ($1, $2) RETURNING id', [
    text,
    new Date(postedAt),
  ]);
  return rows[0].id;
}

// Забрать пост себе: true — забрали. При деплое Render пару минут держит старый и
// новый экземпляры, и новый поднимает то, что старый ещё разбирает, — выложить
// должен один.
async function claim(id) {
  const { rows } = await db.query('DELETE FROM group_inbox WHERE id = $1 RETURNING id', [id]);
  return rows.length > 0;
}

// Что дочитать после запуска — по времени поста. Протухшее удаляем тут же.
async function restorable(maxAgeMs) {
  await db.query('DELETE FROM group_inbox WHERE posted_at < $1', [new Date(Date.now() - maxAgeMs)]);
  const { rows } = await db.query(`SELECT id, text, posted_at FROM group_inbox ORDER BY posted_at, id LIMIT ${MAX_RESTORE}`);
  return rows.map((row) => ({ id: row.id, text: row.text, postedAt: new Date(row.posted_at).getTime() }));
}

module.exports = { add, claim, restorable };
