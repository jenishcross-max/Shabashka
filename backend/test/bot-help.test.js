// Справка /start. Telegram не берёт сообщения длиннее 4096 знаков, поэтому
// справка нарочно разделена на две части — и растёт она каждый раз, когда у
// бота появляется новое поведение. Без этой проверки перебор замечается только
// в чате, ошибкой вместо ответа.
const test = require('node:test');
const assert = require('node:assert/strict');

// Адрес сайта — для зова работодателю (см. «постороннему…» ниже); в боевой
// среде он в punycode (см. README). Группа — для ответа ищущим работу в группе.
process.env.TELEGRAM_CHANNEL_ID = '@shabashkacom';
process.env.PUBLIC_URL = 'https://xn--80aaac0cyed.com';

const { install, dmStub, statsStub, at, chat, adGroupsStub, adRaisesStub, productStoreStub, subscriptionsStub, exchangeStubs } = require('./helpers/stub');

const throttle = require('../src/telegram/throttle');

const tg = chat();
const stats = statsStub();

const groups = adGroupsStub();
const raises = adRaisesStub();

const subscriptions = subscriptionsStub();
const exchange = exchangeStubs();
const exchangeCalls = exchange[at('telegram/taskShare.js')].calls;
const storyCalls = [];
// Автоответчик Instagram: включён ли — помнит заглушка.
const igDm = { on: false };
const igChat = {
  id: 7,
  channel: 'instagram',
  peer: 'aWdfZAG1',
  peer_name: 'aida',
  stage: 'new',
  paused_until: null,
  updated_at: new Date(),
  history: [
    { from: 'them', text: 'номерин бериниз', at: Date.now() - 60000 },
    { from: 'bot', text: 'Номер — на странице объявления', intent: 'number', at: Date.now() },
  ],
};
const requireSrc = install({
  ...exchange,
  [at('telegram/adGroups.js')]: groups,
  [at('telegram/stories.js')]: {
    start: () => {},
    command: async (...args) => {
      storyCalls.push(args);
      return '📱 История';
    },
  },
  [at('telegram/productStore.js')]: productStoreStub(),
  [at('telegram/subscriptions.js')]: subscriptions,
  [at('telegram/adRaises.js')]: raises,
  [at('telegram/api.js')]: tg.api,
  [at('telegram/notify.js')]: {
    ADMIN_IDS: new Set(['1']),
    // Настоящая проверка, а не заглушка «всем можно»: последний тест ровно про
    // то, что чужому бот не отвечает.
    isAllowed: (id) => String(id) === '1',
    notifyAdmins: async () => {},
  },
  [at('telegram/extract.js')]: {
    usage: () => ({ tokens: 0, calls: 0, limit: 200000, keys: 1, left: 200000, reserve: 40000 }),
    PACE_MS: 35000,
    KEY_COUNT: 1,
    hasPhone: () => true,
    phoneFrom: () => null,
    fromText: async () => [],
  },
  [at('telegram/imports.js')]: { get: async () => null },
  [at('telegram/deferred.js')]: { add: async () => 1, remove: async () => {}, restorable: async () => [] },
  // Директ ходит в базу — боту в этих тестах он не нужен.
  [at('dm/index.js')]: dmStub({
    resume: async (id) => id === 7,
    instagram: {
      start: () => {},
      turn: async (on) => {
        igDm.on = on;
      },
      status: async () => ({ configured: true, on: igDm.on, access: 'ok', answered: 4, handoff: 1, model: 0 }),
      chats: async ({ page = 0, waiting = false } = {}) => {
        igDm.asked = { page, waiting };
        return { rows: [igChat], total: 1, waiting: 0 };
      },
      chat: async (id) => (id === igChat.id ? igChat : null),
    },
  }),
  // Счётчики сводки и чёрный список номеров — тоже база.
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('telegram/blocklist.js')]: stats.blocklist,
  [at('social/index.js')]: {
    onThreads: () => {},
    onReel: () => {},
    BATCH_SIZE: 3,
    RELEASE_INTERVAL_MIN: 150,
    THREADS_INTERVAL_MIN: 10,
    pending: () => 0,
    queuedByType: () => [],
    threadsQueued: () => 0,
    syncQuota: async () => {},
    collectionTitle: () => 'Заказы дня',
    adTracker: {
      WARN_AFTER_MS: 6 * 3600 * 1000,
      REPORT_AFTER_MS: 24 * 3600 * 1000,
      GOAL: 1000,
      MAX_BOOSTS: 2,
      start: () => {},
      recent: async () => [],
      track: async () => 1,
      addPost: async () => 1,
    },
    leads: { start: () => {} },
    adLine: () => '📣 Реклама',
    threadsConfigured: () => false,

    quota: { used: () => 0, dailyLimit: () => 8, hardLimit: () => 10, RESERVE: 2, adLimit: () => 100 },
    removalKeys: { lines: async () => ['🗑 Удаление постов рекламы:', '🧵 Threads — ✅ удаляю сам'], start: () => {} },
    limits: async () => ({
      instagram: { used: 4, total: 100 },
      threads: { used: 1, total: 250 },
    }),
  },
  [at('digestRepo.js')]: { SIZE: 5, DAYS: 2 },
  // Рубрики по расписанию бот только запускает — выборки им здесь не нужны.
  [at('rubricsRepo.js')]: {
    freshOrders: async () => [
      { id: 1301, listingType: 'order', parsed: { title: 'Разнорабочие на стройку', city: 'Бишкек', budget: 2000 } },
    ],
  },
});

const bot = requireSrc('telegram/bot.js');

const say = (text) =>
  bot.handleUpdate({ message: { chat: { id: 1, type: 'private' }, from: { id: 1 }, message_id: 1, text } });

test('справка делится на части, и каждая влезает в сообщение Telegram', async () => {
  tg.clear();
  await say('/start');
  assert.ok(tg.sent.length >= 2, 'одним сообщением справка не влезает — их должно быть два');
  for (const part of tg.sent) {
    assert.ok(part.length <= 4096, `часть справки длиной ${part.length} знаков`);
  }
});

test('справка называет то, что бот делает на самом деле', async () => {
  const text = tg.sent.join('\n');
  assert.match(text, /\/ad/, 'платная реклама');
  assert.match(text, /\/ad_fast/, 'реклама без разбора');
  assert.match(text, /\/now/);
  assert.match(text, /\/top/);
  assert.match(text, /\/stats/);
  assert.match(text, /\/limits/);
  assert.match(text, /3 объявления в каждом/, 'про пачку сказано');
  assert.match(text, /150 минут/, 'и про расписание тоже');
  assert.match(text, /\/ads/, 'отчёты по рекламе');
  assert.match(text, /\/threads/, 'статистика Threads');
  assert.match(text, /1000 просмотров/, 'гарантия названа числом');
  assert.doesNotMatch(text, /бирж/i, 'биржи больше нет (владелец, 23.12.2026)');
  assert.doesNotMatch(text, /outreach|Кому написать/i, '«кому написать» остановлено (владелец, 24.12.2026)');
  assert.match(text, /\/post/, 'написать в группу — на месте');
  assert.match(text, /\/find 6683/, 'найти и снять объявление');
  assert.match(text, /\/whatsapp/, 'WhatsApp-канал');
  assert.match(text, /🔔 Получать вакансии/, 'кнопка подписки под вакансиями в группе');
});

test('/dm и «💬 Ответы»: включается кнопкой, внутренних номеров переписок не видно', async () => {
  tg.clear();
  await say('/dm');
  const before = tg.sent.join('\n');
  assert.match(before, /Автоответчик Instagram.*выключен/);
  assert.match(before, /@aida/);
  assert.match(before, /номерин бериниз/);
  assert.doesNotMatch(before, /aWdfZAG1|Расширение в Chrome|МБанк/);
  const { editMessageText } = tg.api;
  let edited = '';
  tg.api.editMessageText = async (chatId, messageId, text) => {
    edited = text;
  };
  await bot.handleUpdate({
    callback_query: { id: 'q', data: 'igdm:on', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 5 } },
  });
  tg.api.editMessageText = editMessageText;
  assert.equal(igDm.on, true);
  assert.match(edited, /Автоответчик Instagram.*включён/);
});

// Владелец, 29 декабря 2026: «нажимаю в бота, и там меню — автоответ, посмотреть, кому он написал, что он написал».
test('автоответчик: виден в меню и внизу экрана, нажал на человека — вся переписка', async () => {
  const menu = requireSrc('telegram/menu.js');
  const home = menu.homeView().extra.reply_markup.inline_keyboard.flat();
  assert.ok(home.some((b) => b.callback_data === 'm:dm'), 'в «☰ Меню» сразу, а не за «Ещё»');
  assert.ok(!menu.moreView().extra.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'm:dm'));
  assert.equal(menu.KEYS['💬 Ответы'], 'dm');

  tg.clear();
  await say('💬 Ответы');
  assert.match(tg.sent.join('\n'), /@aida/);

  const { editMessageText } = tg.api;
  let edited = '';
  tg.api.editMessageText = async (chatId, messageId, text) => {
    edited = text;
  };
  const press = (data) =>
    bot.handleUpdate({ callback_query: { id: 'q', data, from: { id: 1 }, message: { chat: { id: 1 }, message_id: 5 } } });
  try {
    await press('dmc:7:a0');
    assert.match(edited, /номерин бериниз.*Номер — на странице объявления/s);
    await press('dml:w:2');
    assert.deepEqual(igDm.asked, { page: 2, waiting: true });
    edited = '';
    await press('dmr:7:a0');
    assert.match(edited, /номерин бериниз/, 'вернул боту — переписка на месте, с новым состоянием');
    edited = '';
    await press('dmc:99:a0');
    assert.match(edited, /@aida/, 'переписки уже нет — показываем список');
  } finally {
    tg.api.editMessageText = editMessageText;
  }
});

// Истории (см. src/telegram/stories.js): /story выкладывает в Instagram — только админу.
test('/story — админу, постороннему — нет', async () => {
  storyCalls.length = 0;
  tg.clear();
  await say('/story');
  await say('/story top');
  assert.deepEqual(storyCalls.map(([key]) => key), ['', 'top']);
  assert.ok(tg.has(/📱 История/));
  assert.equal(storyCalls[0][1].telegramUrl, 'шабашка.com/g/whatsapp', 'ссылка на группу — готовая к показу');
  assert.equal(storyCalls[0][1].siteUrl('order'), 'https://xn--80aaac0cyed.com/orders');

  storyCalls.length = 0;
  await bot.handleUpdate({
    message: { chat: { id: 99, type: 'private' }, from: { id: 779 }, message_id: 8, text: '/story' },
  });
  assert.deepEqual(storyCalls, []);
});

// WhatsApp-канал (см. src/whatsapp/index.js): привязать номер и выложить
// подборку может только админ.
test('/whatsapp — админу, постороннему — нет', async () => {
  exchangeCalls.length = 0;
  tg.clear();
  await say('/whatsapp');
  await say('/whatsapp link');
  assert.deepEqual(exchangeCalls, [{ whatsapp: '' }, { whatsapp: 'link' }]);
  assert.ok(tg.has(/💬 WhatsApp-канал/));

  // Группа для общения: создать, отпустить, подключить готовую по ссылке.
  exchangeCalls.length = 0;
  await say('/whatsapp group');
  await say('/whatsapp group off');
  await say('/whatsapp group https://chat.whatsapp.com/ABCDEFGHIJKLMNOPQRSTUV?mode=ac_t');
  assert.deepEqual(exchangeCalls, [
    { whatsapp: 'group' },
    { whatsapp: 'group', value: 'off' },
    { whatsapp: 'group', value: 'https://chat.whatsapp.com/ABCDEFGHIJKLMNOPQRSTUV?mode=ac_t' },
  ]);

  exchangeCalls.length = 0;
  await bot.handleUpdate({
    message: { chat: { id: 99, type: 'private' }, from: { id: 779 }, message_id: 7, text: '/whatsapp link' },
  });
  assert.deepEqual(exchangeCalls, [], 'постороннему привязку не даём');
});

// «🔎 Найти» (см. src/telegram/findListing.js) — только админу: снять
// чужое объявление с сайта постороннему нельзя.
test('/find — админу, постороннему — нет', async () => {
  exchangeCalls.length = 0;
  await say('/find 6683');
  assert.deepEqual(exchangeCalls, [{ find: '/find 6683' }]);

  exchangeCalls.length = 0;
  await bot.handleUpdate({
    message: { chat: { id: 99, type: 'private' }, from: { id: 779 }, message_id: 6, text: '/find 6683' },
  });
  assert.deepEqual(exchangeCalls, [], 'постороннему поиск не даём');
});

// Биржа (см. src/telegram/taskShare.js и outreach.js): /outreach и кнопки
// «Раздать» — только админу.
test('/outreach и «Раздать» — админу, постороннему — нет', async () => {
  exchangeCalls.length = 0;
  await say('/outreach');
  assert.deepEqual(exchangeCalls, [{ outreach: 1 }]);

  tg.clear();
  await bot.handleUpdate({
    callback_query: { id: 'q', data: 'tk:share:3', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 5 } },
  });
  assert.equal(tg.sent.length, 0, 'кнопку разобрал модуль биржи');

  exchangeCalls.length = 0;
  await bot.handleUpdate({
    message: { chat: { id: 99, type: 'private' }, from: { id: 779 }, message_id: 4, text: '/outreach' },
  });
  assert.deepEqual(exchangeCalls, [], 'постороннему список не даём');
});

test('/limits показывает и норму Meta, и свой потолок', async () => {
  tg.clear();
  await say('/limits');
  const text = tg.sent.join('\n');
  assert.match(text, /4 из 100/, 'числа от самой Meta');
  assert.match(text, /не больше 10 публикаций за сутки/, 'свой потолок');
  assert.match(text, /Платная реклама по \/ad идёт сверх/);
  assert.match(text, /Сутки скользящие/);
  assert.match(text, /Удаление постов рекламы:\n🧵 Threads — ✅ удаляю сам/);
});

test('«💼 Вакансии с сайта» в меню: раздавать нечего — так и говорим', async () => {
  tg.clear();
  await bot.handleUpdate({ callback_query: { id: 'q', data: 'm:site', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 5 } } });
  assert.match(tg.sent.at(-1), /Все вакансии с сайта за две недели уже вышли/);
});

test('/stats не падает и называет остаток нормы разбора', async () => {
  tg.clear();
  await say('/stats');
  assert.match(tg.sent[0], /^📊 Сводка за сегодня, \d\d:\d\d\n✅ Вышло 0\n/);
  assert.doesNotMatch(tg.sent[0], /Разборов|Публикаций/, 'подробности — по кнопке');

  const edits = [];
  const saved = tg.api.editMessageText;
  tg.api.editMessageText = async (chatId, messageId, view, extra) => edits.push({ view, extra });
  try {
    await bot.handleUpdate({
      callback_query: { id: 'q', data: 'm:statsfull', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 5 } },
    });
  } finally {
    tg.api.editMessageText = saved;
  }
  const text = edits[0].view;
  assert.deepEqual(
    edits[0].extra.reply_markup.inline_keyboard.flat().map((b) => b.callback_data),
    ['m:stats', 'm:home']
  );
  assert.match(text, /Сегодня опубликовано: 0/);
  assert.match(text, /Разборов/);
  assert.match(text, /Публикаций в Instagram за сутки/);
});

// Аудит 12 ноября 2026 (docs/research/2026-11-audit.md): постороннему бот
// отвечал «только для администраторов» — и работодатель, который пришёл
// разместить вакансию, уходил ни с чем. Теперь — куда нажать соискателю и куда
// идти работодателю. ID — по /id: он нужен только новому админу.
test('постороннему — подписка и зов разместить вакансию, ID — по /id', async () => {
  tg.clear();
  await bot.handleUpdate({
    message: { chat: { id: 99, type: 'private' }, from: { id: 777 }, message_id: 2, text: '/stats' },
  });
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0], /Я присылаю новые вакансии — выберите свою работу: \/start/);
  assert.match(tg.sent[0], /Нужен работник\? Разместите вакансию бесплатно: <a href="[^"]+\/vacancies\/new">/);
  assert.match(tg.sent[0], /мастер\? .*\/usluga/i);
  assert.doesNotMatch(tg.sent[0], /администратор|Ваш ID/);

  tg.clear();
  await bot.handleUpdate({
    message: { chat: { id: 99, type: 'private' }, from: { id: 777 }, message_id: 3, text: '/id' },
  });
  assert.deepEqual(tg.sent, ['Ваш ID: 777']);
});

// Свои услуги мастер подаёт в боте сам (см. serviceForm.js): и по команде, и по ссылке с сайта, и кнопкой.
test('анкета мастера открыта всем, и ссылка с сайта ведёт в неё, а не в подписку', async () => {
  tg.clear();
  exchangeCalls.length = 0;
  subscriptions.calls.length = 0;
  for (const text of ['/usluga', '/start sub_usluga']) {
    await bot.handleUpdate({ message: { chat: { id: 99, type: 'private' }, from: { id: 777 }, message_id: 4, text } });
  }
  await bot.handleUpdate({
    callback_query: { id: 'q', data: 'sf:new', from: { id: 777 }, message: { chat: { id: 99 }, message_id: 5 } },
  });
  assert.deepEqual(exchangeCalls, [{ form: '/usluga' }, { form: '/start sub_usluga' }, { form: 'sf:new' }]);
  assert.deepEqual(subscriptions.calls, []);
  assert.deepEqual(tg.sent, []);
});

// Бот открыт всем ради подписки — завалить его сообщениями нельзя: сверх
// нормы в минуту посторонний не получает ответа (см. src/telegram/throttle.js).
// Админа норма не касается.
test('посторонний не может завалить бота, админ — может писать сколько угодно', async () => {
  tg.clear();
  for (let i = 0; i < throttle.LIMIT + 5; i += 1) {
    await bot.handleUpdate({
      message: { chat: { id: 888, type: 'private' }, from: { id: 888 }, message_id: 10 + i, text: '/products' },
    });
  }
  assert.equal(tg.sent.length, throttle.LIMIT, tg.sent.join('\n'));
  assert.ok(tg.sent.every((t) => /Нужен работник\?/.test(t)), 'к продуктам посторонний не попал');

  tg.clear();
  for (let i = 0; i < throttle.LIMIT + 2; i += 1) await say('/help');
  assert.ok(tg.sent.length >= throttle.LIMIT + 2, 'админу норма не мешает');
});

// Подписка на вакансии (см. src/telegram/subscriptions.js) — публичная часть
// бота: /start постороннего уходит ей, а админу /start по-прежнему даёт справку.
test('/start чужого — подписке, админа — справка', async () => {
  tg.clear();
  subscriptions.calls.length = 0;
  await bot.handleUpdate({
    message: { chat: { id: 99, type: 'private' }, from: { id: 777 }, message_id: 3, text: '/start' },
  });
  assert.equal(tg.sent.length, 0, 'ответила подписка, а не бот');
  assert.deepEqual(subscriptions.calls.at(-1), { text: '/start', admin: false });

  await say('/start');
  assert.deepEqual(subscriptions.calls.at(-1), { text: '/start', admin: true });
  assert.ok(tg.sent.length > 0, 'админу — справка');

  tg.clear();
  await bot.handleUpdate({
    callback_query: { id: 'q', data: 'sub:obshchepit', from: { id: 777 }, message: { chat: { id: 99 }, message_id: 5 } },
  });
  assert.deepEqual(subscriptions.calls.at(-1), { data: 'sub:obshchepit' }, 'кнопку подписки жмёт кто угодно');
  assert.equal(tg.sent.length, 0);
});

// Ответ ищущему работу в своей группе (см. src/telegram/groupSeekers.js):
// постороннему в группе бот по-прежнему молчит, кроме вопроса о работе.
test('в группе: на «есть работа?» — свежая подработка, на прочее — молчание', async () => {
  const group = { id: -1003963768548, type: 'supergroup', username: 'Shabashkacom' };
  tg.clear();
  await bot.handleUpdate({ message: { chat: group, from: { id: 4401 }, message_id: 70, text: 'Всем привет, кто тут?' } });
  assert.equal(tg.sent.length, 0, 'болтовню не трогаем');

  await bot.handleUpdate({ message: { chat: group, from: { id: 4402 }, message_id: 71, text: 'Эртенкиге шабашка барбы?' } });
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0], /Бүгүнкү шабашкалар/);
  assert.match(tg.sent[0], /Разнорабочие на стройку — 2 000 сом, Бишкек/);
});

// Модератор группы (см. src/telegram/groupGuard.js) стоит в боте первым: мусор
// удаляется до ответа ищущим и до ограничителя частоты, правки сообщений и
// служебные «вступил» тоже доходят до него.
test('в группе: наркотики — удалить и заблокировать; правка и «вступил» — тоже к модератору', async () => {
  const group = { id: -1003963768548, type: 'supergroup', username: 'Shabashkacom' };
  const realCall = tg.api.call;
  const calls = [];
  tg.api.call = async (method, payload) => {
    calls.push({ method, ...payload });
    // Админ группы, назначенный в Telegram (не из TELEGRAM_ADMIN_IDS).
    if (method === 'getChatAdministrators') return [{ user: { id: 4600 } }];
    return realCall(method, payload);
  };
  try {
    requireSrc('telegram/groupGuard.js').reset();
    tg.clear();
    await bot.handleUpdate({
      message: { chat: group, from: { id: 4501 }, message_id: 80, text: 'Есть работа? Мефедрон закладки 24/7' },
    });
    assert.deepEqual(
      calls.filter((c) => !['getMe', 'getChatAdministrators'].includes(c.method)).map((c) => c.method),
      ['deleteMessage', 'restrictChatMember']
    );
    // Есть что удалять — спросили у Telegram, кто админ в группе (дальше — из памяти).
    assert.ok(calls.some((c) => c.method === 'getChatAdministrators' && c.chat_id === group.id));
    assert.equal(tg.sent.length, 0, 'спамеру свежие заказы не отвечаем');

    calls.length = 0;
    await bot.handleUpdate({
      edited_message: { chat: group, from: { id: 4502 }, message_id: 81, text: 'Привет, казино онлайн бонус на депозит', edit_date: 1 },
    });
    assert.ok(calls.some((c) => c.method === 'deleteMessage' && c.message_id === 81), 'правка');

    calls.length = 0;
    await bot.handleUpdate({
      message: { chat: group, from: { id: 4503 }, message_id: 82, new_chat_members: [{ id: 4503, first_name: 'Нурлан' }] },
    });
    assert.ok(calls.some((c) => c.method === 'deleteMessage' && c.message_id === 82), 'служебное «вступил»');

    calls.length = 0;
    await bot.handleUpdate({
      message: { chat: group, from: { id: 4600 }, message_id: 83, text: 'Наши партнёры: t.me/jumush_partner' },
    });
    assert.ok(!calls.some((c) => c.method === 'deleteMessage'), 'ссылку админа группы не трогаем');
  } finally {
    tg.api.call = realCall;
  }
});

// handleUpdate сообщает об ошибке в тот же чат — админу в личке это подсказка.
// Но в группе это увидели бы все: «⚠️ Ошибка: Too Many Requests…» под вопросом
// человека. В группе ошибка остаётся только в логах.
test('ошибка при ответе в группе не уходит в группу, в личке — сообщается', async () => {
  const group = { id: -1003963768548, type: 'supergroup', username: 'Shabashkacom' };
  const realSend = tg.api.sendMessage;
  let tried = false;
  const failed = () => tried;
  const failOnce = () => {
    tried = false;
    tg.api.sendMessage = async (...args) => {
      if (!tried) {
        tried = true;
        throw new Error('Too Many Requests: retry after 30');
      }
      return realSend(...args);
    };
  };
  try {
    // Прошлый тест уже ответил в группе — без сброса бот промолчал бы из-за паузы.
    requireSrc('telegram/groupSeekers.js').reset();
    tg.clear();
    failOnce();
    await bot.handleUpdate({ message: { chat: group, from: { id: 4403 }, message_id: 72, text: 'Иш барбы?' } });
    assert.equal(tg.sent.length, 0, tg.dump());
    assert.ok(failed(), 'бот и правда пытался ответить');

    tg.clear();
    failOnce();
    await say('/help');
    assert.ok(tg.has(/⚠️ Ошибка: Too Many Requests/), 'админу в личке — как раньше');
  } finally {
    tg.api.sendMessage = realSend;
  }
});

// Админ пишет в общей группе от своего имени, а бот принимал его слова за команды и объявления:
// отвечал при всех «🚫 Не похоже на объявление», а сообщение с номером мог и опубликовать
// (проверка 22 декабря 2026). Всё админское — только в личке.
test('слова админа в группе — не команда и не объявление', async () => {
  const group = { id: -1003963768548, type: 'supergroup', username: 'Shabashkacom' };
  const inGroup = (text) => bot.handleUpdate({ message: { chat: group, from: { id: 1 }, message_id: 90, text } });
  exchangeCalls.length = 0;
  for (const text of [
    'Всем привет, завтра отдыхаем',
    'Требуется повар в кафе, 40 000 сом, звоните 0700 123 456',
    '/start',
    '/stats',
    '☰ Меню',
    '🔎 Найти',
    'выпускай',
  ]) {
    tg.clear();
    await inGroup(text);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(tg.sent.length, 0, `${text} → ${tg.dump()}`);
  }
  assert.deepEqual(exchangeCalls, []);
  // Подписку по /subs бот объясняет и в группе — её разбирает subscriptions.js, до этой проверки.
  await inGroup('/subs');
  assert.deepEqual(subscriptions.calls.at(-1), { text: '/subs', admin: true });
});

// Владелец 20 декабря 2026: «хочу кнопку Find: нажимал и вбивал номер, и всё
// находилось». Кнопка — внизу экрана, а номер или телефон ищется и без неё.
test('«🔎 Найти» внизу экрана спрашивает, что искать; номер и слово ищутся и так', async () => {
  const menu = requireSrc('telegram/menu.js');
  const keys = menu.KEYBOARD.reply_markup.keyboard.flat().map((k) => k.text);
  assert.equal(keys[0], '🔎 Найти', 'первой');
  for (const key of keys) assert.ok(menu.KEYS[key], `${key} — есть раздел`);

  exchangeCalls.length = 0;
  await say('🔎 Найти');
  assert.deepEqual(exchangeCalls, [{ ask: 1 }]);

  exchangeCalls.length = 0;
  await say('+996 700 123 456');
  await say('6683');
  await say('сантехник');
  assert.deepEqual(exchangeCalls, [{ find: '+996 700 123 456' }, { find: '6683' }, { find: 'сантехник' }]);

  // В группе админ просто разговаривает: там поиск без кнопки ни к чему.
  exchangeCalls.length = 0;
  await bot.handleUpdate({
    message: { chat: { id: -100, type: 'supergroup' }, from: { id: 1 }, message_id: 9, text: '0700 123 456' },
  });
  assert.deepEqual(exchangeCalls, []);

  // Ждём рекламу — короткое сообщение не уводим в поиск.
  exchangeCalls.length = 0;
  tg.clear();
  await say('/ad');
  await say('сантехник');
  assert.deepEqual(exchangeCalls, []);
  assert.match(tg.sent.at(-1), /Пришли/);
  await say('/menu');
});

// Кнопки внизу Telegram помнит сам и новые показывает, только когда их пришлют.
test('новые кнопки внизу экрана приходят один раз, при первом нажатии', async () => {
  const saved = stats.feedStats.getSetting;
  const set = [];
  stats.feedStats.getSetting = async (key) => (set.includes(key) ? '1' : null);
  stats.feedStats.setSetting = async (key) => set.push(key);
  const admin = (text) =>
    bot.handleUpdate({ message: { chat: { id: 1, type: 'private' }, from: { id: 1 }, message_id: 3, text } });
  try {
    tg.clear();
    await admin('☰ Меню');
    await admin('☰ Меню');
    assert.equal(tg.count(/Внизу экрана — кнопки: 🔎 Найти/), 1, tg.dump());
  } finally {
    stats.feedStats.getSetting = saved;
    stats.feedStats.setSetting = async () => {};
  }
});

test('обрыв связи — словами и с советом, а не «fetch failed»', async () => {
  const find = exchange[at('telegram/findListing.js')];
  const saved = find.prompt;
  find.prompt = async () => {
    throw new Error('fetch failed (ETIMEDOUT)');
  };
  try {
    tg.clear();
    await say('🔎 Найти');
    assert.match(tg.sent.at(-1), /^⚠️ Связь оборвалась \(ETIMEDOUT\)\. Нажмите или отправьте ещё раз\.$/);
    find.prompt = async () => {
      throw new Error('нет такой колонки');
    };
    await say('🔎 Найти');
    assert.equal(tg.sent.at(-1), '⚠️ Ошибка: нет такой колонки');
  } finally {
    find.prompt = saved;
  }
});
