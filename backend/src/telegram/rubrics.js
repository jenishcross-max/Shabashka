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
const { morningHead, eveningHead, dayLabel } = require('../morning');

const HOUR_MS = 60 * 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
// Проспали час выхода (Render засыпает) — выходим позже, но в пределах трёх
// часов: топ «дня» к вечеру уже не топ дня.
const LATE_HOURS = 3;
// Меньше трёх — не подборка: рубрика в этот день пропускается.
const MIN_ITEMS = 3;
const TITLE_MAX = 40;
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

const numbered = (items, describe) =>
  items.map((item, i) => `${i + 1}. ${clamp(item.parsed.title, TITLE_MAX)} — ${describe(item)}`);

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
        lines: numbered(items, salaryAndCity),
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
        lines: numbered(items, ({ parsed }) => [payText('order', parsed.budget), parsed.city].filter(Boolean).join(', ')),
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
        lines: numbered(items, salaryAndCity),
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
        lines: numbered(items, salaryAndCity),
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
        lines: numbered(items, dailyText),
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

// Текст для Threads и HTML для Telegram. Не влезает в 500 знаков Threads —
// убираем строки с конца, но не меньше трёх. В Telegram строки «подпишись» нет
// (его читают уже вступившие), а ссылка — тегом: кириллический адрес Telegram
// сам не подсвечивает. Метка площадки (см. sourceTag.js): в тексте — Threads
// (в Instagram текст рубрики не уходит), в теге — Telegram. chat — ссылка на WhatsApp-группу
// для Threads (владелец, 18.12.2026: «пусть в Threads знают, что у нас есть WhatsApp-группа»).
// Ради неё список не укорачиваем: не влезла — уступает число за сутки (spare), потом слова
// вокруг ссылки, а если и так тесно — строки нет.
function render(post, pretty = (url) => url, chat = '') {
  const url = post.more && post.more.url;
  // lead — строка над заголовком: «☕ Утро на Шабашке · дата» у утреннего топа.
  const body = (n, note = post.note) => [
    ...(post.lead ? [post.lead] : []),
    post.head(n),
    '',
    ...post.lines.slice(0, n),
    ...(note ? [note] : []),
  ];
  const list = url ? [`${post.more.label} — ${pretty(tag(url, 'threads'))}`] : [];
  const text = (n, calls = [], note = post.note) => [...body(n, note), '', ...list, ...calls, post.tail].join('\n');
  let n = post.lines.length;
  while (n > MIN_ITEMS && weight(text(n)) > THREADS_LIMIT) n -= 1;
  const notes = post.spare ? [post.note, ''] : [post.note];
  const withChat = (chat ? ['Обсудить — в нашей WhatsApp-группе', 'WhatsApp-группа'] : [])
    .flatMap((words) => notes.map((note) => text(n, [`👥 ${words}: ${pretty(chat)}`], note)))
    .find((t) => weight(t) <= THREADS_LIMIT);
  const link = url ? `\n\n<a href="${tag(url, 'telegram')}">${tg.esc(pretty(url))}</a>` : '';
  return {
    text: withChat || text(n),
    html: `${tg.esc(body(n).join('\n'))}${link}`,
    items: post.items.slice(0, n),
    collection: post.collection(n),
    ...(post.morning ? { morning: post.morning(n) } : {}),
  };
}

// Под выпуском в Telegram-группе — кнопка в WhatsApp-группу для общения (владелец, 18.12.2026:
// «если это Telegram — пусть даёт ссылку в WhatsApp»).
const CHAT_BUTTON = '👥 Общаться в WhatsApp-группе';
const chatButton = (url) => (url ? { reply_markup: { inline_keyboard: [[{ text: CHAT_BUTTON, url }]] } } : undefined);

// waChat(from) — ссылка на WhatsApp-группу с пометкой, откуда зовём, или пусто: группы нет.
async function publish(post, deps) {
  const chat = async (from) => (deps.waChat ? deps.waChat(from).catch(() => '') : '');
  const [forTelegram, forThreads, short] = await Promise.all(['telegram', 'threads', ''].map(chat));
  const { text, html, items, collection, morning } = render(post, deps.pretty, forThreads);
  const extra = chatButton(forTelegram);
  const [result, inChannel] = await Promise.all([
    social
      .shareRubric({
        text,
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

module.exports = { tick, start, parseList, render, RUBRICS, STORIES_ON };
