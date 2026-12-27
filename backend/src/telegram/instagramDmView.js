const { esc } = require('./api');

// Что автоответчик Instagram (dm/instagram.js) говорит владельцу: позвали человека, Meta не пускает, включить или
// выключить. Коротко и без терминов: владелец читает это с телефона.

const ON = { text: '▶️ Включить', callback_data: 'igdm:on' };
const OFF = { text: '⏸ Выключить', callback_data: 'igdm:off' };
const keyboard = (rows) => ({ reply_markup: { inline_keyboard: rows } });

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const quote = (text) => (text ? `«${esc(clip(String(text), 600))}»` : 'Прислали голосовое, фото или пост без слов.');
const who = (chat) => (chat.peer_name ? `@${esc(chat.peer_name)}` : 'человек без имени');

const ABOUT = {
  ad: 'спрашивают о рекламе. Условия я уже написал, цену и оплату — вы.',
  scam: 'жалуются на обман. Посоветовал не переводить деньги, остальное — вы.',
  remove: 'не получается убрать объявление.',
  limit: 'пишут много и по кругу, я замолчал.',
};

// Имя уходит в ссылку — только из тех знаков, что разрешает сам Instagram.
const openButton = (chat) =>
  /^[\w.]{1,30}$/.test(chat.peer_name || '') ? [{ text: '✍️ Ответить в Instagram', url: `https://ig.me/m/${chat.peer_name}` }] : [];

function message(event) {
  const { chat } = event;
  switch (event.type) {
    case 'igReady':
      return {
        text: [
          '🤖 Автоответчик Instagram готов: Meta пускает меня к сообщениям.',
          '',
          'Отвечу по-кыргызски и по-русски: где взять номер, какие есть вакансии, как подать и как убрать объявление. О рекламе и жалобах позову вас.',
          'Отвечаю только на новые сообщения. Напишете человеку сами — в этой переписке замолчу на 12 часов.',
        ].join('\n'),
        extra: keyboard([[ON]]),
      };
    case 'igHandoff':
      return {
        text: [
          `🙋 Instagram, ${who(chat)}: ${ABOUT[event.intent] || 'нужен ваш ответ.'}`,
          quote(event.text),
          '',
          'В этой переписке молчу 12 часов.',
        ].join('\n'),
        extra: keyboard([openButton(chat), [{ text: '🤖 Вернуть переписку боту', callback_data: `dmr:${chat.id}` }]].filter((row) => row.length)),
      };
    case 'igSendFailed':
      return {
        text: [`⚠️ Instagram не отправил мой ответ, ${who(chat)} ждёт. Ответьте сами:`, quote(event.text), '', `Причина: ${esc(clip(String(event.error), 200))}`].join('\n'),
        extra: openButton(chat).length ? keyboard([openButton(chat)]) : undefined,
      };
    case 'igDenied':
      return {
        text: [
          '🔑 Instagram не пускает меня к сообщениям: у ключа нет права на сообщения. Посты и ролики выходят как раньше.',
          'Нужен новый ключ. Напишите Claude: «сделаем ключ для директа Instagram».',
        ].join('\n'),
      };
    case 'igEmpty':
      return {
        text: [
          '📭 Instagram пускает меня, но не показывает ни одной переписки.',
          'Проверьте в приложении Instagram, в настройках сообщений, пункт «Разрешить доступ к сообщениям» — он должен быть включён.',
          'Проверяю каждый час и напишу, когда заработает.',
        ].join('\n'),
      };
    case 'igBack':
      return { text: '✅ Instagram снова пускает меня к сообщениям.' };
    default:
      return null;
  }
}

const ACCESS = {
  denied: '🔑 Instagram не пускает к сообщениям: нужен ключ с правом на сообщения.',
  empty: '📭 Instagram не показывает переписки. Проверьте в его настройках доступ к сообщениям.',
  unknown: '⏳ Доступ к сообщениям ещё не проверял: проверка через пару минут после запуска.',
};

// Часть экрана /dm про Instagram. button — null, если включать нечего.
function status({ configured, on, access, answered, handoff, model }) {
  if (!configured) return { text: '📸 Instagram: не подключён.', button: null };
  const lines = [`📸 Автоответчик Instagram ${on ? 'включён' : 'выключен'}`];
  if (ACCESS[access]) lines.push(ACCESS[access]);
  if (on || answered) lines.push(`Сегодня ответил ${answered}, передал вам ${handoff}, с ИИ ${model}.`);
  return { text: lines.join('\n'), button: on ? OFF : ON };
}

module.exports = { message, status };
