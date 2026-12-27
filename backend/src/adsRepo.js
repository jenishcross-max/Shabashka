const db = require('./db');
const { LIMITS } = require('./adsRules');
const works = require('./worksRepo');

// Раздел «Объявления»: все запросы к ads. Правила «можно или нельзя» — в
// adsRules.js. Условия на статус и автора стоят в самих UPDATE и DELETE, а не
// только в роуте: между проверкой и записью модератор мог успеть снять
// объявление, и правка не должна вернуть его в ленту.

const AD_FIELDS = `
  ads.id, ads.user_id, ads.kind, ads.category, ads.title, ads.description, ads.price,
  ads.price_unit, ads.city, ads.address, ads.whatsapp_phone, ads.photos, ads.status, ads.views,
  ads.bumped_at, ads.created_at, ads.updated_at, ads.is_imported, users.name AS owner_name,
  ads.prices, ads.approved_at, ads.review_note, ads.review_round, ads.owner_photo, ads.share_ok, ads.announced_at,
  COALESCE(ads.whatsapp_phone = users.telegram_phone, false) AS phone_confirmed,
  (users.telegram_id IS NOT NULL) AS from_bot
`;

const EDITABLE = ['kind', 'category', 'title', 'description', 'price', 'price_unit', 'city', 'address', 'whatsapp_phone', 'photos', 'prices', 'owner_photo', 'share_ok'];
const JSON_FIELDS = new Set(['photos', 'prices']);

// «Дешевле» и «дороже» сравнивают суммы как есть: сутки в пансионате и месяц в
// квартире так не сравнить, но вид и рубрика в фильтре почти всегда уже выбраны.
// Договорные — в конце: без суммы им нет места в ряду цен.
const SORTS = {
  new: 'COALESCE(ads.bumped_at, ads.created_at) DESC, ads.id DESC',
  cheap: 'ads.price IS NULL, ads.price ASC, ads.id DESC',
  expensive: 'ads.price IS NULL, ads.price DESC, ads.id DESC',
};

const SELECT = `SELECT ${AD_FIELDS} FROM ads JOIN users ON users.id = ads.user_id`;
const one = ({ rows }) => rows[0] || null;

async function list({ kind, category, work, city, q, priceMin, priceMax, sort, page = 1, limit = 12 } = {}) {
  const clauses = ["ads.status = 'open'"];
  const params = [];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (kind) clauses.push(`ads.kind = ${add(kind)}`);
  // Группа услуг: и те, где она рубрика, и те, где в прайсе есть её работа, — розетки у отделочника найдут и в «Электрике».
  if (category) clauses.push((kind === 'service' && works.filter('services', category, add)) || `ads.category = ${add(category)}`);
  if (work) clauses.push(works.filter('services', work, add) || 'true');
  if (city) clauses.push(`ads.city ILIKE ${add(`%${city}%`)}`);
  if (q) {
    const p = add(`%${q}%`);
    const named = kind === 'service' ? works.matching('services', q, add) : null;
    clauses.push(`(ads.title ILIKE ${p} OR ads.description ILIKE ${p} OR ads.prices::text ILIKE ${p}${named ? ` OR ${named}` : ''})`);
  }
  if (Number.isFinite(priceMin)) clauses.push(`ads.price >= ${add(priceMin)}`);
  if (Number.isFinite(priceMax)) clauses.push(`ads.price <= ${add(priceMax)}`);
  const where = `WHERE ${clauses.join(' AND ')}`;

  const total = (await db.query(`SELECT COUNT(*)::int AS n FROM ads ${where}`, params)).rows[0].n;
  const { rows } = await db.query(
    `${SELECT} ${where} ORDER BY ${SORTS[sort] || SORTS.new}
     LIMIT ${add(limit)} OFFSET ${add((page - 1) * limit)}`,
    params
  );
  return { ads: rows, total };
}

async function get(id) {
  return one(await db.query(`${SELECT} WHERE ads.id = $1`, [id]));
}

async function addView(id) {
  await db.query('UPDATE ads SET views = views + 1 WHERE id = $1', [id]);
}

// status — 'pending' у услуг: на сайт их выпускает владелец (см. approve).
async function create(userId, f, status = 'open') {
  const { rows } = await db.query(
    `INSERT INTO ads (user_id, kind, category, title, description, price, price_unit, city, address, whatsapp_phone, photos, prices, status, owner_photo, share_ok)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15) RETURNING id`,
    [
      userId,
      f.kind,
      f.category,
      f.title,
      f.description,
      f.price,
      f.price_unit,
      f.city,
      f.address,
      f.whatsapp_phone,
      JSON.stringify(f.photos || []),
      JSON.stringify(f.prices || []),
      status,
      f.owner_photo || null,
      Boolean(f.share_ok),
    ]
  );
  return rows[0].id;
}

// false — объявления уже нет или его снял модератор. review — услуга снова ждёт владельца: с сайта она
// уходит, а закрытая остаётся закрытой и отправится на проверку, когда автор её откроет.
async function update(id, fields, { review = false } = {}) {
  const keys = EDITABLE.filter((k) => fields[k] !== undefined);
  if (!keys.length) return false;
  const values = keys.map((k) => (JSON_FIELDS.has(k) ? JSON.stringify(fields[k]) : fields[k]));
  const sets = keys.map((k, i) => `${k} = $${i + 2}${JSON_FIELDS.has(k) ? '::jsonb' : ''}`);
  if (review) {
    sets.push(
      "status = CASE status WHEN 'closed' THEN 'closed' ELSE 'pending' END",
      'approved_at = NULL',
      'review_note = NULL',
      'review_round = review_round + 1'
    );
  }
  const { rows } = await db.query(
    `UPDATE ads SET ${sets.join(', ')}, updated_at = NOW()
     WHERE id = $1 AND status <> 'removed' RETURNING id`,
    [id, ...values]
  );
  return rows.length > 0;
}

// Закрыть или открыть снова: только своё и только из from. false — статус
// успел смениться (вторая вкладка или модератор), роут ответит 409.
async function setStatus(id, ownerId, from, to) {
  const { rows } = await db.query(
    `UPDATE ads SET status = $4, updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status = $3 RETURNING id`,
    [id, ownerId, from, to]
  );
  return rows.length > 0;
}

// Решение владельца в боте (см. telegram/serviceReview.js). round — какую отправку он видел: мастер мог
// всё поменять, пока карточка ждала. Обе кнопки можно нажать и после решения — если нажал не ту.
// null — не вышло: уже решено, изменено или удалено.
//
// В ленту услуга встаёт сверху — датой подтверждения, а не подачи. Одним запросом заводим и мастера: его
// фото и номер (см. mastersRepo.js). Номер уже у другого мастера — не выходит: это второй аккаунт того
// же человека или чужой номер. replaced_photo — прежнее фото мастера, которое больше не нужно.
async function approve(id, round) {
  const { rows } = await db.query(
    `WITH was AS (
       SELECT ads.id, ads.user_id, ads.owner_photo, ads.whatsapp_phone, m.photo AS old_photo
         FROM ads LEFT JOIN masters m ON m.user_id = ads.user_id
        WHERE ads.id = $1 AND ads.review_round = $2 AND ads.kind = 'service' AND ads.status IN ('pending', 'rejected')
          AND NOT EXISTS (SELECT 1 FROM masters o WHERE o.user_id <> ads.user_id AND ads.whatsapp_phone = ANY(o.phones))
     ), done AS (
       UPDATE ads SET status = 'open', approved_at = NOW(), review_note = NULL, owner_photo = NULL,
                      bumped_at = COALESCE(ads.bumped_at, NOW()), updated_at = NOW()
         FROM was WHERE ads.id = was.id AND ads.review_round = $2 AND ads.status IN ('pending', 'rejected')
       RETURNING ads.id
     ), known AS (
       INSERT INTO masters (user_id, photo, phones)
       SELECT was.user_id, was.owner_photo, array_remove(ARRAY[was.whatsapp_phone], NULL) FROM was JOIN done ON done.id = was.id
       ON CONFLICT (user_id) DO UPDATE SET
         photo = COALESCE(EXCLUDED.photo, masters.photo),
         phones = CASE WHEN EXCLUDED.phones <@ masters.phones THEN masters.phones ELSE masters.phones || EXCLUDED.phones END
     )
     SELECT CASE WHEN was.owner_photo IS NOT NULL THEN was.old_photo END AS replaced FROM was JOIN done ON done.id = was.id`,
    [id, round]
  );
  return rows.length ? { ...(await get(id)), replaced_photo: rows[0].replaced } : null;
}

// Пост в соцсетях — один на услугу (см. telegram/serviceShare.js). Занимаем до выхода: два нажатия не выложат
// её дважды. first — других подтверждённых услуг у человека нет. null — уже решено или её нет на сайте.
async function claimShare(id) {
  return one(
    await db.query(
      `UPDATE ads SET announced_at = NOW()
        WHERE id = $1 AND kind = 'service' AND status = 'open' AND announced_at IS NULL
        RETURNING share_ok, NOT EXISTS (
          SELECT 1 FROM ads o WHERE o.user_id = ads.user_id AND o.id <> ads.id AND o.kind = 'service' AND o.approved_at IS NOT NULL
        ) AS first`,
      [id]
    )
  );
}

async function reject(id, round, note) {
  const { rows } = await db.query(
    `UPDATE ads SET status = 'rejected', approved_at = NULL, review_note = $3, updated_at = NOW()
     WHERE id = $1 AND review_round = $2 AND kind = 'service' AND status IN ('pending', 'open') RETURNING id`,
    [id, round, note]
  );
  return rows.length ? get(id) : null;
}

// Ждут решения владельца: карточка могла не дойти или уехать вверх по чату (serviceReview.js).
async function waiting(limit) {
  const { rows } = await db.query(`${SELECT} WHERE ads.status = 'pending' ORDER BY ads.id LIMIT $1`, [limit]);
  return rows;
}

async function waitingCount() {
  return one(await db.query("SELECT COUNT(*)::int AS n FROM ads WHERE status = 'pending'")).n;
}

async function bump(id) {
  await db.query("UPDATE ads SET bumped_at = NOW() WHERE id = $1 AND status = 'open'", [id]);
}

// Удалить своё объявление. Возвращает пути его фото — их роут уберёт из
// хранилища; null — удалять нечего или объявление чужое.
async function remove(id, ownerId) {
  const row = one(
    await db.query('DELETE FROM ads WHERE id = $1 AND user_id = $2 RETURNING photos, owner_photo', [id, ownerId])
  );
  return row ? [...row.photos, row.owner_photo].filter(Boolean) : null;
}

// Мои — все, включая закрытые и снятые: автор должен видеть, что случилось с
// его объявлением, а не гадать, куда оно пропало.
async function mine(userId) {
  // Из групп бот публикует от имени админа — это не его объявления.
  const { rows } = await db.query(
    `${SELECT} WHERE ads.user_id = $1 AND NOT ads.is_imported ORDER BY ads.created_at DESC`,
    [userId]
  );
  return rows;
}

// Услуги на странице мастера.
async function openServices(userId) {
  const { rows } = await db.query(
    `${SELECT} WHERE ads.user_id = $1 AND ads.kind = 'service' AND ads.status = 'open' AND NOT ads.is_imported ORDER BY ${SORTS.new} LIMIT 50`,
    [userId]
  );
  return rows;
}

// Пакетом по id — для избранного. Снятые модератором и ждущие проверки не отдаём: в
// избранном их показывать нечем, а ссылка на них всё равно ведёт в 404.
async function batch(ids) {
  if (!ids.length) return [];
  const { rows } = await db.query(`${SELECT} WHERE ads.id = ANY($1::int[]) AND ads.status IN ('open', 'closed')`, [ids]);
  return rows;
}

// Снять по жалобе. Не удаляем: на объявление есть жалоба, и оно само себе
// доказательство (как заказы, см. routes/admin.js).
async function removeByModerator(id) {
  const { rows } = await db.query(
    `UPDATE ads SET status = 'removed', updated_at = NOW()
     WHERE id = $1 AND status <> 'removed' RETURNING id`,
    [id]
  );
  return rows.length > 0;
}

// Объявление из группы: бот публикует от имени владельца, фото нет, цена — за
// всё, а у услуг — за что сказано в посте (см. serviceText.js). Пределы те же, что у формы (см. adsRules.LIMITS): модель иногда отдаёт
// описание длиннее.
async function createImported({ userId, kind, category, title, description, price, priceUnit = 'total', city, whatsappPhone }) {
  const { rows } = await db.query(
    `INSERT INTO ads (user_id, kind, category, title, description, price, price_unit, city, whatsapp_phone, is_imported)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true) RETURNING id`,
    [
      userId,
      kind,
      category,
      String(title).slice(0, LIMITS.title),
      String(description).slice(0, LIMITS.description),
      price || null,
      price ? priceUnit : null,
      String(city).slice(0, LIMITS.city),
      whatsappPhone || null,
    ]
  );
  return get(rows[0].id);
}

module.exports = {
  list,
  get,
  addView,
  create,
  createImported,
  update,
  setStatus,
  approve,
  claimShare,
  reject,
  waiting,
  waitingCount,
  bump,
  remove,
  mine,
  openServices,
  batch,
  removeByModerator,
};
