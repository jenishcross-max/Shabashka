// Услуги с прайсом: «шпаклёвка — 100 сом за м²». Это те же объявления (таблица ads, kind = 'service'),
// но с несколькими ценами, своими рубриками и проверкой: услугу с сайта видят все только после
// «Опубликовать» в боте (владелец, 23 декабря 2026; см. telegram/serviceReview.js). Без базы, как и
// adsRules.js. Подписи — для бота; у сайта такие же (frontend/src/services.js, сверяет его тест).
// Рубрики — это группы работ из serviceWorks.js.
const { GROUP_IDS: CATEGORIES, GROUP_LABELS: CATEGORY_LABELS } = require('./serviceWorks');

const UNIT_LABELS = {
  m2: 'за м²',
  meter: 'за метр',
  piece: 'за штуку',
  point: 'за точку',
  trip: 'за рейс',
  hour: 'за час',
  day: 'за день',
  month: 'за месяц',
  total: 'за всё',
};
const UNITS = Object.keys(UNIT_LABELS);
const MAX_PRICES = 20; // не меньше, чем работ в самой большой группе (serviceWorks.js)
const NAME_MAX = 80;

const text = (value) => String(value ?? '').trim();

// Строки прайса. toPrice — та же, что у обычной цены (adsRules.js). Пустую строку, которую в форме
// добавили и не заполнили, просто пропускаем.
function validatePrices(raw, toPrice) {
  const rows = (Array.isArray(raw) ? raw : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => ({ name: text(row.name), price: text(row.price), unit: row.unit }))
    .filter((row) => row.name || row.price);

  if (!rows.length) return { error: 'Укажите хотя бы одну цену: за какую работу и сколько' };
  if (rows.length > MAX_PRICES) return { error: `В прайсе можно указать не больше ${MAX_PRICES} работ` };

  const prices = [];
  for (const row of rows) {
    if (!row.name) return { error: `Напишите, за какую работу цена ${row.price} сом` };
    if (row.name.length > NAME_MAX) return { error: `Название работы слишком длинное (макс. ${NAME_MAX} символов)` };
    const price = toPrice(row.price);
    if (price === null) return { error: `Укажите цену числом в сомах: «${row.name}»` };
    if (!UNITS.includes(row.unit)) return { error: `Выберите, за что цена: «${row.name}»` };
    prices.push({ name: row.name, price, unit: row.unit });
  }
  return { prices };
}

// Что обязательно только у услуги: человек пускает мастера домой, поэтому нужны работы, район и номер.
// needPhotos: false — хранилище фото не настроено, и требовать их нельзя.
function missing(result, { needPhotos = true } = {}) {
  const errors = [];
  if (needPhotos && result.photos && !result.photos.length) errors.push('Добавьте хотя бы одно фото своих работ');
  if (result.address === null) errors.push('Укажите район, где вы живёте или работаете');
  if (result.whatsapp_phone === null) errors.push('Укажите WhatsApp: заказчики пишут туда');
  return errors;
}

// Отправлять ли правку на проверку. Цену, город и район мастер меняет сам, а слова, фото и номер —
// только через владельца: иначе после «Опубликовать» можно было бы вписать что угодно.
const names = (ad) => (ad.prices || []).map((row) => row.name);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function needsReview(before, after) {
  if (before.status === 'pending' || before.status === 'rejected') return true;
  return (
    Boolean(after.owner_photo) ||
    ['title', 'description', 'whatsapp_phone'].some((key) => before[key] !== after[key]) ||
    !same(before.photos, after.photos) ||
    // Убрать работу из прайса можно и без проверки — новых слов при этом не появляется.
    names(after).some((name) => !names(before).includes(name))
  );
}

module.exports = { CATEGORIES, CATEGORY_LABELS, UNITS, UNIT_LABELS, MAX_PRICES, NAME_MAX, validatePrices, missing, needsReview };
