const tg = require('./api');
const extract = require('./extract');
const queue = require('./queue');
const feedStats = require('./feedStats');
const social = require('../social');
const products = require('./products');
const subscriptions = require('./subscriptions');
const whatsapp = require('../whatsapp');
const groupGuard = require('./groupGuard');
const { GROUP_FROM } = require('./groupLink');
const { num, plural, viewsWord, clamp, clock } = require('./format');
const { failText } = require('../connection');

// Сводка в Telegram вместо потока «кто что опубликовал».
//
// Посты из групп бот публикует молча (см. quiet в bot.js), а сюда собирает
// итог: сколько вышло и каких, сколько отсеяно и почему, как идёт реклама и
// что с площадками. Приходит сама в часы из SUMMARY_HOURS и по /stats.
//
// Сводок две из одних и тех же чисел. Короткая (short) приходит сама и
// открывается кнопкой: главное, в несколько строк, и что сломалось. Подробная
// (text) — под ней, кнопкой «📋 Подробно»: к декабрю она выросла до полусотни
// строк, и читать её четыре раза в день владелец перестал (20 декабря 2026).

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Часы сводки по Бишкеку: утром и вечером. Было четыре раза в день, но владелец попросил меньше сообщений
// (27 декабря 2026), а «📊 Сводка» внизу экрана есть всегда. Ночью сервис спит (см. keepalive.js), так что
// ставить их туда бесполезно. SUMMARY_HOURS=off — только по /stats.
function parseHours(value) {
  const raw = String(value ?? '9,21').trim();
  if (!raw || raw === 'off') return [];
  return [...new Set(raw.split(',').map((s) => Number(s.trim())).filter((h) => Number.isInteger(h) && h >= 0 && h < 24))].sort(
    (a, b) => a - b
  );
}
const HOURS = parseHours(process.env.SUMMARY_HOURS);

const bishkekHour = (now = Date.now()) => new Date(now + 6 * HOUR_MS).getUTCHours();

// Короткое имя модели для строки в чате: «qwen3.8-27b», а не «qwen/qwen3.8-27b».
const shortModel = (model) => String(model).split('/').pop();

// Лесенка моделей одной строкой: что работает, что выбрано и до какого часа,
// что пропало совсем (см. modelLadder в extract.js).
function modelLines(models) {
  if (!models || !models.length) return [];
  const parts = models.map((m) => {
    const name = `${shortModel(m.model)}${m.reserve ? ' (резерв)' : ''}`;
    if (m.gone) return `${name} ✖ пропала`;
    if (m.until) return `${name} ⏳ до ${clock(m.until)}`;
    return `${name} ✅`;
  });
  return [`🪜 Модели: ${parts.join(' · ')}`];
}

// Резерв «в деле»: все модели, кроме последней, выбраны или пропали.
function reserveOnly(models) {
  if (!models || models.length < 2) return false;
  const regular = models.slice(0, -1);
  const reserve = models[models.length - 1];
  return regular.every((m) => m.gone || m.until) && !reserve.gone && !reserve.until;
}


// Почему посты из групп не вышли — в том порядке, в каком это интересно:
// сначала то, что фильтр поймал по делу, потом обычный шум.
const CUT_REASONS = [
  ['grp.no.mlm', 'сетевой маркетинг'],
  ['grp.no.drop', 'чужие документы'],
  ['grp.no.recruit', 'вербовка'],
  ['grp.no.appliances', 'серия про бытовую технику'],
  ['grp.no.abroad', 'заграница'],
  ['grp.no.seeker', 'ищут работу сами, пока норма выбрана'],
  ['grp.no.service', 'услуги: их подают сами мастера'],
  ['grp.blocked', 'номер в чёрном списке'],
  ['grp.dup', 'повторы'],
  ['grp.no.other', 'не объявление'],
  ['grp.nophone', 'без номера'],
];

// Реклама за последние сутки: сколько набрала и что с гарантией. Кампании,
// которые ещё не отчитались, показываем, даже если им больше суток. rows —
// только сами кампании, для короткой сводки.
async function adBlock(todayCount) {
  const tracker = social.adTracker;
  const lines = ['📣 Реклама'];
  const rows = [];
  let campaigns = [];
  try {
    campaigns = (await tracker.recent(2)).filter(
      (c) => !c.reported_at || tracker.ageOf(c) < tracker.REPORT_AFTER_MS + 2 * HOUR_MS
    );
  } catch (err) {
    console.error('[сводка] рекламу не прочитать:', err.message);
  }
  lines.push(`Сегодня выложено: ${num(todayCount)}`);

  for (const [i, campaign] of campaigns.slice(0, 6).entries()) {
    let totals;
    try {
      ({ totals } = await tracker.refresh(campaign));
    } catch {
      totals = tracker.totalsOf(await tracker.postsOf(campaign.id).catch(() => []));
    }
    const goal = Number(campaign.goal) || tracker.GOAL;
    const hours = Math.max(1, Math.round(tracker.ageOf(campaign) / HOUR_MS));
    const status =
      totals.views >= goal ? '✅' : campaign.reported_at ? `⚠️ недобор ${num(goal - totals.views)}` : `⏳ ${hours} ч`;
    const row = `«${tg.esc(clamp(campaign.title, 40))}» — 👁 ${num(totals.views)} ${viewsWord(totals.views)} ${status}`;
    rows.push(row);
    lines.push(`${i + 1}. ${row}`);
  }
  if (!campaigns.length && !todayCount) lines.push('За сутки рекламы не было.');

  try {
    const week = await tracker.summary(7);
    if (week.reported) lines.push(`За неделю гарантию ${num(tracker.GOAL)}+ набрали ${week.met} из ${week.reported}`);
  } catch {
    // нет — так нет: это строка для справки
  }
  return { lines, rows };
}

// Подписчики площадок и прирост за сутки: по ним видно, работает ли зов
// подписаться (см. social/follow.js). Снимок дня пишем в базу при первой
// сводке дня, прирост считаем от вчерашнего. Площадку, которая не ответила,
// просто не называем.
const FOLLOWERS = 'followers:';
const PLACES = [
  ['threads', 'Threads'],
  ['instagram', 'Instagram'],
  // В TELEGRAM_CHANNEL_ID может стоять и группа (у Шабашки так и есть) — пишем
  // площадку, а не «канал».
  ['channel', 'Telegram'],
  // WhatsApp-канал (см. whatsapp/channel.js): число — от самого WhatsApp, через
  // второй номер. Не подключён или не ответил — его просто нет в строке.
  ['whatsapp', 'WhatsApp'],
  // Подписчики бота (см. subscriptions.js) — люди, подписанные хоть на одну
  // профессию. Прирост — так же, от вчерашнего снимка: он учитывает и
  // отписавшихся, а «новые за сутки» — нет.
  ['bot', 'Бот'],
];

async function readJson(key) {
  try {
    return JSON.parse((await feedStats.getSetting(key)) || 'null');
  } catch {
    return null;
  }
}

// bot — числа подписки (subscriptions.stats), null — база не ответила.
async function followerCounts(bot) {
  const channelId = process.env.TELEGRAM_CHANNEL_ID;
  const [platforms, channel, wa] = await Promise.all([
    (async () => social.followers())().catch(() => ({})),
    channelId ? tg.call('getChatMemberCount', { chat_id: channelId }).catch(() => null) : null,
    (async () => whatsapp.followers())().catch(() => null),
  ]);
  return { threads: platforms.threads, instagram: platforms.instagram, channel, whatsapp: wa, bot: bot ? bot.chats : null };
}

async function followerLines(now, bot) {
  const current = await followerCounts(bot);
  const known = PLACES.filter(([key]) => Number.isFinite(current[key]));
  if (!known.length) return [];

  const todayKey = `${FOLLOWERS}${feedStats.today(now)}`;
  const [stored, yesterday] = await Promise.all([
    readJson(todayKey),
    readJson(`${FOLLOWERS}${feedStats.today(now - DAY_MS)}`),
  ]);
  // Снимок дня — первые числа каждой площадки. Не ответившую утром дописываем,
  // когда ответит: иначе завтра у неё не было бы прироста.
  const gaps = known.filter(([key]) => !Number.isFinite(stored && stored[key]));
  if (gaps.length) {
    const snapshot = { ...(stored || {}), ...Object.fromEntries(gaps.map(([key]) => [key, current[key]])) };
    await feedStats
      .setSetting(todayKey, JSON.stringify(snapshot))
      .catch((err) => console.error('[сводка] снимок подписчиков не записать:', err.message));
  }
  const delta = (key) => {
    const before = yesterday && yesterday[key];
    if (!Number.isFinite(before)) return '';
    const d = current[key] - before;
    return ` (${d < 0 ? '−' : '+'}${num(Math.abs(d))})`;
  };
  return [`👥 Подписчики: ${known.map(([key, label]) => `${label} ${num(current[key])}${delta(key)}`).join(' · ')}`];
}

// Подписка в боте: на какие профессии подписаны и сколько людей пришло в бота
// по ссылкам сегодня — из постов Threads (social/subLine.js) и с кнопок сайта
// (см. routes/subscribe.js). Сравнивать — с заходами из Threads в Метрике.
const TOP_CATEGORIES = 5;
const CLICKS = [
  ['threads', 'из Threads'],
  ['site', 'с сайта'],
  // Кнопка под вакансией в Telegram-группе (см. groupButton в subscriptions.js).
  ['telegram', 'из группы'],
  // Строка про бота в подборке WhatsApp-канала (см. whatsapp/digest.js).
  ['whatsapp', 'из WhatsApp'],
  // Старые ссылки без источника — например, из закэшированной страницы сайта.
  ['other', 'без метки'],
];

// Telegram-группа — шабашка.com/g/<откуда>, WhatsApp-группа — /chat/<откуда>, канал —
// /w/<откуда> (см. routes/go.js).
const GROUP_CLICKS = [
  ['threads', 'из Threads'],
  ['site', 'с сайта'],
  ['whatsapp', 'из WhatsApp'],
  ['other', 'без метки'],
];
const CHAT_CLICKS = [
  ['site', 'с сайта'],
  ['instagram', 'из Instagram'],
  ['threads', 'из Threads'],
  ['telegram', 'из Telegram'],
  ['other', 'без метки'],
];
const WA_CLICKS = [
  ['site', 'с сайта'],
  ['instagram', 'из Instagram'],
  ['threads', 'из Threads'],
  ['telegram', 'из группы'],
  ['other', 'без метки'],
];

function botLines(bot, n) {
  const lines = [];
  if (bot && bot.byCategory.length) {
    const top = bot.byCategory.slice(0, TOP_CATEGORIES).map((c) => `${tg.esc(c.category)} ${num(c.n)}`);
    if (bot.byCategory.length > TOP_CATEGORIES) top.push('…');
    lines.push(`🔔 В боте: ${top.join(' · ')}`);
  }
  const clicks = CLICKS.filter(([key]) => n(`sub.click.${key}`));
  if (clicks.length) {
    lines.push(`↪️ Перешли в бота сегодня: ${clicks.map(([key, label]) => `${label} ${num(n(`sub.click.${key}`))}`).join(' · ')}`);
  }
  // Из группы — по какой кнопке (прямые ссылки, см. groupLink.js).
  const fromGroup = Object.entries(GROUP_FROM).filter(([key]) => n(`sub.group.${key}`));
  if (fromGroup.length) {
    lines.push(`↪️ Из группы в бота: ${fromGroup.map(([key, label]) => `${label} ${num(n(`sub.group.${key}`))}`).join(' · ')}`);
  }
  for (const [counter, where, sources] of [
    ['join.click', 'группу', GROUP_CLICKS],
    ['wa.click', 'WhatsApp-канал', WA_CLICKS],
    ['chat.click', 'WhatsApp-группу', CHAT_CLICKS],
  ]) {
    const from = sources.filter(([key]) => n(`${counter}.${key}`));
    if (from.length) {
      lines.push(`↪️ Перешли в ${where} сегодня: ${from.map(([key, label]) => `${label} ${num(n(`${counter}.${key}`))}`).join(' · ')}`);
    }
  }
  // Ответы в группе на «шабашка барбы?» и «есть работа?» (см. groupSeekers.js).
  // «👆 в ответе выше» — тем, кто спросил сразу после полного списка.
  if (n('group.seeker') || n('group.seeker.pointer')) {
    const pointer = n('group.seeker.pointer') ? ` (ещё ${num(n('group.seeker.pointer'))} — ссылкой на ответ выше)` : '';
    lines.push(`🙋 Ответил в группе тем, кто ищет работу: ${num(n('group.seeker'))}${pointer}`);
  }
  // Модератор группы (см. groupGuard.js): что убрал за день.
  lines.push(...groupGuard.summaryLines(n));
  return [...lines, ...funnelLines(n)];
}

// Истории (см. stories.js): сколько вышло и где не приняли.
const STORY_PLACES = [
  ['ig', 'Instagram'],
  ['wa', 'WhatsApp-канал'],
  ['wag', 'WhatsApp-группа'],
  ['th', 'из Threads'],
];
function storyLines(n) {
  const list = (suffix) =>
    STORY_PLACES.filter(([key]) => n(`story.${key}${suffix}`)).map(([key, label]) => `${label} ${num(n(`story.${key}${suffix}`))}`);
  const failed = list('.no');
  const parts = [
    ...list(''),
    ...(n('story.skip') ? [`мало данных ${num(n('story.skip'))}`] : []),
    ...(failed.length ? [`не вышло: ${failed.join(', ')}`] : []),
  ];
  return parts.length ? [`📱 Истории: ${parts.join(' · ')}`] : [];
}

// Воронка подписки и отклики (аудит 12 ноября 2026, см. docs/research): сколько
// людей дошли от ссылки до подписки (счётчики sub.* в subscriptions.js) и сколько
// написали или позвонили работодателю (contact.* в routes/contact.js) — и откуда.
// Раньше отклик не считал никто, и любое решение принималось вслепую.
const CONTACT_FROM = [
  [['threads'], 'из Threads'],
  [['telegram'], 'из группы'],
  // Ссылки из автоответов в директе (см. dm/igTexts.js).
  [['instagram'], 'из Instagram'],
  // bot — пришли на сайт по ссылке подборки, digest — нажали «💬 Написать» в ней.
  [['bot', 'digest'], 'из бота'],
  [['whatsapp'], 'из WhatsApp'],
  [['direct'], 'прямые'],
];

const contacts = (n, how, froms = CONTACT_FROM.flatMap(([keys]) => keys)) =>
  froms.reduce((sum, from) => sum + n(`contact.${how}.${from}`), 0);

function funnelLines(n) {
  const lines = [];
  if (['sub.start', 'sub.new', 'sub.off', 'sub.blocked', 'sub.digest'].some((key) => n(key))) {
    lines.push(
      `🔔 Бот сегодня: пришли по ссылке ${num(n('sub.start'))} → подписались ${num(n('sub.new'))} · отписались ${num(
        n('sub.off')
      )} · заблокировали ${num(n('sub.blocked'))} · подборок ${num(n('sub.digest'))}`
    );
  }
  const by = (how, froms) => contacts(n, how, froms);
  const wa = contacts(n, 'wa');
  const tel = contacts(n, 'tel');
  if (wa || tel) {
    const from = CONTACT_FROM.map(([froms, label]) => [label, by('wa', froms) + by('tel', froms)])
      .filter(([, v]) => v)
      .map(([label, v]) => `${label} ${num(v)}`);
    lines.push(`📞 Написали работодателю: WhatsApp ${num(wa)} · звонок ${num(tel)} — ${from.join(' · ')}`);
  }
  // Почасовой проход (см. staleListings.js): видно, что фильтры работают.
  if (n('tidy.repeats') || n('tidy.spam')) {
    lines.push(
      `🧹 Убрано сегодня: копий ${num(n('tidy.repeats'))} · снято фильтром мошенников ${num(n('tidy.spam'))}`
    );
  }
  return lines;
}

// Технические строки — только в /stats: в сводке по расписанию они шум, а
// когда бот замолчал, именно по ним видно почему.
function techLines() {
  const byType = social.queuedByType();
  const waitingLine = byType.length
    ? byType.map((q) => `${social.collectionTitle(q.listingType).toLowerCase()} ${q.count}`).join(', ')
    : 'пусто';
  return [
    ...(queue.stalled() ? [`⚠️ Зависших разборов: ${queue.stalled()} — запрос ушёл и не вернулся`] : []),
    ...(queue.size() ? [`📥 Ждут разбора: ${queue.size()}`] : []),
    `🎬 Роликов в работе: ${social.pending()}`,
    `⏳ Ждут ролика: ${waitingLine} (до ${social.BATCH_SIZE} в ролике, выпуск раз в ${social.RELEASE_INTERVAL_MIN} мин)`,
    `🧵 Ждут очереди в Threads: ${social.threadsQueued()}`,
    // Свой потолок — только объявлениям; платное, продукты и рубрики идут до
    // потолка площадки (см. adLimit в quota.js). Иначе «3 из 8» читалось как
    // «реклама упрётся в восемь».
    `📸 Публикаций в Instagram за сутки: ${social.quota.used()} — объявлениям до ${
      social.quota.used() >= social.quota.dailyLimit()
        ? `${social.quota.hardLimit()} (ролики закончились, идут картинки)`
        : social.quota.dailyLimit()
    }; рекламе, продуктам и рубрикам — до ${social.quota.adLimit()}`,
  ];
}

// Что сломалось за день — для короткой сводки. Обычный отсев сюда не входит:
// это работа фильтра, а не сбой.
function problems({ n, models, productProblems }) {
  const count = (label, key) => (n(key) ? [`${label} — ${num(n(key))}`] : []);
  const last = n('grp.fail') ? feedStats.lastFailure() : null;
  const stories = STORY_PLACES.filter(([key]) => n(`story.${key}.no`)).map(([key, label]) => `${label} ${num(n(`story.${key}.no`))}`);
  return [
    ...count('из групп', 'grp.fail').map((line) => (last ? `${line}: ${tg.esc(clamp(failText(last), 100))}` : line)),
    ...count('не дождались нормы разбора', 'grp.lost'),
    ...(queue.stalled() ? [`зависших разборов — ${queue.stalled()}`] : []),
    ...count('Threads', 'th.fail'),
    ...count('Instagram', 'ig.fail'),
    ...count('WhatsApp-канал', 'wa.fail'),
    ...count('рубрики', 'rub.fail'),
    ...(stories.length ? [`истории: ${stories.join(', ')}`] : []),
    ...count('поднятия рекламы', 'raise.fail'),
    ...count('реклама в группах', 'adgrp.fail'),
    ...productProblems,
    ...(models || []).filter((m) => m.gone).map((m) => `модель ${shortModel(m.model)} пропала`),
    ...(reserveOnly(models) ? ['обычные модели разбора выбраны — посты из групп ждут'] : []),
  ];
}

// Короткая сводка. Чего сегодня не было, того нет и в тексте.
function shortText({ title, n, published, delta, adRows, products: out, followers, broken, waiting }) {
  const parts = (list) => list.filter(([, v]) => v).map(([label, v]) => `${label} ${num(v)}`).join(' · ');
  const kinds = parts([
    ['вакансий', n('grp.ok.vacancy')],
    ['подработок', n('grp.ok.order')],
    ['объявлений', n('grp.ok.board')],
  ]);
  const posts = parts([
    ['Threads', n('th.ok')],
    ['Instagram', n('ig.reel') + n('ig.image')],
    ['WhatsApp', n('wa.ok')],
    ['истории', STORY_PLACES.reduce((sum, [key]) => sum + n(`story.${key}`), 0)],
  ]);
  const wrote = contacts(n, 'wa') + contacts(n, 'tel');
  return [
    title,
    ...(waiting ? [`🛠 Ждут вашего решения: ${servicesText(waiting)}`] : []),
    `✅ Вышло ${num(published)}${delta === null ? '' : ` (+${num(delta)})`}${kinds ? `: ${kinds}` : ''}`,
    ...(wrote ? [`📞 Написали работодателю: ${num(wrote)}`] : []),
    ...followers,
    ...adRows.map((row) => `📣 ${row}`),
    ...(out.length ? [`🛍 Продукты: ${out.join(' · ')}`] : []),
    ...(posts ? [`📲 Посты: ${posts}`] : []),
    '',
    ...(broken.length ? ['⚠️ Не вышло', ...broken.map((line) => `• ${line}`)] : ['👌 Сбоев нет']),
  ].join('\n');
}

// Кнопки под короткой сводкой; разделы меню — в bot.js (sectionView). waiting — сколько услуг мастеров ждут
// владельца, их карточки пришлёт serviceReview.js.
const servicesText = (count) => `${num(count)} ${plural(count, ['услуга', 'услуги', 'услуг'])}`;
const buttons = (waiting = 0) => ({
  reply_markup: {
    inline_keyboard: [
      ...(waiting ? [[{ text: `🛠 Решить: ${servicesText(waiting)}`, callback_data: 'sr:show:0:0' }]] : []),
      [{ text: '📋 Подробно', callback_data: 'm:statsfull' }],
    ],
  },
});
const countWaiting = async (waiting) => {
  try {
    return waiting ? await waiting() : 0;
  } catch (err) {
    console.error('[сводка] сколько услуг ждут решения:', err.message);
    return 0;
  }
};

// Сводка целиком. previous — сколько вышло из групп к прошлой сводке: по нему
// строка «+12 с прошлой сводки». extra — строки, которые знает только бот
// (отложенные объявления). waiting() — сколько услуг ждут решения владельца.
async function build({ now = Date.now(), previous = null, tech = false, title = null, extra = [], waiting: ask = null } = {}) {
  const waiting = await countWaiting(ask);
  const [c, bot] = await Promise.all([
    feedStats.day(feedStats.today(now)).catch((err) => {
      console.error('[сводка] счётчики не прочитать:', err.message);
      return {};
    }),
    subscriptions.stats().catch((err) => {
      console.error('[сводка] подписку в боте не прочитать:', err.message);
      return null;
    }),
  ]);
  const n = (key) => c[key] || 0;
  const grpOk = n('grp.ok.vacancy') + n('grp.ok.order') + n('grp.ok.board');
  const published = grpOk + n('adm.ok') + n('ad.ok');

  const heading = title || `📊 Сводка за сегодня, ${clock(now)}`;
  const lines = [heading, `Сегодня опубликовано: ${num(published)}`, ''];

  lines.push('📥 Из групп');
  const delta = previous !== null && grpOk >= previous ? grpOk - previous : null;
  lines.push(
    `Вышло: ${num(grpOk)}${delta === null ? '' : ` (+${num(delta)} с прошлой сводки)`}${
      grpOk ? ` — 💼 ${num(n('grp.ok.vacancy'))} · 🧰 ${num(n('grp.ok.order'))} · 📌 ${num(n('grp.ok.board'))}` : ''
    }`
  );
  // Сколько дают группы, которых нет в SOURCE_CHANNEL (см. isExtra в sourceWatcher.js).
  if (n('grp.extra')) lines.push(`➕ Из дополнительных групп — в разбор: ${num(n('grp.extra'))}`);
  // Сколько из вышедшего сегодня — для студентов (из групп, руками и рекламой).
  if (n('students')) lines.push(`🎓 Для студентов: ${num(n('students'))}`);
  const cut = CUT_REASONS.map(([key, label]) => [label, n(key)]).filter(([, v]) => v);
  const cutTotal = cut.reduce((sum, [, v]) => sum + v, 0);
  if (cutTotal) lines.push(`Отсеял: ${num(cutTotal)} — ${cut.map(([label, v]) => `${label} ${num(v)}`).join(' · ')}`);
  if (n('grp.stale')) lines.push(`Устарели, пока ждали разбора: ${num(n('grp.stale'))}`);
  // Аудит 10.12, п.5: бот обещал, что ждущие нормы «выйдут сами», — сколько не дождались.
  if (n('grp.lost')) lines.push(`⏳ Не дождались нормы разбора (старше 18 ч): ${num(n('grp.lost'))}`);
  if (n('grp.reused')) lines.push(`♻️ Повторы по прежнему разбору, без модели: ${num(n('grp.reused'))}`);
  if (n('grp.fail')) {
    const last = feedStats.lastFailure();
    lines.push(
      `⚠️ Не вышло: ${num(n('grp.fail'))}${last ? ` — последняя ошибка: ${tg.esc(clamp(failText(last), 150))}` : ''}`
    );
  }
  if (n('adm.ok')) lines.push('', `✍️ Прислано вручную: ${num(n('adm.ok'))}`);
  // Вакансии, поданные на сайте, — в группу и соцсети (см. siteShare.js).
  if (n('site.shared') || n('site.held') || n('site.review')) {
    const held = n('site.held') ? ` · придержал фильтр: ${num(n('site.held'))}` : '';
    const kept = n('site.review') ? ` · только на сайте: ${num(n('site.review'))} (☰ Меню → ⋯ Ещё → 💼 Вакансии с сайта)` : '';
    lines.push('', `🌐 Вакансий с сайта разослано: ${num(n('site.shared'))}${held}${kept}`);
  }

  const ads = await adBlock(n('ad.ok'));
  lines.push('', ...ads.lines);
  // Поднятия рекламы по расписанию (см. adRaises.js).
  if (n('raise.ok') || n('raise.fail')) {
    lines.push(
      `🔁 Поднятий рекламы: ${num(n('raise.ok'))}${n('raise.fail') ? ` · не вышло ${num(n('raise.fail'))}` : ''}`
    );
  }
  // Реклама в группах Telegram (см. adGroups.js): постов, а не реклам — одна
  // реклама уходит в несколько групп.
  if (n('adgrp.ok') || n('adgrp.fail')) {
    lines.push(
      `👥 В группах Telegram: ${num(n('adgrp.ok'))} ${plural(n('adgrp.ok'), ['пост', 'поста', 'постов'])}${
        n('adgrp.fail') ? ` · не ушло ${num(n('adgrp.fail'))}` : ''
      }`
    );
  }

  // «Мои продукты» (см. products.js): вышли ли сегодня, куда и сколько набрали.
  const mine = await products.summary(now).catch((err) => {
    console.error('[сводка] продукты не прочитать:', err.message);
    return { lines: [], out: [], problems: [] };
  });
  if (mine.lines.length) lines.push('', ...mine.lines);
  const followers = await followerLines(now, bot);

  lines.push(
    '',
    '📲 Площадки',
    `🧵 Threads: ${num(n('th.ok'))}${n('th.fail') ? ` · не вышло ${num(n('th.fail'))}` : ''}`,
    // «отложено из-за нормы» — попытки ролика, которому не хватило места в суточной норме (см.
    // igCounter в bot.js): это очередь, а не поломка, поэтому отдельно.
    // «пробных» — ролики Trial Reels (см. social/trial.js), из числа роликов.
    `📸 Instagram: роликов ${num(n('ig.reel'))}${n('ig.trial') ? ` (пробных ${num(n('ig.trial'))})` : ''}, картинкой ${num(
      n('ig.image')
    )}${
      n('ig.wait') ? ` · отложено из-за нормы ${num(n('ig.wait'))}` : ''
    }${n('ig.fail') ? ` · не вышло ${num(n('ig.fail'))}` : ''}`,
    // Рубрики по расписанию (см. rubrics.js).
    ...(n('rub.ok') || n('rub.skip') || n('rub.fail')
      ? [
          `📅 Рубрик: ${num(n('rub.ok'))}${n('rub.skip') ? ` · мало данных ${num(n('rub.skip'))}` : ''}${
            n('rub.fail') ? ` · не вышло ${num(n('rub.fail'))}` : ''
          }`,
        ]
      : []),
    ...storyLines(n),
    // Подборки в WhatsApp-канал (см. whatsapp/digest.js).
    ...(n('wa.ok') || n('wa.skip') || n('wa.fail')
      ? [
          `💬 WhatsApp: ${num(n('wa.ok'))}${n('wa.skip') ? ` · мало данных ${num(n('wa.skip'))}` : ''}${
            n('wa.fail') ? ` · не вышло ${num(n('wa.fail'))}` : ''
          }`,
        ]
      : []),
    // Группа для общения в WhatsApp (см. whatsapp/group.js).
    ...(await whatsapp.groupLines(n)),
    ...followers,
    ...botLines(bot, n)
  );

  // Разборы считаются в памяти процесса — после перезапуска Render с нуля.
  const groq = extract.usage();
  const k = (v) => `${Math.round(v / 1000)}к`;
  lines.push(
    '',
    `🧠 Разборов с перезапуска: ${num(groq.calls)}, токенов ≈${k(groq.tokens)}${groq.keys > 1 ? ` (${groq.keys} ключа)` : ''}`,
    ...modelLines(groq.models),
    ...(reserveOnly(groq.models) ? ['🅰️ Обычные модели выбраны — посты из групп жду, последнюю берегу под рекламу'] : []),
    ...extra
  );
  if (tech) lines.push(...techLines());

  const short = shortText({
    title: heading,
    n,
    published,
    delta,
    adRows: ads.rows,
    products: mine.out,
    followers,
    broken: problems({ n, models: groq.models, productProblems: mine.problems }),
    waiting,
  });
  return { text: lines.join('\n'), short, extra: buttons(waiting), grpOk };
}

// Отправить сводку, если пришёл её час и в этот час её ещё не было. Отметку
// держим в базе: после перезапуска в тот же час вторая сводка не нужна.
let sentKey = null;
const SETTING = 'summary:last';

// after — что прислать следом за сводкой (бот шлёт «Кому написать»). Его сбой
// сводку не отменяет: она уже ушла, и второй раз её слать незачем.
async function tick(send, { now = Date.now(), extra = () => [], after = null, waiting = null } = {}) {
  const hour = bishkekHour(now);
  if (!HOURS.includes(hour)) return false;
  const day = feedStats.today(now);
  const key = `${day}:${hour}`;
  if (sentKey === key) return false;

  let stored = null;
  try {
    stored = JSON.parse((await feedStats.getSetting(SETTING)) || 'null');
  } catch {
    stored = null;
  }
  if (stored && stored.key === key) {
    sentKey = key;
    return false;
  }
  // Отметку в памяти ставим до отправки: сводка собирается секунды (просмотры
  // рекламы спрашиваем у Threads), и следующий обход не должен прислать
  // вторую. Не ушла — снимаем: попробуем на следующем обходе.
  sentKey = key;
  try {
    const last = hour === HOURS[HOURS.length - 1];
    const { short, extra: keys, grpOk } = await build({
      now,
      previous: stored && stored.day === day ? stored.grpOk : null,
      title: last ? `📊 Итог дня, ${clock(now)}` : null,
      extra: extra(),
      waiting,
    });
    await send(short, keys);
    await feedStats.setSetting(SETTING, JSON.stringify({ key, day, grpOk })).catch((err) =>
      console.error('[сводка] отметку не записать:', err.message)
    );
  } catch (err) {
    sentKey = null;
    throw err;
  }
  if (after) await after().catch((err) => console.error('[сводка] следом не ушло:', err.message));
  return true;
}

let timer = null;

// send(text, extra) — куда слать, решает бот. Обход раз в пять минут: сводка
// опаздывает на минуты, зато таймер не надо пересчитывать после сна сервиса.
function start(send, opts = {}) {
  if (timer || !HOURS.length) return;
  timer = setInterval(() => tick(send, opts).catch((err) => console.error('[сводка]', err)), 5 * 60 * 1000);
  timer.unref();
  console.log(`[сводка] в ${HOURS.map((h) => `${h}:00`).join(', ')} по Бишкеку`);
}

module.exports = { build, tick, start, parseHours, modelLines, reserveOnly, clock, num, viewsWord, HOURS };
