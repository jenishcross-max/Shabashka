// Отзыв о мастере: что принимаем (без базы; запросы — в mastersRepo.js). Номера и ссылки в отзывах —
// это чужая реклама или чьи-то личные данные, ни то ни другое на странице мастера не нужно.
const { phonesIn } = require('./phone');
const spam = require('./spam');

const TEXT_MIN = 10;
const TEXT_MAX = 1000;
const REPLY_MAX = 500;
const LINK = /https?:|www\.|\bt\.me\b|\bwa\.me\b/i;

const clean = (value) => String(value ?? '').trim();

function wordsError(text) {
  if (phonesIn(text, { foreign: true }).length) return 'Уберите из текста номер телефона';
  if (LINK.test(text)) return 'Уберите из текста ссылку';
  return spam.forbidden(text) || null;
}

function validateReview(body) {
  const rating = Number(body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { error: 'Поставьте оценку от 1 до 5' };
  const text = clean(body.text);
  if (text.length < TEXT_MIN) return { error: 'Напишите подробнее: что делал мастер и как получилось' };
  if (text.length > TEXT_MAX) return { error: `Отзыв слишком длинный (макс. ${TEXT_MAX} символов)` };
  const error = wordsError(text);
  return error ? { error } : { rating, text };
}

// Пустой ответ — мастер убирает свой прежний.
function validateReply(body) {
  const text = clean(body?.text);
  if (text.length > REPLY_MAX) return { error: `Ответ слишком длинный (макс. ${REPLY_MAX} символов)` };
  const error = wordsError(text);
  return error ? { error } : { text: text || null };
}

module.exports = { validateReview, validateReply };
