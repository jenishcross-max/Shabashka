const { spawn } = require('child_process');
const { once } = require('events');
const { promises: fs } = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const card = require('./card');
const music = require('./music');
const sound = require('./sound');
const { payText } = require('../salaryUnit');
const students = require('../students');
const { headOf, lookOf } = require('../morning');

// Бинарник ffmpeg приходит npm-пакетом под текущую платформу — на Render его
// нет в системе, а ставить через apt в бесплатном плане некуда.
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

// Кадры отдаём ffmpeg сырыми пикселями в stdin, а не пишем PNG на диск: 270
// картинок по 3,7 МБ — это лишние полтора гигабайта записи и столько же чтения
// ради данных, которые живут доли секунды.
function render(args, renderer) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ['pipe', 'ignore', 'pipe'] });

    let tail = '';
    proc.stderr.on('data', (chunk) => {
      tail = (tail + chunk).slice(-4000);
    });

    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg: ${tail.split('\n').filter(Boolean).slice(-3).join(' ').trim()}`));
    });

    // Если ffmpeg упал, недописанный кадр прилетит сюда как EPIPE. Настоящую
    // причину скажет stderr и код возврата, так что здесь просто молчим.
    proc.stdin.on('error', () => {});

    (async () => {
      for (let i = 0; i < renderer.frames; i++) {
        if (proc.exitCode !== null) return;
        // Ждём drain на каждом кадре: без этого Node сложит весь ролик в свою
        // очередь записи, и памяти уйдёт больше, чем весь лимит контейнера.
        if (!proc.stdin.write(renderer.frame(i / card.FPS))) await once(proc.stdin, 'drain');
      }
      proc.stdin.end();
    })().catch(() => {});
  });
}

// Сборки идут строго по одной. Админ публикует объявления пачкой, и два
// одновременных кодирования вместе с канвасами снова упёрлись бы в 512 МБ —
// а ждать тут нечего, ролик собирается за секунды.
let chain = Promise.resolve();

// items — [{ parsed, listingType }, ...]: в одном ролике едет несколько
// объявлений подряд (см. CARD_SECONDS в card.js). opts — название выпуска,
// см. createRenderer в card.js.
function build(items, opts) {
  const next = chain.then(() => encode(items, opts));
  chain = next.catch(() => {}); // провал одной сборки не должен рвать очередь
  return next;
}

// Музыка (вход 2) и звуки (вход 1) одной дорожкой. Треки выровнены по громкости заранее, поэтому
// множители общие. Перед концовкой музыка на полудар затихает — вжух и «Номер — на сайте» слышно.
//
// amix делит громкость поровну между входами, отсюда volume=2 после него: normalize=0 появился в
// ffmpeg позже, чем собран наш (@ffmpeg-installer, 2018 год).
function soundMix({ seconds, quiet: [from, to] }, withMusic) {
  const end = `afade=t=out:st=${(seconds - 0.35).toFixed(2)}:d=0.35`;
  if (!withMusic) return `[1:a]${end}[a]`;
  return [
    `[2:a]volume='if(between(t,${from},${to}),0.15,1.12)':eval=frame[music]`,
    '[1:a]volume=0.75[effects]',
    `[music][effects]amix=inputs=2:duration=shortest,volume=2,${end},alimiter=limit=0.89:level=0[a]`,
  ].join(';');
}

// Возвращает { buffer, credit } — mp4 и строку об авторе трека для подписи к
// посту. Файл кладём во временную папку и убираем за собой: на Render диск
// эфемерный, но за время жизни процесса мусор бы копился.
async function encode(items, opts) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shabashka-reel-'));
  try {
    const out = path.join(dir, 'reel.mp4');
    const renderer = await card.createRenderer(items, opts);
    const track = music.pick();
    const effects = path.join(dir, 'effects.wav');
    await fs.writeFile(effects, sound.effects(renderer.cues, renderer.seconds));

    const args = [
      '-y',
      '-f', 'rawvideo', '-pix_fmt', 'rgba',
      '-s', `${card.W}x${card.H}`, '-r', String(card.FPS),
      '-i', 'pipe:0',
      '-i', effects,
    ];
    // Трек может быть короче ролика — зацикливаем и обрезаем по видео.
    if (track) args.push('-stream_loop', '-1', '-i', track.file);

    args.push(
      '-filter_complex', soundMix(renderer, Boolean(track)),
      '-map', '0:v', '-map', '[a]',
      // Один поток вместо потока на ядро. libx264 держит свой набор буферов кадров
      // на каждый поток, а на 512 МБ бесплатного Render многопоточное кодирование
      // упирается в лимит памяти, и процесс убивают (137).
      '-threads', '1',
      '-c:v', 'libx264', '-preset', 'veryfast',
      '-pix_fmt', 'yuv420p', '-r', String(card.FPS), '-g', String(card.FPS * 2),
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100', '-shortest',
      '-movflags', '+faststart',
      out
    );

    await render(args, renderer);
    return { buffer: await fs.readFile(out), credit: track ? track.credit : null, coverMs: renderer.coverMs };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Хэштеги по типу: под объявлением о продаже дома «#подработкабишкек» приводит
// не тех людей, а лента у нас общая — теги её и разделяют.
//
// Набор не фиксированный, а собирается каждый раз заново. Раньше под всеми
// постами одного типа стоял слово в слово один и тот же хвост, и вместе с
// одинаковым макетом это делало ленту машинной: у площадки есть, за что
// зацепиться, чтобы счесть аккаунт рассылкой. Два тега постоянные — по ним нас
// находят и по ним же лента остаётся узнаваемой, — остальные берутся из набора.
const CORE_TAGS = {
  order: ['#шабашка', '#подработкабишкек'],
  vacancy: ['#шабашка', '#вакансиибишкек'],
  board: ['#шабашка', '#объявлениябишкек'],
};

// Студенческому выпуску — свои теги: по ним студенты и ищут подработку.
const STUDENT_TAGS = ['#работадлястудентов', '#подработкадлястудентов', '#студентыбишкек'];

const TAG_POOL = {
  order: ['#работабишкек', '#жумуш', '#заказы', '#кыргызстан', '#бишкек', '#подработка', '#мастербишкек'],
  vacancy: ['#работабишкек', '#жумуш', '#кыргызстан', '#бишкек', '#вакансии', '#работавбишкеке', '#жумушбар'],
  board: ['#бишкек', '#кыргызстан', '#доскаобъявлений', '#жарнама', '#объявления', '#бишкекобъявления'],
};

// Сколько тегов добираем из набора сверх постоянных. Три-четыре: больше десятка
// тегов под постом сами по себе выглядят спамом, а Instagram давно не раздаёт
// показы за их количество.
const EXTRA_TAGS = 3;

// Случайные n штук из списка, не повторяясь. Перемешиваем копию: сам список
// общий на весь процесс, и портить его порядок нельзя.
function some(list, n) {
  const rest = [...list];
  const out = [];
  while (out.length < n && rest.length) {
    out.push(rest.splice(Math.floor(Math.random() * rest.length), 1)[0]);
  }
  return out;
}

const oneOf = (list) => list[Math.floor(Math.random() * list.length)];

// Концовка подписи. Тоже вразнобой и по той же причине, что и теги: строка,
// повторённая слово в слово под сотней постов, — признак рассылки, а не
// объявления. Смысл у всех вариантов один: ссылка кликабельной в подписи
// Instagram не бывает, поэтому зовём в шапку профиля.
const CTA_LINES = [
  'Откликнуться — на Шабашка.com, ссылка в шапке профиля.',
  'Все объявления целиком — на Шабашка.com, ссылка в шапке профиля.',
  'Номера и условия — на Шабашка.com, в «Вакансиях дня»: ссылка в шапке профиля.',
  'Больше заказов и вакансий — на Шабашка.com, ссылка в шапке профиля.',
  'Свежие объявления каждый день — Шабашка.com, ссылка в шапке профиля.',
];

// Студенческое объявление называется так сразу, первой строкой (см. students.js).
const label = (listingType, parsed) => students.label(listingType, parsed);

// Строка «категория · город». У доски категории нет: она про работу, а там
// продают дом или сдают квартиру.
function metaLine(parsed, listingType) {
  return [listingType === 'board' ? '' : parsed.category, parsed.city].filter(Boolean).join(' · ');
}

// Сколько знаков описания оставляем каждому объявлению. У Instagram на всю
// подпись 2200 знаков: без потолка одно многословное объявление съело бы место
// у остальных. Потолок зависит от того, сколько их в ролике — в дайджесте их
// пять, и по 320 знаков на каждое подпись бы уже не влезла.
function descriptionLimit(count) {
  return count <= 3 ? 320 : Math.floor(900 / count);
}

function clampText(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

// Хэштеги — объединение по всем типам в ролике. Пачка собирается из одного
// типа, но повтор по типу первого объявления сломался бы молча, если когда-то
// в ролик поедет смесь.
// Добор из набора — раз на тип, а не на объявление: у подборки из пяти вакансий
// иначе набиралось по девять тегов. lead — тег выпуска, он идёт первым.
function hashtagsFor(items, lead = '') {
  const tags = new Set(lead ? [lead] : []);
  for (const type of new Set(items.map(({ listingType }) => (CORE_TAGS[listingType] ? listingType : 'order')))) {
    for (const tag of CORE_TAGS[type]) tags.add(tag);
    for (const tag of some(TAG_POOL[type], EXTRA_TAGS)) tags.add(tag);
  }
  // Студенческие — два на пост, а не на каждое объявление: хвост тегов и так
  // упирается в десяток.
  if (items.some(({ listingType, parsed }) => parsed && parsed.for_students && listingType !== 'board')) {
    for (const tag of some(STUDENT_TAGS, 2)) tags.add(tag);
  }
  return [...tags].join(' ');
}

// Блок одного объявления в подписи. Адрес даём прямо здесь: ссылку Instagram
// кликабельной не делает ни в подписи, ни в комментариях, её набирают руками —
// а без адреса из ленты не найти именно это объявление среди трёх.
function captionBlock({ parsed, listingType, siteLink }, index, total) {
  const number = total > 1 ? `${index + 1}. ` : '';
  const lines = [`${number}${label(listingType, parsed)}: ${parsed.title || ''}`.trim()];

  const meta = metaLine(parsed, listingType);
  if (meta) lines.push(meta);
  const pay = payText(listingType, parsed.budget);
  if (pay) lines.push(`💰 ${pay}`);
  // Номер — только у платной рекламы, у остальных он на сайте (см. forPost в phone.js).
  if (parsed.phone) lines.push(`📞 ${parsed.phone}`);
  if (parsed.description) lines.push(clampText(parsed.description, descriptionLimit(total)));
  if (siteLink) lines.push(parsed.hasPhone ? `📞 Номер — на сайте: ${siteLink}` : siteLink);

  return lines.join('\n');
}

// Настройка, которую можно выключить. «Выключено» пишется словом — off (или
// пустым значением): Render не всегда даёт сохранить переменную без значения.
function optional(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = String(raw).trim();
  return /^(off|none|no|нет|-)$/i.test(value) ? '' : value;
}

// Пометка платного объявления первой строкой поста — «📣 Реклама». По
// умолчанию её нет: так решил владелец (сентябрь 2026), реклама выходит тем же
// видом, что и обычные объявления. Включается переменной AD_LABEL со словом
// пометки — например, AD_LABEL=Реклама. Стоит помнить, что правила Meta
// требуют отмечать оплаченное продвижение, а закон о рекламе — делать рекламу
// узнаваемой.
const AD_LABEL = optional('AD_LABEL', '');

function adLine() {
  return AD_LABEL ? `📣 ${AD_LABEL}` : '';
}

// Подпись под постом. items — [{ parsed, listingType, siteLink }, ...], те же
// объявления и в том же порядке, что и карточки в ролике.
// У выпуска с кадром-списком (см. drawMorning в card.js) — свой тег: по нему
// выпуски собираются в одну ленту, как рубрика.

function caption(items, credit, opts = {}) {
  // Шапка та же, что и на кадре: «Заказы дня · 31 июля». В ленте подпись видна
  // раньше, чем досмотрен ролик, и она должна называть выпуск так же. У
  // утреннего топа — та же шапка, что у его поста в Threads: «☕ Утро на
  // Шабашке · 10 декабря» и «💰 Топ-5 вакансий дня по зарплате».
  const morning = opts.morning && opts.morning.day ? opts.morning : null;
  const lines = morning
    ? [headOf(morning.look, morning.day), `💰 ${morning.head}`, '']
    : [
        `📋 ${
          opts.collection ||
          card.collectionTitle(items[0] && items[0].listingType, 0, { students: card.isStudentBatch(items) })
        } · ${opts.day || card.dayLabel()}`,
        '',
      ];
  if (opts.ad && adLine()) lines.unshift(adLine());
  lines.push(items.map((item, i) => captionBlock(item, i, items.length)).join('\n\n'));
  // Призыв тот же, что и на концовке ролика: у дайджеста он называет, сколько
  // всего объявлений ждёт на сайте, у обычного выпуска — просто зовёт откликнуться.
  lines.push(
    '',
    opts.cta
      ? `${opts.cta[0].toUpperCase()}${opts.cta.slice(1)} — Шабашка.com, ссылка в шапке профиля.`
      : oneOf(CTA_LINES)
  );
  // Рубрика зовёт ещё и в Threads (см. shareRubric в index.js): ссылки в
  // подписи Instagram не кликаются, а ник там тот же.
  if (opts.crosspost) lines.push(opts.crosspost);
  // Зов подписаться — следом за зовом на сайт (см. follow.js); у рекламы его нет.
  if (opts.follow) lines.push(opts.follow);
  // Памятка тем, чей номер попал сюда без спроса (владелец, 25 декабря 2026). Рекламу заказал сам хозяин.
  if (!opts.ad) lines.push('', 'Объявление ваше, а вы его не давали? Убрать: шабашка.com/ubrat');
  // Автора чужого трека называем обязательно: это условие лицензии. У своей музыки
  // credit пустой (см. music.js).
  if (credit) lines.push('', credit);
  lines.push('', hashtagsFor(items, morning ? lookOf(morning.look).tag : ''));

  return lines.join('\n');
}

// В Threads пост не длиннее 500 знаков, причём эмодзи считаются байтами UTF-8,
// то есть за четыре. Кириллица идёт за символ, поэтому меряем именно так, а не
// по длине строки и не по всей длине в байтах.
function weight(text) {
  let n = 0;
  for (const ch of text) n += ch.codePointAt(0) > 0xffff ? Buffer.byteLength(ch) : 1;
  return n;
}

const THREADS_LIMIT = 500;

// Текст поста в Threads. От инстаграмной подписи отличается тремя вещами: он
// короче, в нём прямой адрес объявления, а не «ссылка в профиле» (нажимается карточка под
// постом: кириллический адрес Threads ссылкой не считает, см. publish в threads.js), и в нём нет
// хештегов. Тег у Threads один на пост и уходит отдельным полем (см. cleanTag в
// threads.js); решётки в тексте, кроме первой, оставались просто словами и
// занимали место у описания.
function threadsText(parsed, listingType, siteLink, { ad = false, follow = '', more = '', repeat = '' } = {}) {
  const head = [`${label(listingType, parsed)}: ${parsed.title || ''}`.trim()];
  if (ad && adLine()) head.unshift(adLine());
  // «🔁 Снова ищут · впервые 6 дек.» — повтор того же объявления (аудит, п.8).
  else if (repeat) head.unshift(repeat);

  const meta = metaLine(parsed, listingType);
  if (meta) head.push(meta);
  const pay = payText(listingType, parsed.budget);
  if (pay) head.push(`💰 ${pay}`);
  // Номер — у платной рекламы; у остальных он на сайте (см. forPost в phone.js).
  if (parsed.phone) head.push(`📞 ${parsed.phone}`);
  else if (parsed.hasPhone && siteLink) head.push('📞 Номер — по ссылке ниже');

  // Хвост собираем раньше описания: ссылка обязательна, а описание ужимается
  // под остаток. Зов подписаться — прямо перед ссылкой (см. follow.js), зов ко
  // всем объявлениям за сутки — после неё (см. more.js).
  const tail = [];
  if (follow) tail.push(follow);
  if (siteLink) tail.push(siteLink);
  if (more) tail.push(more);

  const fixed = weight([...head, '', ...tail].join('\n'));
  // Блок описания добавляет к посту сам текст и два перевода строки — пустую
  // строку перед ним и ту, что отделит его от хвоста.
  const room = THREADS_LIMIT - fixed - 2;

  const body = [];
  if (parsed.description && room > 40) {
    let text = parsed.description;
    if (weight(text) > room) {
      // Режем по словам и добавляем многоточие — обрубок на середине слова
      // выглядит как сбой, а не как «дальше на сайте».
      while (text && weight(`${text}…`) > room) text = text.slice(0, -1).replace(/\s+\S*$/, '');
      text = text ? `${text}…` : '';
    }
    if (text) body.push('', text);
  }

  return [...head, ...body, ...(tail.length ? ['', ...tail] : [])].join('\n');
}

// Подпись к рекламе с готовым файлом — для Threads. Рекламу присылают как
// есть, и подпись у неё бывает на тысячу знаков, а Threads берёт пятьсот: пост
// с длинной подписью он просто отбивал, и реклама, за которую заплатили, не
// выходила туда вовсе. Поэтому режем описание по словам, а пометку рекламы и
// ссылку на карточку сохраняем целыми.
function threadsCaption(text, siteLink, { ad = false } = {}) {
  const head = ad && adLine() ? [adLine(), ''] : [];
  const tail = siteLink ? ['', siteLink] : [];
  const room = THREADS_LIMIT - weight([...head, ...tail].join('\n')) - 1;

  let body = String(text || '').trim();
  if (weight(body) > room) {
    body = body.slice(0, room);
    while (body && weight(`${body}…`) > room) body = body.slice(0, -1).replace(/\s+\S*$/, '');
    body = body ? `${body}…` : '';
  }
  return [...head, body, ...tail].join('\n').trim();
}

function fileName() {
  return `${crypto.randomBytes(12).toString('hex')}.mp4`;
}

module.exports = {
  build,
  caption,
  threadsText,
  adLine,
  optional,
  threadsCaption,
  weight,
  THREADS_LIMIT,
  fileName,
  COVER_MS: Math.round(card.COVER_AT * 1000),
};
