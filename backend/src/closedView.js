// Закрытое объявление для читателя. Карточка живёт дальше — на неё ведут посты в Threads и
// Instagram, — но номера в ней уже нет: ни в поле, ни в тексте. «Уберите мой номер» решается
// закрытием, и удалять ролик с просмотрами не надо (владелец, 21 декабря 2026).
//
// Автор и админ видят всё: форма правки сохраняет то, что получила, и без номера стёрла бы его.
const { withoutPhones } = require('./phone');

const TEXTS = ['title', 'description', 'requirements', 'conditions', 'schedule', 'address'];

const seesAll = (row, user) => Boolean(user && (user.role === 'admin' || user.id === row.user_id));

function forReader(row, user = null) {
  if (row.status !== 'closed' || seesAll(row, user)) return row;
  // owner_photo — фото мастера, которого владелец ещё не видел (adsRepo.approve): до проверки его не показываем.
  const view = { ...row, whatsapp_phone: null, ...(row.owner_photo && { owner_photo: null }) };
  for (const key of TEXTS) if (view[key]) view[key] = withoutPhones(view[key]);
  return view;
}

// Объявление для списка: номера нет вовсе, только отметка, что он есть. Списки отдавали телефоны всех
// открытых объявлений разом, а в карточке списка номера и так не видно — он на странице объявления.
function forList(row) {
  const view = { ...row, whatsapp_phone: null, has_phone: Boolean(row.whatsapp_phone), ...(row.owner_photo && { owner_photo: null }) };
  for (const key of TEXTS) if (view[key]) view[key] = withoutPhones(view[key]);
  return view;
}

// Пачка по id. До десяти — страница поста (frontend/src/podborka.js), там номер под каждой вакансией;
// больше — избранное, ему номера не нужны.
const POST_MAX = 10;
const forBatch = (rows, user = null) => rows.map((row) => (rows.length > POST_MAX ? forList(row) : forReader(row, user)));

// Закрыть чужое на сайте может и админ — но только закрыть: текст правит автор.
const onlyCloses = (body) => Boolean(body) && body.status === 'closed' && Object.keys(body).length === 1;

module.exports = { forReader, forList, forBatch, onlyCloses };
