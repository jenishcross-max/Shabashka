// Старые объявления из чатов закрываются сами. В октябре 2026 38% открытых
// вакансий были старше месяца (см. docs/research/2026-10-18-marketing-research.md):
// человек звонил, а место давно занято, — и больше на сайт не возвращался.
// Объявление из чата никто не закроет: автор о сайте не знает.
//
// Срок считается от последнего поднятия, если оно было. Не трогаем:
// - поданное на сайте — его автор закрывает и поднимает сам;
// - закреплённое — за него заплатили.
// Закрытое пропадает из ленты и sitemap, а по старой ссылке из Threads человек
// видит «Закрыта», а не звонит впустую.
//
// Тем же проходом:
// - копии одной вакансии или заказа закрываются (closeRepeats);
// - опубликованное заново проверяется фильтром мошенников (spamSweep.auto).
const db = require('./db');
const { invalidate } = require('./cache');
const spamSweep = require('./spamSweep');
const { seeksWork } = require('./seekers');
const { titleKey } = require('./telegram/imports');
const feedStats = require('./telegram/feedStats');

// Вакансия — две недели, разовый заказ — одна. До 21 декабря 2026 было три и две, и владелец
// заметил, что «там очень много старых»: 141 вакансия из 461 висела дольше двух недель. Кто ещё
// набирает, пишет в группу снова — и карточка поднимается, срок идёт заново.
const VACANCY_DAYS = 14;
const ORDER_DAYS = 7;
const EVERY_MS = 60 * 60 * 1000;

// За проход бот правит не больше 40 постов (CLOSED_EDITS_MAX в bot.js), и пост, которому места не
// хватило, остался бы с номером. Поэтому закрываем порциями, сначала старое, остальное — через час.
const PER_PASS = { vacancies: 30, orders: 10 };

const closeIn = async (table, days) =>
  (
    await db.query(
      `UPDATE ${table} SET status = 'closed'
        WHERE id IN (
          SELECT id FROM ${table}
           WHERE status = 'open' AND is_imported AND pinned = 0
             AND COALESCE(bumped_at, created_at) < NOW() - make_interval(days => $1::int)
           ORDER BY COALESCE(bumped_at, created_at), id LIMIT $2)
        RETURNING id`,
      [days, PER_PASS[table]]
    )
  ).rows.map((row) => row.id);

// Что делать с закрытым: бот правит пост в группе на «⛔ Набор закрыт»
// (аудит 10.12, п.9). Сам модуль о Telegram не знает — хук ставит бот.
let onClosed = async () => {};
function setOnClosed(fn) {
  onClosed = typeof fn === 'function' ? fn : async () => {};
}

// Закрыли на сайте кнопкой: пост в группе — тоже на «⛔ Набор закрыт». Перед удалением — дождаться:
// по удалённой карточке пост уже не найти. Ошибок наверх не отдаёт.
function closedOnSite(type, id) {
  return onClosed({ vacancy: [], order: [], [type]: [id] }).catch((err) =>
    console.error('[закрыто] пост не поправить:', err.message)
  );
}

async function closeStale() {
  const vacancyIds = await closeIn('vacancies', VACANCY_DAYS);
  const orderIds = await closeIn('orders', ORDER_DAYS);
  const vacancies = vacancyIds.length;
  const orders = orderIds.length;
  if (vacancies || orders) {
    invalidate('home:');
    console.log(`[свежесть] закрыл старые объявления из чатов: вакансий ${vacancies}, заказов ${orders}`);
    await onClosed({ vacancy: vacancyIds, order: orderIds }).catch((err) =>
      console.error('[свежесть] посты закрытых не поправить:', err.message)
    );
  }
  return { vacancies, orders };
}

// Группы, которые владелец 19 декабря 2026 велел убрать и где при замере один автор публиковал
// десятки чужих номеров (README, «Откуда берём вакансии»). Новое оттуда не идёт, но вышедшее за
// 16–19 декабря висело бы ещё до января, и людям по этим номерам отвечали «я такого не выкладывал».
// Закрываем, если объявления нет и в одной из оставшихся групп. Реклама и закреплённое — не отсюда.
const REMOVED_GROUPS = ['Jumush_BishkekKg', 'shveyiabishkek', 'shveya_bishkekkg'];
const GOOD_GROUPS = ['Rabota_Bishkeke', 'bishkek_jumush', 'bishkekcareer'];
const fromGroups = (groups) => `^https?://t\\.me/(${groups.join('|')})/`;

async function closeRemoved() {
  const ids = {};
  for (const [table, link] of TABLES) {
    const { rows } = await db.query(
      `UPDATE ${table} SET status = 'closed'
        WHERE id IN (
          SELECT c.id FROM ${table} c
           WHERE c.status = 'open' AND c.is_imported AND c.pinned = 0
             AND EXISTS (SELECT 1 FROM imported_listings il WHERE il.${link} = c.id AND il.source_link ~* $1)
             AND NOT EXISTS (SELECT 1 FROM imported_listings il WHERE il.${link} = c.id AND (il.is_ad OR il.source_link ~* $2))
           ORDER BY c.id DESC LIMIT $3)
        RETURNING id`,
      [fromGroups(REMOVED_GROUPS), fromGroups(GOOD_GROUPS), PER_PASS[table]]
    );
    ids[table] = rows.map((row) => row.id);
  }
  const closed = ids.vacancies.length + ids.orders.length;
  if (!closed) return 0;
  invalidate('home:');
  console.log(`[свежесть] закрыл объявления из убранных групп: ${closed}`);
  await onClosed({ vacancy: ids.vacancies, order: ids.orders }).catch((err) =>
    console.error('[свежесть] посты закрытых не поправить:', err.message)
  );
  return closed;
}

// Копии одной вакансии из чатов: тот же номер (последние 9 цифр — «0508…» и
// «+996 508…» один номер) и тот же заголовок. 12 ноября 2026 таких было 961 из
// 2104 открытых, по 20–40 с одного номера, и в разделе «Для студентов» 21 из 51
// — одно и то же «Продавец-консультант». Новых копий больше не будет (повтор
// поднимает старую карточку, см. repeatOf в telegram/imports.js), а висящие
// закрываем: остаётся последняя поднятая или созданная, импорты копий
// переходят на неё — «🔎 Найти» по старому посту снимет её.
// Не трогаем, как и выше, поданное на сайте и закреплённое, а ещё объявления без
// номера. С 6 декабря 2026 так же закрываются копии заказов.
//
// Платная реклама — мягче: рекламодатель присылает её снова, каждый раз новой
// карточкой. Старую закрываем, только когда ей больше AD_DAYS, впереди нет
// поднятий (см. adRaises.js) и висит копия посвежее. Импорт остаётся при ней: в
// «📣 Реклама» это отдельные рекламы.
const AD_DAYS = 7;
const TABLES = [
  ['vacancies', 'vacancy_id'],
  ['orders', 'order_id'],
];

async function closeRepeats() {
  let closed = 0;
  for (const [table, link] of TABLES) closed += await closeCopies(table, link);
  if (!closed) return 0;
  invalidate('home:');
  console.log(`[свежесть] закрыл копии объявлений из чатов: ${closed}`);
  await feedStats.bump('tidy.repeats', closed);
  return closed;
}

async function closeCopies(table, link) {
  const { rows } = await db.query(
    `SELECT v.id, v.title, v.whatsapp_phone, ad.is_ad, ad.busy FROM ${table} v
       LEFT JOIN LATERAL (
         SELECT true AS is_ad,
                bool_or(il.created_at > NOW() - make_interval(days => $1::int)
                        OR EXISTS (SELECT 1 FROM ad_raises r
                                    WHERE r.import_id = il.id AND r.status IN ('pending', 'running'))) AS busy
           FROM imported_listings il WHERE il.${link} = v.id AND il.is_ad
         HAVING COUNT(*) > 0
       ) ad ON true
      WHERE v.status = 'open' AND v.is_imported AND v.pinned = 0
      ORDER BY COALESCE(v.bumped_at, v.created_at) DESC, v.id DESC`,
    [AD_DAYS]
  );
  const keepers = new Map();
  const seen = new Set(); // и реклама, и обычные
  const closing = [];
  const oldAds = [];
  for (const row of rows) {
    const phone = String(row.whatsapp_phone || '').replace(/\D/g, '').slice(-9);
    const title = titleKey(row.title);
    if (phone.length < 9 || !title) continue;
    const key = `${phone}|${title}`;
    const newer = seen.has(key);
    seen.add(key);
    if (row.is_ad) {
      if (newer && !row.busy) oldAds.push(row.id);
      continue;
    }
    if (keepers.has(key)) closing.push([row.id, keepers.get(key)]);
    else keepers.set(key, row.id);
  }
  if (!closing.length && !oldAds.length) return 0;
  const ids = closing.map(([id]) => id);
  const keep = closing.map(([, id]) => id);
  await db.query(
    `UPDATE imported_listings il SET ${link} = m.keep
       FROM unnest($1::int[], $2::int[]) AS m(id, keep) WHERE il.${link} = m.id`,
    [ids, keep]
  );
  const done = await db.query(`UPDATE ${table} SET status = 'closed' WHERE id = ANY($1::int[])`, [[...ids, ...oldAds]]);
  return done.rowCount || 0;
}

// «Жумуш керек, 3 балабыз» 1 января 2027 вышло заказом «Нужны 3 парня на завтра»: человек сам искал
// работу, а ему звонили. Новое такое не выходит (см. seekers.js), а вышедшее раньше сверяем с самим
// сообщением — один раз: админ мог открыть карточку снова. Реклама и закреплённое — не отсюда.
const SEEKERS_KEY = 'seekers.sweep';
const SEEKERS_RULES = '1'; // поправили слова в seekers.js — поднимите, и проход повторится

async function closeSeekers() {
  if ((await feedStats.getSetting(SEEKERS_KEY)) === SEEKERS_RULES) return 0;
  const found = {};
  for (const [table, link] of TABLES) {
    const { rows } = await db.query(
      `SELECT c.id, array_agg(il.raw_text) AS texts FROM ${table} c
         JOIN imported_listings il ON il.${link} = c.id
        WHERE c.status = 'open' AND c.is_imported AND c.pinned = 0
        GROUP BY c.id
       HAVING NOT bool_or(il.is_ad)
        ORDER BY c.id DESC`
    );
    // Пачка или повтор: хоть одно сообщение зовёт работника — карточка честная.
    found[table] = rows.filter((row) => row.texts.every(seeksWork)).map((row) => row.id);
  }
  for (const [table] of TABLES) {
    await db.query(`UPDATE ${table} SET status = 'closed' WHERE id = ANY($1::int[])`, [found[table]]);
  }
  await feedStats.setSetting(SEEKERS_KEY, SEEKERS_RULES);
  const closed = found.vacancies.length + found.orders.length;
  if (!closed) return 0;
  invalidate('home:');
  console.log(`[свежесть] закрыл просьбы о работе, вышедшие вакансиями и заказами: ${closed}`);
  await onClosed({ vacancy: found.vacancies, order: found.orders }).catch((err) =>
    console.error('[свежесть] посты закрытых не поправить:', err.message)
  );
  return closed;
}

// Сразу при старте и раз в час. Ночью сервис спит (см. keepalive.js) — значит,
// проход просто случится утром.
function start() {
  const run = async () => {
    for (const [name, step] of [
      ['свежесть', closeStale],
      ['убранные группы', closeRemoved],
      ['ищут работу', closeSeekers],
      ['копии', closeRepeats],
      ['фильтр', spamSweep.auto],
    ]) {
      await step().catch((err) => console.error(`[${name}]`, err.message));
    }
  };
  run();
  setInterval(run, EVERY_MS).unref();
}

module.exports = { closeStale, closeRepeats, closeRemoved, closeSeekers, closedOnSite, start, setOnClosed, VACANCY_DAYS, ORDER_DAYS };
