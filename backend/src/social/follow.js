// Строка «подпишись» в постах. Посты-объявления набирают просмотры, а
// подписчиков почти не дают: человек нашёл работу, позвонил и ушёл — ни один
// пост не звал его остаться. Теперь зовёт: каждый EVERY-й пост Threads и
// подпись каждого ролика. Не каждый пост Threads — иначе лента станет рекламой
// самой себя. Рекламе строки нет: рекламодатель платит за свой пост (см.
// shareListing и runBatch в index.js).
//
// Число в строке — сколько новых вакансий и заказов вышло за сутки: проверяемое «40+»
// убеждает лучше «много вакансий». Считает его бот раз в час (setDaily), так
// что базы этому модулю не нужно. Не «каждый день 40+»: в воскресенье выходит вдвое меньше.

// FOLLOW_EVERY — раз в сколько постов Threads; off или 0 — строки нет нигде.
// fallback — для пустого и непонятного значения (строке подписки в бота нужно
// своё, см. subLine.js).
function parseEvery(value, fallback = 4) {
  const raw = String(value ?? fallback).trim();
  if (/^(off|no|нет|-|0)$/i.test(raw)) return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
const EVERY = parseEvery(process.env.FOLLOW_EVERY);

// Меньше двадцати за сутки — число не называем: «10+ в день» скорее отпугнёт.
const MIN_COUNT = 20;

const WITH_COUNT = (n) => [
  `🔔 Подпишись — ${n} новых вакансий и подработок за сутки`,
  `🔔 Подпишись, чтобы не пропустить работу: ${n} новых объявлений за сутки`,
  `🔔 Подпишись — за сутки вышло ${n} свежих объявлений о работе`,
];
const PLAIN = ['🔔 Подпишись — новые вакансии и подработки каждый день', '🔔 Подпишись, чтобы не пропустить свежую работу'];

let daily = null;
let posts = 0;
let turn = 0;

function setDaily(n) {
  daily = n === null || n === undefined || !Number.isFinite(Number(n)) ? null : Number(n);
}

// Строка по кругу из вариантов: одна и та же под каждым роликом примелькалась бы.
function line() {
  if (!EVERY) return '';
  const lines = daily >= MIN_COUNT ? WITH_COUNT(`${Math.floor(daily / 10) * 10}+`) : PLAIN;
  turn += 1;
  return lines[turn % lines.length];
}

// Для потока постов Threads: строка у каждого EVERY-го.
function next() {
  if (!EVERY) return '';
  posts += 1;
  return posts % EVERY === 0 ? line() : '';
}

// Из ролика рубрики — ещё и в Threads: там вакансии выходят весь день по одной.
// Ник в Threads тот же, что в Instagram.
const THREADS_LINE = '🧵 Каждый день новые вакансии — и в нашем Threads: @shabashka.com_';

module.exports = { line, next, setDaily, parseEvery, EVERY, THREADS_LINE };
