const { abroadWork } = require('./abroad');
const { normalizePhone } = require('./phone');
const service = require('./serviceRules');
const spam = require('./spam');

// Раздел «Объявления»: правила без базы (запросы — в adsRepo.js). Что примет
// форма и кому что можно — решается здесь, чтобы сайт и Android-приложение
// получали от роута одинаковый ответ, а тесты проверяли правила без Postgres.

// Коды, а не подписи: подписи живут на клиенте (frontend/src/ads.js), а коды
// попадают в адрес страницы с фильтрами и не должны меняться от правки текста.
// service и job_search пришли вместе с постами бывшей «Доски»: в группах
// предлагают свои услуги и ищут работу не реже, чем сдают и продают.
const KINDS = ['rent_out', 'rent', 'sell', 'buy', 'free', 'service', 'job_search'];
const CATEGORIES = ['housing', 'rest', 'transport', 'tech', 'home', 'things', 'animals', 'other'];
const PRICE_UNITS = ['total', 'day', 'month', 'hour'];
// pending и rejected — только у услуг: ждёт «Опубликовать» в боте и отклонена (serviceRules.js).
const STATUSES = ['open', 'closed', 'removed', 'pending', 'rejected'];

const MAX_PHOTOS = 6;
// Квартира или машина стоят миллионы сомов — предел только против опечаток в
// десяток нулей, которые сломали бы сортировку по цене.
const MAX_PRICE = 1000000000;
const LIMITS = { title: 100, description: 3000, city: 60, address: 200 };

const text = (value) => String(value ?? '').trim();

// Цену набирают как на ценнике — «2 500» и «2500» одно и то же.
function toPrice(value) {
  const n = Number(text(value).replace(/\s/g, ''));
  return Number.isInteger(n) && n >= 1 && n <= MAX_PRICE ? n : null;
}

// Свои фото — только из своей папки в хранилище: путь выдаёт бэкенд при
// загрузке (см. routes/ads.js), и чужой путь в форме значит, что картинку
// пытаются прицепить к своему объявлению без спроса.
function photoPattern(userId) {
  return new RegExp(`^u${Number(userId)}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.jpg$`);
}

// Полная проверка и для создания, и для правки: форма всегда шлёт все поля, а
// цена зависит от вида — частичная правка разошлась бы с ним.
function validateAd(body, { userId, needPhotos = true }) {
  const errors = [];
  const result = {};
  const isService = body.kind === 'service';

  if (!KINDS.includes(body.kind)) errors.push('Выберите, что вы делаете: сдаёте, продаёте, ищете…');
  else result.kind = body.kind;

  if (!(isService ? service.CATEGORIES : CATEGORIES).includes(body.category)) errors.push('Выберите рубрику из списка');
  else result.category = body.category;

  const title = text(body.title);
  if (!title) errors.push('Напишите заголовок объявления');
  else if (title.length > LIMITS.title) errors.push(`Заголовок слишком длинный (макс. ${LIMITS.title} символов)`);
  else result.title = title;

  const description = text(body.description);
  if (!description) errors.push('Опишите, что предлагаете или ищете');
  else if (description.length > LIMITS.description) {
    errors.push(`Описание слишком длинное (макс. ${LIMITS.description} символов)`);
  } else result.description = description;

  // «Отдам даром» без цены по смыслу; у остальных пустая цена — «договорная». У услуги — прайс, а цена
  // объявления (сортировка, карточка) — его первая строка.
  result.prices = [];
  if (isService) {
    const { error, prices } = service.validatePrices(body.prices, toPrice);
    if (error) errors.push(error);
    else {
      result.prices = prices;
      result.price = prices[0].price;
      result.price_unit = prices[0].unit;
    }
  } else if (body.kind === 'free' || !text(body.price)) {
    result.price = null;
    result.price_unit = null;
  } else {
    const price = toPrice(body.price);
    const unit = body.price_unit === undefined || body.price_unit === null || body.price_unit === '' ? 'total' : body.price_unit;
    if (price === null) errors.push('Укажите цену числом в сомах или оставьте поле пустым — будет «Договорная»');
    else if (!PRICE_UNITS.includes(unit)) errors.push('Укажите, за что цена: за всё, за сутки, за месяц или за час');
    else {
      result.price = price;
      result.price_unit = unit;
    }
  }

  const city = text(body.city);
  if (!city) errors.push('Укажите город');
  else if (city.length > LIMITS.city) errors.push('Слишком длинное название города');
  else result.city = city;

  const address = text(body.address);
  if (address.length > LIMITS.address) errors.push(`Адрес слишком длинный (макс. ${LIMITS.address} символов)`);
  else result.address = address || null;

  const rawPhone = text(body.whatsapp_phone);
  if (!rawPhone) result.whatsapp_phone = null; // номер необязателен — можно писать через сайт
  else {
    const phone = normalizePhone(rawPhone);
    if (!phone) errors.push('Укажите номер WhatsApp в формате 0700 123 456 или оставьте поле пустым');
    else result.whatsapp_phone = phone;
  }

  const photos = body.photos === undefined || body.photos === null ? [] : body.photos;
  const own = photoPattern(userId);
  if (!Array.isArray(photos) || photos.some((p) => typeof p !== 'string' || !own.test(p))) {
    errors.push('Не удалось прикрепить фото — загрузите их заново');
  } else if (new Set(photos).size !== photos.length) errors.push('Одно и то же фото добавлено дважды');
  else if (photos.length > MAX_PHOTOS) errors.push(`Можно прикрепить не больше ${MAX_PHOTOS} фото`);
  else result.photos = photos;

  // Своё фото мастера — по желанию. Нет в форме — остаётся прежнее; убирают его отдельно (routes/masters.js).
  const face = isService ? text(body.owner_photo) : '';
  if (face && (!own.test(face) || result.photos?.includes(face))) errors.push('Не удалось прикрепить ваше фото — загрузите его заново');
  else if (face) result.owner_photo = face;

  // Галочка «рассказать в соцсетях». Старая форма её не шлёт — значит, мастера не предупредили.
  if (isService && typeof body.share_ok === 'boolean') result.share_ok = body.share_ok;

  if (isService) errors.push(...service.missing(result, { needPhotos }));

  // Те же два запрета, что у заказов и вакансий. Город не смотрим: у вещи он — где она лежит.
  const words = [result.title, result.description, ...result.prices.map((row) => row.name)].filter(Boolean).join('\n');
  const abroad = abroadWork(words);
  if (abroad) errors.push(`Шабашка публикует только работу в Кыргызстане, а здесь указано «${abroad}»`);
  const banned = spam.forbidden(words);
  if (banned) errors.push(banned);

  return { errors, result };
}

// Кому показывать страницу объявления. Ждущую проверки и отклонённую услугу видят автор и админ, снятое
// модератором — только автор: ему важно понять, куда оно делось. Остальным — «не найдено».
function visibleTo(ad, user) {
  if (ad.status === 'open' || ad.status === 'closed') return true;
  if (user?.id === ad.user_id) return true;
  return ad.status !== 'removed' && user?.role === 'admin';
}

// Действия автора: edit | close | reopen | bump | delete. null — можно, иначе
// готовый ответ. Снятое модератором можно только удалить: открыть его снова
// значило бы обойти модерацию одной кнопкой.
function ownerBlocker(ad, userId, action) {
  if (ad.user_id !== userId) return { status: 403, error: 'Это не ваше объявление' };
  if (action === 'delete') return null;
  if (ad.status === 'removed') {
    return { status: 409, error: 'Объявление снято модератором — его можно только удалить' };
  }
  if (action !== 'edit' && ad.status === 'pending') {
    return { status: 409, error: 'Услуга ещё на проверке — подождите, пока мы её посмотрим' };
  }
  if (action !== 'edit' && ad.status === 'rejected') {
    return { status: 409, error: 'Услугу не опубликовали — исправьте её и отправьте снова' };
  }
  if (action === 'close' && ad.status !== 'open') return { status: 409, error: 'Объявление уже закрыто' };
  if (action === 'reopen' && ad.status !== 'closed') return { status: 409, error: 'Объявление и так открыто' };
  if (action === 'bump' && ad.status !== 'open') {
    return { status: 409, error: 'Поднять можно только открытое объявление' };
  }
  return null;
}

module.exports = {
  KINDS,
  CATEGORIES,
  PRICE_UNITS,
  STATUSES,
  MAX_PHOTOS,
  MAX_PRICE,
  LIMITS,
  photoPattern,
  validateAd,
  visibleTo,
  ownerBlocker,
};
