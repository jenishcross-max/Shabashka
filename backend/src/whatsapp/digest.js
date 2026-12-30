// Подборки в WhatsApp-канал по расписанию (см. channel.js) — чтобы канал жил
// каждый день: чем чаще в нём посты, тем охотнее WhatsApp показывает его в
// «Обновлениях» тем, кто на него ещё не подписан.
//
// Пять раз в день, в 9, 12, 15, 18 и 21 по Бишкеку (WA_HOURS). С 16 декабря 2026
// у каждого выпуска своё лицо (docs/plans/2026-12-16-instagram-whatsapp.md): до
// этого четыре поста из пяти были одинаковым списком «Свежие вакансии», а канал
// вырос с 58 до 785 подписчиков и стал самым быстрым. 9:00 — топ по зарплате,
// 12:00 и 18:00 — свежие вакансии, 15:00 — подработка, последний вечерний —
// оплата за смену, в воскресенье в 12:00 — сколько платят (см. kindOf). Не
// набралось на особый выпуск — выходят свежие вакансии: постов меньше не станет.
//
// Номеров в посте нет: в открытом канале их соберут спамеры, а звонок с карточки
// на сайте — тот самый переход, ради которого канал. У каждой строки своя ссылка
// с меткой w (см. sourceTag.js), по ней Метрика видит заходы из WhatsApp.
//
// Устроено как рубрики Telegram (см. telegram/rubrics.js): обход раз в 10 минут,
// слот занимается в базе до выхода, итог — в счётчиках сводки.
const feedStats = require('../telegram/feedStats');
const repo = require('../rubricsRepo');
const { payText } = require('../salaryUnit');
const { money } = require('../money');
const { tag } = require('../sourceTag');
const { clamp, plural } = require('../telegram/format');
const { morningHead, eveningHead, dayLabel } = require('../morning');
const { IGRA_TEXT, igraUrl } = require('../igra');

const HOUR_MS = 60 * 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
// Render проспал слот — выходим позже, но не дольше двух часов: дальше уже
// следующий слот.
const LATE_HOURS = 2;
const MIN_ITEMS = 3;
const LIMIT = 5;
const TITLE_MAX = 60;
const ORDERS_HOUR = 15;
const SLOT_KEY = 'wa:slot';
const CURSOR_KEY = 'wa:last_vacancy_id';
// Вакансии последнего топа — чтобы «Свежие» в 12:00 не повторили их же.
const SHOWN_KEY = 'wa:shown';
const DEFAULT_HOURS = [9, 12, 15, 18, 21];
// Сколько заказов в списке для группы (см. groupOrders).
const GROUP_LIMIT = 7;

// WA_HOURS — часы через запятую; off — ни одной; пусто — по умолчанию.
function parseHours(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return DEFAULT_HOURS;
  if (/^(off|no|нет|-)$/i.test(raw)) return [];
  const hours = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d{1,2}$/.test(s))
    .map(Number)
    .filter((h) => h <= 23);
  return [...new Set(hours)].sort((a, b) => a - b);
}
const HOURS = parseHours(process.env.WA_HOURS);

// Название — без разметки WhatsApp (*жирный*, _курсив_, ~зачёркнутый~) и без
// номера, если автор вписал его прямо в заголовок.
const plain = (title) =>
  String(title || '')
    .replace(/[*_~`]/g, '')
    .replace(/\+?\d[\d\s()-]{6,}\d/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s,;:—-]+$/, '');

const PAY = {
  vacancy: (item) => payText('vacancy', item.salary.min, item.salary.max),
  order: ({ parsed }) => payText('order', parsed.budget),
};
const MORE = { vacancy: 'Все вакансии', order: 'Все заказы' };
const FRESH_HEAD = '💼 Свежие вакансии';
// Объявления берём из чатов, и это надо говорить прямо (владелец, 20.12.2026: «как сделать
// так, чтобы меньше обманывать людей»). На сайте то же сказано у каждой карточки.
const WARNING = '⚠️ Объявления — из чатов и с сайта, авторов мы не проверяем. Не платите вперёд за работу.';

// Когда вышел заказ: вчерашний мог быть уже занят, и человек должен видеть это до звонка.
function whenOf({ at }, now) {
  if (!at) return '';
  const local = new Date(new Date(at).getTime() + 6 * HOUR_MS);
  const time = local.toISOString().slice(11, 16);
  if (dayLabel(at) === dayLabel(now)) return `сегодня ${time}`;
  return `${dayLabel(at) === dayLabel(now - 24 * HOUR_MS) ? 'вчера' : dayLabel(at)} ${time}`;
}

// Когда отдают деньги — только если это сказано в объявлении (см. payTerms.js).
const PAYOUT = { daily: 'деньги каждый день', later: 'деньги не каждый день' };

// Что выходит в этот слот.
const MORNING_LAST_HOUR = 11;
const EVENING_FROM_HOUR = 19;
const SALARIES_HOUR = 12;
function kindOf(slot, now) {
  if (slot === null) return 'fresh';
  if (slot === ORDERS_HOUR) return 'orders';
  if (slot === HOURS[0] && slot <= MORNING_LAST_HOUR) return 'top';
  if (slot === HOURS[HOURS.length - 1] && slot >= EVENING_FROM_HOUR) return 'evening';
  if (slot === SALARIES_HOUR && new Date(now + 6 * HOUR_MS).getUTCDay() === 0) return 'salaries';
  return 'fresh';
}

// Группа для общения (см. group.js) — в каждом посте, пока она есть. Владелец, 18.12.2026:
// «чтобы оттуда переходили в группу и там писали и общались». Сразу под объявлениями, а не
// последней строкой: выпуск — под 800 знаков, и низ длинного поста WhatsApp сворачивает.
async function groupLines({ groupUrl }) {
  const group = groupUrl ? await groupUrl() : '';
  return group ? ['👥 *Наша WhatsApp-группа* — свежие заказы утром и днём, советы, напарники:', group, ''] : [];
}

// Строка в конце — по кругу, от поста к посту: одну и ту же пять раз в день
// перестают читать. Бот и Telegram-группа — когда известен адрес сайта.
function tailFor(slot, now, { botUrl, telegramUrl, pretty }) {
  const tails = [
    'Перешлите тому, кто ищет работу 🙌',
    ...(botUrl ? [`🔔 Вакансии только по вашей профессии — в Telegram-боте: ${pretty(botUrl)}`] : []),
    ...(telegramUrl ? [`✈️ Вакансии сразу, как выходят, — в нашей Telegram-группе: ${telegramUrl}`] : []),
    'Пригодилось? Поставьте 👍 — будем знать, что вам интересно',
    WARNING,
  ];
  // Сдвиг на одну строку в день: в один и тот же час она каждый день другая, даже
  // когда строк столько же, сколько выпусков.
  const day = Math.floor((now + 6 * HOUR_MS) / (24 * HOUR_MS));
  return tails[(day + Math.max(0, HOURS.indexOf(slot))) % tails.length];
}

// heads — шапка: первая строка жирным (в WhatsApp это *звёздочки*). Сумма — тоже
// жирным и первой: за ней в подборку и идут. group — строки про группу (см. groupLines),
// igra — нужна ли строка про тест игры (см. ../igra.js), note(item) — что дописать к строке.
function render(type, heads, body, { group, tail, igra }, { siteUrl, pretty }, note = () => '') {
  const list = siteUrl(type);
  const link = (url) => pretty(tag(url, 'whatsapp'));
  const lines = [`*${heads[0]}*`, ...heads.slice(1), ''];
  if (Array.isArray(body)) {
    body.forEach((item, i) => {
      const pay = PAY[type](item);
      const what = [clamp(plain(item.parsed.title), TITLE_MAX), item.parsed.city].filter(Boolean).join(', ');
      const extra = note(item);
      lines.push(`${i + 1}. ${pay ? `*${pay}* — ` : ''}${what}${extra ? ` · ${extra}` : ''}`);
      if (list) lines.push(`👉 ${link(`${list}/${item.id}`)}`);
      lines.push('');
    });
  } else {
    lines.push(body, '');
  }
  lines.push(...group);
  if (list) lines.push(`${MORE[type]}: ${link(list)}`);
  if (list && igra) lines.push(`${IGRA_TEXT}: ${pretty(igraUrl(list, 'whatsapp'))}`);
  lines.push(tail);
  return lines.join('\n');
}

const enough = (items) => (items.length < MIN_ITEMS ? null : items);

async function topItems() {
  return enough(await repo.topSalary({ days: 1 })) || enough(await repo.topSalary({ days: 2 }));
}

// За сутки мало — за двое, и в шапке так и сказано.
async function orderList() {
  const day = enough(await repo.freshOrders({ limit: LIMIT }));
  const items = day || enough(await repo.freshOrders({ hours: 48, limit: LIMIT }));
  return items && { items, head: `Заказы за ${day ? 'сутки' : 'двое суток'}` };
}

// Список настоящих заказов для WhatsApp-группы (см. tick в group.js): там почти одни
// соискатели, и весь день спрашивают «жумуш барбы?». shown — что уже показывали. null — новых
// меньше трёх.
async function groupOrders(deps, { shown = [], now = Date.now() } = {}) {
  const fresh = await repo.freshOrders({ limit: GROUP_LIMIT + shown.length });
  const items = enough(fresh.filter((item) => !shown.includes(item.id)).slice(0, GROUP_LIMIT));
  if (!items) return null;
  const heads = ['🧰 Свежие заказы за сутки', '📞 Номер — по ссылке · Номери шилтемеде'];
  const text = render('order', heads, items, { group: [], tail: WARNING }, deps, (item) => whenOf(item, now));
  return { text, ids: items.map((item) => item.id) };
}

// Новее прошлой подборки и без тех, что уже были в топе. Без повторов на выпуск
// не набралось — лучше с повтором, чем пропуск.
async function freshItems() {
  const afterId = Number(await feedStats.getSetting(CURSOR_KEY)) || 0;
  const shown = new Set(String((await feedStats.getSetting(SHOWN_KEY)) || '').split(',').map(Number));
  const items = await repo.freshVacancies({ afterId, limit: LIMIT * 2 });
  const unseen = items.filter((item) => !shown.has(item.id));
  return enough((unseen.length < MIN_ITEMS ? items : unseen).slice(0, LIMIT));
}

// «Предлагают», а не «платят»: это зарплата «от» из объявлений, медиана — как в
// рубрике Threads (см. salaries в telegram/rubrics.js).
async function salariesBody() {
  const rows = await repo.salaryStats();
  if (rows.length < MIN_ITEMS) return null;
  const total = rows.reduce((sum, row) => sum + row.n, 0);
  return [
    ...[...rows].sort((a, b) => b.median - a.median).map((row) => `*${money(row.median)} сом* — ${row.category}`),
    '',
    `Зарплата «от» — середина по ${total} ${plural(total, ['вакансии', 'вакансиям', 'вакансиям'])} за месяц: половина предлагает больше, половина — меньше.`,
  ].join('\n');
}

// Пост для слота или null, если подборки не набралось. cursor — докуда дошли по
// свежим вакансиям, shown — что было в топе: пишем только после выхода.
async function make(deps, slot, now = Date.now()) {
  const kind = kindOf(slot, now);
  const foot = { group: await groupLines(deps), tail: tailFor(slot, now, deps), igra: kind === 'evening' };
  const lead = { top: morningHead(now), evening: eveningHead(now) }[kind];
  if (kind === 'orders') {
    const list = await orderList();
    if (!list) return null;
    return { text: render('order', ['🧰 Свежая подработка', list.head], list.items, foot, deps, (item) => whenOf(item, now)) };
  }
  if (kind === 'salaries') {
    const body = await salariesBody();
    if (body) return { text: render('vacancy', ['📊 Сколько предлагают в Бишкеке'], body, foot, deps) };
  }
  if (kind === 'top' || kind === 'evening') {
    const items = kind === 'top' ? await topItems() : enough(await repo.dailyPay({ hours: 24 }));
    if (items) {
      const n = items.length;
      const head =
        kind === 'top'
          ? `💰 Топ-${n} ${plural(n, ['вакансия', 'вакансии', 'вакансий'])} дня по зарплате`
          : '💵 Оплата за смену';
      const note = (item) => (kind === 'evening' && PAYOUT[item.payout]) || '';
      return { text: render('vacancy', [lead, head], items, foot, deps, note), shown: items.map((item) => item.id) };
    }
  }
  const items = await freshItems();
  if (!items) return null;
  return {
    text: render('vacancy', lead ? [lead, FRESH_HEAD] : [FRESH_HEAD], items, foot, deps),
    cursor: Math.max(...items.map((item) => item.id)),
  };
}

// Отправить готовую подборку. Возвращает 'ok' | 'skip' | 'fail'.
async function send(deps, post) {
  if (!post) {
    await feedStats.bump('wa.skip');
    return 'skip';
  }
  try {
    await deps.post(post.text);
  } catch (err) {
    console.error('[whatsapp] подборка не вышла:', err.message);
    await feedStats.bump('wa.fail');
    return 'fail';
  }
  if (post.cursor) await feedStats.setSetting(CURSOR_KEY, post.cursor).catch(() => {});
  if (post.shown) await feedStats.setSetting(SHOWN_KEY, post.shown.join(',')).catch(() => {});
  await feedStats.bump('wa.ok');
  return 'ok';
}

const failed = async (err) => {
  console.error('[whatsapp] выборка не удалась:', err.message);
  await feedStats.bump('wa.fail');
  return 'fail';
};

// Подборка вне расписания (/whatsapp now): вакансии.
async function publish(deps) {
  let post;
  try {
    post = await make(deps, null);
  } catch (err) {
    return failed(err);
  }
  return send(deps, post);
}

// Один обход. Слот занимаем до выхода: перезапуск посреди выхода лучше потеряет
// подборку, чем выложит её дважды. Не ответила база — слот освобождаем, и
// следующий обход попробует снова. null — выпускать сейчас нечего.
let busy = false;
async function tick(deps, now = Date.now()) {
  if (busy || !HOURS.length) return null;
  busy = true;
  try {
    const hour = new Date(now + 6 * HOUR_MS).getUTCHours();
    const slot = [...HOURS].reverse().find((h) => h <= hour && hour < h + LATE_HOURS);
    if (slot === undefined) return null;
    if (!(await feedStats.claimSetting(SLOT_KEY, `${feedStats.today(now)} ${slot}`))) return null;
    let post;
    try {
      post = await make(deps, slot, now);
    } catch (err) {
      await feedStats.setSetting(SLOT_KEY, '').catch(() => {});
      return failed(err);
    }
    return await send(deps, post);
  } finally {
    busy = false;
  }
}

// deps — от бота: siteUrl(type) — адрес списка на сайте, pretty(url) — как его
// показать, post(text) — отправка в канал (channel.post), groupUrl() — ссылка на
// группу для общения (пусто — группы нет), botUrl — ссылка на бота, telegramUrl —
// на Telegram-группу, готовая к показу.
function start(deps) {
  if (!HOURS.length) return;
  const run = () => tick(deps).catch((err) => console.error('[whatsapp]', err));
  setInterval(run, TICK_MS).unref();
  setTimeout(run, 2 * 60 * 1000).unref();
  console.log(`[whatsapp] подборки в ${HOURS.join(', ')} (в ${ORDERS_HOUR} — подработка)`);
}

module.exports = { tick, publish, groupOrders, start, parseHours, HOURS, ORDERS_HOUR };
