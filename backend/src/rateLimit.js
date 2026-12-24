const { isIP } = require('net');
const { rateLimit: limiter, ipKeyGenerator } = require('express-rate-limit');

// Чей это запрос. Render стоит за Cloudflare, и req.ip — адрес его сервера: один человек получал
// новый счётчик с каждым новым сервером, а соседи по серверу делили один на всех. Посетителя
// Cloudflare называет в CF-Connecting-IP — ставит его сам, поверх присланного.
function visitor(req) {
  const ip = String(req.headers['cf-connecting-ip'] || '').trim();
  return ipKeyGenerator(isIP(ip) ? ip : req.ip);
}

const rateLimit = (options) => limiter({ keyGenerator: visitor, ...options });

// Вход/регистрация — защита от подбора пароля и спам-регистраций
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Попробуйте через 15 минут.' },
});

// Жалобы — защита от спама жалобами
const reportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много жалоб с этого адреса. Попробуйте позже.' },
});

// Публичное API в целом — базовая защита от злоупотреблений
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов, немного помедленнее.' },
});

// Сообщения — защита от спам-рассылки по вакансиям
const messageLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много сообщений. Попробуйте через несколько минут.' },
});

// Доска — записки живут сутки, и один человек не должен занимать её целиком.
// Лимит на адрес, а не на аккаунт: аккаунт заводится за минуту, адрес — нет.
const boardLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много объявлений на доске за час. Попробуйте позже.' },
});

// Биржа: задача — то же объявление, и десяти в час на адрес хватит любому
// честному заказчику. Откликов больше: исполнитель за вечер проходит всю ленту.
const taskLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много задач за час. Попробуйте позже.' },
});

const offerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много откликов за час. Попробуйте позже.' },
});

// Объявления — как задачи биржи: десяти в час хватит любому честному автору.
// Фото считаем отдельно и щедрее: на объявление их до шести, а неудачный
// снимок перезаливают.
const adLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много объявлений за час. Попробуйте позже.' },
});

// Отзывы о мастерах: о каждом бот пишет владельцу.
const reviewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много отзывов за час. Попробуйте позже.' },
});

// Правки: услуга после правки снова приходит владельцу в бот, и без предела его завалило бы карточками.
const adEditLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много правок за час. Попробуйте позже.' },
});

const photoLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много фото за час. Попробуйте позже.' },
});

// Заказы и вакансии с сайта. Раньше на них был только общий лимит 240 в
// минуту: пачкой свежих аккаунтов можно было залить ленту (а вакансии с сайта
// ещё и уходят в группу и соцсети). Двадцати в час на адрес хватит любому
// честному работодателю; админ публикует без лимита.
const listingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.user?.role === 'admin',
  message: { error: 'Слишком много объявлений за час. Попробуйте позже.' },
});

module.exports = {
  visitor,
  listingLimiter,
  authLimiter,
  reportLimiter,
  apiLimiter,
  messageLimiter,
  boardLimiter,
  taskLimiter,
  offerLimiter,
  adLimiter,
  adEditLimiter,
  reviewLimiter,
  photoLimiter,
};
