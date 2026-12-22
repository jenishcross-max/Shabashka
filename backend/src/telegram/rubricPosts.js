// Память о последних выпусках рубрик («Утро», «Вечер», «Свежая подработка»): что было в посте, в
// каком порядке и когда он вышел. Из неё собираются «Вакансии дня» на сайте (dayFeed.js).
//
// Запись: { key, id, title, at, items: ['vacancy:12'] }. id — пост Threads, пусто — туда не вышло;
// at — мс. Тридцать записей — дней пять.
const feedStats = require('./feedStats');

const KEY = 'rubric:threads';
const MAX = 30;

async function list() {
  try {
    const posts = JSON.parse((await feedStats.getSetting(KEY)) || '[]');
    return Array.isArray(posts) ? posts : [];
  } catch {
    return [];
  }
}

// Тот же выпуск ещё раз — вышел с повтора (см. retryLater в rubrics.js): запись одна, с новым id.
async function remember(entry) {
  const posts = await list();
  const known = posts.findIndex((post) => post.key && post.key === entry.key && post.at === entry.at);
  if (known === -1) posts.push(entry);
  else posts[known] = entry;
  await feedStats.setSetting(KEY, JSON.stringify(posts.slice(-MAX)));
}

// В каких выпусках остался номер объявления: он стоял там только 20 и 21 декабря 2026, и у тех
// записей ещё нет key. [{ id, title, others }], others — сколько ещё объявлений в посте.
async function withPhoneOf(listingType, listingId) {
  const item = `${listingType}:${listingId}`;
  return (await list())
    .filter((post) => !post.key && post.items.includes(item))
    .map(({ id, title, items }) => ({ id, title, others: items.length - 1 }));
}

module.exports = { list, remember, withPhoneOf };
