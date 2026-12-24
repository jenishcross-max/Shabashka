// Услуга ждёт проверки — повод для бота прислать карточку владельцу (см. telegram/serviceReview.js).
// Роут объявлений о боте не знает: он только сообщает сюда, а слушателя вешает бот при запуске (так
// же, как taskEvents.js). Без бота сообщать просто некому.
// Второй повод — отзыв о мастере (см. telegram/masterReviews.js).
const listeners = {};

// Сбой бота не должен ронять подачу — услуга уже в базе, и карточку бот пришлёт после сводки.
function tell(event, payload) {
  if (!listeners[event]) return;
  Promise.resolve()
    .then(() => listeners[event](payload))
    .catch((err) => console.error(`[услуги] не сообщил (${event}):`, err.message));
}
const on = (event) => (fn) => {
  listeners[event] = fn;
};

module.exports = {
  onSubmitted: on('submitted'),
  submitted: (ad) => tell('submitted', ad),
  onReviewed: on('reviewed'),
  reviewed: (review) => tell('reviewed', review),
};
