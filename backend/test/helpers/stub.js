// Подмена модулей для тестов и защита от похода в настоящую базу.
//
// Базы у тестов нет и быть не должно: DATABASE_URL в backend/.env указывает на
// боевой Supabase, и тест, который случайно до него дотянется, напишет или
// удалит что-нибудь в живых объявлениях. Поэтому любой require внутри src/db
// здесь падает с внятной ошибкой, а модулям, которым база всё-таки нужна,
// подсовывается заглушка.
const Module = require('module');
const path = require('path');

const SRC = path.resolve(__dirname, '..', '..', 'src');

// Путь к модулю проекта: at('telegram/bot.js').
const at = (p) => path.resolve(SRC, p);

let installed = false;
const original = Module._load;

// stubs — { путь: экспорт }. Возвращает функцию require для модулей проекта:
// подменять надо ДО того, как их загрузят, поэтому сам модуль тоже берём отсюда.
function install(stubs = {}) {
  if (!installed) {
    installed = true;
    Module._load = function load(request, parent, isMain) {
      let file;
      try {
        file = Module._resolveFilename(request, parent, isMain);
      } catch {
        return original.apply(this, arguments);
      }
      if (file in stubs) return stubs[file];
      if (file.startsWith(at('db'))) {
        throw new Error(`тест полез в настоящую базу: ${file}`);
      }
      return original.apply(this, arguments);
    };
  }
  return (p) => require(at(p));
}

// Копилка сообщений: почти каждому тесту бота нужно одно и то же — узнать,
// что бот сказал в чат.
function chat() {
  const sent = [];
  return {
    sent,
    api: {
      hasToken: () => true,
      esc: (s) => String(s ?? ''),
      call: async () => ({ ok: true }),
      answerCallbackQuery: async () => {},
      sendMessage: async (chatId, text) => {
        sent.push(String(text));
        return { message_id: 100 + sent.length };
      },
      editMessageText: async () => {},
      copyMessage: async () => ({ message_id: 2 }),
      downloadFile: async () => Buffer.from('файл'),
      sendVideo: async () => ({ message_id: 3 }),
      sendPhoto: async (chatId, buffer, caption) => {
        sent.push(String(caption || ''));
        return { message_id: 100 + sent.length, photo: [{ file_id: 'фото' }], chat: { id: chatId } };
      },
    },
    has: (re) => sent.some((t) => re.test(t)),
    count: (re) => sent.filter((t) => re.test(t)).length,
    clear: () => {
      sent.length = 0;
    },
    dump: () => sent.join(' | '),
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ИИ-продавец директа (src/dm) целиком живёт в базе. Тестам бота он нужен
// только как «есть и молчит».
function dmStub(extra = {}) {
  return {
    start: () => {},
    onPosted: async () => {},
    onReport: async () => null,
    status: async () => ({ lastSync: 0, chats: [] }),
    approve: async () => 'публикую',
    reject: async () => 'сказал, что оплаты нет',
    pause: async () => true,
    resume: async () => true,
    // Автоответчик Instagram (см. src/dm/instagram.js).
    instagram: {
      start: () => {},
      turn: async () => {},
      status: async () => ({ configured: false }),
      chats: async () => ({ rows: [], total: 0, waiting: 0 }),
      chat: async () => null,
    },
    ...extra,
  };
}

// Счётчики сводки и чёрный список номеров живут в базе (см. feedStats.js и
// blocklist.js). Тестам бота хватает копилки: что посчитали и какие номера
// запомнили.
function statsStub() {
  const counters = {};
  const blocked = new Set();
  const bump = async (key, n = 1) => {
    counters[key] = (counters[key] || 0) + n;
  };
  const phonesIn = (text) =>
    (String(text || '').match(/\d[\d\s()+\-.]{6,}\d/g) || [])
      .map((chunk) => chunk.replace(/\D/g, '').replace(/^996|^0/, ''))
      .filter((digits) => digits.length === 9)
      .map((digits) => `+996${digits}`);
  return {
    counters,
    blocked,
    feedStats: {
      bump,
      day: async () => ({ ...counters }),
      today: () => '2026-10-03',
      reasonOf: (listing) => listing.spam || (listing.abroad ? 'abroad' : 'other'),
      fail: async () => bump('grp.fail'),
      lastFailure: () => null,
      getSetting: async () => null,
      setSetting: async () => {},
    },
    blocklist: {
      phonesIn,
      blockedIn: async (text) => phonesIn(text).find((phone) => blocked.has(phone)) || null,
      add: async (phones) => {
        for (const phone of phones) blocked.add(phone);
        return phones.length;
      },
      // Без админа — только дроп-схемы (см. blocklist.addAuto).
      addAuto: async (phones, reason, kind) => {
        if (kind !== 'drop') return 0;
        for (const phone of phones) blocked.add(phone);
        return phones.length;
      },
      remove: async (phones) => {
        for (const phone of phones) blocked.delete(phone);
        return phones.length;
      },
      size: async () => blocked.size,
      DEFAULT_DAYS: 30,
      AUTO_DAYS: 7,
    },
  };
}

// Реклама в группах Telegram (см. telegram/adGroups.js) — это юзер-сессия и
// база. Тестам бота хватает записи: что поставили в очередь, что сняли.
function adGroupsStub(extra = {}) {
  const queued = [];
  const removed = [];
  return {
    queued,
    removed,
    start: async () => {},
    isOwn: () => false,
    enqueue: async (args) => {
      queued.push(args);
      return { queued: 0, silent: true };
    },
    forImport: async () => [],
    channelViews: async () => null,
    unpublish: async (importId) => {
      removed.push(importId);
      return { cancelled: 0, deleted: 0, failed: [] };
    },
    overview: async () => ({
      enabled: true,
      connected: false,
      account: null,
      separate: false,
      restrictedUntil: null,
      groups: [],
      gapSec: 40,
      cooldownMin: 60,
      brokenHours: 24,
    }),
    setEnabled: async () => {},
    toggle: async () => null,
    TARGETS: [],
    GAP_MS: 40000,
    COOLDOWN_MS: 60 * 60 * 1000,
    ...extra,
  };
}

// Свои продукты (см. src/telegram/productStore.js) — в памяти, с тем же
// поведением: пределы на тексты и фото, «занять выход» только при прежнем turn,
// срок по every_days и per_day. Боту она нужна, чтобы не лезть в базу при загрузке, а
// тестам продуктов — вместо неё.
function productStoreStub() {
  const MAX_TEXTS = 20;
  const MAX_PHOTOS = 10;
  const MAX_VIDEOS = 5;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const rows = new Map();
  const log = [];
  let seq = 0;
  const copy = (p) => (p ? JSON.parse(JSON.stringify(p)) : null);
  // fn меняет строку; false — не меняем и отвечаем null, как UPDATE без строк.
  const update = async (id, fn) => {
    const p = rows.get(Number(id));
    if (!p || fn(p) === false) return null;
    return copy(p);
  };
  return {
    rows,
    log,
    MAX_TEXTS,
    MAX_PHOTOS,
    MAX_VIDEOS,
    list: async () => [...rows.values()].map(copy),
    get: async (id) => copy(rows.get(Number(id))),
    create: async (name) => {
      seq += 1;
      const p = { id: seq, name, texts: [], photos: [], videos: [], every_days: null, per_day: null, to_groups: false, paused: false, turn: 0, posted_at: null };
      rows.set(seq, p);
      return copy(p);
    },
    addText: (id, text) =>
      update(id, (p) => {
        if (p.texts.length >= MAX_TEXTS) return false;
        p.texts.push(text);
        return true;
      }),
    addPhoto: (id, photo) =>
      update(id, (p) => {
        if (p.photos.length >= MAX_PHOTOS) return false;
        p.photos.push({ file_id: photo.file_id, kind: photo.kind });
        return true;
      }),
    addVideo: (id, video) =>
      update(id, (p) => {
        if (p.videos.length >= MAX_VIDEOS) return false;
        p.videos.push({ file_id: video.file_id, kind: video.kind });
        return true;
      }),
    removeText: (id, i) => update(id, (p) => void p.texts.splice(i, 1)),
    removePhoto: (id, i) => update(id, (p) => void p.photos.splice(i, 1)),
    removeVideo: (id, i) => update(id, (p) => void p.videos.splice(i, 1)),
    setEvery: (id, days, perDay = null) =>
      update(id, (p) => {
        p.every_days = days || null;
        p.per_day = days === 1 && perDay > 1 ? perDay : null;
      }),
    setPaused: (id, paused) => update(id, (p) => void (p.paused = paused)),
    setGroups: (id, on) => update(id, (p) => void (p.to_groups = on)),
    remove: async (id) => rows.delete(Number(id)),
    // windowMin — длина дневного окна: «N раз в день» делят его поровну.
    due: async (windowMin) => {
      const gap = (p) => (p.per_day > 1 ? Math.floor(windowMin / p.per_day) * 60 * 1000 : p.every_days * DAY_MS);
      return copy(
        [...rows.values()].find(
          (p) =>
            !p.paused &&
            p.every_days &&
            p.texts.length &&
            (!p.posted_at || Date.parse(p.posted_at) <= Date.now() - gap(p))
        )
      );
    },
    claim: (id, turn) =>
      update(id, (p) => {
        if (p.turn !== turn) return false;
        p.turn += 1;
        p.posted_at = new Date().toISOString();
        return true;
      }),
    unclaim: (id) => update(id, (p) => void (p.turn = Math.max(p.turn - 1, 0))),
    logPost: async (row) => {
      log.push({ ...row, post_id: row.postId, created_at: new Date().toISOString() });
    },
    posts: async (productId) => log.filter((p) => p.productId === productId).reverse(),
    postsSince: async (since) =>
      log.filter((p) => Date.parse(p.created_at) >= since.getTime()).map((p) => ({ ...p, product_id: p.productId })),
  };
}

// Поднятия рекламы (см. src/telegram/adRaises.js) живут в базе. Тестам бота
// хватает копилки: какие рекламы поставили на поднятия, какие сняли с них и
// какие подняли кнопкой «🔁 Поднять сейчас».
function adRaisesStub(extra = {}) {
  const planned = [];
  const cancelled = [];
  const raisedNow = [];
  const renewed = [];
  const plan = { days: 3, times: ['09:00', '13:00'], to: { site: true, threads: true, instagram: true, groups: true } };
  return {
    planned,
    cancelled,
    raisedNow,
    renewed,
    start: () => {},
    nowMode: async (listing) => ({ mode: !listing || listing.status !== 'published' ? 'gone' : 'raise' }),
    raiseNow: async (importId, chatId) => {
      raisedNow.push({ importId, chatId });
      return 'raise';
    },
    settings: async () => plan,
    active: () => true,
    plan: async (importId, chatId) => {
      planned.push({ importId, chatId });
      return { count: 6, plan };
    },
    cancel: async (importId) => {
      cancelled.push(importId);
      return 0;
    },
    postIds: async () => ({ threads: [], instagram: [] }),
    rows: async () => [],
    summarize: () => ({ total: 0, done: 0, failed: 0, pending: 0, next: null, stopped: false }),
    period: (p) => ({ days: p.days || 3, times: p.times }),
    renewal: async () => ({
      days: 3,
      times: plan.times,
      to: plan.to,
      dates: [new Date('2026-11-17T03:00:00Z'), new Date('2026-11-19T07:00:00Z')],
      after: false,
    }),
    renew: async (importId, chatId) => {
      renewed.push({ importId, chatId });
      return 6;
    },
    DAY_OPTIONS: [0, 1, 2, 3, 5, 7],
    TIME_PRESETS: [['09:00'], ['09:00', '13:00']],
    ...extra,
  };
}

// Подписка на вакансии (telegram/subscriptions.js) ходит в базу; боту в тестах
// хватает того, что он её зовёт. calls — что бот ей передал; своим она считает
// только /start не от админа.
// Биржа в боте (см. telegram/taskShare.js и outreach.js) ходит в базу, а тестам
// бота она не нужна: подставляем заглушки разом — их кладут в install() через
// «...exchangeStubs()». calls — что бот у них просил.
function exchangeStubs() {
  const calls = [];
  return {
    [at('telegram/taskShare.js')]: {
      calls,
      announce: async (task) => calls.push({ announce: task.id }),
      onCallback: async (query) => String(query.data || '').startsWith('tk:'),
    },
    [at('telegram/outreach.js')]: {
      BATCH: 5,
      DAILY: 10,
      send: async (chatId) => calls.push({ outreach: chatId }),
      onCallback: async (query) => query.data === 'or:more',
    },
    // «🔎 Найти» (findListing.js) тоже ходит в базу — у него свой тест.
    [at('telegram/findListing.js')]: {
      onMessage: async (message) => {
        if (!/^\/find\b/.test(message.text || '')) return false;
        calls.push({ find: message.text });
        return true;
      },
      prompt: async (chatId) => calls.push({ ask: chatId }),
      find: async (chatId, text) => calls.push({ find: text }),
      looksLikeQuery: (text) => /^[\d+() -]{3,}$/.test(String(text || '')),
      onCallback: async (query) => String(query.data || '').startsWith('fd:'),
    },
    // «🔒 Закрыть» (closeListing.js) — тоже база и свой тест.
    [at('telegram/closeListing.js')]: { onCallback: async (query) => String(query.data || '').startsWith('cl:') },
    // Кнопки под жалобой (reports.js) — тоже (reports.test.js).
    [at('telegram/reports.js')]: { onCallback: async (query) => String(query.data || '').startsWith('rp:') },
    [at('tasksRepo.js')]: { get: async () => null },
    // Вакансии с сайта — в группу и соцсети (siteShare.js) — ходит в базу; у него свой тест.
    [at('telegram/siteShare.js')]: { share: async () => false, show: async () => 0, onCallback: async () => false, DAILY_LIMIT: 3 },
    // Проверка услуг (serviceReview.js) — тоже, тест service-review.test.js.
    [at('telegram/serviceReview.js')]: { announce: async () => {}, waiting: async () => 0, onCallback: async () => false },
    [at('telegram/serviceShare.js')]: { share: async () => false }, // его тест — service-share.test.js
    // Услуга прямо в боте (serviceForm.js) — тоже, тест service-form.test.js.
    [at('telegram/serviceForm.js')]: {
      onMessage: async (message) => {
        if (!/usluga/.test(message.text || '')) return false;
        calls.push({ form: message.text });
        return true;
      },
      onCallback: async (query) => {
        if (!String(query.data || '').startsWith('sf:')) return false;
        calls.push({ form: query.data });
        return true;
      },
    },
    // Отзывы о мастерах (masterReviews.js) — тоже, тест masters.test.js.
    [at('telegram/masterReviews.js')]: { announce: async () => {}, onCallback: async () => false },
    // WhatsApp-канал (см. whatsapp/index.js) грузит Baileys и ходит в базу; боту
    // в тестах хватает того, что команда до него доходит.
    [at('whatsapp/index.js')]: {
      start: () => {},
      command: async (arg, value) => {
        calls.push({ whatsapp: arg, ...(value ? { value } : {}) });
        return '💬 WhatsApp-канал';
      },
      onCallback: async () => false,
      groupLines: async () => [],
      groupUrl: async () => 'https://chat.whatsapp.com/ABCdef',
    },
  };
}

function subscriptionsStub() {
  const calls = [];
  return {
    calls,
    onMessage: async (message, _deps, { admin = false } = {}) => {
      calls.push({ text: message.text, admin });
      return message.text === '/start' && !admin;
    },
    onCallback: async (query) => {
      calls.push({ data: query.data });
      return String(query.data || '').startsWith('sub:');
    },
    // Для сводки (см. summary.js).
    stats: async () => ({ chats: 0, byCategory: [] }),
    start: () => {},
    // Кнопка под постом-вакансией в группе — как у настоящей, но без базы.
    groupButton: (listingType, parsed, siteUrl) => {
      calls.push({ groupButton: listingType, siteUrl });
      if (listingType !== 'vacancy') return undefined;
      const text = `🔔 Получать вакансии «${parsed.category}»`;
      return { reply_markup: { inline_keyboard: [[{ text, url: `${siteUrl}/s/menu/telegram` }]] } };
    },
  };
}

module.exports = {
  install,
  at,
  chat,
  wait,
  dmStub,
  statsStub,
  adGroupsStub,
  adRaisesStub,
  productStoreStub,
  subscriptionsStub,
  exchangeStubs,
  SRC,
};
