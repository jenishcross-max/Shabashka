// Набор тестировщиков игры Book Blast: строка внизу одного выпуска в день — «Вечера на Шабашке» в Threads,
// Telegram-группе и WhatsApp-канале (владелец, 30.12.2026). Ведёт на страницу с шагами
// (frontend/src/pages/Igra.jsx). Набор закончится — убрать вместе со страницей.
const { tag } = require('./sourceTag');

const IGRA_TEXT = '🎁 10 дней рекламы бесплатно за тест игры';

// list — адрес любого списка сайта, source — метка площадки (см. sourceTag.js). В Threads — без метки и кириллицей
// (см. render в telegram/rubrics.js): его набирают руками.
const igraUrl = (list, source) => (list ? tag(new URL('/igra', list).href, source) : '');

module.exports = { IGRA_TEXT, igraUrl };
