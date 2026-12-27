// Сводка вместо потока «кто что опубликовал» (см. src/telegram/summary.js):
// числа из счётчиков, реклама с просмотрами, и по расписанию — ровно одна в
// назначенный час, даже если сервис перезапустился.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, statsStub, at, chat } = require('./helpers/stub');

process.env.SUMMARY_HOURS = '9,13,21';
process.env.TELEGRAM_CHANNEL_ID = '@shabashka';

const tg = chat();
tg.api.call = async (method) => (method === 'getChatMemberCount' ? 410 : { ok: true });
const stats = statsStub();
const HOUR = 3600 * 1000;
const settings = new Map();
stats.feedStats.getSetting = async (key) => settings.get(key) || null;
stats.feedStats.setSetting = async (key, value) => settings.set(key, value);
// День по Бишкеку, как в feedStats: снимок подписчиков — за сегодня, прирост — от вчера.
stats.feedStats.today = (now = Date.now()) => new Date(now + 6 * HOUR).toISOString().slice(0, 10);

let groqModels = null;
const campaign = { id: 3, title: 'Кофейня ищет бариста', goal: 1000, created_at: new Date(Date.now() - 5 * HOUR) };

const requireSrc = install({
  [at('telegram/api.js')]: tg.api,
  [at('telegram/extract.js')]: {
    KEY_COUNT: 1,
    usage: () => ({
      tokens: 412000,
      calls: 96,
      keys: 2,
      models: groqModels || [
        { model: 'qwen/qwen3.8-27b', until: Date.now() + HOUR },
        { model: 'openai/gpt-oss-120b', reserve: true },
      ],
    }),
  },
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('social/index.js')]: {
    BATCH_SIZE: 3,
    RELEASE_INTERVAL_MIN: 150,
    pending: () => 0,
    queuedByType: () => [],
    threadsQueued: () => 2,
    followers: async () => ({ threads: 1240, instagram: 830 }),
    collectionTitle: () => 'Заказы дня',
    quota: { used: () => 3, dailyLimit: () => 8, hardLimit: () => 10, adLimit: () => 100 },
    adTracker: {
      GOAL: 1000,
      REPORT_AFTER_MS: 24 * HOUR,
      recent: async () => [campaign],
      refresh: async () => ({ totals: { views: 640 } }),
      totalsOf: () => ({ views: 0 }),
      postsOf: async () => [],
      summary: async () => ({ reported: 6, met: 5 }),
      ageOf: (c) => Date.now() - new Date(c.created_at).getTime(),
    },
  },
  [at('telegram/products.js')]: {
    summary: async () => ({
      lines: ['🛍 Мои продукты', '• Scroll Book — Threads 11:20 👁 340 · Instagram 11:21 ✅'],
      out: productOut,
      problems: productProblems,
    }),
  },
  // Подписка в боте ходит в базу — сводке хватает её чисел.
  [at('telegram/subscriptions.js')]: { stats: async () => botStats() },
  // WhatsApp-канал: по умолчанию не подключён — в строке подписчиков его нет.
  [at('whatsapp/index.js')]: { followers: async () => waFollowers, groupLines: async () => waGroup },
});
let productOut = ['Scroll Book 👁 340'];
let productProblems = [];
let waFollowers = null;
let waGroup = [];

let botStats = () => ({
  chats: 45,
  byCategory: [
    { category: 'Общепит', n: 12 },
    { category: 'Продажи', n: 8 },
    { category: 'Задачи биржи', n: 3 },
    { category: 'Охрана', n: 2 },
    { category: 'Офис', n: 1 },
    { category: 'Уборка', n: 1 },
  ],
});

const summary = requireSrc('telegram/summary.js');

Object.assign(stats.counters, {
  'grp.ok.vacancy': 12,
  'grp.ok.order': 9,
  'grp.ok.board': 10,
  'grp.no.mlm': 14,
  'grp.no.drop': 2,
  'grp.dup': 8,
  'grp.no.other': 30,
  'ad.ok': 1,
  'th.ok': 30,
  'th.fail': 1,
  'ig.reel': 6,
  'ig.image': 2,
});

test('сводка: из групп отдельно, реклама отдельно, причины отсева названы', async () => {
  const { text, grpOk } = await summary.build({ previous: 19 });
  assert.equal(grpOk, 31);
  assert.match(text, /Сегодня опубликовано: 32/);
  assert.match(text, /Вышло: 31 \(\+12 с прошлой сводки\) — 💼 12 · 🧰 9 · 📌 10/);
  assert.match(text, /Отсеял: 54 — сетевой маркетинг 14 · чужие документы 2 · повторы 8 · не объявление 30/);
  assert.match(text, /📣 Реклама\nСегодня выложено: 1\n1\. «Кофейня ищет бариста» — 👁 640 просмотров ⏳ 5 ч/);
  // Между разрядами — неразрывный пробел (см. num): \s его ловит.
  assert.match(text, /гарантию 1\s000\+ набрали 5 из 6/);
  assert.match(text, /Threads: 30 · не вышло 1/);
  assert.match(text, /роликов 6, картинкой 2/);
  assert.match(text, /qwen3\.8-27b ⏳ до/);
  assert.match(text, /берегу под рекламу/, 'резерв в деле — сказано');
  assert.match(
    text,
    /\n\n🛍 Мои продукты\n• Scroll Book — Threads 11:20 👁 340 · Instagram 11:21 ✅\n/,
    'продукты — отдельным блоком: вышли ли и сколько набрали'
  );
  assert.doesNotMatch(text, /Роликов в работе/, 'технические строки — только в /stats');
});

test('в /stats к сводке добавляются очереди и квота', async () => {
  const { text } = await summary.build({ tech: true });
  assert.match(text, /Ждут очереди в Threads: 2/);
  assert.match(
    text,
    /Публикаций в Instagram за сутки: 3 — объявлениям до 8; рекламе, продуктам и рубрикам — до 100/,
    'потолок 10 — только для объявлений, и это видно'
  );
});

// 13:10 по Бишкеку = 07:10 UTC.
const at1310 = Date.UTC(2026, 9, 3, 7, 10);

test('по расписанию — одна сводка в час, и перезапуск второй не шлёт', async () => {
  const sent = [];
  const send = async (text, extra) => sent.push(text) && buttons.push(extra);
  const buttons = [];

  assert.equal(await summary.tick(send, { now: Date.UTC(2026, 9, 3, 6, 10) }), false, '12:10 — не час сводки');
  assert.equal(await summary.tick(send, { now: at1310 }), true);
  assert.equal(await summary.tick(send, { now: at1310 + 5 * 60 * 1000 }), false, 'второй раз в тот же час — нет');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Сводка за сегодня, 13:10/);
  assert.deepEqual(buttons[0].reply_markup.inline_keyboard[0][0], { text: '📋 Подробно', callback_data: 'm:statsfull' });
  assert.match(settings.get('summary:last'), /"key":"2026-10-03:13"/, 'отметка в базе — переживёт перезапуск');
});

test('последняя сводка дня называется итогом', async () => {
  const sent = [];
  await summary.tick(async (text) => sent.push(text), { now: Date.UTC(2026, 9, 3, 15, 2) });
  assert.match(sent[0], /^📊 Итог дня, 21:02/);
  assert.match(sent[0], /Вышло 32 \(\+0\)/, 'разница — с той, что была в 13:00');
});

test('услуги ждут решения — строка и кнопка в сводке, а не отдельные карточки', async () => {
  const sent = [];
  const ask = (waiting, day) =>
    summary.tick(async (text, extra) => sent.push({ text, rows: extra.reply_markup.inline_keyboard }), { now: Date.UTC(2026, 9, day, 7, 10), waiting });
  await ask(async () => 3, 11);
  assert.match(sent[0].text, /\n🛠 Ждут вашего решения: 3 услуги\n/);
  assert.deepEqual(sent[0].rows[0], [{ text: '🛠 Решить: 3 услуги', callback_data: 'sr:show:0:0' }]);
  assert.equal(sent[0].rows[1][0].callback_data, 'm:statsfull');

  await ask(async () => 0, 12);
  await ask(async () => { throw new Error('база молчит'); }, 13);
  for (const { text, rows } of sent.slice(1)) {
    assert.doesNotMatch(text, /Ждут вашего решения/);
    assert.equal(rows.length, 1);
  }
  assert.equal(sent.length, 3, 'сбой счёта сводку не отменяет');
});

test('подписчики площадок — с приростом от вчерашнего снимка', async () => {
  settings.set('followers:2026-10-02', JSON.stringify({ threads: 1228, instagram: 831, channel: 405, bot: 42 }));
  const { text } = await summary.build({ now: at1310 });
  assert.match(text, /👥 Подписчики: Threads 1\s240 \(\+12\) · Instagram 830 \(−1\) · Telegram 410 \(\+5\) · Бот 45 \(\+3\)\n/);
  assert.deepEqual(JSON.parse(settings.get('followers:2026-10-03')), { threads: 1240, instagram: 830, channel: 410, bot: 45 });

  // Площадка не ответила — её просто нет в строке, сводка не падает.
  settings.delete('followers:2026-10-03');
  tg.api.call = async () => {
    throw new Error('чат недоступен');
  };
  const { text: partial } = await summary.build({ now: at1310 });
  assert.match(partial, /👥 Подписчики: Threads 1\s240 \(\+12\) · Instagram 830 \(−1\) · Бот 45 \(\+3\)\n/);

  // Telegram ответил позже — его число дописывается в сегодняшний снимок, иначе
  // завтра у него не было бы прироста. Утренние числа остальных не трогаем.
  tg.api.call = async (method) => (method === 'getChatMemberCount' ? 412 : { ok: true });
  await summary.build({ now: at1310 + 4 * 3600 * 1000 });
  assert.deepEqual(JSON.parse(settings.get('followers:2026-10-03')), { threads: 1240, instagram: 830, channel: 412, bot: 45 });
});

// Подписка в боте (см. telegram/subscriptions.js): на что подписаны и сколько
// людей пришло по ссылкам — из постов Threads (social/subLine.js) и с сайта.
test('бот: профессии подписчиков и переходы за сегодня', async () => {
  Object.assign(stats.counters, { 'sub.click.threads': 7, 'sub.click.site': 3 });
  try {
    const { text } = await summary.build();
    assert.match(text, /\n🔔 В боте: Общепит 12 · Продажи 8 · Задачи биржи 3 · Охрана 2 · Офис 1 · …\n/);
    assert.match(text, /\n↪️ Перешли в бота сегодня: из Threads 7 · с сайта 3\n/);

    stats.counters['sub.click.other'] = 1;
    assert.match((await summary.build()).text, /из Threads 7 · с сайта 3 · без метки 1\n/);

    // Строка про бота в подборке WhatsApp-канала (см. tailFor в whatsapp/digest.js).
    stats.counters['sub.click.whatsapp'] = 5;
    assert.match((await summary.build()).text, /с сайта 3 · из WhatsApp 5 · без метки 1\n/);
    delete stats.counters['sub.click.whatsapp'];

    // Кнопка под вакансией в Telegram-группе (см. groupButton в subscriptions.js).
    stats.counters['sub.click.telegram'] = 4;
    assert.match((await summary.build()).text, /из Threads 7 · с сайта 3 · из группы 4 · без метки 1\n/);

    // Прямые ссылки из группы (см. groupLink.js): по какой кнопке пришли.
    assert.doesNotMatch((await summary.build()).text, /Из группы в бота/);
    Object.assign(stats.counters, { 'sub.group.p': 2, 'sub.group.d': 1 });
    assert.match((await summary.build()).text, /\n↪️ Из группы в бота: под постом 2 · пост дня 1\n/);

    // Ответы ищущим работу в группе (см. telegram/groupSeekers.js).
    assert.doesNotMatch((await summary.build()).text, /Ответил в группе/);
    stats.counters['group.seeker'] = 3;
    assert.match((await summary.build()).text, /\n🙋 Ответил в группе тем, кто ищет работу: 3\n/);
    stats.counters['group.seeker.pointer'] = 2;
    assert.match(
      (await summary.build()).text,
      /\n🙋 Ответил в группе тем, кто ищет работу: 3 \(ещё 2 — ссылкой на ответ выше\)\n/
    );

    // Модератор группы (см. telegram/groupGuard.js): что убрал за день.
    assert.doesNotMatch((await summary.build()).text, /🛡 Группа/);
    Object.assign(stats.counters, { 'guard.drugs': 2, 'guard.ban': 2, 'guard.service': 30 });
    assert.match(
      (await summary.build()).text,
      /\n🛡 Группа: удалил 2 \(наркотики 2\) · заблокировал 2 · служебных 30\n/
    );
  } finally {
    for (const key of ['sub.click.threads', 'sub.click.site', 'sub.click.telegram', 'sub.click.other', 'sub.group.p', 'sub.group.d', 'group.seeker', 'group.seeker.pointer', 'guard.drugs', 'guard.ban', 'guard.service']) {
      delete stats.counters[key];
    }
  }

  // Ни подписчиков, ни переходов — строк нет; база не ответила — сводка не падает.
  const before = botStats;
  try {
    botStats = () => ({ chats: 0, byCategory: [] });
    assert.doesNotMatch((await summary.build()).text, /В боте|Перешли в бота/);
    botStats = () => {
      throw new Error('база недоступна');
    };
    assert.doesNotMatch((await summary.build()).text, /В боте|Бот \d/);
  } finally {
    botStats = before;
  }
});

test('рубрики — сколько вышло и почему нет', async () => {
  Object.assign(stats.counters, { 'rub.ok': 2, 'rub.skip': 1 });
  const { text } = await summary.build();
  assert.match(text, /📅 Рубрик: 2 · мало данных 1\n/);
  delete stats.counters['rub.ok'];
  delete stats.counters['rub.skip'];
  assert.doesNotMatch((await summary.build()).text, /Рубрик/, 'не было — строки нет');
});

// Подборки в WhatsApp-канал (см. src/whatsapp/digest.js).
test('WhatsApp-канал — сколько подборок вышло и почему нет', async () => {
  Object.assign(stats.counters, { 'wa.ok': 4, 'wa.skip': 1, 'wa.fail': 1 });
  const { text } = await summary.build();
  assert.match(text, /💬 WhatsApp: 4 · мало данных 1 · не вышло 1\n/);
  for (const key of ['wa.ok', 'wa.skip', 'wa.fail']) delete stats.counters[key];
  assert.doesNotMatch((await summary.build()).text, /WhatsApp:/, 'канал выключен — строки нет');

  // Группа для общения (см. src/whatsapp/group.js).
  assert.doesNotMatch((await summary.build()).text, /WhatsApp-группа/);
  waGroup = ['💬 WhatsApp-группа: 34 участника · удалил 3'];
  assert.match((await summary.build()).text, /\n💬 WhatsApp-группа: 34 участника · удалил 3\n/);
  waGroup = [];
});

test('часы сводки: off выключает, мусор отбрасывается', () => {
  assert.deepEqual(summary.parseHours('off'), []);
  assert.deepEqual(summary.parseHours('21, 9,x,25,9'), [9, 21]);
  // Владелец попросил меньше сообщений (27 декабря 2026): утром и вечером, в остальное время — кнопка «📊 Сводка».
  assert.deepEqual(summary.parseHours(undefined), [9, 21]);
});

test('следом за сводкой — «Кому написать»; его сбой сводку не ломает', async () => {
  const sent = [];
  // 13:05 по Бишкеку, на другой день: этот час в тот уже занят.
  await summary.tick(async (text) => sent.push(text), {
    now: Date.UTC(2026, 9, 5, 7, 5),
    after: async () => sent.push('кому написать'),
  });
  assert.equal(sent.length, 2);
  assert.match(sent[0], /Сводка за сегодня, 13:05/);
  assert.equal(sent[1], 'кому написать', 'после сводки, а не до');

  const quiet = [];
  const ok = await summary.tick(async (text) => quiet.push(text), {
    now: Date.UTC(2026, 9, 6, 3, 5),
    after: async () => {
      throw new Error('нет сети');
    },
  });
  assert.equal(ok, true, 'сводка ушла — значит, отправлена');
  assert.equal(quiet.length, 1);
});

// Аудит 12 ноября 2026 (docs/research/2026-11-audit.md): видно, сколько людей
// дошли от ссылки до подписки и сколько написали работодателю — с какой площадки.
test('воронка подписки и отклики за сегодня', async () => {
  const keys = {
    'sub.start': 12,
    'sub.new': 7,
    'sub.off': 1,
    'sub.blocked': 2,
    'sub.digest': 34,
    'contact.wa.threads': 6,
    'contact.tel.threads': 3,
    'contact.wa.digest': 4,
    'contact.wa.bot': 1,
    'contact.tel.direct': 6,
  };
  Object.assign(stats.counters, keys);
  try {
    const { text } = await summary.build();
    assert.match(text, /\n🔔 Бот сегодня: пришли по ссылке 12 → подписались 7 · отписались 1 · заблокировали 2 · подборок 34\n/);
    assert.match(text, /\n📞 Написали работодателю: WhatsApp 11 · звонок 9 — из Threads 9 · из бота 5 · прямые 6\n/);
  } finally {
    for (const key of Object.keys(keys)) delete stats.counters[key];
  }
  const { text } = await summary.build();
  assert.doesNotMatch(text, /Бот сегодня|Написали работодателю/);
});

// Вакансии, поданные на сайте, бот раздаёт в группу и соцсети (см. siteShare.js).
test('сколько вакансий с сайта разослано', async () => {
  stats.counters['site.shared'] = 2;
  try {
    assert.match((await summary.build()).text, /\n🌐 Вакансий с сайта разослано: 2\n/);
    stats.counters['site.held'] = 3;
    assert.ok((await summary.build()).text.includes('🌐 Вакансий с сайта разослано: 2 · придержал фильтр: 3'));
    // Новые работодатели: вопроса «раздать?» больше нет, они остаются на сайте.
    stats.counters['site.review'] = 4;
    assert.match((await summary.build()).text, /придержал фильтр: 3 · только на сайте: 4 \(☰ Меню → ⋯ Ещё → 💼 Вакансии с сайта\)/);
  } finally {
    delete stats.counters['site.review'];
    delete stats.counters['site.shared'];
    delete stats.counters['site.held'];
  }
  assert.doesNotMatch((await summary.build()).text, /Вакансий с сайта/);
});

// Тест «группа против бота» в постах Threads (см. subLine.js и routes/go.js).
test('переходы в группу — рядом с переходами в бота', async () => {
  stats.counters['join.click.threads'] = 5;
  try {
    assert.match((await summary.build()).text, /\n↪️ Перешли в группу сегодня: из Threads 5\n/);
  } finally {
    delete stats.counters['join.click.threads'];
  }
  assert.doesNotMatch((await summary.build()).text, /Перешли в группу/);
});

// Копии вакансий и мошенников убирает почасовой проход (см. staleListings.js).
// Владелец видит, что фильтры работают, не открывая админку.
test('сколько копий закрыто и сколько снял фильтр мошенников', async () => {
  stats.counters['tidy.repeats'] = 961;
  stats.counters['tidy.spam'] = 4;
  try {
    const { text } = await summary.build();
    assert.match(text, /\n🧹 Убрано сегодня: копий 961 · снято фильтром мошенников 4(\n|$)/);
  } finally {
    delete stats.counters['tidy.repeats'];
    delete stats.counters['tidy.spam'];
  }
  assert.doesNotMatch((await summary.build()).text, /Убрано сегодня/);
});

// «не вышло» в Instagram — только поломки; ролики, ждущие места в суточной
// норме, — отдельно (см. social-ig-quota.test.js).
test('Instagram: отложенное из-за нормы — отдельно от «не вышло»', async () => {
  Object.assign(stats.counters, { 'ig.wait': 22, 'ig.fail': 3 });
  try {
    assert.match((await summary.build()).text, /📸 Instagram: роликов 6, картинкой 2 · отложено из-за нормы 22 · не вышло 3\n/);
    delete stats.counters['ig.fail'];
    assert.match((await summary.build()).text, /📸 Instagram: роликов 6, картинкой 2 · отложено из-за нормы 22\n/);
  } finally {
    delete stats.counters['ig.wait'];
    delete stats.counters['ig.fail'];
  }
});

// Пробные ролики Instagram (см. social/trial.js) — сколько из роликов вышло
// пробными: их сравнивают с обычными по просмотрам и приросту подписчиков.
test('Instagram: сколько роликов вышло пробными', async () => {
  stats.counters['ig.trial'] = 3;
  try {
    assert.match((await summary.build()).text, /📸 Instagram: роликов 6 \(пробных 3\), картинкой 2\n/);
  } finally {
    delete stats.counters['ig.trial'];
  }
  assert.doesNotMatch((await summary.build()).text, /пробных/);
});

// Переходы в WhatsApp-канал по шабашка.com/w/<откуда> (см. routes/go.js): видно,
// какая площадка зовёт в канал, — рядом с переходами в бота и в группу.
test('переходы в WhatsApp-канал — по источникам', async () => {
  const keys = { 'wa.click.site': 7, 'wa.click.instagram': 3, 'wa.click.other': 1 };
  Object.assign(stats.counters, keys);
  try {
    assert.match(
      (await summary.build()).text,
      /\n↪️ Перешли в WhatsApp-канал сегодня: с сайта 7 · из Instagram 3 · без метки 1\n/
    );
  } finally {
    for (const key of Object.keys(keys)) delete stats.counters[key];
  }
  assert.doesNotMatch((await summary.build()).text, /Перешли в WhatsApp-канал/);
});

// Подписчики WhatsApp-канала — рядом с остальными площадками (22 ноября 2026 их
// было 58, и без этой строки не видно, помогает ли что-то каналу расти).
test('подписчики WhatsApp-канала — в общей строке, с приростом', async () => {
  const day = '2026-10-03';
  settings.delete(`followers:${day}`);
  settings.set('followers:2026-10-02', JSON.stringify({ threads: 1228, instagram: 831, channel: 405, whatsapp: 54, bot: 42 }));
  waFollowers = 58;
  try {
    const { text } = await summary.build({ now: at1310 });
    assert.match(text, /👥 Подписчики: Threads 1\s240 \(\+12\) · Instagram 830 \(−1\) · Telegram \d+ \(\+\d+\) · WhatsApp 58 \(\+4\) · Бот 45 \(\+3\)\n/);
    assert.equal(JSON.parse(settings.get(`followers:${day}`)).whatsapp, 58, 'снимок дня — и для WhatsApp');
  } finally {
    waFollowers = null;
    settings.delete(`followers:${day}`);
  }
});

test('сколько постов пришло из дополнительных групп', async () => {
  stats.counters['grp.extra'] = 41;
  assert.match((await summary.build()).text, /Из дополнительных групп — в разбор: 41/);
  delete stats.counters['grp.extra'];
  assert.doesNotMatch((await summary.build()).text, /дополнительных групп/);
});

// Истории (см. telegram/stories.js) и переходы в группы по шабашка.com/g и /chat.
test('истории — сколько вышло и где не вышло', async () => {
  const keys = { 'story.ig': 4, 'story.wa': 2, 'story.wag': 3, 'story.th': 1, 'story.wa.no': 1 };
  Object.assign(stats.counters, keys);
  try {
    assert.match((await summary.build()).text, /\n📱 Истории: Instagram 4 · WhatsApp-канал 2 · WhatsApp-группа 3 · из Threads 1 · не вышло: WhatsApp-канал 1\n/);
  } finally {
    for (const key of Object.keys(keys)) delete stats.counters[key];
  }
  assert.doesNotMatch((await summary.build()).text, /Истории/);
});

test('переходы в Telegram-группу и WhatsApp-группу — по источникам', async () => {
  const keys = { 'join.click.threads': 5, 'join.click.site': 3, 'join.click.whatsapp': 2, 'chat.click.site': 4, 'chat.click.instagram': 2, 'chat.click.telegram': 1 };
  Object.assign(stats.counters, keys);
  try {
    const { text } = await summary.build();
    assert.match(text, /\n↪️ Перешли в группу сегодня: из Threads 5 · с сайта 3 · из WhatsApp 2\n/);
    assert.match(text, /\n↪️ Перешли в WhatsApp-группу сегодня: с сайта 4 · из Instagram 2 · из Telegram 1\n/);
  } finally {
    for (const key of Object.keys(keys)) delete stats.counters[key];
  }
});

// Владелец 20 декабря 2026: «накапливается очень длинная сводка, нужно
// сократить». По расписанию и по кнопке — короткая, остальное по «📋 Подробно».
test('короткая сводка: главное в нескольких строках, без счётчиков отсева', async () => {
  Object.assign(stats.counters, { 'contact.wa.bot': 12, 'contact.tel.direct': 5, 'wa.ok': 3, 'story.ig': 2, 'story.wa': 2 });
  try {
    const { short, text } = await summary.build({ now: at1310, previous: 19 });
    const lines = short.split('\n');
    assert.ok(lines.length <= 12, `строк: ${lines.length}`);
    assert.ok(short.length < text.length / 2, `${short.length} против ${text.length}`);
    assert.equal(lines[0], '📊 Сводка за сегодня, 13:10');
    assert.ok(lines.includes('✅ Вышло 32 (+12): вакансий 12 · подработок 9 · объявлений 10'), short);
    assert.match(short, /\n📞 Написали работодателю: 17\n/);
    assert.match(short, /\n👥 Подписчики: Threads 1\s240/);
    assert.match(short, /\n📣 «Кофейня ищет бариста» — 👁 640 просмотров ⏳ /);
    assert.match(short, /\n🛍 Продукты: Scroll Book 👁 340\n/);
    assert.match(short, /\n📲 Посты: Threads 30 · Instagram 8 · WhatsApp 3 · истории 4\n/);
    assert.doesNotMatch(short, /Отсеял|Модели|Разборов|Перешли|сегодня не выходил/);
  } finally {
    for (const key of ['contact.wa.bot', 'contact.tel.direct', 'wa.ok', 'story.ig', 'story.wa']) delete stats.counters[key];
  }
});

test('короткая сводка: что сломалось — отдельно, а если всё хорошо — одной строкой', async () => {
  Object.assign(stats.counters, { 'grp.fail': 2, 'grp.lost': 4, 'ig.fail': 3, 'story.ig.no': 1 });
  productProblems = ['На Сайт: видео не скачалось'];
  stats.feedStats.lastFailure = () => ({ message: 'база не ответила' });
  try {
    const { short } = await summary.build({ now: at1310 });
    assert.match(short, /\n\n⚠️ Не вышло\n/);
    for (const line of [
      '• из групп — 2: база не ответила',
      '• не дождались нормы разбора — 4',
      '• Threads — 1',
      '• Instagram — 3',
      '• истории: Instagram 1',
      '• На Сайт: видео не скачалось',
    ]) {
      assert.ok(short.split('\n').includes(line), `${line}\n---\n${short}`);
    }
    // Обычные модели Groq выбраны — посты из групп стоят, и это должно быть видно.
    assert.match(short, /модели разбора выбраны/);
  } finally {
    for (const key of ['grp.fail', 'grp.lost', 'ig.fail', 'story.ig.no']) delete stats.counters[key];
    productProblems = [];
    stats.feedStats.lastFailure = () => null;
  }

  const fail = stats.counters['th.fail'];
  delete stats.counters['th.fail'];
  groqModels = [{ model: 'qwen/qwen3.8-27b' }, { model: 'openai/gpt-oss-120b', reserve: true }];
  try {
    const { short } = await summary.build({ now: at1310 });
    assert.match(short, /\n👌 Сбоев нет$/);
  } finally {
    stats.counters['th.fail'] = fail;
    groqModels = null;
  }
});

test('нечего показать — строки нет: ни рекламы, ни продуктов, ни откликов', async () => {
  const saved = campaign.created_at;
  campaign.created_at = new Date(Date.now() - 40 * HOUR);
  campaign.reported_at = new Date(Date.now() - 16 * HOUR);
  productOut = [];
  try {
    const { short } = await summary.build({ now: at1310 });
    assert.doesNotMatch(short, /📣|🛍|📞/);
  } finally {
    campaign.created_at = saved;
    delete campaign.reported_at;
    productOut = ['Scroll Book 👁 340'];
  }
});
