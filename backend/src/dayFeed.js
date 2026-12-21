// «Вакансии дня» — шабашка.com/day (владелец, 21 декабря 2026: «чтобы человек, который зашёл из
// Threads, мог быстро найти, что искал»). Номеров в постах нет (см. forPost в phone.js), и страница
// отвечает на «где эта вакансия»: выпуски — строка в строку, как в посте, и всё, что вчера и сегодня
// ушло в Threads и Instagram, сначала новое.
const db = require('./db');
const rubricPosts = require('./telegram/rubricPosts');
const { cached } = require('./cache');
const { forReader } = require('./closedView');
const { VACANCY_FIELDS, ORDER_FIELDS } = require('./sqlFields');

const DAY_MS = 24 * 3600 * 1000;
const BISHKEK_MS = 6 * 3600 * 1000;
const TTL_MS = 60 * 1000;
const MAX_POSTS = 200;

const KINDS = {
  vacancy: { table: 'vacancies', link: 'vacancy_id', fields: VACANCY_FIELDS },
  order: { table: 'orders', link: 'order_id', fields: ORDER_FIELDS },
};
// Карточке хватает этого. С описаниями сто объявлений весили бы сотни килобайт.
const CARD = [
  'id', 'title', 'category', 'city', 'status', 'work_format', 'employment_type', 'experience', 'salary_min',
  'salary_max', 'budget', 'pinned', 'is_example', 'is_imported', 'for_students', 'created_at',
];
const card = (row) => {
  const view = forReader(row);
  return Object.fromEntries(CARD.filter((key) => key in view).map((key) => [key, view[key]]));
};

// Вчера с полуночи по Бишкеку.
const since = (now) => Math.floor((now + BISHKEK_MS) / DAY_MS) * DAY_MS - BISHKEK_MS - DAY_MS;

async function sharedSince(from) {
  const part = ([type, { link }]) =>
    `SELECT '${type}' AS type, ${link} AS id, published_at AS at FROM imported_listings
      WHERE status = 'published' AND ${link} IS NOT NULL AND published_at >= $1
        AND (threads_post_id IS NOT NULL OR instagram_media_id IS NOT NULL)`;
  const { rows } = await db.query(
    `SELECT type, id, MAX(at) AS at FROM (${Object.entries(KINDS).map(part).join(' UNION ALL ')}) p
      GROUP BY type, id ORDER BY at DESC, id DESC LIMIT ${MAX_POSTS}`,
    [new Date(from)]
  );
  return rows;
}

async function cards(keys) {
  const found = new Map();
  await Promise.all(
    Object.entries(KINDS).map(async ([type, { table, fields }]) => {
      const ids = [...new Set(keys.filter((key) => key.type === type).map((key) => key.id))];
      if (!ids.length) return;
      const { rows } = await db.query(
        `SELECT ${fields} FROM ${table} JOIN users ON users.id = ${table}.user_id WHERE ${table}.id = ANY($1::int[])`,
        [ids]
      );
      for (const row of rows) found.set(`${type}:${row.id}`, card(row));
    })
  );
  return found;
}

const keyOf = (item) => {
  const [type, id] = String(item).split(':');
  return { type, id: Number(id) };
};

async function dayFeed(now = Date.now()) {
  const from = since(now);
  const [posts, shared] = await Promise.all([rubricPosts.list(), sharedSince(from)]);
  const digests = posts
    .filter((post) => post.at >= from && post.items && post.items.length)
    .sort((a, b) => b.at - a.at)
    .map(({ title, at, items }) => ({ title, at: new Date(at).toISOString(), keys: items.map(keyOf) }));
  const found = await cards([...shared, ...digests.flatMap((digest) => digest.keys)]);
  const cardOf = ({ type, id }) => found.get(`${type}:${id}`) || null;
  return {
    // Снятое остаётся на своём месте пустым: человек ищет «третью» и должен увидеть, что её нет.
    digests: digests.map(({ title, at, keys }) => ({
      title,
      at,
      rows: keys.map((key) => {
        const item = cardOf(key);
        return { ...key, item: item && item.status === 'open' ? item : null };
      }),
    })),
    posts: shared
      .map((key) => ({ type: key.type, at: new Date(key.at).toISOString(), item: cardOf(key) }))
      .filter((post) => post.item),
  };
}

// Префикс home: — кэш сбрасывается вместе с главной, когда объявление подали или закрыли.
const current = () => cached('home:day', TTL_MS, () => dayFeed());

module.exports = { dayFeed, current };
