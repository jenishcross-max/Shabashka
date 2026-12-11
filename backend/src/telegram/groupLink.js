// Ссылка из группы в бота. Профессия — сразу подписка на неё, menu — просто
// меню бота (такой профессии нет).
//
// Прямо в Telegram: t.me/<бот>?start=sub_<профессия>-<откуда>. До 11 декабря
// 2026 кнопка вела через сайт (шабашка.com/s/…/telegram → Render → t.me): человек
// видел «Открыть ссылку?», потом страницу сайта, а ночью ещё и ждал до минуты,
// пока проснётся сервер. Из группы в бота доходили 4–5 человек в день (аудит
// 10 декабря 2026, п.1). Переход теперь считаем, когда бот получил /start (см.
// onMessage в subscriptions.js): «откуда» — в хвосте ссылки.
//   p — кнопка под постом, r — ответ в группе (ищущему и на /subs),
//   d — ежедневный пост про бота (groupPromo.js).
// Имени бота нет (Telegram не ответил на getMe) — старая ссылка через сайт: она
// длиннее, но ведёт туда же.
const GROUP_FROM = { p: 'под постом', r: 'ответ в группе', d: 'пост дня' };
function groupLink(siteUrl, slug, { bot = null, from = 'p' } = {}) {
  if (bot) return `https://t.me/${bot}?start=sub_${slug}-${from}`;
  return `${siteUrl}/s/${slug}/telegram`;
}

// Хвост «-p», «-r», «-d» из /start sub_<профессия>-<откуда>. known(raw) — есть ли
// профессия с таким названием целиком: она (их пока нет) остаётся профессией.
function parseStart(raw, known = () => false) {
  const tail = String(raw).match(/^(.+)-([prd])$/);
  if (tail && !known(raw)) return { slug: tail[1], from: tail[2] };
  return { slug: String(raw), from: null };
}

module.exports = { groupLink, parseStart, GROUP_FROM };
