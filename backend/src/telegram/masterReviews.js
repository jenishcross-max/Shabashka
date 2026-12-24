// Отзыв о мастере: сообщение владельцу с «Убрать» (23 декабря 2026). На сайте отзыв сразу, ждать никого не
// нужно; владелец смотрит, не ругань ли это и не накрутка с нового аккаунта. Плохая оценка сама по себе —
// не повод убирать: мастер может ответить под отзывом.
const repo = require('../mastersRepo');
const { esc } = require('./api');

const DAY = 24 * 60 * 60 * 1000;

function cardText(review, link) {
  const fresh = Date.now() - new Date(review.author_since).getTime() < DAY;
  return [
    `⭐️ <b>Отзыв о мастере</b>: ${review.rating} из 5`,
    '',
    `👤 ${esc(review.master_name)} · ${esc(link)}`,
    '',
    esc(review.text),
    '',
    `Написал(а): ${esc(review.author_name)}`,
    ...(fresh ? ['⚠️ Аккаунт создан сегодня: так иногда накручивают оценку, себе или чужому'] : []),
  ].join('\n');
}

const button = (text, action, id) => ({
  disable_web_page_preview: true,
  reply_markup: { inline_keyboard: [[{ text, callback_data: `mr:${action}:${id}` }]] },
});

async function announce(review, deps) {
  for (const adminId of deps.adminIds || []) {
    await deps
      .send(adminId, cardText(review, deps.masterLink(review.master_id)), button('🗑 Убрать отзыв', 'del', review.id))
      .catch((err) => console.error(`[услуги] отзыв ${review.id} → ${adminId}:`, err.message));
  }
}

// Кнопки под отзывом. true — наша.
async function onCallback(query, deps) {
  const [scope, action, rawId] = String(query.data || '').split(':');
  if (scope !== 'mr' || !['del', 'back'].includes(action)) return false;
  const id = Number(rawId);
  const hide = action === 'del';
  const done = await repo.setReviewStatus(id, hide ? 'removed' : 'open');
  await deps.answer(query.id, done ? (hide ? 'Убрал' : 'Вернул') : 'Уже сделано или отзыв удалили');
  if (!done) return true;
  const base = esc(String(query.message.text || '').split('\n\n———\n')[0]);
  await deps.edit(
    query.message.chat.id,
    query.message.message_id,
    `${base}\n\n———\n${hide ? '🗑 Отзыв убран с сайта' : '↩️ Отзыв снова на сайте'}`,
    hide ? button('↩️ Вернуть отзыв', 'back', id) : button('🗑 Убрать отзыв', 'del', id)
  );
  return true;
}

module.exports = { announce, onCallback, cardText };
