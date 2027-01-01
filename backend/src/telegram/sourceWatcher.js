// Автоимпорт вакансий из чужого Telegram-канала — без пересылки руками.
//
// Бот из bot.js видит только то, что ему прислали лично, — пересланное
// сообщение. Канал-источник — чужой (админ там просто подписчик),
// а Bot API не даёт читать посты в канале, где бот не администратор. Поэтому
// здесь не бот, а юзер-сессия (MTProto, библиотека GramJS) — то же самое, что
// открытый Telegram на телефоне админа, только без интерфейса. Она читает
// новые посты и сама отдаёт их в тот же разбор и ту же публикацию, которыми
// идут объявления из личных сообщений (bot.ingestFromSource = handleParsed из
// bot.js) — очередь, дедуп, отчёт в чат, retry соцсетей, всё общее, копии
// логики нет.
//
// Читаем опросом, а не подпиской на события. Подписка (NewMessage/Raw) не
// заработала: сессия видела по группе служебные апдейты (кто печатает,
// удаление, отметки о прочтении), а UpdateNewChannelMessage не приходил
// вообще — у каналов и супергрупп своя последовательность обновлений, и
// сервер её этому клиенту просто не пушил, сколько ни грей кэш сущностей и
// getDialogs. Опрос от этого не зависит: раз в минуту спрашиваем «что нового
// с прошлого раза» и получаем ровно то, что видно в самом Telegram.
//
// Юзер-сессию нельзя завести программно — Telegram присылает код входа в само
// приложение, и его вводит живой человек один раз. Для этого есть отдельный
// скрипт `npm run telegram-login` (см. loginSession.js): он выдаёт строку
// TELEGRAM_SESSION_STRING, которую достаточно один раз вписать в .env (и в
// переменные окружения на Render) — дальше сессия переживает перезапуски сама.
const extract = require('./extract');
const tg = require('./api');
const queue = require('./queue');
const bot = require('./bot');
const feedStats = require('./feedStats');
const blocklist = require('./blocklist');
const rejected = require('./rejected');
const groupInbox = require('./groupInbox');
const adGroups = require('./adGroups');
const { isSeeker } = require('./groupSeekers');
const { seeksWork } = require('../seekers');
const { isHiring } = require('./hiring');
const { settlePhones } = require('./listingPhones');
const spam = require('../spam');
const { ADMIN_IDS } = require('./notify');

const API_ID = Number(process.env.TELEGRAM_API_ID || 0);
const API_HASH = process.env.TELEGRAM_API_HASH || '';
const SESSION_STRING = process.env.TELEGRAM_SESSION_STRING || '';

// Один или несколько каналов через запятую: @username или числовой id.
const list = (value) =>
  String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
// Основные группы: в них же уходит платная реклама (см. TARGETS в adGroups.js),
// поэтому список отдельный от того, откуда читаем.
const MAIN = list(process.env.SOURCE_CHANNEL);

// Откуда берём объявления — только отсюда. Решение владельца 19.12.2026: три
// большие проверенные группы. С 16.12 их было девять, и люди стали писать, что
// объявления с их номером не давали: в мелких группах сетевого найма больше, а
// один автор публикует десятки чужих номеров (замер 19.12 — README, «Откуда
// берём вакансии»).
const DEFAULT_GROUPS = ['Rabota_Bishkeke', 'bishkek_jumush', 'bishkekcareer'];
const nameOf = (source) => source.replace(/^@/, '').toLowerCase();
const mainOf = (group, main) => main.find((m) => nameOf(m) === nameOf(group));
function pickSources(value, main) {
  if (!main.length) return [];
  const own = list(value);
  // Написание основной группы — как в SOURCE_CHANNEL: под ним в базе записано,
  // докуда она прочитана (см. cursorKey).
  return (own.length ? own : DEFAULT_GROUPS).map((group) => mainOf(group, main) || group);
}
const SOURCES = pickSources(process.env.SOURCE_GROUPS, MAIN);
const sources = () => SOURCES;
// Не основная — чужая большая группа: к модели оттуда идёт не всё, а только
// посты, где ищут работника (см. hiring.js).
const isExtra = (source) => !mainOf(source, MAIN);

// Что публикуем из источников. По умолчанию всё, кроме явного мусора
// (listing_type = other), и это важнее, чем кажется: фильтр стоит ПОСЛЕ модели,
// то есть за отброшенный тип разбор уже оплачен из суточной нормы токенов.
// Раньше здесь стояло vacancy,order, и каждое объявление с доски —
// «продаю», «сдаю», «делаем ремонт», реклама курсов — выбрасывалось уже
// разобранным. Список через запятую (vacancy,order,board) сужает обратно.
const FORCE_TYPES = String(process.env.SOURCE_LISTING_TYPE || 'all')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const FORCE_ALL = FORCE_TYPES.includes('all');

// Отчёт о публикации (тот же формат, что и у ручных скриншотов: карточка,
// кнопка удаления, статус по соцсетям) уходит в личку админу — по умолчанию
// первому из TELEGRAM_ADMIN_IDS, если отдельный чат не задан явно.
const REPORT_CHAT_ID = process.env.SOURCE_REPORT_CHAT_ID || [...ADMIN_IDS][0] || null;

// Минута — компромисс: объявление доезжает почти сразу, а запросов к Telegram
// за сутки меньше полутора тысяч, это ничтожно мало.
const POLL_MS = Number(process.env.SOURCE_POLL_SECONDS || 60) * 1000;

// Сколько сообщений забираем за один опрос. Если в группе за минуту написали
// больше — остальное подберётся следующим опросом.
const BATCH = 30;

function isConfigured() {
  return Boolean(API_ID && API_HASH && SESSION_STRING && sources().length && REPORT_CHAT_ID);
}

// Короткие сообщения ("+", "salam") и так отсеет модель через is_listing, но
// гонять на них Groq — пустой перевод квоты. Тот же порог, что и в bot.js.
const MIN_TEXT_LENGTH = 15;

// Сколько часов объявление ещё имеет смысл публиковать. По длине очередь не
// обрезаем: вакансия, написанная утром, вечером всё ещё живая, и выбрасывать её
// только потому, что перед ней в очереди много других, — потеря на ровном
// месте, она бы дождалась. Смотрим не на очередь, а на дату самого поста, и
// проверяем перед разбором, а не при приёме: пока пост стоял в очереди, он мог
// и протухнуть.
//
// Это же страхует от бесконечного роста очереди. Бесплатный Groq пропускает
// около двух разборов в минуту на ключ; если из групп приходит
// больше, отставание упирается в этот порог и дальше не растёт — протухшая
// голова очереди отбрасывается мгновенно, без запроса к модели.
const MAX_AGE_MS = Number(process.env.SOURCE_MAX_AGE_HOURS || 12) * 3600 * 1000;

// Пост, который уже встал ждать нормы модели (см. hold), живёт дольше — 18 ч.
// Вечерние вакансии ждали, пока норма освободится в 06:16, и к утру им было
// больше 12 ч: их выбрасывали, а бот обещал админу, что они «выйдут сами»
// (аудит 10.12, п.5).
const HELD_MAX_AGE_MS = Math.max(MAX_AGE_MS, Number(process.env.SOURCE_HELD_MAX_AGE_HOURS || 18) * 3600 * 1000);

// Пост с несколькими фотографиями Telegram присылает несколькими сообщениями с
// общим grouped_id, и текст объявления стоит только у первого. Разбирать
// остальные — это и лишние вызовы Groq, и три одинаковые карточки на сайте
// вместо одной.
const seenGroups = new Set();

function firstInAlbum(message) {
  if (!message.groupedId) return true;
  const group = String(message.groupedId);
  if (seenGroups.has(group)) return false;
  seenGroups.add(group);
  // Альбомы приходят подряд, поэтому помним только последние ключи.
  if (seenGroups.size > 200) seenGroups.delete(seenGroups.values().next().value);
  return true;
}

// Одно и то же объявление автор рассылает в десяток групп разом и повторяет
// через пару часов. Карточку-дубль отсекает и imports.create (телефон плюс
// заголовок за час), но уже после модели — то есть каждый повтор стоил разбора
// из суточной нормы. Здесь повтор узнаём по самому тексту, до модели: буквы и
// цифры без эмодзи и пробелов. Живёт в памяти — после перезапуска первый
// повтор разберётся ещё раз, и это дёшево.
const DEDUP_MS = Number(process.env.SOURCE_DEDUP_HOURS || 12) * 3600 * 1000;
const DEDUP_MAX = 3000;
const seenTexts = new Map();

function textKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .slice(0, 400);
}

// true — такой текст уже был недавно. Заодно запоминает новый.
function repeated(text, now = Date.now()) {
  const key = textKey(text);
  if (!key) return false;
  const at = seenTexts.get(key);
  if (at && now - at < DEDUP_MS) return true;
  seenTexts.delete(key);
  seenTexts.set(key, now);
  // Map помнит порядок вставки — самые старые ключи в начале.
  while (seenTexts.size > DEDUP_MAX) seenTexts.delete(seenTexts.keys().next().value);
  return false;
}

// Разбор не удался (сбой модели, пост устарел в очереди) — текст забываем: автор
// повторит его вечером, и повтор должен дойти до модели, а не отсеяться как уже
// виденный. Пост, который ждёт, пока отпустит лимит (см. hold), не забываем.
function forget(text) {
  seenTexts.delete(textKey(text));
}

// Номер для чёрного списка — только если он в посте один. Второй номер почти
// всегда контакт самой группы («по рекламе: …»), и с ним замолчала бы вся
// группа на месяц.
function soleNumber(text) {
  const phones = blocklist.phonesIn(text);
  return phones.length === 1 ? phones : [];
}

// Про упёршийся суточный лимит бот молчал: ошибка фоновой задачи уходила в лог
// Render, а в чате в это время было пусто — и «в группах ничего не пишут» ничем
// не отличалось от «мы стоим до утра». Говорим один раз в сутки: повторять на
// каждом посте незачем, их за остаток дня наберутся десятки.
// Короткий лимит — минутный или на исходе суточный — проходит сам, о нём молчим.
const LIMIT_NOTE_MS = 10 * 60 * 1000;
let limitNotedOn = null;
// До какого времени выбрана суточная норма: 0 — не выбрана.
let limitUntil = 0;
const limited = (now = Date.now()) => now < limitUntil;

async function noteLimit(err) {
  const day = new Date().toISOString().slice(0, 10);
  if (!err.rateLimited) return;
  if (err.retryAt && err.retryAt - Date.now() < LIMIT_NOTE_MS) return;
  // Пока суточная норма выбрана, ищущих работу к модели не пускаем (см. handleMessage).
  limitUntil = Math.max(limitUntil, err.retryAt || Date.now() + LIMIT_NOTE_MS);
  if (limitNotedOn === day) return;
  limitNotedOn = day;
  // По Бишкеку, а не по UTC, в котором живёт Render: иначе бот обещает
  // освобождение вчерашним вечером, когда на часах у админа час ночи.
  const until = err.retryAt
    ? new Date(err.retryAt).toLocaleString('ru-RU', { timeZone: 'Asia/Bishkek' })
    : null;
  await tg
    .sendMessage(
      REPORT_CHAT_ID,
      [
        '🧠 Суточная норма разбора выбрана на всех моделях, кроме резервной, — объявления из групп пока не публикуются.',
        'Резервная модель бережётся под рекламу: /ad по-прежнему разбирается.',
        until
          ? `Посты из групп ждут и выйдут сами, если норма освободится раньше, чем им исполнится ${HELD_MAX_AGE_MS / 3600000} ч. Норма начнёт освобождаться к ${until}. Что не дождётся — посчитаю в вечерней сводке.`
          : 'Когда отпустит, Groq не сказал.',
        'Проверить расход: /stats',
      ].join('\n')
    )
    .catch(() => {});
}

// Остальные отказы молчали точно так же, и хуже того — сами они не проходят.
// Groq снял модель, и шесть часов из групп не выходило ничего, а в чате было
// пусто: узнали только по своему же объявлению. Говорим сразу, но не на каждый
// пост — пока ошибка повторяется, напоминаем не чаще раза в час.
const FAILURE_NOTE_MS = 60 * 60 * 1000;
let failureNotedAt = 0;

async function noteFailure(err) {
  if (err.rateLimited || Date.now() - failureNotedAt < FAILURE_NOTE_MS) return;
  failureNotedAt = Date.now();
  await tg
    .sendMessage(
      REPORT_CHAT_ID,
      [
        `⚠️ Объявление из группы не вышло: ${tg.esc(err.message)}`,
        'Если ошибка не случайная, из групп сейчас не публикуется ничего. Пока она повторяется, напомню не чаще раза в час.',
      ].join('\n')
    )
    .catch(() => {});
}

// Кто написал пост и где он лежит — для «Кому написать» (см. outreach.js):
// автору удобнее написать в Telegram, чем засорять WhatsApp. Ник есть не у
// всех, ссылка на пост — только у групп с открытым адресом. Пишет не человек
// (канал от имени группы, бот) — ника не берём. Не вышло — просто без них.
async function authorOf(message) {
  try {
    const [sender, chat] = await Promise.all([message.getSender(), message.getChat()]);
    const person = sender && sender.className === 'User' && !sender.bot;
    return {
      username: person && sender.username ? sender.username : null,
      link: chat && chat.username ? `https://t.me/${chat.username}/${message.id}` : null,
    };
  } catch {
    return null;
  }
}

// extra — пост не из основной группы (см. isExtra).
async function handleMessage(message, { extra = false } = {}) {
  const text = String(message.message || '').trim();
  console.log(
    `[источник] сообщение ${message.id}: ${text.length} симв.${message.photo ? ' + фото' : ''} — "${text.slice(0, 60)}"`
  );

  // Наша же реклама в группе (см. adGroups.js): разбирать её как вакансию —
  // это дубль на сайте, а то и номер рекламодателя в чёрном списке.
  if (adGroups.isOwn(message)) {
    console.log('[источник] это наше сообщение — пропускаю');
    return;
  }

  if (!firstInAlbum(message)) {
    console.log('[источник] ещё одна картинка того же поста — пропускаю');
    return;
  }

  // Картинки мы больше не читаем (см. шапку extract.js) — значит, у поста
  // должен быть текст: сам пост или подпись под фотографией. Пост, у которого
  // объявление нарисовано на картинке, теперь проходит мимо, и это осознанный
  // размен: такие в этих группах редки, а стоила каждая картинка вдвое дороже
  // разбора текста.
  if (text.length < MIN_TEXT_LENGTH) {
    console.log('[источник] текста нет или он короче порога — пропускаю');
    return;
  }

  // Без телефона объявление всё равно не опубликуется (откликнуться некуда —
  // см. handleParsed в bot.js), так что разбирать его незачем.
  if (!extract.hasPhone(text)) {
    console.log('[источник] нет телефона — публиковать было бы нечего, пропускаю без разбора');
    return;
  }

  if (extra && !isHiring(text)) {
    console.log('[источник] дополнительная группа, а работника не ищут — не разбираю');
    return;
  }

  // После простоя сюда приходит всё, что написали за это время (см. startPoint), —
  // старое отбрасываем сразу. Дата у Telegram в секундах; если её нет, считаем свежим.
  const postedAt = Number(message.date || 0) * 1000 || Date.now();
  if (expired(message.id, postedAt)) return;

  // Номер уже попадался на мусоре (см. blocklist.js) — дальше не смотрим.
  const blocked = await blocklist.blockedIn(text).catch(() => null);
  if (blocked) {
    console.log(`[источник] номер ${blocked} в чёрном списке — пропускаю без разбора`);
    feedStats.bump('grp.blocked');
    rejected.add({ text, reason: `номер ${blocked} в чёрном списке`, phones: [blocked] });
    return;
  }

  // Сетевой найм и оформление на чужие документы — по словам, до модели (см.
  // spam.js): и норму бережём, и запасные модели лесенки такое пропускают.
  // Номер запоминаем только за дроп-схемы и на неделю (см. blocklist.addAuto):
  // за сетевой найм пост отсеивается, но номер не трогаем.
  const junk = spam.check(text);
  if (junk) {
    console.log(`[источник] отсеял по словам: ${spam.describe(junk)}`);
    feedStats.bump(`grp.no.${junk.kind}`);
    rejected.add({ text, reason: spam.describe(junk), phones: soleNumber(text) });
    blocklist
      .addAuto(soleNumber(text), spam.describe(junk), junk.kind)
      .catch((err) => console.error('[чёрный список] не записал:', err.message));
    return;
  }

  if (repeated(text)) {
    console.log('[источник] этот текст уже был в последние часы — пропускаю без разбора');
    feedStats.bump('grp.dup');
    return;
  }

  // Ищущий работу («жумуш керек, 3 балабыз») к модели не идёт: 1 января 2027 она пересказала такое
  // заказом «Нужны 3 парня на завтра», и человеку стали звонить (см. seekers.js). Пока суточная норма
  // выбрана, хватает и слабого признака: место в очереди — вакансиям и заказам (аудит 10.12, п.5).
  if (seeksWork(text) || (limited() && isSeeker(text))) {
    console.log('[источник] человек сам ищет работу — не разбираю');
    feedStats.bump('grp.no.seeker');
    return;
  }

  // Тот же пост уже выходил на неделе — публикуем по прежнему разбору, без модели.
  if (await reuseEarlier(text, message)) return;

  if (extra) feedStats.bump('grp.extra');

  // В базу — чтобы пост пережил перезапуск, пока ждёт (см. groupInbox.js). Не
  // записалось — разбираем и так.
  const inboxId = await groupInbox.add({ text, postedAt }).catch((err) => {
    console.error('[источник] пост не записан в базу:', err.message);
    return null;
  });
  enqueue({ id: message.id, text, postedAt, inboxId, message });
}

// Пост пролежал дольше MAX_AGE_MS (ждавший нормы — HELD_MAX_AGE_MS) — публиковать
// его уже незачем. Ждавшие нормы считаем отдельно: в сводке это «не дождались
// нормы разбора», а не просто старьё после простоя.
function expired(id, postedAt, held = false) {
  const ageMs = Date.now() - postedAt;
  if (ageMs <= (held ? HELD_MAX_AGE_MS : MAX_AGE_MS)) return false;
  console.log(`[источник] сообщение ${id} пролежало ${Math.round(ageMs / 3600000)} ч — уже неактуально, не разбираю`);
  feedStats.bump(held ? 'grp.lost' : 'grp.stale');
  return true;
}

// Услуги из групп не публикуем (владелец, 24.12.2026): на сайте услуга — только от самого мастера, с прайсом и
// проверкой (см. serviceForm.js). Присланное админом боту и реклама сюда не попадают. ad_kind разбор ставит всем,
// поэтому смотрим и на тип.
const isService = (p) => p.is_listing && p.listing_type === 'board' && p.ad_kind === 'service';

function withoutServices(listings) {
  const left = listings.filter((p) => !isService(p));
  for (let i = left.length; i < listings.length; i += 1) feedStats.bump('grp.no.service');
  return left;
}

// Тот же текст уже выходил из группы на неделе: модель второй раз не зовём, а
// берём её прежний разбор (см. imports.earlierParse). Повтор пройдёт обычной
// дорогой — с пометкой «🔁 Снова ищут». Не нашли или база не ответила — разбираем
// как обычно.
async function reuseEarlier(text, message) {
  const phone = soleNumber(text)[0];
  if (!phone) return false;
  let listings = [];
  try {
    const key = textKey(text);
    // Прежний разбор мог быть сделан, когда номер с текстом ещё не сверяли.
    listings = settlePhones(await require('./imports').earlierParse(phone, (raw) => textKey(raw) === key), text);
  } catch (err) {
    console.error('[источник] прежний разбор не нашёл:', err.message);
    return false;
  }
  if (!listings.length) return false;
  console.log(`[источник] этот пост уже выходил — публикую по прежнему разбору, без модели (${listings.length})`);
  feedStats.bump('grp.reused');
  const fresh = withoutServices(listings);
  if (!fresh.length) return true;
  try {
    await bot.ingestFromSource(REPORT_CHAT_ID, fresh, {
      source: 'channel',
      rawText: text,
      author: message ? await authorOf(message) : null,
    });
  } catch (err) {
    console.error('Автоимпорт из канала (повтор):', err.message);
  }
  return true;
}

// Забрать пост из базы: false — его уже взял другой экземпляр (см. claim).
const take = (post) => (post.inboxId ? groupInbox.claim(post.inboxId).catch(() => true) : Promise.resolve(true));

// Упёрлись в норму модели — пост не выбрасываем, а ждём названного срока и
// возвращаем в очередь. До 6 декабря 2026 он пропадал, и за день терялась часть
// потока. Таймер один на всех: срок у лимита общий, а кому он снова не дастся,
// встанет ждать опять — пока пост не протухнет (MAX_AGE_MS).
const WAIT_MARGIN_MS = 15 * 1000;
const waiting = [];
let wakeTimer = null;
let wakeAt = 0;

function hold(post, retryAt) {
  waiting.push({ ...post, held: true });
  const now = Date.now();
  const at = Math.max(retryAt, now) + WAIT_MARGIN_MS;
  if (wakeTimer && wakeAt <= at) return;
  clearTimeout(wakeTimer);
  wakeAt = at;
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    console.log(`[источник] возвращаю в очередь отложенные посты: ${waiting.length}`);
    for (const ready of waiting.splice(0)) enqueue(ready);
  }, at - now);
}

// В общую очередь разбора (backend/src/telegram/queue.js) — она же держит темп
// для объявлений из личных сообщений и не даёт улететь в лимит Groq, если из
// канала и от админа прилетело одновременно. Фоном: то, что админ прислал руками,
// должно обгонять поток из чужих групп.
// message — само сообщение Telegram; у поста, поднятого после перезапуска, его нет.
function enqueue(post) {
  const { id, text, postedAt, message } = post;
  queue.add(async () => {
    try {
      // Пока пост стоял в очереди, перед ним разбирались другие — мог и устареть.
      if (expired(id, postedAt, post.held)) {
        await take(post);
        forget(text);
        return;
      }

      // background — посты из чужих групп. Последнюю, резервную модель лесенки
      // они не трогают: она отложена под рекламу (см. modelsFor в extract.js).
      const all = await extract.fromText(text, { background: true });
      limitUntil = 0; // разбор прошёл — норма снова есть
      if (!(await take(post))) {
        console.log(`[источник] сообщение ${id} уже взял другой экземпляр — пропускаю`);
        return;
      }

      console.log(
        `[источник] Groq разобрал: ${all
          .map((p) => `is_listing=${p.is_listing} type=${p.listing_type}`)
          .join('; ') || 'пусто'}`
      );

      const listings = withoutServices(all);
      const filtered = FORCE_ALL
        ? listings.filter((p) => p.is_listing && p.listing_type !== 'other')
        : listings.filter((p) => p.is_listing && FORCE_TYPES.includes(p.listing_type));

      // Что модель (или проверка по словам после неё) не взяла — в сводку, по
      // причинам. Дроп-схема, пойманная после модели, ещё и в чёрный список на неделю.
      for (const p of listings.filter((item) => !filtered.includes(item))) {
        const reason = feedStats.reasonOf(p);
        feedStats.bump(`grp.no.${reason}`);
        // Отказы «по делу» — в /spam: их модель и слова путают чаще всего.
        // Обычный шум («не объявление») туда не идёт — его слишком много.
        if (['mlm', 'drop', 'recruit', 'appliances'].includes(reason)) {
          rejected.add({ text, reason: p.note || reason, phones: p.spam ? soleNumber(text) : [] });
        }
        if (p.spam) {
          blocklist
            .addAuto(soleNumber(text), p.note, p.spam)
            .catch((err) => console.error('[чёрный список] не записал:', err.message));
        }
      }

      if (!filtered.length) {
        console.log(`[источник] после фильтра "${FORCE_TYPES.join(',')}" не осталось ни одного — не публикую`);
        return;
      }

      console.log(`[источник] публикую ${filtered.length} объявление(й)`);
      await bot.ingestFromSource(REPORT_CHAT_ID, filtered, {
        source: 'channel',
        rawText: text || null,
        author: message ? await authorOf(message) : null,
      });
    } catch (err) {
      console.error('Автоимпорт из канала:', err.message);
      if (err.rateLimited && err.retryAt) {
        hold(post, err.retryAt);
      } else {
        await take(post);
        forget(text);
      }
      await noteLimit(err);
      await noteFailure(err);
    }
  }, { background: true });
}

// Поднять посты, которые ждали разбора, когда сервис перезапустился.
async function restore() {
  // Срок — как у ждавших нормы: в базе лежит то, что не успели разобрать, и
  // чаще всего оно ждало именно нормы.
  const rows = await groupInbox.restorable(HELD_MAX_AGE_MS);
  for (const { id, text, postedAt } of rows) {
    repeated(text); // тот же текст из группы второй раз не разбираем
    enqueue({ id: `из базы #${id}`, text, postedAt, inboxId: id, message: null, held: true });
  }
  if (rows.length) console.log(`[источник] после перезапуска дочитываю постов: ${rows.length}`);
  return rows.length;
}

// Что уже видели: ключ — источник как он записан в SOURCE_CHANNEL, значение —
// id последнего прочитанного сообщения. Хранится и в базе: Render ночью спит и
// перезапускается, а отсчёт от самого свежего поста терял всё, что написали за
// это время (ревью 3 декабря 2026). Старьё при этом на сайт не едет — см. expired.
const lastSeen = new Map();
const cursorKey = (source) => `src:last:${source}`;

// Откуда читать. Без точки отсчёта опрашивать нельзя: с reverse и пустым minId
// Telegram отдаст начало истории группы, и всё это уедет на сайт как «новое».
// Первый запуск — от самого свежего поста; место из базы новее группы (её завели
// заново) — тоже.
async function startPoint(client, source) {
  const [latest] = await client.getMessages(source, { limit: 1 });
  if (!latest) return;
  const saved = Number(await feedStats.getSetting(cursorKey(source)).catch(() => null)) || latest.id;
  lastSeen.set(source, Math.min(saved, latest.id));
  console.log(`[источник] ${source}: читаю с сообщения ${lastSeen.get(source)} (последнее ${latest.id})`);
}

async function pollSource(client, source) {
  const since = lastSeen.get(source);
  // Источник мог быть недоступен на старте — пробуем взять точку заново.
  if (!since) return startPoint(client, source);

  // minId с reverse работает как offsetId и не включает само сообщение, так
  // что своё же последнее второй раз не придёт. reverse — чтобы разбирать в
  // порядке публикации.
  const messages = await client.getMessages(source, {
    limit: BATCH,
    minId: since,
    reverse: true,
  });

  if (!messages.length) return;

  console.log(`[источник] ${source}: новых сообщений ${messages.length}`);
  for (const message of messages) {
    lastSeen.set(source, Math.max(lastSeen.get(source) || 0, message.id));
    await handleMessage(message, { extra: isExtra(source) });
  }
  await feedStats
    .setSetting(cursorKey(source), lastSeen.get(source))
    .catch((err) => console.error(`[источник] ${source}: не записал, докуда прочитал:`, err.message));
}

let client = null;

async function start() {
  if (!isConfigured()) {
    console.log(
      'Автоимпорт из канала выключен (нужны TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION_STRING, SOURCE_CHANNEL и хотя бы один админ в TELEGRAM_ADMIN_IDS)'
    );
    return;
  }

  // Требуются только при настроенном источнике — держим их не на верхнем
  // уровне модуля, чтобы отсутствие пакета не роняло сервер, если автоимпорт
  // вообще не используется.
  const { TelegramClient } = require('telegram');
  const { StringSession } = require('telegram/sessions');

  client = new TelegramClient(new StringSession(SESSION_STRING), API_ID, API_HASH, {
    connectionRetries: 5,
  });
  await client.connect();

  for (const source of sources()) {
    await startPoint(client, source).catch((err) =>
      console.error(`[источник] не смог открыть "${source}": ${err.message}`)
    );
  }
  await restore().catch((err) => console.error('[источник] отложенные посты не прочитать:', err.message));

  // Тем же аккаунтом (или отдельным, см. TELEGRAM_AD_SESSION_STRING) реклама
  // уходит в эти группы. Своим ходом: опрос не должен ждать, пока он поднимется.
  adGroups
    .start(client, { apiId: API_ID, apiHash: API_HASH })
    .catch((err) => console.error('[группы] не запустилась рассылка:', err.message));

  // Опрос по кругу, а не setInterval: пока идёт разбор, следующий заход не
  // стартует и запросы не накладываются друг на друга.
  const loop = async () => {
    for (const source of sources()) {
      try {
        await pollSource(client, source);
      } catch (err) {
        console.error(`[источник] опрос "${source}":`, err.message);
      }
    }
    setTimeout(loop, POLL_MS);
  };
  setTimeout(loop, POLL_MS);

  console.log(
    `Автоимпорт из канала включён: ${SOURCES.join(', ')} → ${FORCE_ALL ? 'все объявления' : `только ${FORCE_TYPES.join(', ')}`}, опрос раз в ${POLL_MS / 1000} с, объявления не старше ${MAX_AGE_MS / 3600000} ч`
  );
}

module.exports = { start, isConfigured, sources, pickSources, handleMessage, pollSource, restore, repeated };
