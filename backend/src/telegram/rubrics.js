// Рубрики — посты из базы по расписанию, ради которых на Шабашку подписываются.
// Нашедший одно объявление уходит, а тот, кто ждёт завтрашнего топа, остаётся.
// Поток объявлений не трогаем: рубрики идут сверху, один-два поста в день.
//
// Выходят в Threads и Telegram-канал, а подборки объявлений — ещё и роликом в
// Instagram (см. shareRubric в social/index.js). Очередь — как у рекламы, иначе
// «в 9:00» за потоком из групп стало бы «к обеду». Итог — в счётчиках сводки.
const tg = require('./api');
const feedStats = require('./feedStats');
const repo = require('../rubricsRepo');
const social = require('../social');
const { weight, THREADS_LIMIT } = require('../social/video');
const { money } = require('../money');
const { payText } = require('../salaryUnit');
const { tag } = require('../sourceTag');
const { clamp, plural } = require('./format');
const { localPhone } = require('../phone');
const { morningHead, eveningHead, dayLabel } = require('../morning');

const HOUR_MS = 60 * 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
// Проспали час выхода (Render засыпает) — выходим позже, но в пределах трёх
// часов: топ «дня» к вечеру уже не топ дня.
const LATE_HOURS = 3;
// Меньше трёх — не подборка: рубрика в этот день пропускается.
const MIN_ITEMS = 3;
const TITLE_MAX = 40;
// Пост с пятью номерами в 500 знаков не влез — названия короче, ровно насколько нужно (см. STEPS).
const TIGHT = [40, 36, 32, 28];

// Обрыв — на слове со смыслом: «Продавец-консультант…», а не «Продавец-консультант в…».
const shortTitle = (title, max) =>
  clamp(title, max).replace(/(?:[\s:,;(–—-]+(?:в|во|на|с|со|и|или|для|по|от|до|к|у|за|без)?)+…$/i, '…');
// «Требуется продавец» → «Продавец»: в тесноте это слово съедало саму профессию.
const bareTitle = (title) => {
  const bare = String(title || '').replace(/^(?:срочно[\s!,]+)?(?:требу[ею]тся|нуж(?:ен|на|но|ны))[\s:]+(?=\S)/i, '');
  return bare.charAt(0).toUpperCase() + bare.slice(1);
};
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

// У студентов зарплата не обязательна (топ берёт только с ней): без неё — город,
// а не «от null сом».
const salaryAndCity = (item) =>
  [payText('vacancy', item.salary.min, item.salary.max), item.parsed.city].filter(Boolean).join(', ');

// Сумма меньше 5 000 сом — оплата за день или смену: месячной зарплаты такой
// не бывает (см. dailyPay в rubricsRepo.js). Это ставка, а не «деньги каждый день»:
// отдают её бывает и раз в месяц, поэтому выпуск — «Оплата за смену» (20.12.2026).
const dailyText = (item) => `${money(item.salary.min)} сом в день, ${item.parsed.city}`;

// Рубрики спроса (аудит 12 ноября 2026): эти профессии открывают вдвое-втрое
// чаще общепита (3,25 · 2,69 · 3,21 открытия на вакансию против 1,5).
const DEMAND = ['Склад и грузчики', 'Стройка и разнорабочие', 'Офис'];

// Истории (см. stories.js): STORIES=off выключает и их, и пост Threads в истории.
const STORIES_ON = !/^(off|no|нет|-)$/i.test(String(process.env.STORIES ?? '').trim());

// Вышел ли пост Threads в историю Instagram. Нет разрешения — не сбой, а настройка
// (см. README, «Истории»): каждый день писать в сводку «не вышло» незачем.
const onStory = ({ shared, denied }) => {
  if (shared) feedStats.bump('story.th');
  else if (!denied) feedStats.bump('story.th.no');
};

// Строки подборки: название, «сумма, город» и номер. Номера — с 20 декабря 2026: владельцу
// «стали очень много писать: можете отправить номер этой вакансии» (см. README, «Рубрики»).
const numbered = (items, describe) =>
  items.map((item) => ({
    id: item.id,
    type: item.listingType,
    title: item.parsed.title,
    what: describe(item),
    phone: localPhone(item.parsed.phone),
  }));

// Что выходит и когда. hour — час по Бишкеку, days — дни недели (0 — воскресенье).
// make(deps) отдаёт пост или null, если данных на подборку мало. head и
// collection — от числа строк: длинный пост ужимается (см. render), и «Топ-5»
// над четырьмя строками было бы враньём.
const RUBRICS = [
  {
    key: 'top',
    hour: 9,
    days: EVERY_DAY,
    async make(deps) {
      // За сутки — чтобы вчерашний топ не повторялся сегодня; мало — за двое.
      let items = await repo.topSalary({ days: 1 });
      if (items.length < MIN_ITEMS) items = await repo.topSalary({ days: 2 });
      if (items.length < MIN_ITEMS) return null;
      // Сколько вышло за сутки — живое число на утреннем выпуске. Не ответила
      // база — выпуск выходит и без него.
      const fresh = await repo.countFresh({ hours: 24 }).catch(() => 0);
      const topHead = (n) => `Топ-${n} ${plural(n, ['вакансия', 'вакансии', 'вакансий'])} дня по зарплате`;
      return {
        // Утро на Шабашке — одна шапка с датой во всех каналах (см. morning.js).
        lead: morningHead(deps.now),
        head: (n) => `💰 ${topHead(n)}`,
        ...(fresh
          ? {
              note: `За сутки на сайте — ${fresh} ${plural(fresh, ['новая вакансия', 'новые вакансии', 'новых вакансий'])}.`,
              spare: true,
            }
          : {}),
        rows: numbered(items, salaryAndCity),
        more: { label: 'Все вакансии', url: deps.siteUrl('vacancy') },
        // Без «в 9:00»: проспал Render — топ выходит до полудня (LATE_HOURS).
        tail: '🔔 Подпишись — топ по зарплате каждое утро',
        items,
        collection: (n) => `Топ-${n} по зарплате`,
        cta: 'все вакансии на сайте',
        // Instagram (аудит 10 декабря 2026): в Threads пять сумм видны сразу, и
        // подборки там собирают втрое больше одиночных постов, а ролик показывал
        // одну карточку за раз. Теперь ролик открывается кадром-списком «Утро на
        // Шабашке» — он же обложка в сетке (см. drawMorning в social/card.js).
        morning: (n) => ({
          day: dayLabel(deps.now),
          head: topHead(n),
          rows: items
            .slice(0, n)
            .map((item) => ({ pay: payText('vacancy', item.salary.min, item.salary.max), title: item.parsed.title })),
          note: fresh ? `+${fresh} ${plural(fresh, ['новая вакансия', 'новые вакансии', 'новых вакансий'])} за сутки` : '',
        }),
      };
    },
  },
  {
    key: 'orders',
    hour: 13,
    days: EVERY_DAY,
    async make(deps) {
      // За сутки набралось мало — за двое, как утренний топ: пост выходит каждый день.
      let items = await repo.freshOrders();
      let period = 'за сутки';
      if (items.length < MIN_ITEMS) {
        items = await repo.freshOrders({ hours: 48 });
        period = 'за двое суток';
      }
      if (items.length < MIN_ITEMS) return null;
      return {
        head: () => `🧰 Свежая подработка — заказы ${period}`,
        rows: numbered(items, ({ parsed }) => [payText('order', parsed.budget), parsed.city].filter(Boolean).join(', ')),
        more: { label: 'Все заказы', url: deps.siteUrl('order') },
        tail: '🔔 Подпишись — свежая подработка каждый день',
        items,
        collection: () => 'Свежая подработка',
        cta: 'все заказы на сайте',
        // Кадр-список первым в ролике, как у «Утра» (см. LOOKS в morning.js).
        morning: (n) => ({
          look: 'orders',
          day: dayLabel(deps.now),
          head: `${n} ${plural(n, ['свежий заказ', 'свежих заказа', 'свежих заказов'])}`,
          rows: items
            .slice(0, n)
            .map(({ parsed }) => ({ pay: payText('order', parsed.budget) || 'По договорённости', title: parsed.title })),
          note: '',
        }),
      };
    },
  },
  {
    key: 'students',
    hour: 17,
    days: [1, 3, 5],
    async make(deps) {
      const items = await repo.forStudents();
      if (items.length < MIN_ITEMS) return null;
      return {
        head: () => '🎓 Работа для студентов — свежие вакансии',
        rows: numbered(items, salaryAndCity),
        more: { label: 'Все вакансии', url: deps.siteUrl('vacancy') },
        tail: '🔔 Подпишись — подборка для студентов по пн, ср и пт',
        items,
        collection: () => 'Работа для студентов',
        cta: 'все вакансии на сайте',
      };
    },
  },
  {
    // Своих данных такого рода нет ни у кого: сколько на самом деле платят по
    // объявлениям, а не по опросам. Ролика нет — кадры собираются из объявлений.
    key: 'salaries',
    hour: 12,
    days: [0],
    async make(deps) {
      const rows = await repo.salaryStats();
      if (rows.length < MIN_ITEMS) return null;
      const total = rows.reduce((sum, row) => sum + row.n, 0);
      return {
        // «Предлагают», а не «платят»: это зарплата «от» из объявлений. И не
        // «средняя»: медиана — середина, её и объясняем словами.
        head: () => '📊 Сколько предлагают в Бишкеке',
        lines: [...rows].sort((a, b) => b.median - a.median).map((row) => `${row.category} — ${money(row.median)} сом`),
        note: `Зарплата «от» — середина по ${total} ${plural(total, ['вакансии', 'вакансиям', 'вакансиям'])} за месяц: половина предлагает больше, половина — меньше.`,
        more: { label: 'Все вакансии', url: deps.siteUrl('vacancy') },
        tail: '🔔 Подпишись — новая сводка каждое воскресенье',
        items: [],
        collection: () => '',
        cta: '',
      };
    },
  },
  // Вечерние рубрики — после всех прочих: обход выпускает первую открытую.
  {
    key: 'demand',
    hour: 18,
    days: EVERY_DAY,
    async make(deps) {
      const items = await repo.byCategories(DEMAND, { hours: 24 });
      if (items.length < MIN_ITEMS) return null;
      return {
        head: () => '🏗 Склад, стройка и офис — свежие вакансии',
        rows: numbered(items, salaryAndCity),
        more: { label: 'Все вакансии', url: deps.siteUrl('vacancy') },
        tail: '🔔 Подпишись — склад, стройка и офис каждый вечер',
        items,
        collection: () => 'Склад, стройка, офис',
        cta: 'все вакансии на сайте',
        // Один пост Threads в день — ещё и в историю Instagram. Этот: у остальных
        // выпусков с кадром-списком своя история картинкой (см. stories.js).
        toStory: STORIES_ON,
      };
    },
  },
  {
    // «Оплата: Ежедневно» у Lalafo стоит прямо в заголовке — и по ней находят
    // работу в ИИ-поиске (аудит 12 ноября 2026). Вечером: на завтрашнюю
    // подработку смотрят с вечера.
    key: 'daily',
    hour: 20,
    days: EVERY_DAY,
    async make(deps) {
      const items = await repo.dailyPay({ hours: 24 });
      if (items.length < MIN_ITEMS) return null;
      return {
        // Вечерний выпуск — со своей шапкой, как «Утро» (см. LOOKS в morning.js).
        lead: eveningHead(deps.now),
        head: () => '💵 Оплата за смену — свежие вакансии',
        rows: numbered(items, dailyText),
        more: { label: 'Все вакансии', url: deps.siteUrl('vacancy') },
        tail: '🔔 Подпишись — вакансии с оплатой за смену каждый вечер',
        items,
        collection: () => 'Оплата за смену',
        cta: 'все вакансии на сайте',
        morning: (n) => ({
          look: 'evening',
          day: dayLabel(deps.now),
          head: `${n} ${plural(n, ['вакансия', 'вакансии', 'вакансий'])} с оплатой за смену`,
          rows: items
            .slice(0, n)
            .map((item) => ({ pay: payText('vacancy', item.salary.min, item.salary.max), title: item.parsed.title })),
          note: '',
        }),
      };
    },
  },
];

const KEYS = RUBRICS.map((r) => r.key);

// RUBRICS — какие выходят, через запятую; off — ни одной; пусто — все.
function parseList(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return KEYS;
  if (/^(off|no|нет|-)$/i.test(raw)) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((key) => KEYS.includes(key));
}
const ENABLED = parseList(process.env.RUBRICS);

// Страница ровно с теми объявлениями, что в посте, и в том же порядке (frontend/src/podborka.js):
// весь список из пятисот вакансий не отвечает на «дайте номер вот этой». Объявлений нет (сводка
// зарплат) — сам список.
function cardUrl(list, rows) {
  if (!list || !rows.length) return list;
  const key = rows[0].type === 'order' ? 'o' : 'v';
  return `${list.replace(/\/[^/]*$/, '')}/podborka?${key}=${rows.map((row) => row.id).join(',')}`;
}

// Что уступает, когда пост не влезает в 500 знаков Threads, — по порядку: число за сутки (spare),
// адрес списка (под постом и так карточка), слова вокруг ссылки на WhatsApp-группу, город «Бишкек»
// и длина названий, строка про группу. Вакансии — последними, и не меньше трёх.
const CHAT_LONG = 'Обсудить — в нашей WhatsApp-группе';
const CHAT_SHORT = 'WhatsApp-группа';
const STEPS = [
  { note: true, address: true, chat: CHAT_LONG },
  { address: true, chat: CHAT_LONG },
  { address: true, chat: CHAT_SHORT },
  { chat: CHAT_SHORT },
  ...TIGHT.map((max) => ({ chat: CHAT_SHORT, max })),
  ...TIGHT.map((max) => ({ max })),
];
const noBishkek = (what) => what.replace(/(^|, )Бишкек$/, '');

// Текст для Threads и HTML для Telegram. В Telegram строки «подпишись» нет (его читают уже
// вступившие), а ссылки — тегом: кириллический адрес Telegram сам не подсвечивает. Там каждое
// название ведёт на свою карточку; в Threads адрес шабашка.com не нажимается вовсе (см. publish в
// social/threads.js), поэтому под строкой — номер, а под постом — карточка (link). Метка площадки —
// см. sourceTag.js; в адрес, который набирают руками, её не ставим. chat — ссылка на WhatsApp-группу
// для Threads (владелец, 18.12.2026: «пусть в Threads знают, что у нас есть WhatsApp-группа»).
function render(post, pretty = (url) => url, chat = '') {
  const url = post.more && post.more.url;
  const rows = post.rows || [];
  const size = rows.length || post.lines.length;
  // lead — строка над заголовком: «☕ Утро на Шабашке · дата» у утреннего топа.
  const head = (n) => [...(post.lead ? [post.lead] : []), post.head(n), ''];
  const line = (title, what) => [title, what].filter(Boolean).join(' — ');

  const threadsRow = (row, i, max) => [
    max
      ? line(`${i + 1}. ${shortTitle(bareTitle(row.title), max)}`, noBishkek(row.what))
      : line(`${i + 1}. ${shortTitle(row.title, TITLE_MAX)}`, row.what),
    ...(row.phone ? [`📞 ${row.phone}`] : []),
  ];
  const text = (n, step) =>
    [
      ...head(n),
      ...(post.rows ? rows.slice(0, n).flatMap((row, i) => threadsRow(row, i, step.max)) : post.lines.slice(0, n)),
      ...(post.note && (step.note || !post.spare) ? [post.note] : []),
      '',
      ...(url && step.address ? [`${post.more.label} — ${pretty(url)}`] : []),
      ...(chat && step.chat ? [`👥 ${step.chat}: ${pretty(chat)}`] : []),
      post.tail,
    ].join('\n');
  const fit = () => {
    for (let n = size; n >= MIN_ITEMS; n -= 1) {
      const found = STEPS.map((step) => text(n, step)).find((t) => weight(t) <= THREADS_LIMIT);
      if (found) return { n, text: found };
    }
    const n = Math.min(size, MIN_ITEMS);
    return { n, text: text(n, STEPS.at(-1)) };
  };
  const { n, text: forThreads } = fit();

  const telegramRow = (row, i) => {
    const title = tg.esc(shortTitle(row.title, TITLE_MAX));
    return `${i + 1}. ${line(url ? `<a href="${tag(`${url}/${row.id}`, 'telegram')}">${title}</a>` : title, tg.esc(row.what))}`;
  };
  const html = [
    ...head(n).map(tg.esc),
    ...(post.rows ? rows.slice(0, n).map(telegramRow) : post.lines.slice(0, n).map(tg.esc)),
    ...(post.note ? [tg.esc(post.note)] : []),
    ...(url ? ['', `<a href="${tag(url, 'telegram')}">${tg.esc(pretty(url))}</a>`] : []),
  ].join('\n');

  return {
    text: forThreads,
    html,
    link: tag(cardUrl(url, rows.slice(0, n)), 'threads'),
    items: post.items.slice(0, n),
    collection: post.collection(n),
    ...(post.morning ? { morning: post.morning(n) } : {}),
  };
}

// В каких постах Threads стоит объявление: в них теперь номер, и когда человек просит убрать
// объявление, о выпуске надо сказать админу (см. unpublishLines в bot.js). Помним последние
// тридцать — дней пять.
const POSTS_KEY = 'rubric:threads';
const POSTS_MAX = 30;

async function threadsPosts() {
  try {
    const list = JSON.parse((await feedStats.getSetting(POSTS_KEY)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function rememberPost(id, title, items) {
  const entry = { id: String(id), title, items: items.map((item) => `${item.listingType}:${item.id}`) };
  await feedStats.setSetting(POSTS_KEY, JSON.stringify([...(await threadsPosts()), entry].slice(-POSTS_MAX)));
}

// [{ id, title, others }] — others: сколько ещё объявлений в том же посте.
async function postsWith(listingType, listingId) {
  const key = `${listingType}:${listingId}`;
  return (await threadsPosts())
    .filter((post) => post.items.includes(key))
    .map(({ id, title, items }) => ({ id, title, others: items.length - 1 }));
}

// Под выпуском в Telegram-группе — кнопка в WhatsApp-группу для общения (владелец, 18.12.2026:
// «если это Telegram — пусть даёт ссылку в WhatsApp»).
const CHAT_BUTTON = '👥 Общаться в WhatsApp-группе';
const chatButton = (url) => (url ? { reply_markup: { inline_keyboard: [[{ text: CHAT_BUTTON, url }]] } } : undefined);

// waChat(from) — ссылка на WhatsApp-группу с пометкой, откуда зовём, или пусто: группы нет.
async function publish(post, deps) {
  const chat = async (from) => (deps.waChat ? deps.waChat(from).catch(() => '') : '');
  const [forTelegram, forThreads, short] = await Promise.all(['telegram', 'threads', ''].map(chat));
  const { text, html, link, items, collection, morning } = render(post, deps.pretty, forThreads);
  const extra = chatButton(forTelegram);
  const [result, inChannel] = await Promise.all([
    social
      .shareRubric({
        text,
        ...(link ? { link } : {}),
        items,
        collection,
        cta: post.cta,
        morning,
        chat: short && deps.pretty(short),
        ...(post.toStory ? { onStory } : {}),
      })
      .catch((err) => ({ threads: { posted: false, reason: err.message }, instagram: null })),
    deps.channel
      ? deps
          .channel(html, extra)
          .then(() => true)
          .catch((err) => {
            console.error('[рубрики] в канал не ушло:', err.message);
            return false;
          })
      : false,
  ]);
  if (result.threads && result.threads.posted && items.length) {
    await rememberPost(result.threads.id, post.lead || post.head(items.length), items).catch((err) =>
      console.error('[рубрики] пост не запомнен:', err.message)
    );
  }
  return inChannel || [result.threads, result.instagram].some((r) => r && r.posted);
}

// Один обход: первая рубрика, чьё окно сейчас открыто и которая сегодня ещё не
// выходила. Одна за обход — две рубрики подряд в ленте выглядели бы потоком.
// Отметку «выпущено сегодня» ставим до выхода: перезапуск посреди выхода лучше
// потеряет рубрику, чем выложит её дважды. Не ответила база — отметку снимаем,
// и следующий обход попробует снова, пока окно открыто.
// Возвращает 'ok' | 'fail' | 'skip' или null, если выпускать нечего.
let busy = false;
async function tick(deps, now = Date.now()) {
  if (busy) return null;
  busy = true;
  try {
    const local = new Date(now + 6 * HOUR_MS);
    const hour = local.getUTCHours();
    const day = feedStats.today(now);
    for (const rubric of RUBRICS) {
      if (!ENABLED.includes(rubric.key) || !rubric.days.includes(local.getUTCDay())) continue;
      if (hour < rubric.hour || hour >= rubric.hour + LATE_HOURS) continue;
      const mark = `rubric:${rubric.key}`;
      if (!(await feedStats.claimSetting(mark, day))) continue;

      let post;
      try {
        post = await rubric.make({ ...deps, now });
      } catch (err) {
        console.error(`[рубрики] ${rubric.key}: выборка не удалась:`, err.message);
        await feedStats.setSetting(mark, '').catch(() => {});
        await feedStats.bump('rub.fail');
        return 'fail';
      }
      if (!post) {
        await feedStats.bump('rub.skip');
        return 'skip';
      }
      // Отметка уже стоит: упади выход молча — рубрика пропала бы без следа в
      // сводке. Повтора нет — часть площадок могла и выйти.
      const ok = await publish(post, deps).catch((err) => {
        console.error(`[рубрики] ${rubric.key}: выход не удался:`, err.message);
        return false;
      });
      await feedStats.bump(ok ? 'rub.ok' : 'rub.fail');
      return ok ? 'ok' : 'fail';
    }
    return null;
  } finally {
    busy = false;
  }
}

// deps — от бота: siteUrl(type) — адрес списка на сайте, pretty(url) — как его
// показать, channel(html) — пост в канал (null — канала нет).
function start(deps) {
  if (!ENABLED.length) return;
  const run = () => tick(deps).catch((err) => console.error('[рубрики]', err));
  setInterval(run, TICK_MS).unref();
  setTimeout(run, 90 * 1000).unref();
  console.log(`[рубрики] ${ENABLED.join(', ')}`);
}

module.exports = { tick, start, parseList, render, postsWith, RUBRICS, STORIES_ON };
