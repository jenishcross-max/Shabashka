// Услуги с прайсом: подписи и подсчёт. Коды — с сервера (backend/src/serviceRules.js), за тем, чтобы
// списки не разошлись, следит test/services.test.js.
import { plural } from './plural.js';

// Рубрики — это группы из serviceWorks.js. Повторены здесь, чтобы главная не тянула весь список работ.
export const SERVICE_CATEGORIES = [
  ['repair', 'Ремонт и отделка'],
  ['build', 'Стройка'],
  ['plumbing', 'Сантехника'],
  ['electric', 'Электрика'],
  ['furniture', 'Окна, двери, мебель'],
  ['appliance', 'Ремонт техники'],
  ['cargo', 'Перевозки и спецтехника'],
  ['cleaning', 'Уборка'],
  ['auto', 'Авто'],
  ['garden', 'Двор и сад'],
  ['beauty', 'Красота и массаж'],
  ['care', 'Няни, сиделки, питомцы'],
  ['lessons', 'Репетиторы и курсы'],
  ['events', 'Праздники и фото'],
  ['sewing', 'Пошив и ремонт вещей'],
  ['digital', 'Сайты, дизайн, реклама'],
  ['office', 'Документы и бизнес'],
  ['other', 'Другое'],
];

// Категории вакансий и заказов, где человек обычно работает на себя: откликнулся на такую — зовём выложить
// свои услуги (MasterInvite). Тот же список у бота, сверяет тест.
export const TRADES = new Set([
  'Ремонт',
  'Стройка и разнорабочие',
  'Сантехника',
  'Электрика',
  'Уборка',
  'Грузоперевозки',
  'Красота',
  'Репетиторы',
  'Сад и огород',
]);

export const UNITS = [
  ['m2', 'за м²'],
  ['meter', 'за метр'],
  ['piece', 'за штуку'],
  ['point', 'за точку'],
  ['trip', 'за рейс'],
  ['hour', 'за час'],
  ['day', 'за день'],
  ['month', 'за месяц'],
  ['total', 'за всё'],
];
export const UNIT_LABELS = Object.fromEntries(UNITS);

const COUNTED = {
  m2: ['м²', 'м²', 'м²'],
  meter: ['метр', 'метра', 'метров'],
  piece: ['штука', 'штуки', 'штук'],
  point: ['точка', 'точки', 'точек'],
  trip: ['рейс', 'рейса', 'рейсов'],
  hour: ['час', 'часа', 'часов'],
  day: ['день', 'дня', 'дней'],
  month: ['месяц', 'месяца', 'месяцев'],
};

export const MAX_PRICES = 20;
export const NAME_MAX = 80;
const MAX_QTY = 100000;

const money = (value) => Number(value).toLocaleString('ru-RU');
export const serviceWord = (n) => plural(n, 'услуга', 'услуги', 'услуг');

// «40 м²», «12,5 м²», «1 точка». У дробного числа слово всегда как у двух: «2,5 часа».
export function unitWord(unit, qty) {
  const forms = COUNTED[unit];
  if (!forms) return '';
  return Number.isInteger(qty) ? plural(qty, ...forms) : forms[1];
}

// Сколько нужно: «40», «12,5», «1 200». Мусор и пустое поле — ноль, строка в сумму не идёт.
export function parseQty(value) {
  const text = String(value ?? '').replace(/\s/g, '').replace(',', '.');
  const n = /^\d+(\.\d+)?$/.test(text) ? Number(text) : 0;
  return n > 0 && n <= MAX_QTY ? n : 0;
}

// Подсчёт на странице услуги: только строки, где указали количество.
export function estimate(prices, quantities) {
  const rows = prices
    .map((row, i) => ({ ...row, qty: parseQty(quantities[i]) }))
    .filter((row) => row.qty > 0)
    .map((row) => ({ ...row, sum: Math.round(row.price * row.qty) }));
  return { rows, total: rows.reduce((sum, row) => sum + row.sum, 0) };
}

export function needText({ name, qty, unit }) {
  return unit === 'total' ? name : `${name}, ${money(qty)} ${unitWord(unit, qty)}`;
}

export function serviceMessage(ad, { rows, total }) {
  const hello = `Здравствуйте! Пишу по услуге «${ad.title}» на Шабашке.`;
  if (!rows.length) return `${hello} Когда сможете приехать?`;
  return `${hello}\nНужно: ${rows.map(needText).join('; ')}.\nПо вашим ценам выходит ${money(total)} сом. Когда сможете?`;
}

// Сумма в строке списка: в прайсе цена точная, в услуге из чата — «от».
export function servicePay(ad) {
  if (ad.price == null) return { edge: '', sum: '', unit: 'договорная' };
  const unit = ad.price_unit && ad.price_unit !== 'total' ? `сом ${UNIT_LABELS[ad.price_unit]}` : 'сом';
  return { edge: ad.prices?.length ? '' : 'от', sum: money(ad.price), unit };
}

// За что эта сумма: «Шпаклёвка стен и ещё 2 работы».
export function restNote(ad) {
  const [first, ...rest] = ad.prices || [];
  if (!first) return '';
  return rest.length ? `${first.name} и ещё ${rest.length} ${plural(rest.length, 'работа', 'работы', 'работ')}` : first.name;
}

// Оценка мастера. Без отзывов так и пишем: ноль звёзд выглядел бы как плохая оценка.
export const reviewWord = (n) => plural(n, 'отзыв', 'отзыва', 'отзывов');
export const ratingText = (rating) => Number(rating).toFixed(1).replace('.', ',');
export function ratingLine({ rating, reviews }) {
  return reviews ? `${ratingText(rating)} · ${reviews} ${reviewWord(reviews)}` : 'Отзывов пока нет';
}
// Вместо фото — первая буква имени: своё фото мастер ставит по желанию.
export const initial = (name) => (String(name || '').trim()[0] || '?').toUpperCase();

export const editPath = (ad) => (ad.kind === 'service' ? `/uslugi/${ad.id}/edit` : `/ads/${ad.id}/edit`);
