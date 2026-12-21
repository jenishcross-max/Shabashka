// Строки «мы есть в WhatsApp и Telegram» в постах соцсетей. Человек из Threads
// или Instagram видит одно объявление и уходит. Подписчик WhatsApp-канала или
// Telegram-группы видит работу каждый день — туда и зовём.
//
// Threads: у каждого EVERY-го поста, где нет «подпишись» (см. follow.js), —
// строка со ссылкой: через раз WhatsApp-группа для общения, между ними — WhatsApp-канал
// и Telegram-группа (владелец, 18.12.2026: «пусть в Threads и в Instagram знают, что у нас
// есть WhatsApp-группа»). Каждый пост звать нельзя: лента стала бы рекламой самой себя.
// Instagram: у каждого второго ролика вместо «подпишись», по очереди группа и каналы.
// Ссылки в подписи там не кликаются: адрес группы короткий, чтобы набрать, а ссылки на
// каналы владелец ставит в шапку профиля.
const { parseEvery } = require('./follow');
const { inviteCode } = require('../whatsapp/channel');

// Зов в WhatsApp-группу для подписи Instagram: и здесь, и у рубрик (shareRubric в index.js).
// url — короткий адрес («шабашка.com/chat»); нет его — нет и строки.
const chatLine = (url) => url && `👥 Спросить о работе, найти напарника — в нашей WhatsApp-группе: откройте ${url}`;

// «шабашка.com/vacancies/12» → «шабашка.com».
const hostOf = (siteLink) =>
  String(siteLink || '')
    .replace(/^https?:\/\//, '')
    .split('/')[0];

function create({ waChannel, telegram, every }) {
  const code = inviteCode(waChannel);
  const wa = code ? `https://whatsapp.com/channel/${code}` : '';
  const tg = /^(off|no|нет|-)?$/i.test(String(telegram ?? '').trim()) ? '' : String(telegram).trim();
  const each = parseEvery(every, 6);
  // Ссылка на WhatsApp-канал — через шабашка.com/w, если адрес сайта есть в ссылке
  // поста: переход посчитается в сводке (см. routes/go.js), как переходы в группу.
  const toChannel = wa && ((host) => `💬 Свежая работа каждый день — в нашем WhatsApp-канале: ${host ? `${host}/w` : wa}`);
  const toTelegram = tg && (() => `✈️ Вакансии каждый день — в нашей Telegram-группе: ${tg}`);
  // Ссылку на WhatsApp-группу знает только бот и передаёт с каждым постом (см. waChat.js); нет
  // её — в группу не зовём. Группа — первой: счёт с нуля после каждого перезапуска.
  const toChat = (host, chat) => chat && `👥 Спросить о работе и посоветоваться — в нашей WhatsApp-группе: ${chat}`;
  const threadsLines = [toChat, toChannel, ...(tg ? [toChat, toTelegram] : [])].filter(Boolean);
  const where = [wa && 'в WhatsApp-канале', tg && 'в Telegram-группе'].filter(Boolean);
  const instagramLine = where.length
    ? `💬 Вакансии каждый день — и ${where.join(', и ')}: ссылки в шапке профиля`
    : '';

  let posts = 0;
  let turn = 0;
  let reels = 0;

  // Для потока постов Threads. siteLink — ссылка поста («шабашка.com/vacancies/12»), chat —
  // прямая ссылка на WhatsApp-группу.
  function next(siteLink = '', chat = '') {
    if (!each) return '';
    posts += 1;
    if (posts % each !== 0) return '';
    const lines = threadsLines.map((line) => line(hostOf(siteLink), chat)).filter(Boolean);
    if (!lines.length) return '';
    turn += 1;
    return lines[(turn - 1) % lines.length];
  }

  // Для подписи ролика Instagram. siteLink — ссылка объявления из ролика.
  function instagram(siteLink = '') {
    if (!instagramLine) return '';
    reels += 1;
    if (reels % 2 !== 0) return '';
    const host = wa && reels % 4 === 2 ? hostOf(siteLink) : '';
    return chatLine(host && `${host}/chat`) || instagramLine;
  }

  return { next, instagram };
}

// TELEGRAM_GROUP_URL — адрес группы (по умолчанию t.me/Shabashkacom, off — не
// звать); CHANNELS_EVERY — раз в сколько постов Threads (по умолчанию 6, off).
const main = create({
  waChannel: process.env.WA_CHANNEL,
  telegram: process.env.TELEGRAM_GROUP_URL ?? 't.me/Shabashkacom',
  every: process.env.CHANNELS_EVERY,
});

module.exports = { create, chatLine, next: main.next, instagram: main.instagram };
