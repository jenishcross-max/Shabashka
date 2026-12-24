// Поиск по видам работ (serviceWorks.js) в базе: заказы, вакансии, услуги. Отдельного столбца у работы нет —
// Postgres сам читает текст объявления теми же выражениями, что и код.
//
// Что читаем. Заказ — название и описание: «Нужны 3 парня», а «шпатлёвка» — ниже. Вакансию — только название:
// «продавец обоев и кафеля» в описании обои не клеит. Услугу — название и прайс, а у объявлений из чатов прайса
// нет, там — описание.
const db = require('./db');
const { cached } = require('./cache');
const { GROUPS, WORKS, byCode, worksOf, sqlText, groupPattern } = require('./serviceWorks');

const SOURCES = {
  orders: { from: 'orders', where: "orders.status = 'open'", text: ['orders.title', 'orders.description'] },
  vacancies: { from: 'vacancies', where: "vacancies.status = 'open'", text: ['vacancies.title'] },
  services: {
    from: 'ads',
    where: "ads.status = 'open' AND ads.kind = 'service'",
    text: ['ads.title', "CASE WHEN ads.prices = '[]'::jsonb THEN ads.description ELSE ads.prices::text END"],
    group: 'ads.category',
  },
};
const KINDS = Object.keys(SOURCES);

// Группа целиком. У услуги рубрику выбрал сам мастер или бот — общие слова не нужны; а в заказе «нужен сантехник»
// и есть вся группа.
const patternOfGroup = (kind, id) => groupPattern(id, { wide: !SOURCES[kind].group });

// Условие для списка: work — работа или группа; незнакомое — null, фильтра нет.
function filter(kind, work, add) {
  const { text, group } = SOURCES[kind];
  const body = sqlText(...text);
  if (byCode.has(work)) return `${body} ~ ${add(byCode.get(work).source)}`;
  if (!GROUPS.some(({ id }) => id === work)) return null;
  const pattern = patternOfGroup(kind, work);
  const parts = [group && `${group} = ${add(work)}`, pattern && `${body} ~ ${add(pattern)}`].filter(Boolean);
  return parts.length ? `(${parts.join(' OR ')})` : null;
}

// Поиск словами: «шпатлевка» находит и «Шпаклёвку». Работы не узнали — null, ищем просто по буквам.
function matching(kind, q, add) {
  const works = worksOf(q);
  return works.length ? `(${works.map(({ code }) => filter(kind, code, add)).join(' AND ')})` : null;
}

// Сколько открытых объявлений в каждой работе и группе — для плиток и фильтров: { repair: 5, putty: 2, … }, без нулей.
// Выражения перебираем снаружи, а тексты — внутри: Postgres держит готовыми только 32 выражения, и наоборот он
// собирал бы каждое заново на каждой строке. Числа отстают до десяти минут — сами списки всегда свежие.
const TTL_MS = 10 * 60 * 1000;
const counts = (kind) =>
  cached(`works:${kind}`, TTL_MS, async () => {
    const { from, where, text, group } = SOURCES[kind];
    const keys = [...WORKS.map(({ code }) => code), ...GROUPS.map(({ id }) => id)];
    const patterns = [...WORKS.map(({ source }) => source), ...GROUPS.map(({ id }) => patternOfGroup(kind, id))];
    const { rows } = await db.query(
      `WITH list AS MATERIALIZED (SELECT ${sqlText(...text)} AS body, ${group || 'NULL::text'} AS grp FROM ${from} WHERE ${where})
       SELECT p.key, (SELECT COUNT(*)::int FROM list WHERE COALESCE(list.grp = p.key, false) OR COALESCE(list.body ~ p.re, false)) AS n
         FROM unnest($1::text[], $2::text[]) AS p(key, re)`,
      [keys, patterns]
    );
    return Object.fromEntries(rows.filter(({ n }) => n > 0).map(({ key, n }) => [key, n]));
  });

module.exports = { KINDS, filter, matching, counts };
