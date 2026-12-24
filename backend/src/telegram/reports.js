// Жалобы в чате админа. Закрытое само (reportsRepo.js) — с кнопкой «Вернуть», остальное — с «Закрыть» и
// «Оставить»: раньше разбирать жалобу надо было в админке, и до неё доходили не сразу.
const moderation = require('../moderation');
const tg = require('./api');
const { notifyAdmins } = require('./notify');
const { normalizePhone } = require('../phone');
const { DEFAULT_DAYS } = require('./blocklist');

const SITE_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
// У отклика своей страницы нет — ведём на задачу, где его видит заказчик.
const PATHS = { order: 'orders', vacancy: 'vacancies', task: 'tasks', offer: 'tasks', ad: 'ads' };

function listingLink(listingType, listingId) {
  if (!SITE_URL) return '';
  // У записки на доске своей страницы нет — ведём на доску с якорем, пока она жива.
  return listingType === 'board'
    ? `${SITE_URL}/board#p${listingId}`
    : `${SITE_URL}/${PATHS[listingType]}/${listingId}`;
}

function view({ id, listingType, snap, text, kind, closed }) {
  const link = listingLink(listingType, listingType === 'offer' ? snap.task_id : snap.id);
  const lines = [
    `${closed ? '🔒 <b>Закрыл по жалобе</b>' : '⚑ <b>Жалоба</b>'}: ${moderation.labelFor(listingType)} № ${snap.id}`,
    '',
    tg.esc(moderation.describe(listingType, snap)),
    '',
    `Причина: ${tg.esc(text)}`,
  ];
  if (closed) lines.push('', 'Номера на сайте больше нет, посты в соцсетях остались.');
  if (closed && kind === 'mine') lines.push(`Из групп посты с этим номером ${DEFAULT_DAYS} дней не беру.`);
  if (link) lines.push('', `<a href="${link}">Открыть объявление</a>`);
  if (SITE_URL && !closed) lines.push(`<a href="${SITE_URL}/admin/reports">Все жалобы</a>`);

  const keyboard = closed
    ? [[{ text: '↩️ Вернуть на сайт', callback_data: `rp:back:${id}` }]]
    : [[{ text: '🔒 Закрыть', callback_data: `rp:hide:${id}` }, { text: 'Оставить', callback_data: `rp:keep:${id}` }]];
  // «Объявления не давал»: завтра тот же номер придёт из группы снова. Спросит ещё раз findListing.js.
  const tail = kind === 'mine' ? (normalizePhone(snap.whatsapp_phone) || '').slice(-9) : '';
  if (tail.length === 9) {
    keyboard.push([{ text: `🚫 Закрыть всё с …${tail.slice(-6)} и больше не брать`, callback_data: `fd:ban:${tail}` }]);
  }
  return { text: lines.join('\n'), extra: { disable_web_page_preview: true, reply_markup: { inline_keyboard: keyboard } } };
}

async function tell(report) {
  const { text, extra } = view(report);
  await notifyAdmins(text, extra);
}

// Решает reportsRepo.js, а он сам зовёт tell — поэтому не require друг друга, а подставляет себя сюда.
let repo = null;
const use = (given) => {
  repo = given;
};

const SAID = {
  hide: { true: 'Закрыл', false: 'Уже решено', null: 'Жалобы нет' },
  keep: { true: 'Оставил на сайте', false: 'Уже решено', null: 'Жалобы нет' },
  back: { true: 'Вернул на сайт', false: 'Уже открыто или удалено' },
};

// rp:<hide|keep|back>:<номер жалобы>, rp:done — уже решённая. true — кнопка наша.
async function onCallback(query, { answer, edit }) {
  const [scope, action, rawId] = String(query.data || '').split(':');
  if (scope !== 'rp') return false;
  if (!Object.hasOwn(SAID, action)) {
    await answer(query.id, 'Уже решено');
    return true;
  }
  const id = Number(rawId);
  const actor = 'bot';
  const done =
    action === 'back' ? await repo.reopen(id, actor) : await repo.resolve(id, action === 'hide' ? 'hide' : 'dismiss', actor);
  await answer(query.id, SAID[action][done]);
  // Что решено — видно по кнопке под сообщением. «🚫 Закрыть всё с номера» остаётся.
  const rest = (query.message.reply_markup?.inline_keyboard || []).filter((row) => !row[0].callback_data?.startsWith('rp:'));
  await edit(query.message.chat.id, query.message.message_id, {
    reply_markup: { inline_keyboard: [[{ text: `✓ ${SAID[action][done]}`, callback_data: 'rp:done' }], ...rest] },
  }).catch(() => {});
  return true;
}

module.exports = { tell, view, use, onCallback };
