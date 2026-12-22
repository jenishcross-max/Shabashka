const db = require('./db');

// Журнал модерации: что сняли, когда и почему.
//
// Удалять объявление и не оставлять следа нельзя. Когда по объявлению придёт
// разбор — «у меня забрали деньги по вашему заказу» — единственное, чем площадка
// отвечает, это запись «объявление было вот такое, жалоба пришла тогда-то, сняли
// через столько-то». Само объявление к этому моменту уже удалено, и восстановить
// его нечем: доска чистит себя каждые сутки, а заказ удаляет автор.
// Поэтому строку перед удалением копируем сюда целиком, в JSON.
const SOURCES = {
  order: { table: 'orders', label: 'Заказ' },
  vacancy: { table: 'vacancies', label: 'Вакансия' },
  board: { table: 'board_posts', label: 'Доска' },
  task: { table: 'tasks', label: 'Задача биржи' },
  offer: { table: 'task_offers', label: 'Отклик на бирже' },
  ad: { table: 'ads', label: 'Объявление' },
};

const LISTING_TYPES = Object.keys(SOURCES);

function tableFor(listingType) {
  const source = SOURCES[listingType];
  if (!source) throw new Error(`Неизвестный тип объявления: ${listingType}`);
  return source.table;
}

// id приходит из адреса запроса, где может оказаться что угодно. Приводим здесь,
// а не в каждом роуте: Postgres на строку вместо числа отвечает ошибкой запроса,
// а по смыслу это обычное «объявление не найдено».
function toId(value) {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Полная копия строки объявления. SELECT * намеренно: снимок должен пережить
// любые будущие колонки, а разбирать его будет человек, а не запрос.
async function snapshot(listingType, listingId) {
  const table = tableFor(listingType);
  const id = toId(listingId);
  if (id === null) return null;
  const { rows } = await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id]);
  return rows[0] || null;
}

// Короткая строка про объявление — для сообщения в Telegram и списка в админке.
// У записки на доске заголовка нет, там весь смысл в тексте; у отклика на
// бирже — в комментарии исполнителя.
function describe(listingType, snap) {
  if (!snap) return 'объявление уже удалено';
  const text = listingType === 'board' ? snap.text : listingType === 'offer' ? snap.comment : snap.title;
  const one = String(text || 'без названия').replace(/\s+/g, ' ');
  return one.length > 120 ? `${one.slice(0, 120)}…` : one;
}

// action: removed | hidden | closed | reopened | dismissed. actor: admin:<id> | bot | author.
// snapshot можно передать готовым — если объявление уже прочитано или уже удалено
// и читать его больше негде.
async function log({ listingType, listingId, action, actor, reason = null, snapshot: given }) {
  const data = given === undefined ? await snapshot(listingType, listingId) : given;
  await db.query(
    `INSERT INTO moderation_log (listing_type, listing_id, action, actor, reason, snapshot)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [listingType, listingId, action, actor, reason, data || {}]
  );
}

// Снять объявление, оставив запись. Возвращает false, если его уже нет: удалять
// дважды нечего, а лишняя строка в журнале только мешала бы читать историю.
async function removeWithLog({ listingType, listingId, actor, reason = null }) {
  const snap = await snapshot(listingType, listingId);
  if (!snap) return false;
  await db.query(`DELETE FROM ${tableFor(listingType)} WHERE id = $1`, [snap.id]);
  await log({ listingType, listingId: snap.id, action: 'removed', actor, reason, snapshot: snap });
  return true;
}

// Закрыть, а не удалить: карточка остаётся по ссылке из постов — «Вакансия закрыта», без номера
// (см. closedView.js). Возвращает строку, какой она была, или null: закрыто раньше либо удалено.
async function closeWithLog({ listingType, listingId, actor, reason = null }) {
  const snap = await snapshot(listingType, listingId);
  if (!snap) return null;
  const { rowCount, rows } = await db.query(
    `UPDATE ${tableFor(listingType)} SET status = 'closed' WHERE id = $1 AND status = 'open' RETURNING id`,
    [snap.id]
  );
  if (!(rowCount || rows.length)) return null;
  await log({ listingType, listingId: snap.id, action: 'closed', actor, reason, snapshot: snap });
  return snap;
}

// Снято ли заказ или вакансия по жалобе. Статус у них один на всех — «закрыто», и без этой проверки
// автор открывал снятое модератором снова одной кнопкой. Админ открыл сам — запрет снят.
async function hiddenByAdmin(listingType, listingId) {
  const { rows } = await db.query(
    `SELECT action FROM moderation_log
      WHERE listing_type = $1 AND listing_id = $2 AND action IN ('hidden', 'reopened')
      ORDER BY id DESC LIMIT 1`,
    [listingType, listingId]
  );
  return rows.length > 0 && rows[0].action === 'hidden';
}
const HIDDEN_ERROR = 'Объявление снял модератор после жалобы, открыть его снова нельзя';

// Открыто ли объявление — перед публикацией из очереди соцсетей (см. setOpenCheck в social/index.js).
// section — раздел из адреса на сайте; удалённое — не открыто.
const SECTIONS = new Set(['vacancies', 'orders', 'ads']);
async function isOpen(section, id) {
  if (!SECTIONS.has(section)) return true;
  const { rows } = await db.query(`SELECT status FROM ${section} WHERE id = $1`, [id]);
  return rows.length > 0 && rows[0].status === 'open';
}

function labelFor(listingType) {
  return SOURCES[listingType] ? SOURCES[listingType].label : listingType;
}

module.exports = {
  snapshot,
  describe,
  log,
  removeWithLog,
  closeWithLog,
  hiddenByAdmin,
  HIDDEN_ERROR,
  isOpen,
  labelFor,
  LISTING_TYPES,
};
