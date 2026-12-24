// «🗑 Удалить все посты» рекламы. За три дня поднятий её постов набирается семь в Threads и семь в
// Instagram, и убирать их руками по одному — та работа, от которой владелец и просил избавить
// (24 декабря 2026). Где какой пост лежит — adRaises.postIds, само удаление — social/removal.js.
const social = require('../social');
const adRaises = require('./adRaises');
const imports = require('./imports');
const { esc } = require('./api');

const NAMES = { threads: '🧵 Threads', instagram: '📸 Instagram' };

async function idsOf(row) {
  const later = await adRaises.postIds(row.id);
  const all = (first, rest) => [...new Set([first, ...rest].filter(Boolean).map(String))];
  return { threads: all(row.threads_post_id, later.threads), instagram: all(row.instagram_media_id, later.instagram) };
}

function whyText(post) {
  if (post.noKey) return 'Нет ключа Facebook, без него Instagram удалять не даёт (README, «Ключи для удаления»)';
  if (post.permission) return 'У ключа нет права удалять (README, «Ключи для удаления»)';
  return post.reason ? `Ответ площадки: ${esc(post.reason)}` : 'Площадка не ответила';
}

function siteLines(site, { total, gone, left }) {
  if (!total) return [];
  const deleted = total - left.length - gone;
  if (!left.length) {
    if (!deleted) return [`${NAMES[site]}: постов уже нет.`];
    if (gone) return [`${NAMES[site]}: удалил ${deleted}, ещё ${gone} уже не было.`];
    return [`${NAMES[site]}: удалил ${total === 1 ? 'пост' : `все посты — ${total}`}.`];
  }
  const links = left.map((post, i) => (post.link ? `<a href="${post.link}">${i + 1}</a>` : i + 1)).join(' · ');
  return [
    `⚠️ ${NAMES[site]}: удалил ${total - left.length} из ${total}. ${whyText(left[0])}.`,
    `Остались, откройте и удалите: ${links}`,
  ];
}

// left — сколько постов осталось: под отчётом тогда кнопка «Удалить оставшиеся» (ap в bot.js).
async function report(ids) {
  const result = await social.removePosts(ids);
  return {
    lines: Object.keys(NAMES).flatMap((site) => siteLines(site, result[site])),
    left: result.threads.left.length + result.instagram.left.length,
  };
}

async function run(row) {
  // Просмотры удалённого поста Threads уже не отдаст, а рекламодателю их ещё показывать.
  const campaign = await social.adTracker.byImport(row.id).catch(() => null);
  if (campaign) await social.adTracker.refresh(campaign, { force: true }).catch(() => {});
  return report(await idsOf(row));
}

// Объявление сняли, пока пост ждал своей очереди, — убираем вышедшее. null — не снимали.
async function late(importId, ids) {
  const row = importId ? await imports.get(importId).catch(() => null) : null;
  return row && row.status === 'rejected' ? report(ids) : null;
}

const leftKeyboard = (id, left) =>
  left ? { reply_markup: { inline_keyboard: [[{ text: `🗑 Удалить оставшиеся (${left})`, callback_data: `ap:${id}` }]] } } : undefined;

module.exports = { idsOf, run, late, leftKeyboard };
