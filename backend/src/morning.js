// «☕ Утро на Шабашке · 12 ноября» — одна шапка утреннего выпуска во всех каналах:
// Threads, Telegram-группе и WhatsApp-канале (аудит 12 ноября 2026, см.
// docs/research/2026-11-audit.md). Утренние выпуски с датой — одни из самых
// просматриваемых постов у Hire.kg и DevKG: ритуал, ради которого подписываются.
const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

// Дата — по Бишкеку (UTC+6): сервер живёт в UTC.
function dayLabel(now = Date.now()) {
  const local = new Date(now + 6 * 3600 * 1000);
  return `${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]}`;
}

// Выпуски со своей шапкой и своим первым кадром в Instagram (см. drawMorning в
// social/card.js). «Утро» с 12 декабря 2026 открывается списком сумм, с 16-го так
// же — вечер и подработка (docs/plans/2026-12-16-instagram-whatsapp.md). title —
// отдельно от эмодзи: на канвасе Render эмодзи не рисуются.
const LOOKS = {
  morning: { title: 'Утро на Шабашке', emoji: '☕', tag: '#утронашабашке' },
  evening: { title: 'Вечер на Шабашке', emoji: '🌙', tag: '#вечернашабашке' },
  // До 20.12.2026 — «Подработка на сегодня», но в списке заказы за сутки, а то и за двое.
  orders: { title: 'Свежая подработка', emoji: '🧰', tag: '#свежаяподработка' },
  day: { title: 'День на Шабашке', emoji: '☀️', tag: '#деньнашабашке' },
  // Пост об услуге (см. telegram/serviceShare.js).
  master: { title: 'Новый мастер', emoji: '🛠', tag: '#мастер' },
  service: { title: 'Новая услуга', emoji: '🛠', tag: '#услуги' },
};
const lookOf = (look) => LOOKS[look] || LOOKS.morning;

const headOf = (look, day) => `${lookOf(look).emoji} ${lookOf(look).title} · ${day}`;
const morningHead = (now = Date.now()) => headOf('morning', dayLabel(now));
const eveningHead = (now = Date.now()) => headOf('evening', dayLabel(now));

// «Вакансии дня» на сайте: выпуски и всё, что за сутки ушло в Threads и Instagram (см.
// routes/day.js). list — адрес любого списка сайта.
const dayUrl = (list) => (list ? list.replace(/\/[^/]*$/, '/day') : '');

module.exports = { dayUrl, morningHead, eveningHead, headOf, lookOf, dayLabel };
