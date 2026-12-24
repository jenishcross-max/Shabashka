// Картинки и ролики для соцсетей: как называется выпуск и что рисовать — объявление, список или
// историю. Само рисование — в poster.js (объявления) и listReel.js (списки), общее — в draw.js.
const crypto = require('crypto');
const poster = require('./poster');
const listReel = require('./listReel');
const { createCanvas, ensureFonts, DW, DH } = require('./draw');

// Ролик — не случайный набор объявлений, а выпуск за число: в одну пачку
// собираются объявления одного типа, и шапка называет их так, как назвал бы
// человек. У доски в шапке «объявления», а не «доска №24»: номер доски объясняет,
// куда кликать на сайте, и на плашке он к месту, а в заголовке выпуска — нет.
const COLLECTIONS = {
  vacancy: 'Вакансии дня',
  order: 'Заказы дня',
  board: 'Объявления дня',
};

// Выпуск из одного объявления админ выпускает руками (/now), и «Вакансии дня»
// над единственной карточкой читались бы как обещание, которого ролик не
// выполняет. Отдельный список, а не склейка окончаний: слова разного рода, и
// правило вышло бы длиннее самих трёх строк.
const COLLECTIONS_ONE = {
  vacancy: 'Вакансия дня',
  order: 'Заказ дня',
  board: 'Объявление дня',
};

// Студенческий выпуск называется так прямо в шапке: кто пролистывает ленту,
// должен понять «это мне» раньше, чем дочитает заголовок вакансии.
const STUDENT_COLLECTIONS = {
  vacancy: 'Вакансии для студентов',
  order: 'Подработка для студентов',
  board: 'Для студентов',
};
const STUDENT_COLLECTIONS_ONE = {
  vacancy: 'Вакансия для студентов',
  order: 'Подработка для студентов',
  board: 'Для студентов',
};

// count по умолчанию нулевой, то есть множественное: зовут эту функцию и там,
// где карточек ещё нет, — например, чтобы назвать очередь, которая только
// копится («Вакансии дня: 2 из 5»). Очередь студенческих объявлений называется
// «vacancy_students» (см. queueKey в social/index.js) — суффикс тоже понимаем.
const collectionTitle = (listingType, count = 0, { students = false } = {}) => {
  const [type, suffix] = String(listingType || '').split('_');
  const forStudents = students || suffix === 'students';
  const set = forStudents
    ? count === 1
      ? STUDENT_COLLECTIONS_ONE
      : STUDENT_COLLECTIONS
    : count === 1
      ? COLLECTIONS_ONE
      : COLLECTIONS;
  return set[type] || set.order;
};

// Ролик или пост студенческий, если студенческое в нём всё: смешивать
// синие карточки с кремовыми в одном выпуске незачем, и очереди студенческих
// объявлений собираются отдельно (см. social/index.js).
const isStudentBatch = (items) =>
  items.length > 0 &&
  items.every((item) => item.parsed && item.parsed.for_students && item.listingType !== 'board');

const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

// «31 июля» по бишкекскому времени. Render живёт по UTC, и объявление,
// опубликованное в час ночи, ушло бы в ролик вчерашним числом. Бишкек круглый
// год UTC+6 и часы не переводит, поэтому хватает сдвига — тянуть базу часовых
// поясов ради одной строки незачем. Месяц берём из своего списка, а не из Intl:
// нужен родительный падеж («31 июля», не «31 июль»), и он не должен зависеть
// от того, с какой сборкой ICU собран Node на площадке.
const BISHKEK_OFFSET_MS = 6 * 60 * 60 * 1000;

function dayLabel(now = Date.now()) {
  const d = new Date(now + BISHKEK_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

// Последняя строка концовки. У обычного выпуска она про сайт вообще, у
// дайджеста её подменяют на «и ещё 37 вакансий на сайте» — см. digestRepo.cta.
const DEFAULT_CTA = 'Заказы и вакансии по всему Кыргызстану';

// Кадры ролика. items — [{ parsed, listingType }, …], opts — как назвать выпуск:
// { collection, day, cta, morning }. Пустое берётся по умолчанию («Заказы дня», сегодняшнее
// число). morning — список для первого экрана (утро, вечер, подработка).
function createRenderer(items, opts = {}) {
  const students = opts.students !== undefined ? Boolean(opts.students) : isStudentBatch(items);
  const day = opts.day || dayLabel();
  const morning = opts.morning && opts.morning.rows && opts.morning.rows.length ? opts.morning : null;
  return poster.createReel(items, {
    // Пачка собирается из одного типа (см. очереди в social/index.js) — название общее.
    head: opts.collection || collectionTitle(items[0] && items[0].listingType, items.length, { students }),
    day,
    cta: opts.cta ? opts.cta[0].toUpperCase() + opts.cta.slice(1) : DEFAULT_CTA,
    students,
    opener: morning ? listReel.listOpener(morning) : students ? listReel.studentOpener(items, day) : null,
  });
}

// Пост-картинка: то же объявление одним кадром 4:5. Нужна, когда ролик до Instagram не доехал
// (см. withImageFallback в social/index.js): ей не нужны ни ffmpeg, ни обработка у Meta.
function renderStill(item, opts = {}) {
  const students = isStudentBatch([item]);
  return poster.still(item, {
    head: students ? collectionTitle(item.listingType, 1, { students }) : opts.collection || collectionTitle(item.listingType, 1),
    day: opts.day || dayLabel(),
    students,
  });
}

function drawListPicture(list, height) {
  ensureFonts();
  const canvas = createCanvas(DW, height);
  const ctx = canvas.getContext('2d');
  listReel.drawList(ctx, listReel.listLayout(ctx, list, height), listReel.LIST_COVER_AT, height);
  return { canvas, ctx };
}

// Список «сумма — должность» картинкой 4:5 — первый слайд запасной карусели утреннего топа и
// карточка нового мастера (telegram/serviceShare.js).
const renderMorningStill = async (morning) => drawListPicture(morning, poster.STILL_H).canvas.encode('jpeg', 92);

// История 1080×1920 (см. telegram/stories.js). Подписи у истории Instagram нет, ссылок API не
// даёт — куда идти, написано на самой картинке. Верхние 250 точек Instagram закрывает именем
// аккаунта, нижние 340 — полем ответа.
//
// thumbnail — размытое превью, пока WhatsApp грузит историю: сам он его не рисует, а sharp и
// jimp, которыми это умеет Baileys, мы не ставим.
const THUMB_W = 90;
async function renderStory(morning) {
  const { canvas, ctx } = drawListPicture(morning, DH);
  listReel.drawFoot(ctx, 'Номера — на шабашка.com/day', morning.look);
  const small = createCanvas(THUMB_W, Math.round((THUMB_W * DH) / DW));
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  const [image, thumbnail] = await Promise.all([canvas.encode('jpeg', 92), small.encode('jpeg', 60)]);
  return { image, thumbnail, width: DW, height: DH };
}

function stillName() {
  return `${crypto.randomBytes(12).toString('hex')}.jpg`;
}

// С какой секунды брать обложку у чужого видео (реклама): своих кадров мы там не знаем.
const COVER_AT = 3.6;

module.exports = {
  createRenderer, renderStill, renderMorningStill, renderStory, stillName, listTitle: listReel.listTitle,
  collectionTitle, isStudentBatch, dayLabel, W: poster.W, H: poster.H, FPS: poster.FPS, COVER_AT,
};
