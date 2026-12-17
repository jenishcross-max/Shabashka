const { createCanvas, GlobalFonts, Path2D } = require('@napi-rs/canvas');
const path = require('path');
const crypto = require('crypto');
const { lookOf } = require('../morning');

// Кадры для Instagram рисуем на канвасе, а не через ffmpeg drawtext: там пришлось
// бы экранировать чужой текст объявления (двоеточия, кавычки, проценты) и вручную
// считать переносы, не зная ширины строки. Канвас умеет измерять текст сам.
//
// Верстаем в координатах 1080×1920, а холст держим 720×1280 и масштабируем весь
// контекст разом. Разметка кадра от этого не меняется, но пикселей вдвое меньше:
// ролик теперь не картинка, а тридцать кадров в секунду, и на бесплатном Render
// это разница между «собралось» и «убили по памяти». Reels принимает 720p.
const DW = 1080;
const DH = 1920;
const W = 720;
const H = 1280;
const SCALE = W / DW;

const FPS = 30;
// Ролик умеет показать несколько объявлений подряд (столько, сколько положили в
// пачку — см. BATCH_SIZE в social/index.js). Времени на карточку столько, чтобы
// к её концу всё было не только нарисовано (последняя анимация заканчивается к
// 3,3 с), но и прочитано.
const CARD_SECONDS = 5.6;
const OUTRO_SECONDS = 2.8;
// Красный круг из центра закрывает объявление и открывает концовку — переход
// заметный, но дешёвый: одна дуга в клипе вместо второго слоя кадров. Тем же
// кругом карточки сменяют друг друга: своя повадка у каждого перехода читалась
// бы как склейка разных роликов.
const WIPE_SECONDS = 0.55;

const totalSeconds = (count) => count * CARD_SECONDS + OUTRO_SECONDS;
// С какой секунды Instagram берёт картинку для сетки профиля. По умолчанию он
// взял бы первый кадр, а там объявление ещё не выехало — в профиле висел бы
// пустой кремовый прямоугольник. К 3.6 с нарисовано уже всё, включая подвал.
const COVER_AT = 3.6;

// Golos Text вместо Roboto. Roboto — системный шрифт Android, и кадр с ним
// выглядит не свёрстанным, а собранным по умолчанию. Golos рисовали под русский
// и кириллицу, у него плотнее очко и есть 800-й вес: заголовок объявления при
// том же кегле весит заметно больше. Из кириллических бесплатных он единственный
// из проверенных (Onest, Manrope) закрывает кыргызские ө, ү и ң целиком.
//
// @fontsource режет шрифт на subset-файлы, и в одну строку объявления попадают
// сразу три: латиница («Шабашка.com»), базовая кириллица и cyrillic-ext, где
// эти самые ө, ү, ң и лежат. Без последнего половина кыргызских слов — квадраты,
// поэтому шрифт всегда задаём списком, а не одним именем.
const REGULAR = 'GolosCyr, GolosExt, GolosLat';
// Полужирный — для мелких строк вроде плашки «ВАКАНСИЯ» и счётчика: 800-й вес
// на 40-м кегле слипается в пятно.
const SEMI = 'GolosCyrSemi, GolosExtSemi, GolosLatSemi';
const BOLD = 'GolosCyrBold, GolosExtBold, GolosLatBold';

const COLORS = {
  // Тёплая бумага, а не белый лист: на белом кремовый колонтитул и чёрная
  // типографика выглядят распечаткой, на бумаге — журнальной полосой.
  bg: '#f4f1ec',
  text: '#241a19',
  muted: '#7a6b69',
  body: '#4a3f3d',
  red: '#f0433e',
  border: '#efe3e1',
  white: '#ffffff',
};

// Каждой категории — свой акцент. Красный остаётся фирменным и держит концовку
// и логотип, но если все ролики подряд красно-кремовые, лента выглядит как один
// зависший кадр. Цвет выбирается по имени категории, а не по её номеру в базе:
// категории администратор добавляет и удаляет, и от сдвига списка у «Ремонта»
// не должен меняться цвет.
const ACCENTS = [
  '#f0433e', '#f97316', '#d97706', '#16a34a',
  '#0d9488', '#2563eb', '#4f46e5', '#7c3aed', '#db2777',
];

// Тема кадра. Обычная — бумага с цветным акцентом категории. Студенческая —
// белый текст на синем: её узнают в ленте с первого взгляда, ещё до текста, и
// в сетке профиля студенческие посты стоят отдельным цветом. boost поднимает
// прозрачность приглушённых строк: на синем бледно-белое читается хуже, чем
// бледно-чёрное на бумаге.
const STUDENT_BLUE = '#1d4ed8';
const STUDENT_THEME = {
  bg: STUDENT_BLUE,
  glow: '#60a5fa',
  text: '#ffffff',
  body: '#e0e7ff',
  head: '#ffffff',
  headInk: STUDENT_BLUE,
  meta: '#fde68a',
  dotCom: '#fde68a',
  boost: 1.7,
};

const paperTheme = (accent) => ({
  bg: COLORS.bg,
  glow: accent,
  text: COLORS.text,
  body: COLORS.body,
  head: accent,
  headInk: COLORS.white,
  meta: accent,
  dotCom: COLORS.red,
  boost: 1,
});

// Приглушённая строка в цвете текста темы.
const soft = (th, alpha) => rgba(th.text, Math.min(1, alpha * th.boost));

function accentFor(category) {
  const key = String(category || '');
  if (!key) return ACCENTS[0];
  // Множитель 37 подобран перебором по девяти категориям из defaultCategories:
  // на нём восемь из них получают разные цвета, на привычном 31 — только пять.
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 37 + key.charCodeAt(i)) % 100000;
  return ACCENTS[hash % ACCENTS.length];
}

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
const DEFAULT_CTA = 'заказы и вакансии по всему Кыргызстану';

// Полупрозрачные заливки задаём через rgba: холст не умеет складывать hex с
// альфой в градиентах, а globalAlpha пришлось бы возвращать после каждой фигуры.
function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Кадр набран как журнальная полоса: объявление лежит прямо на бумаге, а не на
// карточке поверх цветного фона. Держат его не плашки, а типографика и линейки —
// цветной колонтитул во всю ширину сверху, жирная линейка под шапкой, ценник в
// рамке, номер выпуска гигантом на полях. Так кадр читается как страница, а не
// как слайд из конструктора, и цвет остаётся акцентом, а не заливкой.
const PAD = 88;
const MAXW = DW - PAD * 2;

const HEAD_H = 104;

// Вертикаль кадра целиком. Ролик и пост-картинка делят всю вёрстку — кегли,
// поля полосы, подвал — и расходятся только здесь: у ролика 9:16 с полями под
// интерфейс Instagram, у картинки 4:5 и без полей, потому что поверх статичного
// поста площадка своих кнопок не кладёт.
//
// safeTop — где начинается колонтитул: в ролике сверху висят имя аккаунта и
// «...», и упирать полосу в кромку нельзя. footerH — высота подвала с адресом
// сайта; в ролике его нижние 180 точек уходят под подпись и лайки, поэтому там
// он выше. Всё остальное считается от нижней кромки колонтитула — так полоса
// набирается одинаково в обоих кадрах, какой бы высоты они ни были.
function geometry(height, safeTop, footerH, zoom) {
  const headBottom = safeTop + HEAD_H;
  const footerTop = height - footerH;
  return {
    H: height,
    SAFE_TOP: safeTop,
    HEAD_BOTTOM: headBottom,
    // Вертикаль полосы: капс-строка, жирная линейка, заголовок — и дальше по тексту.
    META_TOP: headBottom + 76,
    RULE_Y: headBottom + 146,
    BODY_TOP: headBottom + 194,
    FOOTER_TOP: footerTop,
    // Докуда можно опускать описание, чтобы оно не влезло в подвал. Подвал
    // начинает рисовать с FOOTER_TOP + 40, так что до его линейки остаётся ещё
    // полстроки.
    TEXT_BOTTOM: footerTop - 12,
    // Медленный наезд — приём видео: на статичной картинке оживлять им нечего,
    // а подвал он сдвинул бы за нижнюю кромку.
    ZOOM: zoom,
  };
}

const REEL = geometry(DH, 250, 440, true);

// Объявления приходят из WhatsApp, а не из формы: заголовок бывает в одно слово,
// бывает в двадцать, описание — от строки до абзаца. Один жёсткий кегль под
// такой разброс не подобрать, поэтому подбираем его на каждое объявление:
// сначала пробуем крупный, и только если текст не влезает — берём следующий.
// Ниже последнего не опускаемся, там уже нечитаемо; такое описание обрезается.
const TITLE_STEPS = [104, 94, 86, 78];
const DESC_STEPS = [48, 44, 41, 38];
// Интерлиньяж от кегля: у заголовка плотный, у описания просторный.
const titleLeading = (size) => Math.round(size * 1.1);
const descLeading = (size) => Math.round(size * 1.375);
// Сколько вертикали отдаём заголовку. Больше — и ценник уезжает из квадрата 4:5,
// который Instagram вырезает для сетки профиля.
const TITLE_BOX = 460;
// Ниже описание превращается в стену текста, которую в ленте всё равно не читают.
const DESC_MAX_LINES = 9;
// Высота рамки ценника: постоянная, даже когда кегль внутри уменьшился, — иначе
// полоса прыгала бы по вертикали от объявления к объявлению.
const PRICE_H = 150;

let fontsReady = false;
function ensureFonts() {
  if (fontsReady) return;
  const dir = path.join(
    path.dirname(require.resolve('@fontsource/golos-text/package.json')), 'files');
  const weights = { 400: '', 600: 'Semi', 800: 'Bold' };
  const subsets = { cyrillic: 'GolosCyr', 'cyrillic-ext': 'GolosExt', latin: 'GolosLat' };
  for (const [subset, family] of Object.entries(subsets)) {
    for (const [weight, suffix] of Object.entries(weights)) {
      GlobalFonts.registerFromPath(
        path.join(dir, `golos-text-${subset}-${weight}-normal.woff2`), family + suffix);
    }
  }
  fontsReady = true;
}

// Логотип рисуем кодом, а не тянем frontend/public/logo.svg: там всего два
// «ш»-мазка на скруглённой плашке, а копия файла в бэкенде разъехалась бы с
// оригиналом при первой же правке фирменного стиля.
const LOGO_MARK = new Path2D('M30 32 V60 a10 10 0 0 0 20 0 V32 M50 32 V60 a10 10 0 0 0 20 0 V32');

function logo(ctx, x, y, size, plate, ink) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = plate;
  roundRect(ctx, 2, 2, 96, 96, 23);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 11;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(LOGO_MARK);
  ctx.restore();
}

// Доля прожитого у куска анимации, который начинается в start и длится dur.
const at = (t, start, dur) => Math.max(0, Math.min(1, (t - start) / dur));
const easeOut = (p) => 1 - (1 - p) ** 3;
const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
// С перелётом: элемент проскакивает конечный размер и возвращается — так
// появление читается как «выскочило», а не «проявилось».
const easeBack = (p) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;

// «2000» → «2 000»: на кадре цена крупная, и без разделителя разрядов её
// приходится пересчитывать глазами.
const { money } = require('../money');
const { payParts } = require('../salaryUnit');

// Переносы считаем по словам с реальной шириной глифов — столько строк, сколько
// получится. Обрезать решает уже вёрстка: сначала она пробует уменьшить кегль.
function wrapAll(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';

  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

// Последнее средство: текст не влез даже мелким кеглем — обрезаем последнюю
// строку многоточием, а не даём ей уехать за край.
function clamp(ctx, lines, maxWidth, maxLines) {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last && ctx.measureText(`${last}…`).width > maxWidth) {
    last = last.slice(0, -1).trimEnd();
  }
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

function roundRect(ctx, x, y, w, h, r, stroke) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (stroke) ctx.stroke();
  else ctx.fill();
}

// Капс без разрядки слипается в сплошной забор, и «ВАКАНСИЯ · ТРАНСПОРТ ·
// БИШКЕК» читается одним длинным словом. Канвас межбуквенного интервала не
// умеет, поэтому строку рисуем по букве.
function tracked(ctx, text, x, y, extra) {
  let cx = x;
  for (const ch of text) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + extra;
  }
}

const trackedWidth = (ctx, text, extra) =>
  [...text].reduce((w, ch) => w + ctx.measureText(ch).width + extra, 0) - extra;

// Строка выезжает снизу и проявляется. Одна и та же повадка у заголовка,
// описания и подписей — разнобой в мелочах выглядел бы как сбой, а не как стиль.
function rise(ctx, text, x, y, p, shift = 44) {
  if (p <= 0) return;
  const e = easeOut(p);
  ctx.globalAlpha = e;
  ctx.fillText(text, x, y + (1 - e) * shift);
  ctx.globalAlpha = 1;
}

// Разметку считаем один раз на ролик: измерять текст на каждом из 270 кадров
// незачем, координаты от времени не зависят — от него зависит только подача.
function layout(ctx, parsed, listingType, index, total, g) {
  const isVacancy = listingType === 'vacancy';
  // То, что не заказ и не вакансия, — продажа, аренда, свои услуги — уходит на
  // доску №24. Называем её по номеру, а не словом «объявление»: так короче, и
  // номер заодно говорит, сколько объявление там проживёт — сутки.
  const isBoard = listingType === 'board';
  const badge = isVacancy ? 'ВАКАНСИЯ' : isBoard ? 'ДОСКА №24' : 'ЗАКАЗ';

  // У доски свой синий вместо категорийного акцента: там вперемешку жильё,
  // техника и услуги без общей категории, и кадр не должен прыгать по цвету от
  // объявления к объявлению.
  const accent = isBoard ? '#2563eb' : accentFor(parsed.category);

  // Категория и город — одной капс-строкой над заголовком, как рубрика в
  // журнале. Тип объявления в неё не берём: «ВАКАНСИЯ» под колонтитулом
  // «ТОП-5 ВАКАНСИЙ» — это одно и то же слово дважды, и из-за него в строку
  // переставала влезать категория. У доски наоборот: категорию не показываем
  // (там продают дом и сдают квартиру, а категории у нас про работу), и номер
  // доски остаётся единственным, что объясняет, куда кликать на сайте.
  const metaParts = [isBoard ? badge : parsed.category, parsed.city].filter(Boolean);
  let meta = metaParts.join(' · ').toUpperCase();
  // Длинную рубрику («СТРОИТЕЛЬСТВО · ДЖАЛАЛ-АБАД») сначала мельчим, и только
  // если не помогло — выкидываем среднюю часть целиком, а не режем многоточием:
  // обрубок капса выглядит как сбой вёрстки. Справа от рубрики ещё стоит
  // счётчик, поэтому меряем не по всей ширине полосы.
  let metaSize = 36;
  ctx.font = `${metaSize}px ${SEMI}`;
  while (trackedWidth(ctx, meta, 5) > MAXW - 170) {
    if (metaSize > 28) {
      metaSize -= 2;
      ctx.font = `${metaSize}px ${SEMI}`;
      continue;
    }
    if (metaParts.length < 2) break;
    metaParts.splice(-2, 1);
    meta = metaParts.join(' · ').toUpperCase();
  }

  // Заголовок: берём самый крупный кегль, при котором он влезает в отведённую
  // ему высоту целиком. Раньше кегль был один, и длинный заголовок либо
  // обрывался многоточием, либо съедал место у описания.
  let titleSize = TITLE_STEPS[TITLE_STEPS.length - 1];
  let title = [];
  for (const size of TITLE_STEPS) {
    ctx.font = `${size}px ${BOLD}`;
    const lines = wrapAll(ctx, parsed.title, MAXW);
    titleSize = size;
    title = lines;
    if (lines.length * titleLeading(size) <= TITLE_BOX) break;
  }
  const titleLine = titleLeading(titleSize);
  ctx.font = `${titleSize}px ${BOLD}`;
  title = clamp(ctx, title, MAXW, Math.max(1, Math.floor(TITLE_BOX / titleLine)));

  // Цена — самое заметное на кадре: по ней в ленте решают, читать ли дальше.
  // У вакансии в этом поле нижняя граница зарплаты, поэтому и подпись другая.
  // «В день» и отсев мусора — как на карточке сайта (см. salaryUnit.js).
  const { amount, prefix: pricePrefix, suffix: priceSuffix } = payParts(listingType, parsed.budget);
  // «Зарплата договорная» набранная крупным кеглем шире полосы, и рамка
  // упиралась в поля. Сокращаем — «з/п» на объявлении о работе читается
  // однозначно.
  const priceFallback = isVacancy ? 'З/п договорная' : 'Цена договорная';

  // Рамку ценника меряем по конечной сумме и держим неподвижной: цифры на кадре
  // досчитываются, и рамка по ширине текста дёргалась бы все полсекунды. Кегль
  // тоже подбираем: «от 1 500 000 сом» тем же 104-м вылезала за поля полосы.
  const priceFinal = amount ? `${pricePrefix}${money(amount)}${priceSuffix}` : priceFallback;
  let priceSize = 104;
  ctx.font = `${priceSize}px ${BOLD}`;
  while (priceSize > 60 && ctx.measureText(priceFinal).width + 72 > MAXW) {
    priceSize -= 6;
    ctx.font = `${priceSize}px ${BOLD}`;
  }
  const priceWidth = Math.min(MAXW, ctx.measureText(priceFinal).width + 72);

  // Вертикаль полосы. Заголовок стоит сразу под жирной линейкой, дальше ценник,
  // тонкая линейка и текст. В сетке профиля (Instagram берёт из кадра 4:5 по
  // центру, срезая сверху и снизу по 285 точек) в кадр попадают заголовок и цена
  // — то есть ровно то, по чему объявление и выбирают.
  const titleY = g.BODY_TOP;
  const priceY = titleY + titleLine * title.length + 40;
  const dividerY = priceY + PRICE_H + 40;
  const descriptionY = dividerY + 40;

  // Описание тоже подбирается по кеглю: сначала пробуем крупный, и если абзац в
  // остаток полосы не влезает — мельчим, пока не влезет целиком. Обрываем
  // многоточием, только когда не помогает и самый мелкий: дочитать объявление
  // в ролике важнее, чем держать один кегль на всех.
  const room = g.TEXT_BOTTOM - descriptionY;
  let descSize = DESC_STEPS[DESC_STEPS.length - 1];
  let description = [];
  if (parsed.description && room > 0) {
    for (const size of DESC_STEPS) {
      ctx.font = `${size}px ${REGULAR}`;
      const lines = wrapAll(ctx, parsed.description, MAXW);
      descSize = size;
      description = lines;
      const fits = Math.min(DESC_MAX_LINES, Math.floor(room / descLeading(size)));
      if (lines.length <= fits) break;
    }
    ctx.font = `${descSize}px ${REGULAR}`;
    const fits = Math.min(DESC_MAX_LINES, Math.floor(room / descLeading(descSize)));
    description = fits > 0 ? clamp(ctx, description, MAXW, fits) : [];
  }
  const descLine = descLeading(descSize);

  return {
    g,
    accent,
    index, total,
    meta, metaSize,
    title, titleY, titleSize, titleLine,
    amount, pricePrefix, priceSuffix, priceFallback, priceWidth, priceY, priceSize,
    dividerY,
    description, descriptionY, descSize, descLine,
  };
}

// Зерно поверх фона тут пробовали — плёночный шум обычно снимает «нарисованность»
// ровного градиента. Не прижилось: на 720p после h264 его не видно вовсе, а
// заливка кадра паттерном стоила 29 лишних секунд на ролик (41,6 против 12,7).
// Если возвращать — только вместе с ростом разрешения.

// Мягкое пятно света: радиальный градиент вместо плоского круга. Круг с
// globalAlpha давал заметную границу — на кремовом фоне она читалась как
// дефект сжатия, а не как задумка.
function glow(ctx, x, y, r, color, alpha) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, alpha));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

// Шапка выпуска: название слева, число справа. «Вакансии дня» влезают с запасом,
// а «ВАКАНСИЯ ДЛЯ СТУДЕНТОВ» в разрядку наезжала на число. Сначала мельчим
// название, и только если не помогло — убираем число: название важнее.
function fitHead(ctx, title, day) {
  ctx.font = `40px ${SEMI}`;
  const room = MAXW - ctx.measureText(day).width - 32;
  let size = 40;
  ctx.font = `${size}px ${BOLD}`;
  while (size > 30 && trackedWidth(ctx, title, 5) > room) {
    size -= 2;
    ctx.font = `${size}px ${BOLD}`;
  }
  return { size, day: trackedWidth(ctx, title, 5) <= room };
}

// t — время от начала своей карточки, progress — доля всего ролика: полоска
// вверху показывает, сколько осталось до конца видео, а не до конца карточки.
function drawListing(ctx, l, t, progress) {
  const g = l.g;
  const th = l.theme || paperTheme(l.accent);
  // Бумага. Ровный кремовый, а не градиент во всю высоту: цвет в этом макете —
  // акцент (колонтитул, рубрика), и если залить им же фон, акценту негде
  // прозвучать. Подкраска остаётся, но еле слышная — она только снимает
  // ощущение белого листа из принтера.
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, DW, g.H);
  // Пятна света привязаны к долям высоты, а не к точкам: кадр поста ниже кадра
  // ролика, и по абсолютным отметкам нижнее уехало бы за кромку.
  glow(ctx, 980 + Math.cos(t * 0.4) * 60, g.H * 0.125 + Math.sin(t * 0.35) * 40, 620, th.glow, 0.1 * th.boost);
  glow(ctx, 80 + Math.sin(t * 0.3) * 50, g.H * 0.844 + Math.cos(t * 0.32) * 40, 560, th.glow, 0.07 * th.boost);

  // Колонтитул: цветная полоса во всю ширину кадра. Она держит верх так же, как
  // в журнале — шмуцтитул: под ней начинается полоса с объявлением. Рисуем её
  // до наезда и не трогаем зумом — это рамка ролика, а не часть объявления,
  // поэтому она стоит неподвижно и переживает смену карточек без анимации.
  const hp = at(t, 0.05, 0.55);
  if (hp > 0) {
    const e = easeOut(hp);
    ctx.save();
    // Полоса раскрывается слева направо, а не проявляется: в ленте это первое
    // движение кадра, и оно должно читаться как «начали», а не как загрузка.
    ctx.fillStyle = th.head;
    ctx.fillRect(0, g.SAFE_TOP, DW * e, HEAD_H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, g.SAFE_TOP, DW * e, HEAD_H);
    ctx.clip();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    if (!l.head) l.head = fitHead(ctx, l.collection.toUpperCase(), l.day);
    ctx.font = `${l.head.size}px ${BOLD}`;
    ctx.fillStyle = th.headInk;
    tracked(ctx, l.collection.toUpperCase(), PAD, g.SAFE_TOP + HEAD_H / 2, 5);
    if (l.head.day) {
      ctx.textAlign = 'right';
      ctx.font = `40px ${SEMI}`;
      ctx.fillStyle = rgba(th.headInk, 0.85);
      ctx.fillText(l.day, DW - PAD, g.SAFE_TOP + HEAD_H / 2);
    }
    ctx.restore();

    // Прогресс ролика — светлой линией по нижней кромке колонтитула. Отдельной
    // полоски больше нет: в этом макете она была бы третьей горизонталью подряд.
    // У поста progress нулевой, и линия не рисуется вовсе: показывать «сколько
    // осталось» на картинке нечего.
    ctx.globalAlpha = e;
    ctx.fillStyle = rgba(th.headInk, 0.85);
    ctx.fillRect(0, g.HEAD_BOTTOM - 7, DW * Math.min(1, progress), 7);
    ctx.restore();
  }

  // Медленный наезд на полосу: движение есть, а читать не мешает. Колонтитул
  // остался снаружи и не едет — иначе цветная полоса лезла бы за край кадра.
  ctx.save();
  const zoom = g.ZOOM ? 1 + 0.022 * easeInOut(Math.min(1, t / CARD_SECONDS)) : 1;
  ctx.translate(DW / 2, g.H / 2);
  ctx.scale(zoom, zoom);
  ctx.translate(-DW / 2, -g.H / 2);

  // Номер объявления гигантом на полях — как номер страницы в журнале. Он
  // говорит, где мы в ролике, и заполняет низ полосы у коротких объявлений.
  // Рисуем до текста и совсем бледным: это фактура бумаги, а не сообщение.
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `420px ${BOLD}`;
  ctx.fillStyle = soft(th, 0.04);
  ctx.fillText(String(l.index + 1).padStart(2, '0'), DW - 40, g.TEXT_BOTTOM + 20);
  ctx.restore();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // Рубрика: «ВАКАНСИЯ · ТРАНСПОРТ · БИШКЕК» цветным капсом в разрядку. Она
  // заменила цветную плашку — на полосе плашка спорила бы с колонтитулом.
  const bp = at(t, 0.15, 0.5);
  if (bp > 0) {
    const e = easeOut(bp);
    ctx.save();
    ctx.globalAlpha = e;
    ctx.font = `${l.metaSize}px ${SEMI}`;
    ctx.fillStyle = th.meta;
    tracked(ctx, l.meta, PAD, g.META_TOP + (1 - e) * 20, 5);

    // «1 / 3» на другом краю той же строки. Без счётчика зритель не знает, что
    // за первым объявлением будет ещё два, и уходит с ролика на середине.
    if (l.total > 1) {
      ctx.font = `36px ${SEMI}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = soft(th, 0.35);
      ctx.fillText(`${l.index + 1} / ${l.total}`, DW - PAD, g.META_TOP + (1 - e) * 20);
    }
    ctx.restore();
  }

  // Жирная линейка под рубрикой — тот самый журнальный приём, который держит
  // всю полосу. Прочерчивается слева направо вслед за колонтитулом.
  const rp = at(t, 0.3, 0.5);
  if (rp > 0) {
    ctx.fillStyle = th.text;
    ctx.fillRect(PAD, g.RULE_Y, MAXW * easeOut(rp), 6);
  }

  // Заголовок — строка за строкой, а не разом: взгляд успевает зацепиться
  ctx.font = `${l.titleSize}px ${BOLD}`;
  ctx.fillStyle = th.text;
  l.title.forEach((line, i) =>
    rise(ctx, line, PAD, l.titleY + i * l.titleLine, at(t, 0.45 + i * 0.12, 0.5)));

  // Цена в контурной рамке и досчитывается до своей суммы — на этом кадре
  // взгляд и должен остановиться. Рамка вместо заливки: на бумажной полосе
  // ценник в рамке читается как ценник на витрине, а цветная плашка — как
  // кнопка из интерфейса.
  const pp = at(t, 1.15, 0.6);
  if (pp > 0) {
    const count = easeOut(at(t, 1.15, 0.9));
    const price = l.amount
      ? `${l.pricePrefix}${money(Math.round((l.amount * count) / 10) * 10)}${l.priceSuffix}`
      : l.priceFallback;
    ctx.save();
    ctx.globalAlpha = Math.min(1, pp * 2);
    // Масштабируем от левого края рамки, а не от её середины: иначе на выезде
    // текст уезжал бы за поля полосы.
    ctx.translate(PAD, l.priceY + PRICE_H / 2);
    const s = 0.82 + easeBack(pp) * 0.18;
    ctx.scale(s, s);
    // «Цена договорная» — не сумма, и держать её тем же плотным контуром
    // нельзя: она кричала бы громче заголовка.
    ctx.strokeStyle = l.amount ? th.text : soft(th, 0.3);
    ctx.lineWidth = 6;
    roundRect(ctx, 0, -PRICE_H / 2, l.priceWidth, PRICE_H, 0, true);
    ctx.font = `${l.priceSize}px ${BOLD}`;
    ctx.fillStyle = l.amount ? th.text : soft(th, 0.5);
    ctx.textBaseline = 'middle';
    ctx.fillText(price, 36, 2);
    ctx.restore();
  }

  // Тонкая линейка перед текстом — пара к жирной сверху
  const dp = at(t, 1.5, 0.5);
  if (dp > 0) {
    ctx.fillStyle = soft(th, 0.2);
    ctx.fillRect(PAD, l.dividerY, MAXW * easeOut(dp), 2);
  }

  ctx.font = `${l.descSize}px ${REGULAR}`;
  ctx.fillStyle = th.body;
  l.description.forEach((line, i) =>
    rise(ctx, line, PAD, l.descriptionY + i * l.descLine, at(t, 1.75 + i * 0.07, 0.45), 30)
  );

  // Подвал прибит к низу кадра, а не к концу текста: у объявлений разная длина,
  // и «плавающий» логотип в ленте выглядел бы как разные шаблоны. Тёмной плашки
  // больше нет — полосу закрывает та же жирная линейка, что открывает её сверху.
  const fp = at(t, 2.3, 0.6);
  if (fp > 0) {
    const e = easeOut(fp);
    ctx.save();
    ctx.globalAlpha = e;
    ctx.fillStyle = th.text;
    ctx.fillRect(PAD, g.FOOTER_TOP + 40, MAXW * e, 4);

    const lp = at(t, 2.6, 0.6);
    if (lp > 0) {
      ctx.save();
      ctx.translate(PAD + 54, g.FOOTER_TOP + 144);
      ctx.scale(easeBack(lp), easeBack(lp));
      ctx.rotate((1 - easeOut(lp)) * -0.4);
      logo(ctx, -54, -54, 108, COLORS.red, COLORS.white);
      ctx.restore();
    }

    const textX = PAD + 108 + 32;
    ctx.font = `58px ${BOLD}`;
    ctx.fillStyle = th.text;
    ctx.fillText('Шабашка', textX, g.FOOTER_TOP + 96);
    ctx.fillStyle = th.dotCom;
    ctx.fillText('.com', textX + ctx.measureText('Шабашка').width, g.FOOTER_TOP + 96);
    ctx.font = `34px ${REGULAR}`;
    ctx.fillStyle = soft(th, 0.5);
    ctx.fillText('заказы и вакансии Кыргызстана', textX, g.FOOTER_TOP + 166);
    ctx.restore();
  }

  ctx.restore();
}

// Первый экран студенческого выпуска: «ВАКАНСИЯ ДЛЯ СТУДЕНТОВ» крупно, белым
// по синему, и только потом сама вакансия. В ленте ролик решают смотреть за
// секунду, и эта секунда должна сказать студенту «это тебе». С этого же экрана
// Instagram берёт обложку для сетки профиля (см. coverAt в createRenderer), так
// что и там студенческие посты видно сразу.
const INTRO_SECONDS = 1.8;
// К этой секунде первый экран нарисован целиком — его и берём на обложку.
const INTRO_COVER_AT = 1.2;

// Шапочка выпускника — рисуем кодом, как и логотип: эмодзи на канвасе Render
// без цветного шрифта превратился бы в пустой квадрат.
const CAP_BOARD = new Path2D('M50 8 L100 30 L50 52 L0 30 Z');
const CAP_BODY = new Path2D('M20 42 V64 C20 76 80 76 80 64 V42 L50 56 Z');

function cap(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = color;
  ctx.fill(CAP_BOARD);
  ctx.globalAlpha *= 0.85;
  ctx.fill(CAP_BODY);
  ctx.globalAlpha /= 0.85;
  // Кисточка
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(50, 30);
  ctx.lineTo(90, 40);
  ctx.lineTo(90, 70);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(90, 74, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Первая строка экрана — что за работа: одна вакансия, несколько, подработка
// или вперемешку.
function introLines(items) {
  const types = new Set(items.map((item) => item.listingType));
  const head =
    types.size > 1 ? 'РАБОТА' : types.has('order') ? 'ПОДРАБОТКА' : items.length > 1 ? 'ВАКАНСИИ' : 'ВАКАНСИЯ';
  return [head, 'ДЛЯ СТУДЕНТОВ'];
}

// Крупнейший кегль, при котором строка встаёт в поля полосы.
function fitSize(ctx, text, start, min) {
  let size = start;
  ctx.font = `${size}px ${BOLD}`;
  while (size > min && ctx.measureText(text).width > MAXW) {
    size -= 4;
    ctx.font = `${size}px ${BOLD}`;
  }
  return size;
}

function drawIntro(ctx, t, intro) {
  ctx.fillStyle = STUDENT_BLUE;
  ctx.fillRect(0, 0, DW, DH);
  // Светлее к центру: взгляд сам идёт туда, где надпись.
  const bg = ctx.createRadialGradient(DW / 2, DH / 2 - 120, 0, DW / 2, DH / 2 - 120, DH * 0.7);
  bg.addColorStop(0, '#3b82f6');
  bg.addColorStop(0.6, rgba(STUDENT_BLUE, 0.4));
  bg.addColorStop(1, rgba(STUDENT_BLUE, 0));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, DW, DH);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Всё важное — между 600 и 1300 по вертикали: сетка профиля вырезает из
  // ролика середину 4:5 и срезает по 285 точек сверху и снизу.
  const cp = at(t, 0, 0.5);
  if (cp > 0) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, cp * 2);
    const s = 0.6 + easeBack(cp) * 0.4;
    ctx.translate(PAD + 80, 640);
    ctx.scale(s, s);
    ctx.rotate((1 - easeOut(cp)) * -0.3);
    cap(ctx, -80, -80, 160, COLORS.white);
    ctx.restore();
  }

  const [top, bottom] = intro.lines;
  ctx.fillStyle = COLORS.white;
  const topSize = fitSize(ctx, top, 150, 90);
  rise(ctx, top, PAD, 900, at(t, 0.15, 0.5), 60);
  const bottomSize = fitSize(ctx, bottom, 150, 80);
  ctx.font = `${bottomSize}px ${BOLD}`;
  rise(ctx, bottom, PAD, 900 + Math.max(topSize, bottomSize) * 1.08, at(t, 0.3, 0.5), 60);

  // Жёлтая линейка — тот же журнальный приём, что открывает полосу объявления.
  const lp = at(t, 0.55, 0.5);
  if (lp > 0) {
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(PAD, 1110, MAXW * easeOut(lp), 10);
  }

  ctx.font = `46px ${SEMI}`;
  ctx.fillStyle = rgba(COLORS.white, 0.9);
  rise(ctx, `Шабашка.com · ${intro.day}`, PAD, 1200, at(t, 0.7, 0.5), 30);
}

// «☕ Утро на Шабашке» — первый кадр утреннего топа (аудит 10 декабря 2026).
// В Threads тот же выпуск — текстовый пост: все пять сумм видны сразу, и
// подборки там собирают втрое больше одиночных постов. Ролик же показывал одну
// карточку за раз, первую сумму — только ко второй секунде, а обложкой брал
// кремовую карточку, как у двадцати других роликов дня. Поэтому у утреннего
// ролика первым идёт кадр-список: весь топ «сумма — должность» с нулевого кадра,
// свой тёмный «кофейный» цвет, чтобы выпуск узнавался в сетке профиля, и он же
// обложка. Движение есть — пар над чашкой и подсветка, которая идёт по строкам, —
// но ничего не «выезжает»: досмотр решается в первую секунду.
const MORNING_SECONDS = 4.5;
// Обложка — пока подсветка ещё на первой строке (см. drawMorning).
const MORNING_COVER_AT = 0.6;
// Карточки после списка короче обычных: суммы зритель уже видел, карточка
// добавляет подробности. Все появления на карточке кончаются к 3,3 с.
const MORNING_CARD_SECONDS = 3.8;
const COFFEE = {
  bg: '#2a1b14',
  glow: '#c07a3e',
  cream: '#f6ead8',
  amber: '#f5b744',
};
// С 16 декабря 2026 таким же списком открываются вечер (оплата за день) и
// дневная подработка. Цвет у каждого свой, чтобы выпуски различались в сетке.
const LOOK_COLORS = {
  morning: COFFEE,
  evening: { bg: '#141a36', glow: '#5b6fd6', cream: '#eef0ff', amber: '#ffcf5c' },
  orders: { bg: '#10302a', glow: '#2fa37c', cream: '#eafaf3', amber: '#ffcf5c' },
};
// Чашка рисуется кодом, как логотип и шапочка студентов: эмодзи на канвасе
// Render без цветного шрифта стал бы пустым квадратом.
function coffeeCup(ctx, x, y, size, t) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = COFFEE.amber;
  roundRect(ctx, 12, 44, 58, 42, 12);
  roundRect(ctx, 4, 90, 78, 8, 4);
  ctx.strokeStyle = COFFEE.amber;
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(72, 62, 12, -Math.PI / 2, Math.PI / 2);
  ctx.stroke();
  // Пар — три волнистые струйки, тихо плывут вверх.
  ctx.strokeStyle = rgba(COFFEE.cream, 0.75);
  ctx.lineWidth = 5;
  for (let i = 0; i < 3; i += 1) {
    const x0 = 24 + i * 16;
    const shift = Math.sin(t * 2.4 + i * 1.7) * 4;
    ctx.beginPath();
    ctx.moveTo(x0 + shift, 36);
    ctx.bezierCurveTo(x0 + 8 + shift, 26, x0 - 8 - shift, 18, x0 - shift, 6);
    ctx.stroke();
  }
  ctx.restore();
}

// Вечер — месяц со звёздами, они тихо мерцают.
function moon(ctx, x, y, size, t, colors) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = colors.amber;
  ctx.beginPath();
  ctx.arc(46, 54, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = colors.bg;
  ctx.beginPath();
  ctx.arc(62, 42, 33, 0, Math.PI * 2);
  ctx.fill();
  [[70, 30, 5], [88, 56, 4], [60, 60, 3]].forEach(([sx, sy, r], i) => {
    ctx.fillStyle = rgba(colors.cream, 0.65 + Math.sin(t * 2.4 + i * 2) * 0.3);
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

// Подработка — ящик с инструментом, ручка чуть покачивается.
function toolbox(ctx, x, y, size, t, colors) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.strokeStyle = colors.amber;
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(46, 38 + Math.sin(t * 2.4) * 2, 18, Math.PI, 0);
  ctx.stroke();
  ctx.fillStyle = colors.amber;
  roundRect(ctx, 4, 40, 84, 52, 10);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(4, 60, 84, 6);
  roundRect(ctx, 38, 54, 16, 18, 4);
  ctx.restore();
}

const LOOK_ICONS = { morning: coffeeCup, evening: moon, orders: toolbox };

// «Требуется Медсестра в стоматологию» → «Медсестра в стоматологию»: в списке
// «сумма — должность» слово «требуется» в каждой строке — шум, и из-за него
// длинная должность обрезается многоточием раньше времени.
const WANTED = /^(?:срочно[!,.\s]*)?(?:требу(?:е|ю)тся|нужн(?:ы|а|о)|нужен|ищем|ищу)[\s:!,.-]+/iu;
function listTitle(title) {
  const full = String(title || '').trim();
  const rest = full.replace(WANTED, '').trim();
  if (!rest) return full;
  return rest[0].toUpperCase() + rest.slice(1);
}

// Строка не влезла даже самым мелким кеглем — режем по слову и ставим
// многоточие: обрубок посреди слова на кадре выглядит сбоем вёрстки.
function ellipsize(ctx, text, maxWidth) {
  const full = String(text || '').trim();
  if (ctx.measureText(full).width <= maxWidth) return full;
  let s = full;
  while (s && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1).trimEnd();
  return `${s}…`;
}

// Высота блока со списком. В ролике блок стоит с 300-й точки: выше — имя
// аккаунта, ниже 1520-й — подпись и кнопки ленты, а сетка профиля вырезает
// середину и срезает края. В картинке 4:5 своих кнопок нет — блок по центру.
const MORNING_BLOCK = 1220;
const morningTop = (h) => (h === DH ? 300 : Math.round((h - MORNING_BLOCK) / 2));

// Разметка списка: кегли и строки считаем один раз на ролик — от времени они
// не зависят.
function morningLayout(ctx, m, h, top = morningTop(h)) {
  const NUM_W = 70;

  let headSize = 96;
  let head = [];
  for (const size of [96, 88, 80, 72, 64]) {
    headSize = size;
    ctx.font = `${size}px ${BOLD}`;
    head = wrapAll(ctx, m.head, MAXW);
    if (head.length <= 2) break;
  }
  head = clamp(ctx, head, MAXW, 2);
  const headTop = top + 150;
  const headLeading = Math.round(headSize * 1.06);
  const ruleY = headTop + headLeading * head.length + 28;

  const n = m.rows.length;
  const rowsTop = ruleY + 40;
  const rowsBottom = top + MORNING_BLOCK - (m.note ? 110 : 30);
  const rowH = Math.min(176, Math.floor((rowsBottom - rowsTop) / Math.max(n, 1)));
  const rows = m.rows.map((row, i) => {
    let paySize = 64;
    ctx.font = `${paySize}px ${BOLD}`;
    while (paySize > 44 && ctx.measureText(row.pay || '').width > MAXW - NUM_W) {
      paySize -= 4;
      ctx.font = `${paySize}px ${BOLD}`;
    }
    const pay = ellipsize(ctx, row.pay || '', MAXW - NUM_W);
    ctx.font = `42px ${REGULAR}`;
    const title = ellipsize(ctx, listTitle(row.title), MAXW - NUM_W);
    return { y: rowsTop + i * rowH, pay, paySize, title };
  });

  return { top, head, headSize, headTop, headLeading, ruleY, rows, rowH, NUM_W, noteY: top + MORNING_BLOCK - 34 };
}

function drawMorning(ctx, t, m, h, L) {
  const look = LOOK_COLORS[m.look] ? m.look : 'morning';
  const colors = LOOK_COLORS[look];
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, DW, h);
  // Тёплый свет из-за списка — от него кадр не выглядит плоской заливкой.
  glow(ctx, DW * 0.82 + Math.cos(t * 0.5) * 40, L.top + 320, 700, colors.glow, 0.16);
  glow(ctx, 120 + Math.sin(t * 0.4) * 40, h * 0.86, 560, colors.glow, 0.1);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // «УТРО НА ШАБАШКЕ» с чашкой и дата под ней — как в шапке поста в Threads.
  LOOK_ICONS[look](ctx, PAD - 6, L.top, 104, t, colors);
  ctx.font = `46px ${SEMI}`;
  ctx.fillStyle = colors.amber;
  tracked(ctx, lookOf(look).title.toUpperCase(), PAD + 120, L.top + 52, 4);
  ctx.font = `40px ${SEMI}`;
  ctx.fillStyle = rgba(colors.cream, 0.8);
  ctx.fillText(m.day, PAD + 120, L.top + 104);

  ctx.font = `${L.headSize}px ${BOLD}`;
  ctx.fillStyle = colors.cream;
  L.head.forEach((line, i) => ctx.fillText(line, PAD, L.headTop + L.headSize + i * L.headLeading));

  ctx.fillStyle = colors.amber;
  ctx.fillRect(PAD, L.ruleY, MAXW, 8);

  // Подсветка идёт по строкам сверху вниз — взгляд идёт за ней. На картинке
  // (progress нет) она стоит на первой строке.
  const step = MORNING_SECONDS / Math.max(L.rows.length, 1);
  const active = Math.min(L.rows.length - 1, Math.floor(t / step));
  const ap = at(t - active * step, 0, 0.35);
  ctx.fillStyle = rgba(colors.amber, 0.12 * easeOut(ap) + 0.04);
  // Рамка — от верха суммы до низа должности с полями по 14 точек.
  const hl = L.rows[active];
  roundRect(ctx, PAD - 28, hl.y + 4, MAXW + 56, hl.paySize + 56 + 24 - 4, 22);

  L.rows.forEach((row, i) => {
    const baseline = row.y + row.paySize;
    ctx.font = `40px ${SEMI}`;
    ctx.fillStyle = rgba(colors.cream, 0.5);
    ctx.fillText(String(i + 1), PAD, baseline);
    ctx.font = `${row.paySize}px ${BOLD}`;
    ctx.fillStyle = colors.amber;
    ctx.fillText(row.pay, PAD + L.NUM_W, baseline);
    ctx.font = `42px ${REGULAR}`;
    ctx.fillStyle = colors.cream;
    ctx.fillText(row.title, PAD + L.NUM_W, baseline + 56);
  });

  if (m.note) {
    ctx.fillStyle = rgba(colors.cream, 0.25);
    ctx.fillRect(PAD, L.noteY - 66, MAXW, 2);
    ctx.font = `42px ${SEMI}`;
    ctx.fillStyle = rgba(colors.cream, 0.9);
    ctx.fillText(m.note, PAD, L.noteY);
  }
}

// Концовка одинаковая для всех роликов: её задача не рассказать про заказ,
// а оставить в голове адрес сайта. t здесь — время от начала перехода.
function drawOutro(ctx, t, cta) {
  // Красный с подсветкой за логотипом вместо ровной заливки: центр кадра
  // становится светлее краёв, и взгляд сам идёт туда, где название сайта.
  ctx.fillStyle = '#d9312c';
  ctx.fillRect(0, 0, DW, DH);
  const bg = ctx.createRadialGradient(DW / 2, DH / 2 - 260, 0, DW / 2, DH / 2 - 260, DH * 0.72);
  bg.addColorStop(0, '#ff6a5c');
  bg.addColorStop(0.55, rgba(COLORS.red, 0.55));
  bg.addColorStop(1, rgba(COLORS.red, 0));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, DW, DH);

  // Светлые точки всплывают снизу вверх и по кругу уходят обратно. Считаются
  // формулой, а не хранятся массивом: восемнадцать чисел на кадр дешевле, чем
  // состояние, которое надо тащить между кадрами.
  for (let i = 0; i < 18; i += 1) {
    const seed = i * 137.5;
    const x = (Math.sin(seed) * 0.5 + 0.5) * DW;
    const y = (DH * 1.05 - ((t * 90 + i * 210) % (DH * 1.2))) + Math.sin(t + i) * 20;
    const r = 5 + (i % 4) * 5;
    ctx.fillStyle = rgba(COLORS.white, 0.06 + (i % 3) * 0.05);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Концовка набрана по тем же правилам, что и полоса с объявлением: левый край,
  // жирные линейки, капс в разрядку. Центрированная композиция досталась от
  // прежнего макета и после пересборки читалась как кадр из другого ролика.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const float = Math.sin(t * 1.8) * 10;

  const lp = at(t, 0.2, 0.7);
  if (lp > 0) {
    ctx.save();
    ctx.translate(PAD + 90, 620 + float);
    ctx.scale(easeBack(lp), easeBack(lp));
    ctx.rotate((1 - easeOut(lp)) * 0.5);
    ctx.globalAlpha = Math.min(1, lp * 2);
    logo(ctx, -90, -90, 180, COLORS.white, COLORS.red);
    ctx.restore();
  }

  // Линейка над названием — та же, что открывает полосу с объявлением
  const up = at(t, 0.45, 0.6);
  if (up > 0) {
    ctx.fillStyle = COLORS.white;
    ctx.fillRect(PAD, 830, MAXW * easeOut(up), 8);
  }

  ctx.fillStyle = COLORS.white;
  // 124-м «Шабашка.com» встаёт ровно в поля полосы; на 132-м хвост «.com»
  // подходил к правому краю ближе, чем отступ слева, и строка выглядела съехавшей.
  ctx.font = `124px ${BOLD}`;
  rise(ctx, 'Шабашка', PAD, 950 + float * 0.4, at(t, 0.5, 0.6));
  const nameWidth = ctx.measureText('Шабашка').width;
  ctx.fillStyle = rgba(COLORS.white, 0.6);
  rise(ctx, '.com', PAD + nameWidth, 950 + float * 0.4, at(t, 0.6, 0.6));

  ctx.font = `70px ${REGULAR}`;
  ctx.fillStyle = rgba(COLORS.white, 0.9);
  rise(ctx, 'найди работу', PAD, 1070, at(t, 0.7, 0.6));

  // Строка снизу тихо пульсирует — единственный призыв к действию в ролике,
  // и он должен доживать до конца кадра, а не потеряться в красном поле.
  const cp = at(t, 1.1, 0.6);
  if (cp > 0) {
    ctx.fillStyle = rgba(COLORS.white, 0.35);
    ctx.fillRect(PAD, 1180, MAXW * easeOut(cp), 2);
    ctx.globalAlpha = easeOut(cp) * (0.78 + Math.sin(t * 3) * 0.18);
    ctx.fillStyle = COLORS.white;
    // Капс с разрядкой держит строку только пока она короткая. У дайджеста это
    // «и ещё 37 вакансий на сайте», а у обычного выпуска — «заказы и вакансии по
    // всему Кыргызстану», и она в капсе за поля не влезает: тогда набираем её
    // обычным строчным, без разрядки.
    ctx.font = `44px ${SEMI}`;
    if (trackedWidth(ctx, cta.toUpperCase(), 4) <= MAXW) {
      tracked(ctx, cta.toUpperCase(), PAD, 1250, 4);
    } else {
      ctx.font = `44px ${REGULAR}`;
      ctx.fillText(cta, PAD, 1250);
    }
    ctx.globalAlpha = 1;
  }
}

// Круг из центра, которым одна сцена съедает другую. Всё, что нарисует draw,
// видно только внутри круга — то, что было на холсте, остаётся по краям.
function wipeIn(ctx, p, draw) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(DW / 2, DH / 2, easeInOut(p) * Math.hypot(DW, DH) * 0.53, 0, Math.PI * 2);
  ctx.clip();
  draw();
  ctx.restore();
}

// Отдаёт кадры ролика. items — [{ parsed, listingType }, ...]: объявления идут
// одно за другим, каждое своей карточкой, и общая концовка в конце. Холст один
// на всю сборку и перерисовывается на месте: полтысячи отдельных канвасов по
// 3,7 МБ бесплатный Render не переживёт.
// opts — как назвать выпуск: { collection, day, cta }. Пустые поля берутся по
// умолчанию («Заказы дня», сегодняшнее число), и обычному ролику передавать
// ничего не нужно. Дайджест с сайта («Топ-5 вакансий · за 2 дня») подменяет все три.
function createRenderer(items, opts = {}) {
  ensureFonts();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  // Заголовок выпуска берём по первому объявлению: пачка собирается из одного
  // типа (см. очереди в social/index.js), так что он общий на весь ролик.
  // Студенческий выпуск — синий и с первым экраном «для студентов»
  // (см. drawIntro). opts.students — подсказка снаружи; по умолчанию решаем по
  // самим объявлениям.
  const students = opts.students !== undefined ? Boolean(opts.students) : isStudentBatch(items);
  const theme = students ? STUDENT_THEME : null;
  const collection =
    opts.collection || collectionTitle(items[0] && items[0].listingType, items.length, { students });
  const day = opts.day || dayLabel();
  const cta = opts.cta || DEFAULT_CTA;
  const cards = items.map(({ parsed, listingType }, i) => ({
    ...layout(ctx, parsed, listingType, i, items.length, REEL),
    collection,
    day,
    theme,
  }));

  // Первый экран до карточек: у утреннего топа — кадр-список (см.
  // drawMorning), у студенческого выпуска — «для студентов» (см. drawIntro).
  const morning = opts.morning && opts.morning.rows && opts.morning.rows.length ? opts.morning : null;
  let opener = null;
  if (morning) {
    const L = morningLayout(ctx, morning, DH);
    opener = { seconds: MORNING_SECONDS, cover: MORNING_COVER_AT, draw: (t) => drawMorning(ctx, t, morning, DH, L) };
  } else if (students) {
    const intro = { lines: introLines(items), day };
    opener = { seconds: INTRO_SECONDS, cover: INTRO_COVER_AT, draw: (t) => drawIntro(ctx, t, intro) };
  }
  const introSeconds = opener ? opener.seconds : 0;
  const cardSeconds = morning ? MORNING_CARD_SECONDS : CARD_SECONDS;
  const outroAt = cards.length * cardSeconds;
  const seconds = introSeconds + outroAt + OUTRO_SECONDS;
  // Обложка для сетки профиля: первый экран, если он есть, у обычного выпуска —
  // нарисованная до конца первая карточка.
  const coverAt = opener ? opener.cover : COVER_AT;

  return {
    seconds,
    frames: Math.round(seconds * FPS),
    coverMs: Math.round(coverAt * 1000),
    frame(t) {
      ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
      const progress = Math.min(1, t / seconds);
      // Время от начала карточек: первый экран идёт до них.
      const tt = t - introSeconds;

      if (tt < 0) {
        opener.draw(t);
      } else if (tt >= outroAt) {
        // Под кругом остаётся застывший последний кадр карточки, а не пустота.
        drawListing(ctx, cards[cards.length - 1], cardSeconds, progress);
        wipeIn(ctx, at(tt, outroAt, WIPE_SECONDS), () => drawOutro(ctx, tt - outroAt, cta));
      } else {
        const idx = Math.floor(tt / cardSeconds);
        const local = tt - idx * cardSeconds;
        if (idx > 0 && local < WIPE_SECONDS) {
          // Переход между объявлениями: предыдущее ещё на экране, новое
          // проступает изнутри и там же начинает свои появления с нуля.
          drawListing(ctx, cards[idx - 1], cardSeconds, progress);
          wipeIn(ctx, local / WIPE_SECONDS, () => drawListing(ctx, cards[idx], local, progress));
        } else if (idx === 0 && opener && local < WIPE_SECONDS) {
          // Первый экран уступает первой вакансии тем же кругом.
          opener.draw(opener.seconds);
          wipeIn(ctx, local / WIPE_SECONDS, () => drawListing(ctx, cards[0], local, progress));
        } else {
          drawListing(ctx, cards[idx], local, progress);
        }
      }

      // data() отдаёт вид на пиксели самого холста, а поток пишет буфер не
      // сразу — без копии следующий кадр затёр бы ещё не ушедший в ffmpeg.
      return Buffer.from(canvas.data());
    },
  };
}

// Пост-картинка: то же объявление, тот же макет, но одним кадром. Нужна, когда
// ролик до Instagram не доехал (см. withImageFallback в social/index.js): объявление
// лучше показать картинкой, чем не показать вовсе. Картинке не нужны ни ffmpeg,
// ни обработка на стороне Meta — то есть ровно то, на чём ролик и спотыкается.
//
// 4:5, а не 9:16: в ленту Instagram принимает картинки от 4:5 до 1.91:1, и кадр
// ролика пришлось бы либо обрезать по центру (срезав и колонтитул, и подвал),
// либо вписывать с полями. Вместо этого кадр набирается заново под свою высоту —
// вёрстка от неё и так не зависит, а описание подберёт себе кегль под остаток
// полосы, как и в ролике.
const STILL_W = 1080;
const STILL_H = 1350;
const STILL = geometry(STILL_H, 40, 220, false);

// Момент ролика, на котором всё уже нарисовано: последняя анимация подвала
// заканчивается к 3,2 с. Он же COVER_AT — кадр, который Instagram берёт на
// обложку ролика, так что в ленте пост и ролик выглядят одинаково.
function renderStill({ parsed, listingType }, opts = {}) {
  ensureFonts();
  const canvas = createCanvas(STILL_W, STILL_H);
  const ctx = canvas.getContext('2d');
  // Студенческое — в той же синей теме, что и ролик: в сетке профиля пост
  // картинкой не должен выглядеть иначе, чем ролик того же выпуска.
  const students = isStudentBatch([{ parsed, listingType }]);
  const card = {
    ...layout(ctx, parsed, listingType, 0, 1, STILL),
    collection: students ? collectionTitle(listingType, 1, { students }) : opts.collection || collectionTitle(listingType, 1),
    day: opts.day || dayLabel(),
    theme: students ? STUDENT_THEME : null,
  };
  // progress = 0: полоска «сколько осталось» на картинке не рисуется.
  drawListing(ctx, card, COVER_AT, 0);
  // JPEG, а не PNG: Instagram принимает в ленту только его.
  return canvas.encode('jpeg', 92);
}

// Кадр-список «Утро на Шабашке» картинкой 4:5 — первый слайд запасной карусели
// утреннего топа (см. withImageFallback в social/index.js): в сетке профиля
// выпуск узнаётся одинаково, вышел он роликом или каруселью.
function renderMorningStill(morning) {
  ensureFonts();
  const canvas = createCanvas(STILL_W, STILL_H);
  const ctx = canvas.getContext('2d');
  drawMorning(ctx, MORNING_COVER_AT, morning, STILL_H, morningLayout(ctx, morning, STILL_H));
  return canvas.encode('jpeg', 92);
}

// ---------- истории (см. telegram/stories.js) ----------
//
// Картинка 1080×1920. Подписи у истории Instagram нет, ссылок API не даёт — поэтому
// куда идти, написано на самой картинке. Верхние 250 точек Instagram закрывает именем
// аккаунта, нижние 340 — полем ответа: своё рисуем между ними.
const STORY_TOP = 250;
const STORY_FOOT_Y = 1484;
const STORY_FOOT_H = 96;
const THUMB_W = 90;

function storyFoot(ctx, text, plate, ink) {
  ctx.fillStyle = plate;
  roundRect(ctx, PAD, STORY_FOOT_Y, MAXW, STORY_FOOT_H, STORY_FOOT_H / 2);
  ctx.fillStyle = ink;
  ctx.font = `44px ${SEMI}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, DW / 2, STORY_FOOT_Y + STORY_FOOT_H / 2 + 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

// image — сама история, thumbnail — размытое превью, пока WhatsApp её грузит:
// сам он превью не рисует, а sharp и jimp, которыми это умеет Baileys, мы не ставим.
async function renderStoryWith(draw) {
  ensureFonts();
  const canvas = createCanvas(DW, DH);
  draw(canvas.getContext('2d'));
  const small = createCanvas(THUMB_W, Math.round((THUMB_W * DH) / DW));
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  const [image, thumbnail] = await Promise.all([canvas.encode('jpeg', 92), small.encode('jpeg', 60)]);
  return { image, thumbnail, width: DW, height: DH };
}

// Список «сумма — должность»: тот же кадр, что открывает ролик выпуска.
function renderStory(morning) {
  return renderStoryWith((ctx) => {
    const colors = LOOK_COLORS[morning.look] || LOOK_COLORS.morning;
    drawMorning(ctx, MORNING_COVER_AT, morning, DH, morningLayout(ctx, morning, DH, STORY_TOP));
    storyFoot(ctx, 'Телефоны — на сайте шабашка.com', colors.amber, colors.bg);
  });
}

// Знаки WhatsApp и Telegram — те же контуры, что на сайте (SocialLinks.jsx).
const WHATSAPP_MARK = new Path2D(
  'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z'
);
const TELEGRAM_MARK = new Path2D(
  'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z'
);
const CHANNEL_HEADS = [
  'Новая работа каждый день — в вашем телефоне',
  'Хватит искать по чатам — работа придёт сама',
  'Новые вакансии придут вам сами',
];

// «Мы есть в WhatsApp и Telegram» (владелец, 17.12.2026: «чтобы люди знали»). turn —
// который раз выходит: заголовок меняется, одинаковую историю каждый день листают не
// глядя. group — есть ли группа для общения в WhatsApp (см. whatsapp/group.js).
function renderChannelsStory({ group = false, turn = 0 } = {}) {
  const places = [
    {
      name: 'WhatsApp',
      color: '#0f7a4a',
      mark: WHATSAPP_MARK,
      lines: [
        ['Канал', 'подборки пять раз в день'],
        ...(group ? [['Группа', 'спросить и посоветоваться']] : []),
      ],
    },
    {
      name: 'Telegram',
      color: '#1b6fa8',
      mark: TELEGRAM_MARK,
      lines: [
        ['Группа', 'вакансии сразу, как выходят'],
        ['Бот', 'только по вашей профессии'],
      ],
    },
  ];
  return renderStoryWith((ctx) => {
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, DW, DH);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    logo(ctx, PAD, STORY_TOP, 88, COLORS.red, COLORS.white);
    ctx.font = `48px ${BOLD}`;
    ctx.fillStyle = COLORS.text;
    ctx.fillText('Шабашка', PAD + 112, STORY_TOP + 60);

    ctx.font = `88px ${BOLD}`;
    const head = clamp(ctx, wrapAll(ctx, CHANNEL_HEADS[turn % CHANNEL_HEADS.length], MAXW), MAXW, 3);
    const headY = STORY_TOP + 200;
    head.forEach((line, i) => ctx.fillText(line, PAD, headY + i * 96));

    // Плашки делят место между заголовком и нижней строкой поровну.
    const top = headY + head.length * 96 + 4;
    const gap = 28;
    const height = Math.floor((STORY_FOOT_Y - 36 - top - gap) / 2);
    places.forEach((place, i) => {
      const y = top + i * (height + gap);
      ctx.fillStyle = place.color;
      roundRect(ctx, PAD, y, MAXW, height, 40);
      const block = 84 + place.lines.length * 92;
      const from = y + Math.round((height - block) / 2);
      ctx.save();
      ctx.translate(PAD + 44, from);
      ctx.scale(3, 3);
      ctx.fillStyle = COLORS.white;
      ctx.fill(place.mark);
      ctx.restore();
      ctx.fillStyle = COLORS.white;
      ctx.font = `60px ${BOLD}`;
      ctx.fillText(place.name, PAD + 142, from + 56);
      place.lines.forEach(([what, why], k) => {
        const baseline = from + 84 + 68 + k * 92;
        ctx.font = `46px ${BOLD}`;
        ctx.fillStyle = COLORS.white;
        ctx.fillText(what, PAD + 44, baseline);
        ctx.font = `42px ${REGULAR}`;
        ctx.fillStyle = rgba(COLORS.white, 0.92);
        ctx.fillText(why, PAD + 244, baseline);
      });
    });

    storyFoot(ctx, 'Все ссылки — на сайте шабашка.com', COLORS.red, COLORS.white);
  });
}

function stillName() {
  return `${crypto.randomBytes(12).toString('hex')}.jpg`;
}

module.exports = {
  createRenderer, renderStill, renderMorningStill, renderStory, renderChannelsStory, stillName, listTitle, MORNING_COVER_AT,
  totalSeconds, collectionTitle, isStudentBatch, dayLabel, W, H, FPS, COVER_AT, INTRO_SECONDS, MORNING_SECONDS,
};
