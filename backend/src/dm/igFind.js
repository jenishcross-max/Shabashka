// Какое объявление имел в виду человек в директе Instagram: по посту, который он переслал, по ссылке или по
// профессии. Номера отсюда не выходят — только название и страница (владелец, 21 декабря 2026).
const db = require('../db');
const { withoutPhones } = require('../phone');

const LIMIT = 3;
const TABLES = { vacancy: 'vacancies', order: 'orders' };

const card = ({ type, id, title, city, status }) => ({
  type,
  id,
  title: withoutPhones(title).trim(),
  city,
  open: status === 'open',
});

// Названия читаем теми же буквами, что и слова в igWorks.js.
const TITLE = "translate(lower(title), 'ёүөң', 'еуон')";

async function byWork({ patterns, city = null }) {
  const part = ([type, table]) =>
    `SELECT '${type}' AS type, id, title, city, status, created_at FROM ${table}
      WHERE status = 'open' AND ${TITLE} ~ ALL($1::text[]) AND ($2::text IS NULL OR city ILIKE '%' || $2 || '%')`;
  const { rows } = await db.query(
    `${Object.entries(TABLES).map(part).join(' UNION ALL ')} ORDER BY created_at DESC, id DESC LIMIT ${LIMIT}`,
    [patterns, city]
  );
  return rows.map(card);
}

async function byIds(listings) {
  const found = [];
  for (const { type, id } of listings.slice(0, LIMIT)) {
    if (!TABLES[type] || !(id <= 2147483647)) continue;
    const { rows } = await db.query(`SELECT id, title, city, status FROM ${TABLES[type]} WHERE id = $1`, [id]);
    if (rows[0]) found.push(card({ type, ...rows[0] }));
  }
  return found;
}

// refs — что нашлось в сообщении (igAgent.refsOf). Ролик бывает на несколько объявлений — вернём их все, до трёх.
async function byRefs({ listings = [], media = [] }) {
  const direct = await byIds(listings);
  if (direct.length || !media.length) return direct;
  const { rows } = await db.query(
    `SELECT vacancy_id, order_id FROM imported_listings
      WHERE instagram_media_id = ANY($1::text[]) AND (vacancy_id IS NOT NULL OR order_id IS NOT NULL)
      ORDER BY id LIMIT ${LIMIT}`,
    [media.map(String)]
  );
  return byIds(rows.map((row) => (row.vacancy_id ? { type: 'vacancy', id: row.vacancy_id } : { type: 'order', id: row.order_id })));
}

module.exports = { byWork, byRefs };
