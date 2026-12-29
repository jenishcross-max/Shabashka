// WhatsApp-канал Шабашки: подключение второго номера (channel.js), подборки по
// расписанию (digest.js) и группа для общения (group.js). Здесь — сборка из переменных Render и текст команды
// /whatsapp для бота. Пустой WA_CHANNEL — всё выключено, Baileys не грузится.
const tg = require('../telegram/api');
const { notifyAdmins } = require('../telegram/notify');
const { createChannel, channelLink } = require('./channel');
const { createGroup } = require('./group');
const digest = require('./digest');

const channel = createChannel({
  invite: process.env.WA_CHANNEL,
  phone: process.env.WA_PHONE,
  notify: (text) => notifyAdmins(text),
  onMessages: (...args) => group.onMessages(...args),
});

let deps = null;
let allow = async () => [];

const group = createGroup({
  use: (fn) => channel.use(fn),
  isOpen: () => channel.info().status === 'open',
  ownChannel: () => channel.info().jid,
  channelUrl: channelLink(process.env.WA_CHANNEL),
  telegramUrl: () => (deps ? deps.telegramUrl : ''),
  report: (text, extra) => notifyAdmins(text, extra),
  allow: () => allow(),
  // Свежие заказы для группы — та же подборка, что для канала. Не запущены — и списка нет.
  orders: async (options) => (deps ? digest.groupOrders(deps, options) : null),
});

// Ссылка на группу; не ответила база или группы нет — пусто.
const groupUrl = () => group.link().catch(() => '');

// siteUrl(type) — адрес списка на сайте, pretty(url) — как его показать, botUrl —
// ссылка на бота для подборок, telegramUrl — на Telegram-группу, allowed() — чьи
// ссылки t.me можно в группе.
function start({ siteUrl, pretty, botUrl = '', telegramUrl = '', allowed }) {
  if (!channel.enabled) return;
  if (allowed) allow = allowed;
  deps = {
    siteUrl,
    pretty,
    botUrl,
    telegramUrl,
    post: (text) => channel.post(text),
    groupUrl,
  };
  channel.start();
  digest.start(deps);
  group.start();
}

const STATUS = {
  off: '⏸ выключен',
  unlinked: '🔌 номер не привязан',
  linking: '🔑 ждёт код с телефона',
  connecting: '⏳ подключаюсь',
  open: '✅ подключён',
  replaced: '⚠️ вход перехватил другой экземпляр бота — подключусь заново к следующей подборке',
};

// «ABCD1234» → «ABCD-1234»: так же код показывает сам WhatsApp.
const pairs = (code) => (String(code).length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : String(code));

async function linkText() {
  let code;
  try {
    code = await channel.link();
  } catch (err) {
    return `⚠️ Код не получил: ${tg.esc(err.message)}`;
  }
  if (!code) return '✅ WhatsApp уже привязан. Отвязать — на втором телефоне, в «Связанных устройствах».';
  return [
    `🔑 Код привязки: <b>${tg.esc(pairs(code))}</b>`,
    '',
    `На втором телефоне (номер +${channel.info().phone}):`,
    'WhatsApp → «Настройки» (или ⋮) → «Связанные устройства» → «Привязка устройства» → «Привязать по номеру телефона» → введите код.',
    '',
    'Код действует пару минут. Не успели — /whatsapp link ещё раз.',
  ].join('\n');
}

async function nowText() {
  if (!deps) return '⚠️ Подборки ещё не запущены — бот только стартует, попробуйте через минуту.';
  const result = await digest.publish(deps);
  if (result === 'ok') return '✅ Подборка ушла в канал.';
  if (result === 'skip') return '🤷 Новых вакансий с прошлой подборки меньше трёх — подборки нет.';
  return `⚠️ Подборка не вышла: ${tg.esc(channel.info().lastError || 'причина — в логах Render')}`;
}

// Создать группу, взять готовую по ссылке или отпустить.
async function groupText(value) {
  if (value === 'off') {
    await group.off();
    return '✅ Группу отключил: бот в ней больше не пишет и ничего не удаляет. Сама группа осталась в WhatsApp.';
  }
  if (value) {
    try {
      const { link, name } = await group.attach(value);
      return `✅ Группа подключена: ${tg.esc(name || link)}. Бот убирает мусор, утром и днём шлёт свежие заказы и раз в день задаёт тему.`;
    } catch (err) {
      return `⚠️ Группу не подключил: ${tg.esc(err.message)}`;
    }
  }
  try {
    const { link, created } = await group.create();
    if (!created) return `💬 Группа уже есть: ${tg.esc(link)}`;
    return [
      `✅ Группа создана: ${tg.esc(link)}`,
      '',
      'Что сделать один раз:',
      '1. Откройте ссылку со своего телефона и вступите.',
      '2. На втором телефоне сделайте свой основной номер админом: если второй номер заблокируют, группа останется у вас.',
      '',
      'Дальше всё само: ссылка на группу пойдёт в посты канала, бот убирает мусор, утром и днём шлёт свежие заказы и раз в день задаёт тему.',
    ].join('\n');
  } catch (err) {
    return [
      `⚠️ Группа не создалась: ${tg.esc(err.message)}`,
      '',
      'Можно создать её руками на втором телефоне и прислать мне ссылку-приглашение:',
      '/whatsapp group https://chat.whatsapp.com/…',
    ].join('\n');
  }
}

async function statusText() {
  const info = channel.info();
  const groupLink = await group.link().catch(() => '');
  const hours = digest.HOURS.length
    ? `${digest.HOURS.map((h) => `${h}:00`).join(', ')} (в ${digest.ORDERS_HOUR}:00 — подработка)`
    : 'выключены (WA_HOURS=off)';
  return [
    '💬 WhatsApp-канал',
    `Состояние: ${STATUS[info.status] || info.status}`,
    ...(info.name ? [`Канал: ${tg.esc(info.name)}`] : []),
    `Номер: ${info.phone ? `+${info.phone}` : 'не задан (WA_PHONE)'}`,
    `Подборки: ${hours}`,
    `Группа: ${groupLink ? tg.esc(groupLink) : 'нет, создать — /whatsapp group'}`,
    ...(info.lastError ? [`Последняя ошибка: ${tg.esc(info.lastError)}`] : []),
    '',
    '/whatsapp link — привязать второй номер',
    '/whatsapp now — выложить подборку сейчас',
    ...(groupLink ? ['/whatsapp group off — отпустить группу'] : []),
  ].join('\n');
}

// /whatsapp, /whatsapp link, now, group [off | ссылка] — ответ боту готовым HTML.
async function command(arg = '', value = '') {
  if (!channel.enabled) {
    return '💬 WhatsApp-канал выключен: в Render не задан WA_CHANNEL (см. README, «WhatsApp-канал»).';
  }
  if (arg === 'link') return linkText();
  if (arg === 'now') return nowText();
  if (arg === 'group') return groupText(value);
  return statusText();
}

// «↩️ Разрешить писать» под отчётом модератора группы. Только для админов — это
// проверяет bot.js до вызова; deps — те же, что у groupGuard.onCallback.
async function onCallback(query, { answer, edit }) {
  const m = /^wg:(.+)$/.exec(String(query.data || ''));
  if (!m) return false;
  const done = await group.allowAgain(m[1]);
  await answer(query.id, done ? 'Разрешил — он снова может писать в группу' : 'Запрет уже снят');
  if (query.message) {
    await edit(query.message.chat.id, query.message.message_id, { reply_markup: { inline_keyboard: [] } }).catch(() => {});
  }
  return true;
}

// Сводку WhatsApp не задерживает: не ответил за waitMs или ошибся — fallback.
async function within(waitMs, what, fallback, ask) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), waitMs);
  });
  try {
    return await Promise.race([ask(), late]);
  } catch (err) {
    console.error(`[whatsapp] ${what}:`, err.message);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

// Подписчики канала для сводки. Не подключён — сразу null (будить его ради числа
// незачем), и в строке «👥 Подписчики» просто нет WhatsApp.
async function followers({ waitMs = 10 * 1000 } = {}) {
  if (!channel.enabled || channel.info().status !== 'open') return null;
  return within(waitMs, 'подписчики канала', null, () => channel.followers());
}

// Строка сводки про группу; n(key) — счётчик дня.
async function groupLines(n, { waitMs = 10 * 1000 } = {}) {
  if (!channel.enabled) return [];
  return within(waitMs, 'группа в сводке', [], () => group.summaryLines(n));
}

// Истории канала и группы (см. telegram/stories.js). null — канал выключен или группы нет.
const channelStory = (picture) => channel.story(picture);
const groupStory = async (picture) => (channel.enabled ? group.story(picture) : null);

// Пост только в группу, можно с картинкой (см. telegram/products.js). null — канал выключен или группы нет.
const groupPost = async (text, picture) => (channel.enabled ? group.post(text, picture) : null);

// Можно ли писать прямо сейчас. Без канала ждать нечего.
const ready = () => !channel.enabled || channel.info().status === 'open';

// Один текст — и в канал, и в группу (см. telegram/socialPost.js). [{ place, posted, reason }]; чего нет, того
// нет и в ответе.
async function share(text) {
  if (!channel.enabled) return [];
  const send = (place, sending) =>
    sending.then(
      (done) => done !== null && { place, posted: true },
      (err) => ({ place, posted: false, reason: err.message })
    );
  return (await Promise.all([send('WhatsApp-канал', channel.post(text)), send('WhatsApp-группа', group.post(text))])).filter(Boolean);
}

module.exports = { ready, share, start, command, onCallback, followers, groupLines, groupUrl, groupPost, channelStory, groupStory };
