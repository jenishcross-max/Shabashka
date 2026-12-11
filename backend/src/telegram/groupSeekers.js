// Ответ в Telegram-группе тому, кто ищет работу.
//
// 7–8 ноября 2026 в нашей группе @Shabashkacom люди спрашивали сами: «Азыркыга
// шабашка барбы ночьго?» (есть шабашка на ночь?), «Эртенкиге шабашка барбы эки
// балабыз…» (на завтра есть? нас двое) — и никто не отвечал, хотя свежая
// подработка лежала на сайте. Это самый горячий момент: человек прямо сейчас
// хочет работу. Бот отвечает ему на сообщение тремя свежими заказами за сутки и
// двумя кнопками: «вся подработка» на сайте и «получать вакансии» в боте.
//
// Отвечаем осторожно, чтобы не засорять группу:
//  • только на вопрос ищущего — объявление работодателя («нужны 10 парней»,
//    «бала керек», «оплата 1500 сом») не трогаем;
//  • только в нашей группе (TELEGRAM_CHANNEL_ID), не ботам и не на ответы в
//    чужом разговоре;
//  • одному человеку — не чаще раза в 6 часов, всей группе — полный список раз в
//    3 минуты. Кто спросил в эти 3 минуты — или когда список тот же, что в
//    прошлом ответе, — получает одну строку «👆 в ответе выше» со ссылкой на него.
// Счётчики — в памяти: перезапуск Render их обнулит, и это не страшно — худшее,
// что будет, это ещё один ответ.
//
// Аудит 10 декабря 2026 (п.2, docs/research/2026-12-10-bot-audit.md): бот
// промолчал на 7 вопросов из 13. Число с «сом» считалось признаком работодателя
// («есть работа за 1500 сом?»), «подроботку» и «любую работу» он не узнавал,
// длинное «ищу работу, мне 25 лет…» отсекал по длине, а в 3-минутной паузе
// молчал — человек думал, что ему никто не ответил. Тот же список при этом
// выходил трижды за полтора часа, первой в нём шла попутка, а номера не было.
// Теперь: «сом» — только рядом со словами оплаты, ошибки в «подработке» и
// «любую работу» узнаём, длинное сообщение берём, если оно начинается с поиска
// работы, в паузе — ссылка на ответ выше, попутки и посылки в список не берём, а
// номер работодателя стоит прямо в строке.
const feedStats = require('./feedStats');
const { payText } = require('../salaryUnit');
const { tag } = require('../sourceTag');
const { displayPhone } = require('../phone');
const { groupLink } = require('./groupLink');

const USER_GAP_MS = 6 * 60 * 60 * 1000;
const CHAT_GAP_MS = 3 * 60 * 1000;
// Короткая ссылка «👆 в ответе выше» — не чаще раза в минуту на всю группу.
const POINTER_GAP_MS = 60 * 1000;
// Тот же список в течение двух часов не повторяем — даём ссылку на него.
const SAME_LIST_MS = 2 * 60 * 60 * 1000;
// Короткое сообщение — вопрос; длинное берём, только если поиск работы — в его
// начале (LEAD знаков): «Здравствуйте, ищу работу, мне 25 лет, опыт…».
const SHORT_LENGTH = 200;
const MAX_LENGTH = 600;
const LEAD = 80;
const LIMIT = 3;
// Попутки отсеиваем уже после выборки, поэтому берём с запасом.
const SPARE = 3;

// \b в JavaScript кириллицу не понимает, поэтому границы слова — через \p{L}.
const word = (body) => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu');

// Что ищут: шабашка, подработка, работа, иш, жумуш — в нужных падежах.
// «Подработку» пишут как слышат: «подроботка», «падработку», «подработки».
const PODRABOTKA = 'п[оа]др[оа]б[оа]тк';
const WORK = `шабашк[аиуе]|${PODRABOTKA}[аиуе]|работ[аыуе]|иш|жумуш`;
// То, что ищут, — в винительном и именительном: «ищу работу», «нужна работа».
const WANTED = `работ[уа]|${PODRABOTKA}[уа]|шабашк[уа]`;

// Так человек начинает, когда ищет работу сам: «ищу работу», «иш издеп
// жатам», «жумуш керек». Это сильнее слов про оплату: «ищу работу, зп от
// 30 000» — тоже ищущий, а не работодатель.
const LEAD_SEEKER = [
  // «ищу работу», «ищу любую подработку», «ищем работу», «нужна работа», «ищу
  // какую-нибудь работу»
  word(`(?:ищу|ищем|нужна)\\s+(?:\\p{L}+[-\\s]){0,2}(?:${WANTED})`),
  // «работу ищу», «подработку ищем»
  word(`(?:${WANTED})\\s+(?:ищу|ищем)`),
  // «любая работа», «любую подработку»
  word(`(?:любая|любую|любой)\\s+(?:${WANTED})`),
  // «иш издеп жатам», «жумуш издейм»
  word('(?:иш|жумуш)\\s+изде\\p{L}*'),
  // «иш керек», «жумуш керек эле»
  word('(?:иш|жумуш|шабашка)\\s+керек'),
];

const SEEKER = [
  ...LEAD_SEEKER,
  // «шабашка барбы», «иш барбы?», «жумуш барбы эртеңкиге»
  word(`(?:${WORK})(?:\\s+\\p{L}+){0,2}\\s+бар\\s*(?:бы|ма)`),
  // «барбы шабашка»
  word(`бар\\s*(?:бы|ма)(?:\\s+\\p{L}+){0,2}\\s+(?:${WORK})`),
  // «есть работа», «есть ли подработка», «есть какая-нибудь шабашка»
  word(`есть\\s+(?:ли\\s+)?(?:\\p{L}+[-\\s]\\p{L}+\\s+|\\p{L}+\\s+)?(?:${WORK})`),
  // «работа есть?», «подработка нужна», «шабашка нужна»
  word(`(?:работа|${PODRABOTKA}а|шабашка)\\s+(?:есть\\s*\\?|нужна)`),
];

// Так пишет работодатель. Слова поиска в его объявлении тоже бывают («работа
// есть, звоните»), поэтому эти признаки сильнее всего.
const EMPLOYER = [
  word('требу[ею]тся|набира[ею]м|приглаша[ею]м|вакансия'),
  word('ищем\\s+(?:работник\\p{L}*|сотрудник\\p{L}*|рабоч\\p{L}*|грузчик\\p{L}*|девуш\\p{L}*|парн\\p{L}*)'),
  word('(?:бала|балдар|кыз|кыздар|киши|адам|адамдар|жумушчу|жумушчулар|уста)\\s+керек'),
  // «шабашка бар», «работа есть, звоните» — но не «шабашка барбы?», «работа есть?»
  word('(?:шабашка|иш|жумуш)\\s+бар(?!\\s*(?:бы|ма))|работа\\s+есть(?!\\s*\\?)'),
];
// «Нужны», оплата и «звоните» — тоже работодатель, но слабее: ищущий пишет «ищу
// работу, зп от 30 000», «ищу работу, если нужен грузчик — звоните». Само число «1500 сом» работодателя не
// выдаёт: «есть работа за 1500 сом?» — вопрос (до 11 декабря 2026 бот на него
// молчал).
const OFFER = [
  word('нужны|нужен'),
  word('оплата|оплачиваем|зарплата|зп|айлык|плачу|платим|төлөйм|төлөйбүз|төлөнөт'),
  word('звоните|звонить|чалгыла|чалыңыз|жазгыла|жазыңыз'),
];

function isSeeker(text) {
  const t = String(text || '').trim();
  if (!t || t.length > MAX_LENGTH || t.startsWith('/')) return false;
  if (EMPLOYER.some((re) => re.test(t))) return false;
  const lead = t.slice(0, LEAD);
  if (LEAD_SEEKER.some((re) => re.test(lead))) return true;
  if (t.length > SHORT_LENGTH || OFFER.some((re) => re.test(t))) return false;
  return SEEKER.some((re) => re.test(t));
}

// Попутки и «посылка алам» — не работа для того, кто её ищет. 8 декабря 2026
// первой строкой ответа ищущему шла попутка.
const RIDE = word('попут\\p{L}*|посылк\\p{L}*|пассажир\\p{L}*|жүргүнчү\\p{L}*');
const isRide = (order) => {
  const p = (order && order.parsed) || {};
  return RIDE.test([p.title, p.description, p.category].filter(Boolean).join('\n'));
};

// Кыргызские буквы или слова — отвечаем кыргызской шапкой.
const KYRGYZ = [/[ңөү]/iu, word('барбы|бар\\s+бы|керек|иш|жумуш|балабыз|балдар|эртеңки\\p{L}*|эртенки\\p{L}*|азыркы\\p{L}*')];
const isKyrgyz = (text) => KYRGYZ.some((re) => re.test(String(text || '')));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let lastByUser = new Map();
let lastInChat = 0;
// Последний полный ответ: на него ссылается «👆 в ответе выше».
let lastReply = null;
let lastPointer = -Infinity;
function reset() {
  lastByUser = new Map();
  lastInChat = 0;
  lastReply = null;
  lastPointer = -Infinity;
}

// Наша ли это группа: TELEGRAM_CHANNEL_ID бывает числом (-100…) или именем (@…).
function ours(chat, groupId) {
  const id = String(groupId || '').trim();
  if (!id || !chat) return false;
  if (id.startsWith('@')) return String(chat.username || '').toLowerCase() === id.slice(1).toLowerCase();
  return String(chat.id) === id;
}

// Ссылка на сообщение группы: у открытой группы — по имени, у закрытой
// супергруппы — t.me/c/<номер без -100>/<сообщение>. Иначе ссылки нет.
function messageLink(chat, messageId) {
  if (!chat || !messageId) return null;
  if (chat.username) return `https://t.me/${chat.username}/${messageId}`;
  const id = String(chat.id);
  return id.startsWith('-100') ? `https://t.me/c/${id.slice(4)}/${messageId}` : null;
}

function render(orders, { siteUrl, pretty }, kyrgyz) {
  const link = (id) => pretty(tag(`${siteUrl}/orders/${id}`, 'telegram'));
  const lines = orders.map(({ id, parsed }, i) => {
    const where = [payText('order', parsed.budget), parsed.city].filter(Boolean).join(', ');
    // Номер — прямо в строке (Telegram делает его нажимаемым), рядом WhatsApp
    // через счётчик отклика (см. routes/contact.js). Номера нет — строки нет.
    const shown = displayPhone(parsed.phone);
    const contact = shown
      ? `\n📞 ${esc(shown)} · <a href="${esc(`${siteUrl}/co/${id}/telegram`)}">💬 WhatsApp</a>`
      : '';
    return `${i + 1}. ${esc(parsed.title)}${where ? ` — ${esc(where)}` : ''}${contact}\n${link(id)}`;
  });
  const head = kyrgyz ? '👷 Бүгүнкү шабашкалар — Свежая подработка:' : '👷 Свежая подработка за сутки:';
  const empty = 'Новые заказы появляются каждый день — смотрите «🧰 Вся подработка» 👇';
  const tail = kyrgyz
    ? 'Жаңы вакансиялар өзүңүзгө Telegram\'га келип турсун — «🔔 Получать вакансии» баскычын басыңыз 👇'
    : '🔔 Чтобы новые вакансии приходили вам сами — нажмите «Получать вакансии» 👇';
  const body = lines.length ? [head, ...lines] : [empty];
  return [...body, '', tail].join('\n');
}

// Одна строка вместо повтора списка. Кыргызский текст — черновик, его нужно
// проверить носителю языка.
function pointerText(link, kyrgyz) {
  const a = (words) => `<a href="${esc(link)}">${words}</a>`;
  return kyrgyz
    ? `👆 Бүгүнкү шабашкалар — ${a('жогорудагы жоопто')}`
    : `👆 Свежая подработка — ${a('в ответе чуть выше')}`;
}

// Отметить, что этому человеку ответили, и вернуть, как было, если не вышло.
function markUser(user, now) {
  const before = lastByUser.get(user);
  // Старые отметки выбрасываем, чтобы список не рос месяцами.
  if (lastByUser.size > 500) {
    for (const [id, at] of lastByUser) if (now - at >= USER_GAP_MS) lastByUser.delete(id);
  }
  lastByUser.set(user, now);
  return () => {
    if (before === undefined) lastByUser.delete(user);
    else lastByUser.set(user, before);
  };
}

// «👆 в ответе выше». true — ушло.
async function point(message, deps, now, kyrgyz) {
  const link = lastReply && String(lastReply.chatId) === String(message.chat.id) && lastReply.link;
  if (!link || now - lastPointer < POINTER_GAP_MS) return false;
  const undo = markUser(message.from.id, now);
  const beforePointer = lastPointer;
  lastPointer = now;
  try {
    await deps.send(message.chat.id, pointerText(link, kyrgyz), {
      reply_to_message_id: message.message_id,
      allow_sending_without_reply: true,
    });
  } catch (err) {
    console.error('[группа] ссылка на ответ выше:', err.message);
    undo();
    lastPointer = beforePointer;
    return false;
  }
  await feedStats.bump('group.seeker.pointer').catch(() => {});
  return true;
}

// Сообщение в группе. true — ответили. deps: groupId, siteUrl, pretty(url),
// send(chatId, html, extra) → отправленное сообщение, load({ hours, limit }) →
// свежие заказы, botName() — имя бота для прямой ссылки (необязательно).
async function onMessage(message, deps, now = Date.now()) {
  if (!message || !message.chat || !['group', 'supergroup'].includes(message.chat.type)) return false;
  if (!ours(message.chat, deps.groupId) || !deps.siteUrl) return false;
  if (!message.from || message.from.is_bot || message.reply_to_message || message.forward_origin) return false;
  if (!isSeeker(message.text)) return false;

  const user = message.from.id;
  const kyrgyz = isKyrgyz(message.text);
  if (now - (lastByUser.get(user) || -Infinity) < USER_GAP_MS) return false;
  // Полный список только что ушёл — он висит прямо над вопросом. Раньше здесь
  // бот молчал, и человек думал, что ему не ответили.
  if (now - lastInChat < CHAT_GAP_MS) return point(message, deps, now, kyrgyz);

  // Отметки ставим до похода в базу: на вебхуке апдейты разбираются
  // одновременно, и второй вопрос, пришедший, пока грузятся заказы, иначе тоже
  // получил бы ответ. База не ответила — отметки возвращаем как были.
  const beforeChat = lastInChat;
  const undo = markUser(user, now);
  lastInChat = now;

  let orders;
  try {
    orders = await (deps.load || defaultLoad)({ hours: 24, limit: LIMIT * SPARE });
  } catch (err) {
    console.error('[группа] свежие заказы для ответа:', err.message);
    undo();
    lastInChat = beforeChat;
    return false;
  }
  const shown = (orders || []).filter((o) => !isRide(o)).slice(0, LIMIT);

  // Тот же список, что недавно, — не повторяем его, а даём ссылку: 8 декабря
  // 2026 один и тот же ответ вышел трижды за полтора часа.
  const ids = shown.map((o) => o.id).join(',');
  if (shown.length && lastReply && lastReply.ids === ids && now - lastReply.at < SAME_LIST_MS) {
    lastInChat = beforeChat;
    undo();
    return point(message, deps, now, kyrgyz);
  }

  const bot = deps.botName ? await deps.botName().catch(() => null) : null;
  const rows = [
    [{ text: '🧰 Вся подработка', url: tag(`${deps.siteUrl}/orders`, 'telegram') }],
    [{ text: '🔔 Получать вакансии', url: groupLink(deps.siteUrl, 'menu', { bot, from: 'r' }) }],
  ];
  const sent = await deps.send(message.chat.id, render(shown, deps, kyrgyz), {
    reply_to_message_id: message.message_id,
    allow_sending_without_reply: true,
    reply_markup: { inline_keyboard: rows },
  });
  const link = messageLink(message.chat, sent && sent.message_id);
  lastReply = link ? { chatId: message.chat.id, link, ids, at: now } : null;
  await feedStats.bump('group.seeker').catch(() => {});
  return true;
}

// Свежие заказы из базы — лениво, чтобы модуль грузился и без неё.
const defaultLoad = (opts) => require('../rubricsRepo').freshOrders(opts);

module.exports = { onMessage, isSeeker, isKyrgyz, isRide, ours, messageLink, reset };
