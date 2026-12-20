const db = require('./db');
const spam = require('./spam');
const { isSeekerListing } = require('./seekers');
const { payout, loose } = require('./payTerms');

// Выборки для рубрик (см. telegram/rubrics.js): утренний топ по зарплате,
// дневная подработка, подборка для студентов и воскресная сводка зарплат. Всё —
// из уже опубликованного на сайте; примеры (is_example) не берём.
//
// Сетевой найм и «Ищу работу», поданные на сайте, с сайта не снимаем (решает админ,
// см. spam.forbidden), но и в посты подписчикам не берём: до 6 декабря 2026 они
// стояли в подборках рядом с работой. Проверяем уже выбранное, поэтому из базы
// берём с запасом.
const SPARE = 4;
const decent = (row) =>
  !isSeekerListing(row) &&
  // За рекламу заплачено: сетевой маркетинг в ней можно (см. spam.check).
  !spam.check([row.title, row.description, row.requirements, row.conditions].filter(Boolean).join('\n'), {
    ad: row.is_ad,
  });

// Один текст под разными номерами — одна строка: 20 декабря 2026 магазин бытовой техники висел
// шестью карточками, и свежие вакансии выглядели больше, чем есть. Номера и знаки не считаем;
// текст слишком короткий — сверяем вместе с названием.
const letters = (text) =>
  String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}]+/gu, '');
function textKey({ title, description }) {
  const body = letters(description);
  return body.length >= 40 ? body.slice(0, 120) : `${String(title || '').trim().toLowerCase()}|${body}`;
}

// Что из выбранного идёт в пост.
function pick(rows, limit = rows.length) {
  const seen = new Set();
  return rows
    .filter((row) => {
      if (!decent(row)) return false;
      const key = textKey(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

const textOf = (row) => [row.title, row.description, row.conditions].filter(Boolean).join('\n');

// Зарплату выше считаем ошибкой разбора: «300000» вместо «30000» первым номером
// топа — враньё на всю ленту.
const SALARY_MAX = 300000;
// В сводку зарплат — только похожее на месячную: «1500 в день» среди окладов
// утащило бы середину вниз.
const MONTHLY_MIN = 10000;

// В том виде, в каком объявление ждёт ролик (см. runBatch в social/index.js),
// плюс зарплата целиком — для строки поста.
const vacancy = (row) => ({
  id: row.id,
  listingType: 'vacancy',
  salary: { min: row.salary_min, max: row.salary_max },
  payout: payout(textOf(row)),
  parsed: {
    title: row.title,
    description: row.description,
    category: row.category,
    city: row.city,
    budget: row.salary_min,
    phone: row.phone,
    for_students: row.for_students,
  },
});

const order = (row) => ({
  id: row.id,
  listingType: 'order',
  at: row.fresh_at,
  parsed: {
    title: row.title,
    description: row.description,
    category: row.category,
    city: row.city,
    budget: row.budget,
    phone: row.phone,
    for_students: row.for_students,
  },
});

// Одно объявление на номер: работодатель с пятью одинаковыми объявлениями занял
// бы всю подборку. Внутри номера — лучшее по order, снаружи — по нему же. Номера
// нет — у рекламы «как есть» это пустая строка, не NULL: без NULLIF все такие
// объявления слиплись бы в одно.
const WHO = "COALESCE(NULLIF(whatsapp_phone, ''), id::text)";
const VACANCY_FIELDS = `id, title, description, category, city, salary_min, salary_max,
       whatsapp_phone AS phone, for_students, created_at, requirements, conditions,
       EXISTS (SELECT 1 FROM imported_listings il WHERE il.vacancy_id = vacancies.id AND il.is_ad) AS is_ad`;

// «От 100 000» сдельно или «в среднем» работодатель не обещает — в топе такие стояли первыми. А
// ставку за день с окладом за месяц не сравнить. Твёрдых окладов не набралось на выпуск — берём
// как есть: постов меньше не станет.
const FIRM_MIN = 3;
async function topSalary({ days = 2, limit = 5 } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (${WHO}) ${VACANCY_FIELDS}
         FROM vacancies
        WHERE status = 'open' AND NOT is_example AND salary_min BETWEEN 1 AND $3
          AND created_at > NOW() - make_interval(days => $1)
        ORDER BY ${WHO}, salary_min DESC
     ) v ORDER BY salary_min DESC LIMIT $2`,
    [days, limit * SPARE, SALARY_MAX]
  );
  const items = pick(rows);
  const firm = items.filter((row) => row.salary_min > DAILY_MAX && !loose(textOf(row)));
  return (firm.length < FIRM_MIN ? items : firm).slice(0, limit).map(vacancy);
}

async function forStudents({ days = 2, limit = 5 } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (${WHO}) ${VACANCY_FIELDS}
         FROM vacancies
        WHERE status = 'open' AND NOT is_example AND for_students
          AND created_at > NOW() - make_interval(days => $1)
        ORDER BY ${WHO}, created_at DESC
     ) v ORDER BY created_at DESC LIMIT $2`,
    [days, limit * SPARE]
  );
  return pick(rows, limit).map(vacancy);
}

// Повтор заказа из чата поднимает старую карточку (см. publish в telegram/imports.js)
// — она снова свежая, поэтому смотрим и на поднятие.
async function freshOrders({ hours = 24, limit = 5 } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (${WHO}) id, title, description, category, city, budget,
              whatsapp_phone AS phone, for_students, COALESCE(bumped_at, created_at) AS fresh_at,
              EXISTS (SELECT 1 FROM imported_listings il WHERE il.order_id = orders.id AND il.is_ad) AS is_ad
         FROM orders
        WHERE status = 'open' AND NOT is_example
          AND COALESCE(bumped_at, created_at) > NOW() - make_interval(hours => $1)
        ORDER BY ${WHO}, fresh_at DESC
     ) o ORDER BY fresh_at DESC LIMIT $2`,
    [hours, limit * SPARE]
  );
  return pick(rows, limit).map(order);
}

// Свежие вакансии для WhatsApp-канала (см. whatsapp/digest.js): новее прошлой
// подборки (afterId — курсор), но не старше суток — после долгого молчания канал
// не вываливает позавчерашнее. Свежие сверху.
async function freshVacancies({ afterId = 0, hours = 24, limit = 5 } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (${WHO}) ${VACANCY_FIELDS}
         FROM vacancies
        WHERE status = 'open' AND NOT is_example AND id > $1
          AND created_at > NOW() - make_interval(hours => $2)
        ORDER BY ${WHO}, id DESC
     ) v ORDER BY id DESC LIMIT $3`,
    [afterId, hours, limit * SPARE]
  );
  return pick(rows, limit).map(vacancy);
}

// Середина зарплат «от» по категориям: медиана, а не среднее — одна вакансия
// «от 200 000» не должна поднимать всю профессию. «Другое» не показываем: это
// не профессия, и сказать про неё «столько платят» нечего. Закрытые за месяц
// вакансии считаем — платили и по ним; а перепост того же работодателя с той же
// зарплатой — один раз: иначе один упорный работодатель и есть «медиана».
async function salaryStats({ city = 'Бишкек', days = 30, minCount = 5, limit = 5 } = {}) {
  const { rows } = await db.query(
    `SELECT category, COUNT(*)::int AS n,
            (percentile_cont(0.5) WITHIN GROUP (ORDER BY salary_min))::int AS median
       FROM (
         SELECT DISTINCT ${WHO} AS who, category, salary_min
           FROM vacancies
          WHERE NOT is_example AND city = $1 AND category <> 'Другое'
            AND salary_min BETWEEN $2 AND $3
            AND created_at > NOW() - make_interval(days => $4)
       ) v
      GROUP BY category
     HAVING COUNT(*) >= $5
      ORDER BY n DESC
      LIMIT $6`,
    [city, MONTHLY_MIN, SALARY_MAX, days, minCount, limit]
  );
  return rows;
}

// Вечерние рубрики (см. telegram/rubrics.js, аудит 12 ноября 2026).

// Профессии спроса — склад, стройка, офис: свежие сверху, по одной на номер.
async function byCategories(categories, { hours = 24, limit = 5 } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (${WHO}) ${VACANCY_FIELDS}
         FROM vacancies
        WHERE status = 'open' AND NOT is_example AND category = ANY($1::text[])
          AND created_at > NOW() - make_interval(hours => $2)
        ORDER BY ${WHO}, created_at DESC
     ) v ORDER BY created_at DESC LIMIT $3`,
    [categories, hours, limit * SPARE]
  );
  return pick(rows, limit).map(vacancy);
}

// Оплата за смену: сумма меньше 5 000 сом — месячной зарплаты такой не бывает,
// значит это смена или день. Меньше 300 — ошибка разбора («10 сом»), не берём.
// Когда отдают деньги — другое дело (payout): раз в неделю или месяц — в конец списка.
const DAILY_MIN = 300;
const DAILY_MAX = 4999;
async function dailyPay({ hours = 24, limit = 5 } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (${WHO}) ${VACANCY_FIELDS}
         FROM vacancies
        WHERE status = 'open' AND NOT is_example AND salary_min BETWEEN $1 AND $2
          AND created_at > NOW() - make_interval(hours => $3)
        ORDER BY ${WHO}, salary_min DESC
     ) v ORDER BY salary_min DESC LIMIT $4`,
    [DAILY_MIN, DAILY_MAX, hours, limit * SPARE]
  );
  const items = pick(rows).map(vacancy);
  const later = items.filter((item) => item.payout === 'later');
  return [...items.filter((item) => item.payout !== 'later'), ...later].slice(0, limit);
}

// Сколько вакансий вышло за сутки — живое число на утреннем выпуске.
async function countFresh({ hours = 24 } = {}) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM vacancies
      WHERE status = 'open' AND NOT is_example AND created_at > NOW() - make_interval(hours => $1)`,
    [hours]
  );
  return rows[0].n;
}

// Сколько нового на сайте — для строк «подпишись» и «все N за сутки» (см. social/follow.js и
// social/more.js). По карточкам, а не по сообщениям из чатов: повтор поднимает старую карточку,
// и 19 декабря 2026 бот насчитал 50 вакансий там, где новых было 26.
async function freshCounts({ hours = 24 } = {}) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM orders
      WHERE status = 'open' AND NOT is_example AND created_at > NOW() - make_interval(hours => $1)`,
    [hours]
  );
  return { vacancy: await countFresh({ hours }), order: rows[0].n };
}

module.exports = {
  freshCounts,
  topSalary,
  forStudents,
  freshOrders,
  freshVacancies,
  salaryStats,
  byCategories,
  dailyPay,
  countFresh,
};
