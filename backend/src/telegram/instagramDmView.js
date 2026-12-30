const { esc } = require('./api');
const { num, clamp, clock, agoText } = require('./format');

// Что автоответчик Instagram (dm/instagram.js) говорит владельцу: позвали человека, Meta не пускает, включить или
// выключить. И раздел «💬 Автоответчик»: кому бот ответил и что (listView, chatView). Коротко и без терминов: владелец
// читает это с телефона.

const ON = { text: '▶️ Включить', callback_data: 'igdm:on' };
const OFF = { text: '⏸ Выключить', callback_data: 'igdm:off' };
const keyboard = (rows) => ({ reply_markup: { inline_keyboard: rows } });

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const quote = (text) => (text ? `«${esc(clip(String(text), 600))}»` : 'Прислали голосовое, фото или пост без слов.');
// Имя уходит в ссылку — только из тех знаков, что разрешает сам Instagram.
const isName = (name) => /^[\w.]{1,30}$/.test(name || '');
// Ссылкой: голое «@имя» Telegram сам ведёт на телеграм-аккаунт с таким же именем, а это чужой человек.
const who = (chat) => {
  if (!chat.peer_name) return 'человек без имени';
  if (!isName(chat.peer_name)) return `@${esc(chat.peer_name)}`;
  return `<a href="https://www.instagram.com/${chat.peer_name}/">@${chat.peer_name}</a>`;
};

const ABOUT = {
  ad: 'спрашивают о рекламе. Цену и оплату — вы.',
  scam: 'жалуются на обман.',
  remove: 'не получается убрать объявление или номер.',
  wrong: 'в объявлении неправильный номер, моя подсказка не помогла.',
  human: 'просят живого человека или жалуются.',
};

const openButton = (chat) =>
  isName(chat.peer_name) ? [{ text: '✍️ Ответить в Instagram', url: `https://ig.me/m/${chat.peer_name}` }] : [];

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
        extra: keyboard(
          [
            openButton(chat),
            [{ text: '🤖 Вернуть переписку боту', callback_data: `dmr:${chat.id}` }],
            [{ text: '💬 Вся переписка', callback_data: `dmc:${chat.id}:a0` }],
          ].filter((row) => row.length)
        ),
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

// О чём бот ответил — по intent его ответа (dm/igAgent.js).
const TOPICS = {
  number: 'где взять номер',
  name: 'спросил, какая работа нужна',
  seek: 'где смотреть вакансии',
  found: 'вакансии по профессии',
  place: 'как подать объявление',
  remove: 'как убрать объявление',
  wrong: 'что делать с неправильным номером',
  service: 'об услугах мастеров',
  greeting: 'поздоровался',
  answer: 'о Шабашке',
  media: 'попросил написать словами',
  contact: 'сказал звонить работодателю самому',
  how: 'куда нажать, чтобы увидеть номер',
  callback: 'другого номера нет',
  unsure: 'не понял, прислал меню',
  ad: 'условия рекламы',
  scam: 'что делать при обмане',
  human: 'позвал вас',
};
const topicOf = (reply) => (reply ? TOPICS[reply.intent] || 'ответил' : 'не ответил');

const MENU = { text: '☰ Меню', callback_data: 'm:home' };
const NO_TEXT = 'голосовое, фото или пост';
const lastOf = (chat, from) => [...chat.history].reverse().find((h) => h.from === from);
const pausedUntil = (chat, now) => {
  const at = chat.paused_until ? new Date(chat.paused_until).getTime() : 0;
  return at > now ? at : 0;
};
// Чей ход: владельца ждут, владелец ведёт сам или отвечает бот.
const turnOf = (chat, now) => (chat.stage === 'handoff' ? 'waits' : pausedUntil(chat, now) ? 'owner' : 'bot');
const ICONS = { waits: '🙋', owner: '✍️', bot: '🤖' };

function rowsOfTwo(buttons) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}

// «💬 Автоответчик»: включён ли, сколько ответил, кому и о чём. tab: a — все, w — ждут владельца.
function listView({ status, rows, total = 0, waiting = 0, size = 6, tab = 'a', page = 0, now = Date.now() }) {
  const { configured, on, access, answered, handoff } = status;
  if (!configured) return { text: '💬 <b>Автоответчик Instagram</b> не подключён.', extra: keyboard([[MENU]]) };

  const lines = [`💬 <b>Автоответчик Instagram</b> — ${on ? '✅ включён' : '⏸ выключен'}`];
  if (ACCESS[access]) lines.push(ACCESS[access]);
  if (on || answered) lines.push(`Сегодня ответил ${num(answered)}, позвал вас ${num(handoff)}.`);
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages > 1) lines.push(`Страница ${page + 1} из ${pages}`);

  if (!rows.length) {
    lines.push('', tab === 'w' ? '👌 Вашего ответа никто не ждёт.' : 'Пока никому не отвечал. Здесь будет видно, кто что спросил и что я ответил.');
  }
  const open = rows.map((chat, i) => {
    const n = page * size + i + 1;
    const turn = turnOf(chat, now);
    const ask = lastOf(chat, 'them');
    const reply = lastOf(chat, 'bot');
    lines.push(
      '',
      `${ICONS[turn]} ${n}. <b>${who(chat)}</b> · ${agoText(now - (chat.history.at(-1).at || now))}${
        turn === 'waits' ? ' · <b>ждёт вас</b>' : turn === 'owner' ? ' · отвечаете вы' : ''
      }`,
      `«${esc(clamp((ask && ask.text) || NO_TEXT, 90))}»`,
      `↳ бот: ${topicOf(reply)}`
    );
    return { text: `${n}. ${clamp(chat.peer_name || 'без имени', 18)}`, callback_data: `dmc:${chat.id}:${tab}${page}` };
  });
  if (rows.length) lines.push('', 'Нажмите на человека — покажу всю переписку.');

  const nav = [];
  if (page > 0) nav.push({ text: '⬅️ Новее', callback_data: `dml:${tab}:${page - 1}` });
  if (page < pages - 1) nav.push({ text: 'Старее ➡️', callback_data: `dml:${tab}:${page + 1}` });
  const tabs =
    waiting || tab === 'w'
      ? [
          { text: `${tab === 'a' ? '✅ ' : ''}Все`, callback_data: 'dml:a:0' },
          { text: `${tab === 'w' ? '✅ ' : ''}🙋 Ждут вас: ${num(waiting)}`, callback_data: 'dml:w:0' },
        ]
      : [];
  return {
    text: lines.join('\n'),
    extra: keyboard([...(on ? [] : [[ON]]), ...rowsOfTwo(open), nav, tabs, on ? [OFF, MENU] : [MENU]].filter((row) => row.length)),
  };
}

const dayOf = (at) => new Date(at).toLocaleDateString('ru-RU', { timeZone: 'Asia/Bishkek', day: 'numeric', month: 'long' });

// В сообщение Telegram влезает 4096 знаков, а с разметкой текст растёт: «&» — это «&amp;». Считаем готовые строки.
const PART_MAX = 3300;
const REPLY_MAX = 1000;

// Реплики частями, последняя часть — первой: владельцу нужен конец разговора.
function partsOf(history) {
  const parts = [[]];
  let size = 0;
  for (const h of [...history].reverse()) {
    let body = esc(clip(h.text || NO_TEXT, REPLY_MAX));
    if (!h.text) body = `<i>${body}</i>`;
    const block = { at: h.at, text: `${h.from === 'them' ? '👤' : '🤖'} <b>${clock(h.at)}</b>\n${body}` };
    // 30 — строка с датой и отступы.
    if (size && size + block.text.length + 30 > PART_MAX) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1).unshift(block);
    size += block.text.length + 30;
  }
  return parts;
}

// Одна переписка целиком. back — откуда пришли: вкладка и страница («a0»), part — какая часть, 0 — последняя.
function chatView({ chat, back = 'a0', part = 0, now = Date.now() }) {
  const turn = turnOf(chat, now);
  const until = pausedUntil(chat, now);
  const silent = until ? ` Бот здесь молчит до ${clock(until)}.` : '';
  const reply = lastOf(chat, 'bot');
  const lines = [`💬 <b>${who(chat)}</b>`];
  if (turn === 'waits') lines.push(`🙋 Ждёт вас: ${(reply && ABOUT[reply.why || reply.intent]) || 'нужен ваш ответ.'}${silent}`);
  else if (turn === 'owner') lines.push(`✍️ Отвечаете вы.${silent}`);
  else lines.push('🤖 Отвечает бот.');

  const parts = partsOf(chat.history);
  const index = Math.min(Math.max(0, part), parts.length - 1);
  let day = '';
  for (const block of parts[index]) {
    if (dayOf(block.at) !== day) {
      day = dayOf(block.at);
      lines.push('', `— ${day} —`);
    }
    lines.push('', block.text);
  }

  const nav = [];
  if (index < parts.length - 1) nav.push({ text: '⬆️ Раньше', callback_data: `dmc:${chat.id}:${back}:${index + 1}` });
  if (index > 0) nav.push({ text: '⬇️ Позже', callback_data: `dmc:${chat.id}:${back}:${index - 1}` });
  const turnButton =
    turn === 'bot'
      ? { text: '✍️ Отвечу сам', callback_data: `dmp:${chat.id}:${back}` }
      : { text: '🤖 Вернуть боту', callback_data: `dmr:${chat.id}:${back}` };
  const rows = [
    nav,
    openButton(chat),
    [turnButton],
    [{ text: '⬅️ К списку', callback_data: `dml:${back[0]}:${back.slice(1)}` }, MENU],
  ];
  return { text: lines.join('\n'), extra: keyboard(rows.filter((row) => row.length)) };
}

module.exports = { message, listView, chatView };
