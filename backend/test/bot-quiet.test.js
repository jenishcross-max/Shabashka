// Посты из групп бот публикует молча: на сайт, в канал и на площадки они уходят
// как раньше, но в чат админа — ни карточки, ни расписки площадок, ни отчётов
// Threads и Instagram. Вместо этого счётчики для сводки, а снять лишнее можно
// из /last (см. isQuiet и publishedView в src/telegram/bot.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, dmStub, statsStub, at, chat, adGroupsStub, adRaisesStub, productStoreStub, subscriptionsStub, exchangeStubs } = require('./helpers/stub');

process.env.TELEGRAM_CHANNEL_ID = '@shabashka';
process.env.PUBLIC_URL = 'https://xn--80aaac0cyed.com';
delete process.env.SOURCE_REPORTS;

const tg = chat();
const stats = statsStub();
// Куда что ушло: в чат админа (1) или в канал.
const byChat = [];
tg.api.sendMessage = async (chatId, text, extra) => {
  byChat.push({ chatId: String(chatId), text: String(text), extra });
  tg.sent.push(String(text));
  return { message_id: 100 + byChat.length };
};
tg.api.editMessageText = async (chatId, messageId, text) => {
  byChat.push({ chatId: String(chatId), text: String(text), edited: true });
};

const parses = [];
let threadsHandler = null;
let reelHandler = null;
const shared = [];
const removed = [];
let rows = new Map();
let importSeq = 0;
// Что ответили площадки на снятие (см. social.unpublish) — тест про отчёт меняет.
let unpublished = { threads: { removed: true }, instagram: null };
let unpublishArgs = null;
let neighbours = 2;

// Как imports.listPublished: вкладка «из групп», «мои» или всё, сначала новое.
const published = (from) =>
  [...rows.values()]
    .filter((r) => r.status === 'published')
    .filter((r) => from === 'all' || (from === 'mine' ? r.source !== 'channel' : r.source === 'channel'))
    .reverse()
    .map((r) => ({ ...r, live: true }));

const groups = adGroupsStub();
const raises = adRaisesStub();

const subscriptions = subscriptionsStub();
const requireSrc = install({
  ...exchangeStubs(),
  [at('telegram/adGroups.js')]: groups,
  [at('telegram/productStore.js')]: productStoreStub(),
  [at('telegram/subscriptions.js')]: subscriptions,
  [at('telegram/adRaises.js')]: raises,
  [at('telegram/api.js')]: tg.api,
  [at('telegram/notify.js')]: { ADMIN_IDS: new Set(['1']), isAllowed: () => true, notifyAdmins: async () => {} },
  [at('telegram/extract.js')]: {
    usage: () => ({ tokens: 0, calls: 0, keys: 1, models: [] }),
    PACE_MS: 35000,
    KEY_COUNT: 1,
    hasPhone: () => true,
    phoneFrom: () => null,
    fromText: async (text, opts) => {
      parses.push({ text, opts });
      return [];
    },
  },
  [at('telegram/imports.js')]: {
    create: async ({ parsed, source }) => {
      const id = (importSeq += 1);
      rows.set(id, { id, parsed, source, status: 'pending', published_at: new Date(), board_post_id: 50 + id });
      return id;
    },
    get: async (id) => rows.get(id) || null,
    reject: async (id) => {
      if (rows.has(id)) rows.get(id).status = 'rejected';
    },
    remove: async (id) => {
      removed.push(id);
      rows.get(id).status = 'rejected';
    },
    applyDefaults: async (parsed) => ({ parsed, filled: [] }),
    setParsed: async () => {},
    setPosts: async () => {},
    setCard: async () => {},
    publish: async (id) => {
      rows.get(id).status = 'published';
      return { type: rows.get(id).parsed.listing_type === 'vacancy' ? 'vacancy' : 'board', id: 50 + id };
    },
    listPublished: async ({ from }) => published(from),
    countPublished: async (from) => published(from).length,
    othersInReel: async () => neighbours,
  },
  [at('telegram/deferred.js')]: { add: async () => 1, remove: async () => {}, restorable: async () => [] },
  [at('dm/index.js')]: dmStub(),
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('telegram/blocklist.js')]: stats.blocklist,
  [at('social/index.js')]: {
    onThreads: (fn) => {
      threadsHandler = fn;
    },
    onReel: (fn) => {
      reelHandler = fn;
    },
    BATCH_SIZE: 3,
    RELEASE_INTERVAL_MIN: 150,
    THREADS_INTERVAL_MIN: 10,
    pending: () => 0,
    queuedByType: () => [],
    threadsQueued: () => 0,
    syncQuota: async () => {},
    collectionTitle: () => 'Объявления дня',
    quota: { used: () => 0, dailyLimit: () => 8, hardLimit: () => 10, RESERVE: 2, adLimit: () => 100 },
    shareListing: async (parsed, listingType, siteLink, ctx, opts) => {
      shared.push({ parsed, ctx, opts });
      return { skipped: [], threadsQueued: true, threadsWaiting: 1, queued: true, collection: 'Объявления дня', waiting: 1, releaseInMin: 150 };
    },
    unpublish: async (args) => {
      unpublishArgs = args;
      return unpublished;
    },
    removePosts: async () => ({ threads: { total: 0, gone: 0, left: [] }, instagram: { total: 1, gone: 0, left: [] } }),
    adTracker: {
      WARN_AFTER_MS: 6 * 3600 * 1000,
      REPORT_AFTER_MS: 24 * 3600 * 1000,
      GOAL: 1000,
      MAX_BOOSTS: 2,
      start: () => {},
      recent: async () => [],
    },
    leads: { start: () => {} },
    adLine: () => '📣 Реклама',
    threadsConfigured: () => true,
    threadsPermalink: async (id) => `https://www.threads.com/post/${id}`,
  },
  [at('digestRepo.js')]: { SIZE: 5, DAYS: 2 },
  // Рубрики по расписанию бот только запускает — выборки им здесь не нужны.
  [at('rubricsRepo.js')]: {},
});

const bot = requireSrc('telegram/bot.js');

const toAdmin = () => byChat.filter((m) => m.chatId === '1');
const toChannel = () => byChat.filter((m) => m.chatId === '@shabashka');
const settle = () => new Promise((r) => setTimeout(r, 20));
const listing = (title, phone) => ({
  is_listing: true,
  listing_type: 'board',
  title,
  description: `${title}, звоните`,
  phone,
  city: 'Бишкек',
});

test('пост из группы уходит на сайт, в канал и на площадки, а в чат — ни слова', async () => {
  byChat.length = 0;
  const published = await bot.ingestFromSource(1, [listing('Продаю диван', '+996700111222')], {
    source: 'channel',
    rawText: 'Продаю диван 0700111222',
  });
  await settle();
  assert.equal(published, 1);
  assert.equal(toAdmin().length, 0, `в чат ушло: ${toAdmin().map((m) => m.text).join(' | ')}`);
  assert.equal(toChannel().length, 1, 'в канал пост ушёл как обычно');
  assert.equal(toChannel()[0].extra, undefined, 'кнопки «Подписаться» под постом нет — она вела в ту же группу');
  // Метка источника (см. src/sourceTag.js): в ссылке — Telegram, в тексте — чистый адрес.
  assert.match(toChannel()[0].text, /<a href="https:\/\/xn--80aaac0cyed\.com\/ads\/\d+\?s=tg">шабашка\.com\/ads\/\d+<\/a>$/);
  assert.equal(shared.length, 1);
  assert.equal(shared[0].ctx.quiet, true, 'площадки знают, что отчитываться не надо');
  assert.equal(shared[0].opts.chat, 'chat.whatsapp.com/ABCdef', 'в Threads — прямая ссылка на WhatsApp-группу');
  assert.equal(stats.counters['grp.ok.board'], 1, 'вышедшее посчитано для сводки');
});

test('повтор и пост без номера из группы тоже молча — только в счётчик', async () => {
  byChat.length = 0;
  await bot.ingestFromSource(1, [listing('Без номера', null)], { source: 'channel', rawText: 'Без номера' });
  assert.equal(toAdmin().length, 0);
  assert.equal(stats.counters['grp.nophone'], 1);
});

test('отчёты Threads и Instagram по постам из групп не приходят', async () => {
  byChat.length = 0;
  await threadsHandler({ posted: true, id: 'th-9', title: 'Продаю диван', ctx: { chatId: 1, importId: 1, quiet: true } });
  await reelHandler({
    instagram: { posted: true, id: 'ig-1' },
    items: [{ parsed: { title: 'Продаю диван' } }],
    collection: 'Объявления дня',
    contexts: [{ chatId: 1, importId: 1, quiet: true }],
  });
  assert.equal(toAdmin().length, 0, `в чат ушло: ${toAdmin().map((m) => m.text).join(' | ')}`);
  assert.equal(stats.counters['th.ok'], 1);
  assert.equal(stats.counters['ig.reel'], 1);
});

test('присланное админом — по-прежнему с карточкой и кнопкой «Спам»', async () => {
  byChat.length = 0;
  await bot.ingestFromSource(1, [listing('Продаю шкаф', '+996700333444')], { source: 'telegram', rawText: 'шкаф' });
  await settle();
  const card = toAdmin().find((m) => /Опубликовал в «Объявления»/.test(m.text));
  assert.ok(card, 'карточка пришла');
  // У объявления своя страница — ссылка на неё, а не на доску с якорем.
  assert.ok(!/board#p/.test(card.text), card.text);
  assert.ok(!/\?s=/.test(card.text), 'в карточке админу ссылка без метки: его заходы — не Telegram-канал');
  const buttons = card.extra.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(buttons.some((d) => d.startsWith('del:')));
  assert.ok(buttons.some((d) => d.startsWith('spm:')), 'кнопка «Спам» есть');
  assert.equal(stats.counters['adm.ok'], 1);
});

test('/last показывает посты из групп, а 🚫 снимает и запоминает номер', async () => {
  byChat.length = 0;
  await bot.handleUpdate({ message: { chat: { id: 1, type: 'private' }, from: { id: 1 }, message_id: 5, text: '/last' } });
  const list = toAdmin()[0];
  assert.match(list.text, /Продаю диван/);
  assert.doesNotMatch(list.text, /Продаю шкаф/, 'присланное админом в список из групп не попадает');
  const data = list.extra.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  const spamButton = data.find((d) => d.startsWith('lspm:'));
  assert.ok(spamButton);
  assert.ok(data.includes('lp:mine:0'), 'вкладка «Мои» — присланное вручную');

  byChat.length = 0;
  await bot.handleUpdate({
    callback_query: { id: 'q', data: 'lp:mine:0', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 7 } },
  });
  const mine = toAdmin()[0];
  assert.ok(mine.edited, 'вкладка открывается в том же сообщении');
  assert.match(mine.text, /Продаю шкаф/);
  assert.doesNotMatch(mine.text, /Продаю диван/);

  byChat.length = 0;
  await bot.handleUpdate({
    callback_query: { id: 'q', data: spamButton, from: { id: 1 }, message: { chat: { id: 1 }, message_id: 7 } },
  });
  assert.deepEqual(removed, [1]);
  assert.ok(stats.blocked.has('+996700111222'), 'номер в чёрном списке');
  const report = toAdmin().find((m) => /Номер \+996700111222/.test(m.text));
  assert.ok(report && !report.edited, 'отчёт отдельным сообщением — список остаётся');

  // Второе нажатие по уже снятому — без второго снятия.
  await bot.handleUpdate({
    callback_query: { id: 'q', data: spamButton, from: { id: 1 }, message: { chat: { id: 1 }, message_id: 7 } },
  });
  assert.deepEqual(removed, [1]);
});

test('/stats собирает сводку из счётчиков', async () => {
  byChat.length = 0;
  await bot.handleUpdate({
    callback_query: { id: 'q', data: 'm:statsfull', from: { id: 1 }, message: { chat: { id: 1 }, message_id: 6 } },
  });
  const text = toAdmin().map((m) => m.text).join('\n');
  assert.match(text, /Из групп/);
  assert.match(text, /Вышло: 1 — 💼 0 · 🧰 0 · 📌 1/);
  assert.match(text, /без номера 1/);
  assert.match(text, /Прислано вручную: 1/);
  assert.match(text, /Threads: 1/);
});

test('рекламу с оформлением на чужие документы не выкладывает и по /ad_fast', async () => {
  byChat.length = 0;
  await bot.handleUpdate({
    message: {
      chat: { id: 1, type: 'private' },
      from: { id: 1 },
      message_id: 8,
      text: '/ad_fast Нотариуска барып Китайдан келген машинага доверность жазыш керек. Загс барлар жарабайт. Акчасы дароо колго берилет 0700123456',
    },
  });
  const text = toAdmin().map((m) => m.text).join('\n');
  assert.match(text, /Не публикую: оформление/);
  assert.equal(toChannel().length, 0);
});

test('реклама с тремя вакансиями внутри в сводке — одна реклама', async () => {
  byChat.length = 0;
  const before = stats.counters['ad.ok'] || 0;
  await bot.ingestFromSource(
    1,
    [listing('Бариста', '+996700100100'), listing('Повар', '+996700100100'), listing('Техничка', '+996700100100')],
    { source: 'telegram', rawText: 'кафе ищет', priority: true, ad: true }
  );
  await settle();
  assert.equal((stats.counters['ad.ok'] || 0) - before, 1);
  assert.equal(toChannel().length, 3);
});

test('/spam показывает отсеянное, а «✅ Не спам» снимает номер и разбирает пост заново без проверки на сетевое', async () => {
  const rejected = requireSrc('telegram/rejected.js');
  stats.blocked.add('+996700555666');
  rejected.add({
    text: 'Требуется помощник администратора в офис, карьерный рост, 0700555666',
    reason: 'сетевой маркетинг',
    phones: ['+996700555666'],
  });

  byChat.length = 0;
  await bot.handleUpdate({ message: { chat: { id: 1, type: 'private' }, from: { id: 1 }, message_id: 9, text: '/spam' } });
  const list = toAdmin()[0];
  assert.match(list.text, /помощник администратора/);
  assert.match(list.text, /сетевой маркетинг/);
  const button = list.extra.reply_markup.inline_keyboard.flat()[0].callback_data;
  assert.match(button, /^ns:/);

  await bot.handleUpdate({
    callback_query: { id: 'q', data: button, from: { id: 1 }, message: { chat: { id: 1 }, message_id: 10 } },
  });
  await settle();
  assert.ok(!stats.blocked.has('+996700555666'), 'номер снят с чёрного списка');
  const parse = parses.find((p) => /помощник администратора/.test(p.text));
  assert.ok(parse, 'пост ушёл на разбор');
  assert.equal(parse.opts.trusted, true, 'без повторной проверки на сетевое');
  assert.equal(rejected.list().length, 0, 'из списка убран — второй раз не нажать');
});

// Отчёт о снятии: пост в канале уже убрали руками — «уже удалён», а не
// ошибка; Threads без разрешения threads_delete — ссылка на пост и что
// сделать; ролик Instagram — ссылка и сколько в нём ещё объявлений.
test('снятие: уже удалённый пост в канале, Threads без права удалять, соседи по ролику', async () => {
  const id = (importSeq += 1);
  rows.set(id, {
    id,
    parsed: { title: 'Требуется подсобник' },
    source: 'channel',
    status: 'published',
    published_at: new Date(),
    vacancy_id: 6683,
    channel_message_id: 77,
    threads_post_id: '1790',
    instagram_media_id: '1801',
  });
  const call = tg.api.call;
  tg.api.call = async (method) => {
    if (method === 'deleteMessage') throw new Error('Telegram deleteMessage: Bad Request: message to delete not found');
    return { ok: true };
  };
  stats.feedStats.getSetting = async (key) =>
    key === 'rubric:threads'
      ? JSON.stringify([
          { id: '554', title: '🌙 Вечер на Шабашке · 19 декабря', items: ['vacancy:1', 'order:6683'] },
          { id: '555', title: '☕ Утро на Шабашке · 20 декабря', items: ['vacancy:1', 'vacancy:2', 'vacancy:6683', 'vacancy:3', 'vacancy:4'] },
        ])
      : null;
  unpublished = {
    threads: { removed: false, permission: true, reason: 'нет прав', link: 'https://www.threads.com/@shabashka.com_/post/AbC' },
    instagram: { link: 'https://www.instagram.com/reel/XyZ/' },
  };
  byChat.length = 0;
  await bot.handleUpdate({
    callback_query: { id: 'q', data: `ldel:${id}`, from: { id: 1 }, message: { chat: { id: 1 }, message_id: 7 } },
  });
  tg.api.call = call;
  unpublished = { threads: { removed: true }, instagram: null };

  const report = toAdmin().find((m) => /Требуется подсобник/.test(m.text)).text;
  assert.match(report, /Снято с сайта\./);
  assert.match(report, /📢 Пост в Telegram-канале уже удалён\./);
  assert.doesNotMatch(report, /уберите вручную/);
  assert.match(
    report,
    /🧵 Threads: <a href="https:\/\/www\.threads\.com\/@shabashka\.com_\/post\/AbC">откройте пост<\/a> и удалите\. Сам удалить не могу — у ключа Threads нет разрешения threads_delete/
  );
  assert.match(report, /📸 Instagram: <a href="https:\/\/www\.instagram\.com\/reel\/XyZ\/">откройте пост<\/a>/);
  // С 20 декабря 2026 номер стоит и в выпусках «Утро», «Вечер» — сказать, где он остался.
  assert.match(
    report,
    /🧵 Номер есть ещё в выпуске «☕ Утро на Шабашке · 20 декабря»: <a href="https:\/\/www\.threads\.com\/post\/555">откройте пост<\/a>\. Там и другие объявления \(4\)/
  );
  assert.equal(report.match(/Номер есть ещё/g).length, 1, 'чужие выпуски не называем');
  assert.match(report, /В этом ролике ещё 2 объявления/);
});

// Ролик целиком про одно объявление бот удаляет сам; если в нём соседи — только ссылка.
test('снятие: свой ролик Instagram удаляется, ролик с соседями остаётся', async () => {
  const take = async (answer) => {
    const id = (importSeq += 1);
    rows.set(id, { id, parsed: { title: 'Повар' }, source: 'channel', status: 'published', published_at: new Date(), vacancy_id: 7, instagram_media_id: '1802' });
    unpublished = { threads: null, instagram: answer };
    byChat.length = 0;
    await bot.handleUpdate({
      callback_query: { id: 'q', data: `ldel:${id}`, from: { id: 1 }, message: { chat: { id: 1 }, message_id: 7 } },
    });
    unpublished = { threads: { removed: true }, instagram: null };
    return toAdmin().find((m) => /Повар/.test(m.text)).text;
  };
  neighbours = 0;
  assert.match(await take({ removed: true }), /📸 Ролик в Instagram удалён\./);
  assert.equal(unpublishArgs.keepReel, false);
  neighbours = 2;
  const report = await take({ removed: false, link: 'https://www.instagram.com/reel/N/' });
  assert.equal(unpublishArgs.keepReel, true);
  assert.match(report, /https:\/\/www\.instagram\.com\/reel\/N\//);
  assert.match(report, /В этом ролике ещё 2 объявления/);
});

// Кнопка подписки в боте под постом-вакансией (см. groupButton в
// telegram/subscriptions.js): люди в группе нажимали /subs, а подписка — в личке.
test('пост-вакансия в группе — с кнопкой «Получать вакансии», прочее — без', async () => {
  byChat.length = 0;
  const cook = { ...listing('Повар в кафе', '+996700555666'), listing_type: 'vacancy', category: 'Общепит' };
  await bot.ingestFromSource(1, [cook], { source: 'channel', rawText: 'Повар в кафе 0700555666' });
  await settle();
  const [post] = toChannel();
  assert.ok(post && post.extra, 'кнопка есть');
  assert.deepEqual(
    post.extra.reply_markup.inline_keyboard.flat().map((b) => b.text),
    ['🔔 Получать вакансии «Общепит»']
  );
  assert.deepEqual(subscriptions.calls.at(-1), { groupButton: 'vacancy', siteUrl: 'https://xn--80aaac0cyed.com' });
});

// Ролик, которому не хватило места в суточной норме (см. social-ig-quota.test.js),
// — не ошибка: сводка считает его отдельно, «не вышло» остаётся для поломок.
test('Instagram: отложенный из-за нормы ролик — в «ig.wait», поломка — в «ig.fail»', async () => {
  const wait = stats.counters['ig.wait'] || 0;
  const fail = stats.counters['ig.fail'] || 0;
  const reel = (instagram) =>
    reelHandler({
      instagram,
      items: [{ parsed: { title: 'Бариста' } }, { parsed: { title: 'Официант' } }],
      collection: 'Вакансии дня',
      contexts: [{ chatId: 1, importId: 1, quiet: true }],
    });
  await reel({ posted: false, quota: true, reason: 'норма на ролики выбрана: 40 из 40' });
  // Потолок самой Meta (подкод 2207042) — тоже норма, а не поломка.
  await reel({ posted: false, hardLimit: true, reason: 'Application request limit reached' });
  await reel({ posted: false, reason: 'Error validating access token' });
  assert.equal(stats.counters['ig.wait'], wait + 2);
  assert.equal(stats.counters['ig.fail'], fail + 1);
});

// Пробный ролик (см. social/trial.js) считается и роликом, и пробным — сводка
// пишет «роликов N (пробных M)».
test('Instagram: пробный ролик — в «ig.reel» и в «ig.trial»', async () => {
  const reels = stats.counters['ig.reel'] || 0;
  const trials = stats.counters['ig.trial'] || 0;
  const reel = (instagram) =>
    reelHandler({
      instagram,
      items: [{ parsed: { title: 'Грузчик' } }],
      collection: 'Вакансии дня',
      contexts: [{ chatId: 1, importId: 1, quiet: true }],
    });
  await reel({ posted: true, id: 'r1', trial: true });
  await reel({ posted: true, id: 'r2' });
  assert.equal(stats.counters['ig.reel'], reels + 2);
  assert.equal(stats.counters['ig.trial'], trials + 1);
});
