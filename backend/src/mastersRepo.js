// Мастера и отзывы о них: все запросы к masters и master_reviews (владелец, 23 декабря 2026: «база
// работников, чтобы люди писали отзывы и видели, можно ли доверять»). Мастер — это аккаунт, у которого
// владелец подтвердил хотя бы одну услугу; строку в masters заводит adsRepo.approve.
//
// Один человек — один аккаунт держится на номере: WhatsApp, под которым мастер вышел, закреплён за ним
// навсегда. Лица программа не сравнивает — это уже биометрия; похожее имя и номер бот покажет владельцу.
const db = require('./db');
const storage = require('./photoStorage');
const { normalizePhone } = require('./phone');
const works = require('./worksRepo');

const url = (path) => (path ? storage.publicUrl(path) : null);
const one = ({ rows }) => rows[0] || null;

const RATING = `
  LEFT JOIN LATERAL (
    SELECT ROUND(AVG(rating), 1)::float8 AS rating, COUNT(*)::int AS reviews
      FROM master_reviews WHERE master_id = m.user_id AND status = 'open'
  ) r ON true`;

const PEOPLE = `
  FROM masters m
  JOIN users u ON u.id = m.user_id AND u.is_blocked = 0
  CROSS JOIN LATERAL (
    SELECT COUNT(*)::int AS services,
           COALESCE(array_agg(DISTINCT category), '{}') AS categories,
           (array_agg(city ORDER BY approved_at DESC))[1] AS city,
           (array_agg(address ORDER BY approved_at DESC))[1] AS address,
           MAX(approved_at) AS fresh
      FROM ads WHERE user_id = m.user_id AND kind = 'service' AND status = 'open' AND NOT is_imported
  ) s
  ${RATING}`;
const PERSON = `u.id, u.name, u.created_at, m.photo, s.services, s.categories, COALESCE(s.city, u.city) AS city,
  s.address, r.rating, r.reviews`;

const view = (row) => row && { ...row, photo: url(row.photo) };

// Выше — у кого лучше оценка, но одна пятёрка не обгоняет двадцать: к отзывам добавляем три «средних»
// (четвёрки). Новичок без отзывов стоит посередине, а не в самом низу.
const BEST = '(COALESCE(r.rating, 0) * r.reviews + 12) / (r.reviews + 3) DESC, s.fresh DESC, u.id DESC';

async function list({ category, work, city, q, page = 1, limit = 24 } = {}) {
  const clauses = ['s.services > 0'];
  const params = [];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };
  const has = (condition) => `EXISTS (SELECT 1 FROM ads WHERE user_id = u.id AND kind = 'service' AND status = 'open' AND NOT is_imported AND ${condition})`;
  for (const wanted of [category, work]) {
    const condition = wanted && works.filter('services', wanted, add);
    if (condition) clauses.push(has(condition));
  }
  if (city) clauses.push(`s.city ILIKE ${add(`%${city}%`)}`);
  if (q) {
    const p = add(`%${q}%`);
    const named = works.matching('services', q, add);
    clauses.push(`(u.name ILIKE ${p} OR ${has(`(title ILIKE ${p} OR description ILIKE ${p} OR prices::text ILIKE ${p}${named ? ` OR ${named}` : ''})`)})`);
  }
  const where = `WHERE ${clauses.join(' AND ')}`;
  const total = one(await db.query(`SELECT COUNT(*)::int AS n ${PEOPLE} ${where}`, params)).n;
  const { rows } = await db.query(
    `SELECT ${PERSON} ${PEOPLE} ${where} ORDER BY ${BEST} LIMIT ${add(limit)} OFFSET ${add((page - 1) * limit)}`,
    params
  );
  return { masters: rows.map(view), total };
}

// Страница мастера. Закрыл все услуги — страница с отзывами остаётся; а если владелец передумал и
// отклонил единственную, показывать нечего.
async function get(id) {
  return view(
    one(
      await db.query(
        `SELECT ${PERSON} ${PEOPLE}
          WHERE m.user_id = $1 AND (r.reviews > 0 OR EXISTS (
            SELECT 1 FROM ads WHERE user_id = m.user_id AND kind = 'service' AND approved_at IS NOT NULL
               AND status IN ('open', 'closed') AND NOT is_imported))`,
        [id]
      )
    )
  );
}

// Коротко о мастерах для карточек услуг: Map(user_id → мастер).
async function cards(ids) {
  if (!ids.length) return new Map();
  const { rows } = await db.query(
    `SELECT u.id, u.name, m.photo, r.rating, r.reviews
       FROM masters m JOIN users u ON u.id = m.user_id AND u.is_blocked = 0 ${RATING}
      WHERE m.user_id = ANY($1::int[])`,
    [[...new Set(ids)]]
  );
  return new Map(rows.map((row) => [row.id, view(row)]));
}

// Чат мастера, который подал услугу через бота (telegram/serviceForm.js): личка в Telegram — это его id.
const telegramOf = async (userId) => one(await db.query('SELECT telegram_id FROM users WHERE id = $1', [userId]))?.telegram_id || null;

// Своя строка — с путём фото и номерами; наружу её не отдаём.
async function own(userId) {
  return one(await db.query('SELECT photo, phones FROM masters WHERE user_id = $1', [userId]));
}

async function phoneTaken(phone, userId) {
  if (!phone) return false;
  const { rows } = await db.query('SELECT 1 FROM masters WHERE $1 = ANY(phones) AND user_id <> $2 LIMIT 1', [phone, userId]);
  return rows.length > 0;
}

// Кто похож на автора услуги: тот же номер в другом аккаунте или мастер с таким же именем. Решает
// владелец — тёзок в Бишкеке хватает.
async function lookalikes(ad) {
  const { rows } = await db.query(
    `SELECT u.id, u.name, (m.user_id IS NOT NULL) AS is_master, (phones.hit) AS phone
       FROM users u
       LEFT JOIN masters m ON m.user_id = u.id
       CROSS JOIN LATERAL (
         SELECT $2::text IS NOT NULL AND (
           $2 = ANY(COALESCE(m.phones, '{}'))
           OR RIGHT(regexp_replace(u.phone, '\\D', '', 'g'), 9) = RIGHT($2, 9)
           OR EXISTS (SELECT 1 FROM ads WHERE user_id = u.id AND whatsapp_phone = $2 AND kind = 'service' AND NOT is_imported)
         ) AS hit
       ) phones
      WHERE u.id <> $1 AND u.role <> 'admin'
        AND (phones.hit OR (m.user_id IS NOT NULL AND LOWER(TRIM(u.name)) = LOWER(TRIM($3))))
      ORDER BY phones.hit DESC, u.id LIMIT 3`,
    [ad.user_id, ad.whatsapp_phone, ad.owner_name || '']
  );
  return rows;
}

// Убрать своё фото: и то, что на сайте, и то, что ждёт проверки. Возвращает пути файлов.
async function dropPhoto(userId) {
  const { rows } = await db.query(
    `WITH was AS (
       SELECT photo AS path FROM masters WHERE user_id = $1 AND photo IS NOT NULL
       UNION SELECT owner_photo FROM ads WHERE user_id = $1 AND owner_photo IS NOT NULL
     ), a AS (UPDATE masters SET photo = NULL WHERE user_id = $1),
        b AS (UPDATE ads SET owner_photo = NULL WHERE user_id = $1 AND owner_photo IS NOT NULL)
     SELECT path FROM was`,
    [userId]
  );
  return rows.map((row) => row.path);
}

// Услуг не осталось — фото убираем. Номера и отзывы остаются: иначе всё плохое стиралось бы удалением.
async function forgetIfIdle(userId) {
  const { rows } = await db.query("SELECT 1 FROM ads WHERE user_id = $1 AND kind = 'service' AND NOT is_imported LIMIT 1", [userId]);
  return rows.length ? [] : dropPhoto(userId);
}

// ---------- Отзывы ----------

const REVIEW = `
  SELECT mr.id, mr.master_id, mr.author_id, mr.rating, mr.text, mr.reply, mr.status, mr.created_at, mr.updated_at,
         a.name AS author_name, a.created_at AS author_since, u.name AS master_name
    FROM master_reviews mr JOIN users a ON a.id = mr.author_id JOIN users u ON u.id = mr.master_id`;

const review = async (id) => one(await db.query(`${REVIEW} WHERE mr.id = $1`, [id]));

async function reviewsOf(masterId, limit = 100) {
  const { rows } = await db.query(
    `${REVIEW} WHERE mr.master_id = $1 AND mr.status = 'open' AND a.is_blocked = 0 ORDER BY mr.created_at DESC, mr.id DESC LIMIT $2`,
    [masterId, limit]
  );
  return rows.map(({ id, author_id, author_name, rating, text, reply, created_at }) => ({
    id,
    author_id,
    author_name,
    rating,
    text,
    reply,
    created_at,
  }));
}

// Себе и со своего же номера отзыв не оставить.
async function canReview(masterId, user) {
  if (!user || user.id === masterId) return false;
  const master = await own(masterId);
  return Boolean(master) && !master.phones.includes(normalizePhone(user.phone));
}

// null — прежний отзыв этого человека убрал владелец: заново не принимаем.
async function saveReview(masterId, authorId, { rating, text }) {
  const row = one(
    await db.query(
      `INSERT INTO master_reviews (master_id, author_id, rating, text) VALUES ($1, $2, $3, $4)
       ON CONFLICT (master_id, author_id) DO UPDATE SET rating = EXCLUDED.rating, text = EXCLUDED.text, updated_at = NOW()
         WHERE master_reviews.status = 'open'
       RETURNING id`,
      [masterId, authorId, rating, text]
    )
  );
  return row && review(row.id);
}

// Свой отзыв можно стереть. Убранный владельцем остаётся в базе: иначе его написали бы снова.
async function deleteReview(masterId, authorId) {
  await db.query("DELETE FROM master_reviews WHERE master_id = $1 AND author_id = $2 AND status = 'open'", [masterId, authorId]);
}

async function setReply(reviewId, masterId, text) {
  const { rows } = await db.query(
    "UPDATE master_reviews SET reply = $3 WHERE id = $1 AND master_id = $2 AND status = 'open' RETURNING id",
    [reviewId, masterId, text]
  );
  return rows.length > 0;
}

// Из бота: убрать и вернуть.
async function setReviewStatus(id, status) {
  const { rows } = await db.query('UPDATE master_reviews SET status = $2 WHERE id = $1 AND status <> $2 RETURNING id', [id, status]);
  return rows.length > 0;
}

module.exports = {
  list,
  get,
  cards,
  own,
  phoneTaken,
  telegramOf,
  lookalikes,
  dropPhoto,
  forgetIfIdle,
  review,
  reviewsOf,
  canReview,
  saveReview,
  deleteReview,
  setReply,
  setReviewStatus,
};
