const video = require('./video');
const card = require('./card');
const hosting = require('./hosting');
const instagram = require('./instagram');
const threads = require('./threads');
const net = require('./net');
const quota = require('./quota');
const { clean, unitText } = require('../salaryUnit');
const tokens = require('./tokens');
const adTracker = require('./adTracker');
const leads = require('./leads');
const follow = require('./follow');
const more = require('./more');
const subLine = require('./subLine');
const channels = require('./channels');
const trial = require('./trial');
const { tag } = require('../sourceTag');
const { forPost } = require('../phone');

// Публичный адрес самого бэкенда — по нему площадки придут за роликом. Отдельной
// переменной не заводим: адрес уже известен из настроек вебхука, а на Render его
// в любом случае подставляет RENDER_EXTERNAL_URL.
function backendUrl() {
  const url = process.env.TELEGRAM_WEBHOOK_URL || process.env.RENDER_EXTERNAL_URL || '';
  return url.replace(/\/$/, '');
}

// Сколько объявлений едет в одном ролике.
//
// Было по одному, стало снова три — и причина в том, как Instagram смотрит на
// аккаунт. Полсотни почти одинаковых роликов в сутки — это поведение не живого
// человека, а рассылки, и лента такому аккаунту показывается по остаточному
// принципу: просмотров нет, хотя формально ничего не нарушено. Тройка в одном
// ролике даёт те же объявления втрое меньшим числом постов.
//
// Прежняя цена тройки — «объявление ждёт компанию и может не дождаться вовсе» —
// снята расписанием: пачка выезжает по часам, а не по наполнению, и неполная
// уезжает точно так же (см. RELEASE_INTERVAL_MS).
const BATCH_SIZE = 3;

// Как часто выпускаем ролик. Полчаса — это до сорока роликов за двадцать часов,
// что сервис не спит (см. keepalive.js), ровным потоком, а не залпом: сорок
// роликов по три объявления везут в Instagram весь день Шабашки. Было два с
// половиной часа (8 роликов, четверть объявлений) — поднято по решению
// владельца 22 октября 2026; почему это риск и как откатить — см. OWN_LIMIT в
// quota.js.
const RELEASE_INTERVAL_MS = Number(process.env.INSTAGRAM_RELEASE_MINUTES || 30) * 60 * 1000;

// Сколько объявление ждёт своего ролика, прежде чем его выбросят из очереди.
// Из групп за день приходит больше, чем влезает в суточную норму постов, и без
// этого срока очередь росла бы до бесконечности, а в ролик попадало бы
// позавчерашнее. На сайте, в канале и в Threads объявление к этому моменту уже
// есть — Instagram ему не единственная дорога.
const QUEUE_TTL_MS = 6 * 60 * 60 * 1000;

// Объявления, ждущие своего ролика, — по очереди на каждый тип. Ролик выходит
// выпуском: «Вакансии дня», «Заказы дня», «Объявления дня», и мешать в одном
// разные типы нельзя: заголовок выпуска тогда пришлось бы делать общим, а
// хештеги — смешанными, и по объявлению о продаже дома приходили бы искать
// работу.
const waiting = new Map();

function queueFor(listingType) {
  if (!waiting.has(listingType)) waiting.set(listingType, []);
  return waiting.get(listingType);
}

// Студенческие объявления ждут ролика в своей очереди: их выпуск — синий, с
// первым экраном «для студентов» (см. drawIntro в card.js), и смешивать его с
// обычными нельзя. Ключ без двоеточия: он же уходит в кнопку /now
// (callback_data «fl:vacancy_students»), а там двоеточие — разделитель.
function queueKey(listingType, parsed) {
  return parsed && parsed.for_students && listingType !== 'board' ? `${listingType}_students` : listingType;
}

// Выбрасываем то, что уже не дождётся. Возвращает, сколько выбросили, — это
// видно в логе: молчащая очередь и очередь, из которой всё утекает по сроку,
// выглядят одинаково, а значат разное.
//
// Платное не выбрасываем никогда. Дожить до срока оно, вообще говоря, не
// успевает — реклама уезжает сразу, мимо расписания (см. shareListing), — но
// проверка тут стоит не ради обычного хода дел, а ради всех прочих: за неё
// заплатили, и потеряться по таймеру она не должна ни при каких.
function dropStale(now = Date.now()) {
  let dropped = 0;
  for (const [listingType, q] of waiting) {
    const fresh = q.filter((entry) => now - entry.at < QUEUE_TTL_MS || entry.priority);
    dropped += q.length - fresh.length;
    waiting.set(listingType, fresh);
  }
  if (dropped) {
    console.log(`[очередь роликов] ${dropped} объявление(й) прождали больше ${QUEUE_TTL_MS / 3600000} ч — в ролик уже не беру`);
  }
  return dropped;
}

// Threads суточной квоты на публикации почти не имеет, зато у него есть защита
// от частоты: посты залпом ловят подкод 2207051 («We restrict certain
// activity…») — блокировку на часы, которую повтором не снять. Раньше
// объявления уходили туда ровно с той скоростью, с какой админ присылал
// скриншоты, и на пачке это срабатывало. Десять минут — не квота, а темп живого
// человека: после паузы первый пост уходит сразу, ждёт только то, что пришло
// следом.
const THREADS_INTERVAL_MS = 10 * 60 * 1000;

// Тег темы у поста в Threads. У нас он был «шабашка» с самого начала — первым
// хештегом в тексте, — и именно с ним лента набирает свои миллионы просмотров,
// так что менять его без причины незачем. Теперь он уходит отдельным полем
// (см. cleanTag в threads.js), а текст остаётся без хвоста из решёток.
// THREADS_TOPIC_TAG=off — посты без тега.
const THREADS_TOPIC_TAG = video.optional('THREADS_TOPIC_TAG', 'шабашка');

// Каким объявлениям в Threads идёт картинка-карточка. Обычные объявления уходят
// текстом: так они и набирают просмотры, и менять работающее незачем. Рекламе —
// карточка: за неё платят, чтобы её заметили, а картинку в ленте замечают
// раньше текста. all — карточка у всех, none — ни у кого.
const THREADS_CARDS = (process.env.THREADS_CARDS || 'ads').trim();

// Ни ролик, ни пост в Threads не уезжают в тот же момент, когда админ прислал
// объявление: ролик надо собрать и дождаться обработки у Meta, пост — своей
// очереди. Отчитаться ответом на сообщение поэтому нельзя. Кто отчитается,
// решает вызывающий: social ничего не знает про Telegram.
let reelHandler = null;
function onReel(fn) {
  reelHandler = fn;
}

let threadsHandler = null;
function onThreads(fn) {
  threadsHandler = fn;
}

// Очередь — минуты и часы, и за это время объявление успевают закрыть на сайте. Спрашиваем прямо
// перед публикацией; кто отвечает, решает бот: social базу не читает. fn(раздел, id) → открыто ли.
// Не узнали — публикуем. Оплаченную рекламу и рубрики не проверяем.
let openCheck = null;
function setOpenCheck(fn) {
  openCheck = fn;
}
const CLOSED = { posted: false, closed: true, reason: 'объявление уже закрыто' };
async function isClosed(link) {
  const found = openCheck && /\/(vacancies|orders|ads)\/(\d+)/.exec(link || '');
  if (!found) return false;
  try {
    return !(await openCheck(found[1], Number(found[2])));
  } catch (err) {
    console.error('[очередь] открыто ли объявление, не узнать:', err.message);
    return false;
  }
}

// Сколько роликов прямо сейчас в работе — от начала сборки до ответа площадок.
// Счётчик живёт в памяти процесса: перезапуск обнуляет его вместе с самими
// сборками, так что расходиться с реальностью ему негде.
let inFlight = 0;
const pending = () => inFlight;
const queued = () => [...waiting.values()].reduce((n, q) => n + q.length, 0);
// Разбивка по типам для /stats: пустые очереди не показываем — «заказы 0»
// ничего не сообщает, а строку занимает.
const queuedByType = () =>
  [...waiting].map(([listingType, q]) => ({ listingType, count: q.length })).filter((q) => q.count);

// Meta считает вызовы Graph API на час вперёд для всего приложения, а не по
// ролику: один Reels — это уже три десятка запросов (создание контейнера,
// опрос статуса раз в несколько секунд почти две минуты, публикация). Если
// админ разбирает пачку скриншотов, ролики раньше уходили в Instagram и
// Threads параллельно и быстро упирались в «Application request limit
// reached». Через очередь с паузой они идут по одному, и лимит набирается
// медленнее. Очередь — цепочка промисов в памяти процесса, ничего не хранит.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Очередь с минимальным промежутком между заданиями — список в памяти процесса,
// ничего не хранит. У каждой площадки своя: полторы минуты для Instagram
// считают часовой лимит Graph API, десять минут для Threads — его антиспам, и
// ролик не должен стоять за текстовым постом.
//
// Список, а не цепочка промисов, как было раньше: платная реклама (см. /ad в
// bot.js) должна вставать перед теми, кто ещё ждёт, а в цепочку встроиться
// посередине нельзя — её порядок задан навсегда в момент добавления.
function pacer(minIntervalMs) {
  const tasks = [];
  let running = false;
  let lastStartedAt = 0;

  async function drain() {
    running = true;
    while (tasks.length) {
      // Пауза до того, как взяли задание, а не после: за эти минуты может
      // прийти реклама, и уйти должна она, а не тот, кого выбрали раньше.
      const wait = minIntervalMs - (Date.now() - lastStartedAt);
      if (wait > 0) await sleep(wait);
      const task = tasks.shift();
      // Публиковать уже нечего (см. isClosed) — следующий идёт сразу, без новой паузы.
      const skipped = task.skip && (await task.skip());
      if (skipped) {
        task.resolve(skipped);
        continue;
      }
      lastStartedAt = Date.now();
      try {
        task.resolve(await task.fn());
      } catch (err) {
        // Ошибка одного задания не должна обрывать очередь для следующих за ним.
        task.reject(err);
      }
    }
    running = false;
  }

  // skip — спросить перед самым запуском: вернёт не пусто — задание не выполняем, это и есть его итог.
  const schedule = (fn, { priority = false, skip = null } = {}) => {
    const task = { fn, priority, skip };
    const promise = new Promise((resolve, reject) => {
      task.resolve = resolve;
      task.reject = reject;
    });
    // Перед обычными, но за срочными, что встали раньше: иначе каждое новое
    // поднятие рекламы отодвигало бы продукт, а он — рекламу. И не перед тем,
    // что уже уехало на площадку: отменить начатую отправку нельзя.
    const first = priority ? tasks.findIndex((t) => !t.priority) : -1;
    tasks.splice(first === -1 ? tasks.length : first, 0, task);
    if (!running) drain();
    return promise;
  };
  // Сколько заданий ещё не начинали выполняться, включая только что добавленное.
  // priority — только срочные: срочному обычные не помеха.
  schedule.queued = ({ priority = false } = {}) => (priority ? tasks.filter((t) => t.priority).length : tasks.length);
  return schedule;
}

const MIN_INTERVAL_MS = 90 * 1000;
const schedule = pacer(MIN_INTERVAL_MS);
const paceThreads = pacer(THREADS_INTERVAL_MS);

// Одна площадка не должна ронять другую: в Threads пост уходит, даже если у
// Instagram протух токен, и наоборот. Поэтому ошибку ловим здесь, а наверх
// отдаём результат в одинаковой форме.
async function post(label, fn) {
  try {
    const id = await fn();
    console.log(`[${label}] опубликовано: ${id}`);
    // id отдаём наверх, а не только в лог: по нему потом снимают объявление,
    // когда автор нашёл работника (см. imports.setPosts).
    return { posted: true, id };
  } catch (err) {
    console.log(`[${label}] не вышло: ${err.message}`);
    // code нужен запасному ходу с картинкой: по нему видно, дело в самом ролике
    // или в аккаунте — во втором случае картинка не пройдёт тем более.
    return { posted: false, reason: err.message, hardLimit: net.isHardLimit(err), code: err.code };
  }
}

// Задания, которые ушли не везде: по ним админ может нажать в боте «попробовать
// ещё раз». Держим в памяти вместе с самим mp4 — собирать его заново было бы
// минуту работы и лишний расход, а весит он пару сотен килобайт. Перезапуск
// процесса всё это теряет, и это нормально: кнопка просто скажет, что ролик
// выветрился, а сам ролик у админа уже есть в чате.
//
// Двенадцать часов, а не сорок минут, как было сначала: Instagram на частых
// публикациях отвечает «User is performing too many actions», и это не сбой, а
// троттлинг на часы. За сорок минут он не отпускал, задание выветривалось, и
// объявление приходилось искать и выкладывать заново руками — ровно то, чего
// автоповторы должны избавлять. Расписание самих попыток — в telegram/bot.js;
// оттуда же и двенадцать часов: упёршись в суточную норму, бот ждёт десять и
// пробует снова, и задание должно дожить до этого момента с запасом. Срок
// продлевается на каждой неудачной попытке — цепочка из нескольких ожиданий
// живёт, пока сами попытки идут.
const RETRY_TTL_MS = 12 * 60 * 60 * 1000;
const retryJobs = new Map();

function sweepJobs() {
  const now = Date.now();
  for (const [id, job] of retryJobs) {
    if (job.expiresAt <= now) retryJobs.delete(id);
  }
}

function remember(job, targets) {
  sweepJobs();
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  retryJobs.set(id, { ...job, targets, expiresAt: Date.now() + RETRY_TTL_MS });
  return id;
}

// Ролик собирается прямо перед отправкой в Instagram, а не в момент, когда
// объявление пришло: перед ним в очереди публикаций может стоять другой ролик,
// и держать всё это время готовый mp4 в памяти незачем. Логи по этапам: на
// бесплатном Render процесс может умереть посередине (сон сервиса или нехватка
// памяти), и тогда молчание в чате — единственный симптом. По последней строке
// в логах видно, на чём именно оборвалось.
async function buildVideo(job) {
  console.log(`[видео] сборка ролика: объявлений ${job.items.length} — ${job.collection}`);
  // Название выпуска лежит в самом задании: у дайджеста с сайта оно своё
  // («Топ-5 вакансий · за 2 дня»), и повтор должен собрать ролик тем же.
  const { buffer, credit, coverMs } = await video.build(job.items, job);
  console.log(`[видео] ролик собран: ${buffer.length} байт`);
  job.buffer = buffer;
  // С какого кадра Instagram возьмёт обложку: у студенческого выпуска — первый
  // экран «для студентов», у обычного — первая карточка.
  job.coverMs = coverMs;
  job.caption = video.caption(job.items, credit, job);
}

// Собирает ролик (если ещё не собран) и публикует его в Instagram. Единственная
// площадка, которой нужна очередь: у неё есть видео, которое надо закодировать
// на стороне Meta, и общий с Threads часовой лимит Graph API, который тридцать
// вызовов одного Reels выедают быстро.
// Отказ по суточной норме — отдельной функцией: до сборки и после неё причина
// одна и та же. Потолков три, и назвать надо тот, в который упёрлись: мягкий
// закрывает только ролики (дальше объявление едет картинкой), свой суточный —
// вообще всё обычное, а у платной рекламы он и вовсе площадочный (см. adLimit в
// quota.js). Упёрлись в последние два — остаётся ждать, пока окно сдвинется.
// ceiling — потолок, выше которого этому заданию уже не подняться: у обычного
// объявления свой суточный, у платной рекламы площадочный.
function quotaFailure(ceiling = quota.hardLimit()) {
  const used = quota.used();
  const free = quota.freeAt(ceiling);
  // Часовой пояс называем явно: Render живёт по UTC, и без него срок уезжал на
  // шесть часов назад — в чат приходило «освободится к 19:03» в час ночи.
  const when = free
    ? `, место освободится к ${free.toLocaleString('ru-RU', { timeZone: 'Asia/Bishkek' })}`
    : '';
  // quota — отказ не по ошибке, а потому что места в норме нет: сводка считает
  // его отдельно от «не вышло» (см. summary.js), иначе владелец видел «не вышло
  // 25» и искал поломку там, где ролики просто ждали своей очереди.
  return {
    posted: false,
    quota: true,
    reason:
      used >= ceiling
        ? `суточная норма Instagram выбрана целиком: ${used} из ${ceiling}${when}`
        : `норма на ролики выбрана: ${used} из ${quota.dailyLimit()}${when}`,
  };
}

// Норма занята, а объявление платное: ролик всё равно собираем и оставляем в
// задании — из него его заберёт отчёт и отдаст админу в чат готовым mp4
// (см. reportReel в telegram/bot.js), чтобы рекламу можно было выложить руками,
// не дожидаясь, пока окно сдвинется. Раньше до сборки в этом случае просто не
// доходило, и в чат приходила одна строка об отказе — выкладывать было нечего.
// Только для рекламы: собирать минуту ffmpeg на бесплатном Render ради ролика,
// которого никто не просил, незачем. У рубрики (см. shareRubric) очередь та же,
// что у рекламы, но выкладывать её руками никто не будет.
async function buildForHand(job, failure) {
  if (!job.ad || job.buffer) return failure;
  try {
    await buildVideo(job);
  } catch (err) {
    console.log(`[видео] для ручной публикации не собрался: ${err.message}`);
  }
  return failure;
}

async function deliverInstagram(job) {
  const base = backendUrl();
  if (!base) return { posted: false, reason: 'не задан адрес бэкенда' };

  // Сколько мест в сутках осталось на самом деле, знает Instagram: он считает и
  // публикации руками из приложения, и всё, что мы сделали до перезапуска
  // процесса. Спрашиваем перед каждым роликом — на фоне трёх десятков вызовов,
  // которых стоит сам Reels, один лишний ничего не значит.
  await quota.sync(instagram.publishingLimit);

  // Под каким потолком идём: платная реклама — под площадочным, обычное
  // объявление — под мягким, из-под которого оно ещё может уехать картинкой.
  const ceiling = job.priority ? quota.adLimit() : quota.hardLimit();
  const limit = job.priority ? ceiling : quota.dailyLimit();

  // Место в квоте сначала только смотрим, не занимая: если его нет, ролик и
  // собирать незачем — минута ffmpeg на бесплатном Render уйдёт впустую, — и
  // объявление сразу едет картинкой. Ей место найдётся: у картинки потолок выше
  // (см. hardLimit в quota.js), а стоит она два вызова Graph API вместо трёх
  // десятков.
  if (!quota.left(limit)) {
    const failure = await withImageFallback(job, quotaFailure(ceiling));
    return failure.posted ? failure : buildForHand(job, failure);
  }

  if (!job.buffer) {
    try {
      await buildVideo(job);
    } catch (err) {
      // Сборка — такой же повторяемый шаг, как и публикация: «fetch failed»
      // здесь почти всегда сетевой сбой на музыке или шрифте и сам проходит
      // через несколько минут. Объявления к этому моменту уже на сайте, в
      // Telegram и в Threads — терять Instagram насовсем незачем.
      console.log(`[видео] не собрался: ${err.message}`);
      return withImageFallback(job, { posted: false, reason: `ролик не собрался: ${err.message}` });
    }
  }

  // Место занимаем здесь, вплотную к созданию контейнера: именно контейнер
  // Instagram и считает, и списывать единицу за сборку, которая до Meta могла и
  // не дойти, нельзя. Сборка идёт минуту с лишним — за это время место мог
  // занять другой ролик, поэтому проверяем ещё раз, и снова с той же развилкой
  // на картинку.
  if (!quota.take(limit)) {
    // Ролик к этому моменту уже собран — buildForHand его не тронет, но и не
    // помешает: отдать админу нужно ровно то же самое.
    const failure = await withImageFallback(job, quotaFailure(ceiling));
    return failure.posted ? failure : buildForHand(job, failure);
  }

  // Ссылку выкладываем заново на каждой попытке: с прошлого раза файл мог
  // выветриться из hosting.
  const url = `${base}/api/social/video/${hosting.put(video.fileName(), job.buffer)}`;
  console.log(`[видео] отдаю ссылку ${url}`);
  // Пробный ли ролик (см. trial.js) — решаем один раз на задание: автоповтор
  // того же ролика не должен менять его вид и сдвигать счёт.
  // Реклама, рубрики и дайджесты пробными не бывают: пробного ролика нет в
  // профиле, а рекламодатель ищет свой именно там.
  if (job.trial === undefined) job.trial = job.ad || job.priority || job.digest ? false : trial.next();
  const result = await post('insta', () =>
    instagram.publishReel(url, job.caption, job.coverMs || video.COVER_MS, { trial: job.trial })
  );
  if (!result.posted) return withImageFallback(job, result);
  // Meta могла пометку не принять — тогда ролик вышел обычным (см. instagram.js).
  return job.trial ? { ...result, trial: !instagram.trialRejected() } : result;
}

// Ролик не доехал — пробуем то же объявление обычным постом с картинкой.
// Причин у ролика отказать много: на бесплатном Render ffmpeg умирает по памяти,
// Meta может забраковать или не успеть обработать само видео, а может просто не
// оказаться места в суточной норме. Объявление из-за этого не должно пропасть из
// ленты совсем: карточка рисуется тем же макетом (см. renderStill в card.js),
// подпись остаётся той же, а ни кодирования, ни обработки на стороне Instagram
// картинке не нужно — то есть отпадает ровно то, на чём ролик и споткнулся.
async function withImageFallback(job, failure) {
  // Упор в суточный потолок площадки (2207042) и мёртвый токен (190) картинка не
  // обойдёт: она идёт тем же Graph API от того же аккаунта. Лишняя попытка тут
  // не спасёт объявление, а место в квоте спишет.
  if (failure.hardLimit || failure.code === 190) return failure;

  // Кадр показывает одно объявление. В дайджесте с сайта их пять, в обычном
  // выпуске — до трёх, и подменять такой ролик одной карточкой было бы враньём и
  // подписью, и содержимым. Поэтому пачка уходит каруселью: по картинке на
  // объявление, одной публикацией. Раньше у пачки запасного хода не было, и
  // 6–7 ноября 2026 в сводке стояло «не вышло 25–27»: ролики упирались в норму
  // (40 из 40), а пачки ждали автоповтора часами, пока не выветривались.
  if (!job.items.length) return failure;

  const base = backendUrl();
  if (!base) return failure;

  // Место в квоте — как и у ролика, вплотную к созданию контейнера: Instagram
  // считает именно контейнеры, и неудачная попытка списывает столько же, сколько
  // удачная. Потолок здесь настоящий, а не мягкий: запасной ход и нужен для
  // случая, когда обычного места уже не осталось. У платной рекламы он ещё выше —
  // площадочный, свой суточный её не держит (см. adLimit в quota.js).
  if (!quota.take(job.priority ? quota.adLimit() : quota.hardLimit())) return failure;

  // Карточки рисуем по одной: на бесплатном Render памяти мало, а три кадра
  // подряд — это секунды, не минуты ffmpeg.
  const images = [];
  try {
    // Утренний топ и каруселью открывается тем же кадром-списком, что и ролик:
    // в сетке профиля выпуск должен узнаваться одинаково (см. drawMorning).
    if (job.morning) images.push(await card.renderMorningStill(job.morning));
    for (const item of job.items) images.push(await card.renderStill(item, job));
  } catch (err) {
    console.log(`[картинка] не нарисовалась: ${err.message}`);
    return failure;
  }

  // Подпись собираем свою, а не берём job.caption от ролика: во-первых, ролика
  // могло не быть вовсе (места в норме не нашлось — до сборки не дошли), а
  // во-вторых, у картинки нет музыки, и называть в подписи автора трека, которого
  // в посте не звучит, незачем — отсюда credit = null.
  const caption = video.caption(job.items, null, job);

  const urls = images.map((image) => `${base}/api/social/image/${hosting.put(card.stillName(), image)}`);
  console.log(
    `[картинка] ролик не вышел (${failure.reason}) — ${urls.length > 1 ? `карусель из ${urls.length}` : 'картинка'}: ${urls.join(' ')}`
  );
  const result = await post('insta', () =>
    urls.length > 1 ? instagram.publishCarousel(urls, caption) : instagram.publishImage(urls[0], caption)
  );

  // Не вышло и картинкой — наверх уходит исходная причина отказа ролика: повтор
  // должен заниматься тем же, чем занимался бы без запасного хода. Про картинку
  // дописываем отдельно, иначе в отчёте стояла бы одна ошибка ролика, а в логах
  // — две попытки, и понять, что происходило, стало бы не по чему.
  // Картинка упала уже не из-за нормы — это настоящая ошибка, пометку quota снимаем.
  if (!result.posted) {
    return { ...failure, quota: false, reason: `${failure.reason}; картинкой тоже не вышло: ${result.reason}` };
  }
  return { ...result, asImage: true, asCarousel: urls.length > 1, videoReason: failure.reason };
}

function scheduleInstagram(job, priority = false) {
  return schedule(async () => {
    inFlight += 1;
    try {
      return await deliverInstagram(job);
    } finally {
      inFlight -= 1;
    }
  }, { priority });
}

// Повторная попытка — по кнопке в боте или сама, в фоне (см. AUTO_RETRY_DELAYS
// в telegram/bot.js). Возвращает null, если задание уже выветрилось из памяти —
// тогда публиковать остаётся только вручную — или объявление успели закрыть.
async function retry(id) {
  sweepJobs();
  const job = retryJobs.get(id);
  if (!job) return null;
  const links = job.threadsItem ? [job.threadsItem.link] : (job.items || []).map((item) => item.siteLink);
  if (!job.priority && links.length && (await Promise.all(links.map(isClosed))).every(Boolean)) {
    retryJobs.delete(id);
    return null;
  }

  const result = { instagram: null, threads: null };
  if (job.targets.includes('threads')) {
    // Повтор идёт через ту же очередь, что и обычная публикация: антиспам
    // Threads считает все посты подряд, и повтор без паузы продлил бы ровно ту
    // блокировку, из-за которой первая попытка и не прошла.
    result.threads = await paceThreads(() => post('threads', () => publishToThreads(job.threadsItem)), {
      priority: Boolean(job.priority),
    });
  }
  // Ролика может не быть вовсе: первая попытка могла оборваться ещё на сборке.
  // Пересоберёт его deliverInstagram — там же, где он и нужен.
  // priority у повтора тот же, что и у первой попытки: платное объявление не
  // должно терять место в голове очереди только потому, что площадка отбила
  // его с первого раза, — оно и так вышло позже всех.
  if (job.targets.includes('instagram')) {
    result.instagram = await scheduleInstagram(job, job.priority);
  }

  const failed = job.targets.filter((name) => result[name] && !result[name].posted);
  if (failed.length) {
    // Повторяем в следующий раз только то, что снова не вышло, и даём заданию
    // ещё столько же времени: следующая попытка может случиться не сразу.
    job.targets = failed;
    job.expiresAt = Date.now() + RETRY_TTL_MS;
  } else {
    retryJobs.delete(id);
  }
  return { ...job, ...result, retryId: failed.length ? id : null };
}

// Номеров в постах и роликах нет (владелец, 21.12.2026): попросят убрать объявление — закрываем
// его на сайте, а пост с просмотрами остаётся. Платная реклама — с номером: за звонки и платят.
const bare = (item) => ({ ...item, parsed: forPost(item.parsed) });

// Карточка под постом Threads — страница самого объявления: адрес в тексте там не нажимается.
function cardLink(siteLink) {
  try {
    return new URL(`https://${tag(siteLink, 'threads').replace(/^https?:\/\//, '')}`).href;
  } catch {
    return '';
  }
}

// Собирает и выкладывает ролик по забранной из очереди пачке. Вызывается не из ответа
// на сообщение, а сама по себе, — поэтому отчитывается через reelHandler.
// opts подменяет название выпуска (см. createRenderer в card.js): пусто —
// обычные «Заказы дня», у дайджеста с сайта — свои заголовок, число и концовка.
async function runBatch(batch, opts = {}) {
  const gone = await Promise.all(batch.map((entry) => !opts.digest && !entry.priority && isClosed(entry.siteLink)));
  const entries = batch.filter((_, i) => !gone[i]);
  if (!entries.length) {
    release();
    return;
  }
  const job = {
    items: entries.map(({ ctx, priority, ...item }) => (priority ? item : bare(item))),
    listingType: entries[0].listingType,
    collection:
      opts.collection ||
      card.collectionTitle(entries[0].listingType, entries.length, { students: card.isStudentBatch(entries) }),
    day: opts.day,
    cta: opts.cta,
    digest: Boolean(opts.digest),
    targets: ['instagram'],
    // Платное объявление в пачке. Нужно не только для места в очереди, но и
    // для отказа по норме: рекламе ролик собирают даже тогда, когда публиковать
    // его некуда, — чтобы админ выложил руками (см. buildForHand).
    priority: entries.some((entry) => entry.priority),
    // Ролик целиком рекламный — подпись начинается с пометки (см. adLine в
    // video.js). Реклама едет своим роликом, без попутчиков (см. shareListing),
    // так что смешанной пачки здесь не бывает.
    ad: entries.length > 0 && entries.every((entry) => entry.priority),
  };
  // Зов подписаться — в подписи каждого ролика, кроме рекламного (см. follow.js);
  // у каждого второго вместо него — «мы есть в WhatsApp и Telegram» (см.
  // channels.js). В задании, а не при сборке подписи: повтор выйдет с той же строкой.
  job.follow = job.ad ? '' : channels.instagram(entries[0].siteLink) || follow.line();
  // Реклама едет вперёд остальных: между публикациями в Instagram полторы
  // минуты, и в тихий день их не видно, а на пачке скриншотов платное
  // объявление иначе стояло бы за всеми.
  const instagramResult = await scheduleInstagram(job, job.priority);
  const failed = instagramResult.posted ? [] : ['instagram'];

  if (!reelHandler) return;
  await reelHandler({
    ...job,
    instagram: instagramResult,
    threads: null,
    contexts: entries.map((entry) => entry.ctx),
    retryId: failed.length ? remember(job, failed) : null,
  });
}

// Шабашка: разовый заказ, оплата за день, склад, стройка, уборка. Такие ролики
// смотрят лучше всего, и лучше — по одному на ролик: за 25.11–16.12.2026 медиана
// 492 просмотра у одиночного заказа против 283 у подборки из двух-трёх вакансий,
// и 8 из 9 роликов с объявлениями, набравших от 700 просмотров, — они
// (docs/plans/2026-12-16-instagram-whatsapp.md).
// У студенческих свой синий выпуск, их не трогаем.
const HOT_CATEGORIES = new Set(['Склад и грузчики', 'Стройка и разнорабочие', 'Уборка']);
function isHot({ listingType, parsed }) {
  if (!parsed || parsed.for_students) return false;
  if (listingType === 'order') return true;
  if (listingType !== 'vacancy') return false;
  return HOT_CATEGORIES.has(parsed.category) || Boolean(clean(parsed.budget) && unitText(parsed.budget) === 'DAY');
}
// Сколько шабашек успеет выйти по одной, пока не вышел их срок: выпуск через один
// — их. Больше — едут пачкой: лучше в подборке, чем выброшенными.
const HOT_SOLO_MAX = Math.max(1, Math.floor(QUEUE_TTL_MS / RELEASE_INTERVAL_MS / 2));

// Пачка из очереди (hot — только шабашки или только остальные, size — сколько
// брать). Вакансии — по профессии головы очереди: у всех сорока роликов
// в день была одна шапка «Вакансии дня», а лучше всех смотрят тематические
// (аудит 12 ноября 2026, см. docs/research). Своих на пачку не набралось —
// добираем следующими по очереди: ролик не ждёт, пока наберётся профессия,
// иначе очередь не успевала бы за потоком.
function takeBatch(q, { hot, size = BATCH_SIZE } = {}) {
  const pool = hot === undefined ? q : q.filter((entry) => isHot(entry) === hot);
  const head = pool[0];
  const category = head && head.listingType === 'vacancy' && head.parsed && head.parsed.category;
  const picked = (category ? pool.filter((entry) => entry.parsed && entry.parsed.category === category) : pool).slice(0, size);
  for (const entry of pool) {
    if (picked.length >= size) break;
    if (!picked.includes(entry)) picked.push(entry);
  }
  for (const entry of picked) q.splice(q.indexOf(entry), 1);
  // Порядок поступления — как и без профессии.
  return picked;
}

// Шапка ролика из одной профессии — её название («Склад и грузчики»); смешанный
// и студенческий ролик называются как раньше (см. collectionTitle в card.js).
function batchTitle(entries) {
  const first = entries[0];
  if (!first || first.listingType !== 'vacancy' || card.isStudentBatch(entries)) return undefined;
  const category = first.parsed && first.parsed.category;
  if (!category || category === 'Другое') return undefined;
  return entries.every((entry) => entry.parsed && entry.parsed.category === category) ? category : undefined;
}

// Ролик выходит по часам, а не по наполнению очереди (см. RELEASE_INTERVAL_MS).
// За один раз — одна пачка, и берём её у того типа, чьё объявление ждёт дольше
// всех: иначе оживлённая очередь заказов не давала бы выйти единственной за
// день вакансии. Неполная пачка уезжает так же, как полная, — в этом и смысл
// расписания: ничто не ждёт компанию дольше своего срока.
//
// Шабашки идут первыми и по одной (см. isHot), через выпуск — остальные: иначе
// они не дождались бы очереди вовсе. Платного здесь не бывает: оно уезжает сразу,
// мимо расписания (см. shareListing).
//
// Намеренно без await: сборка и обработка на стороне Meta занимают минуты, а
// таймер должен вернуться сразу.
let lastWasHot = false;
function release() {
  dropStale();
  // Чья пачка ждёт дольше всех — среди шабашек или среди остальных.
  const oldest = (hot) =>
    [...waiting.values()]
      .map((q) => ({ q, own: q.filter((entry) => isHot(entry) === hot) }))
      .filter(({ own }) => own.length)
      .sort((a, b) => a.own[0].at - b.own[0].at)[0];
  const hotQueue = oldest(true);
  const restQueue = oldest(false);
  if (!hotQueue && !restQueue) return 0;
  const hot = Boolean(hotQueue) && !(lastWasHot && restQueue);
  lastWasHot = hot;
  const { q, own } = hot ? hotQueue : restQueue;
  const entries = takeBatch(q, { hot, size: hot && own.length <= HOT_SOLO_MAX ? 1 : BATCH_SIZE });
  runBatch(entries, { collection: batchTitle(entries) }).catch((err) => console.error('Автопостинг (ролик):', err));
  return entries.length;
}

// Расписание живёт, пока жив процесс. Перезапуск Render теряет вместе с ним и
// саму очередь — объявления из неё к этому моменту уже на сайте, в канале и в
// Threads, так что терять нечего.
let releaseTimer = null;

function startReleases() {
  if (releaseTimer || !instagram.isConfigured()) return;
  releaseTimer = setInterval(release, RELEASE_INTERVAL_MS);
  // Таймер не должен сам по себе держать процесс живым: его держит express.
  releaseTimer.unref();
  console.log(
    `[очередь роликов] выпуск раз в ${Math.round(RELEASE_INTERVAL_MS / 60000)} мин, до ${BATCH_SIZE} объявлений в ролике`
  );
}

// Сколько минут до ближайшего выпуска — для ответа в чат. Точность тут не
// важна: человеку нужно понять, ждать ему минуты или часы.
function nextReleaseInMin() {
  if (!releaseTimer) return 0;
  return Math.max(1, Math.round(RELEASE_INTERVAL_MS / 60000));
}

// Выпускает ролик из того, что уже стоит в очереди, не дожидаясь полной пачки.
// При BATCH_SIZE = 1 очередь пуста почти всегда — объявление забирают сразу, — и
// команда нужна разве что когда ролик не уехал по сбою. Смысл она сохраняет на
// случай возврата к пачкам: тогда тип, которого приходит по одному в день, снова
// не доедет до Instagram сам, и админ скажет «выпускай что есть».
//
// Возвращает, сколько объявлений уехало, — 0 значит «очередь этого типа пуста».
function flushNow(listingType) {
  dropStale();
  const q = queueFor(listingType);
  if (!q.length) return 0;
  // Больше пачки не берём даже по команде: BATCH_SIZE — это не только квота, но
  // и длина ролика, а лишнее пусть дожидается своего выпуска.
  const entries = takeBatch(q);
  // Намеренно без await, как и в flush: сборка и обработка на стороне Meta —
  // это минуты, а ответить на команду надо сразу.
  runBatch(entries, { collection: batchTitle(entries) }).catch((err) =>
    console.error('Автопостинг (ролик по команде):', err)
  );
  return entries.length;
}

// Ролик-дайджест: подборка уже опубликованного с сайта (см. digestRepo), а не
// того, что админ только что прислал. В очередь по типу не встаёт — она копит
// новые объявления, а здесь пачка готова целиком, — но дальше едет ровно той же
// дорогой: та же очередь публикаций, та же суточная квота, тот же отчёт через
// onReel и та же кнопка повтора. Возвращает false, если Instagram не настроен:
// собирать ролик, которому некуда ехать, незачем.
function shareDigest(items, opts, ctx) {
  if (!instagram.isConfigured()) return false;
  const entries = items.map((item) => ({ ...item, ctx }));
  // Намеренно без await: сборка пяти карточек и обработка на стороне Meta —
  // это минуты, а ответить на нажатие кнопки надо сразу.
  runBatch(entries, { ...opts, digest: true }).catch((err) =>
    console.error('Автопостинг (дайджест):', err)
  );
  return true;
}

// Готовая реклама: ролик или картинку прислали уже собранными (см. publishRawAd
// в telegram/bot.js), и наше дело — только довезти их до площадки. Ни сборки, ни
// макета, ни очереди по типам здесь нет: собирать нечего, а подпись «Заказ дня»
// на чужом ролике была бы враньём.
//
// Место в суточной норме берём по потолку площадки: свой суточный потолок
// придерживает обычные объявления, чтобы лента не превращалась в поток, а за
// рекламу заплатили — ждать сутки она не должна (см. adLimit в quota.js).
async function deliverRawMedia(job) {
  const base = backendUrl();
  if (!base) return { posted: false, reason: 'не задан адрес бэкенда' };

  await quota.sync(instagram.publishingLimit);
  if (!quota.take(quota.adLimit())) return quotaFailure(quota.adLimit());

  const isVideo = job.kind === 'video';
  // Instagram приходит за файлом сам, по ссылке: выкладываем наружу на двадцать
  // минут тем же способом, что и собранные ролики.
  const name = hosting.put(isVideo ? video.fileName() : `ad-${Date.now().toString(36)}.jpg`, job.buffer);
  const url = `${base}/api/social/${isVideo ? 'video' : 'image'}/${name}`;
  console.log(`[реклама] отдаю ссылку ${url}`);

  return post('insta', () =>
    isVideo
      ? instagram.publishReel(url, job.caption, video.COVER_MS)
      : instagram.publishImage(url, job.caption)
  );
}

// Реклама «как есть» на площадки. Возвращает расписку о приёме и обещание
// (done), которое сбудется, когда Instagram ответит: между публикациями
// полторы минуты, столько ждать ответом на сообщение нельзя.
//
// text — подпись рекламодателя, siteLink — адрес карточки на сайте. Подписи
// собираются здесь, для каждой площадки своя: Instagram берёт её целиком, а в
// Threads влезает пятьсот знаков (см. threadsCaption в video.js).
function shareMedia({ kind, buffer, text = '', siteLink = '', title = 'реклама' }, ctx, { priority = false } = {}) {
  const skipped = [];
  const result = { skipped, done: Promise.resolve(null) };
  const ad = Boolean(priority);

  // Раньше в Threads уходила одна подпись, текстом: «картинок он от нас не
  // принимает». Принимает — и для рекламы это главное: за неё платят, чтобы её
  // увидели, и ролик или макет рекламодателя должны выйти там такими, какими
  // их прислали. Рекламу у Шабашки заказывают именно в Threads.
  if (!threads.isConfigured()) skipped.push('threads');
  else {
    result.threadsQueued = true;
    result.threadsWaiting = scheduleThreads(
      { text: video.threadsCaption(text, tag(siteLink, 'threads'), { ad }), media: { kind, buffer } },
      title,
      { ...ctx, ad },
      priority
    );
  }

  if (!instagram.isConfigured()) {
    skipped.push('instagram');
    return result;
  }

  const caption = adCaption(text, siteLink, ad);
  result.instagramQueued = true;
  result.caption = caption;
  result.done = scheduleAdInstagram(async () => ({ kind, buffer }), caption, { priority });
  return result;
}

// Подпись рекламы в Instagram: пометка «реклама», текст рекламодателя, ссылка.
const adCaption = (text, siteLink, ad = true) => [ad && video.adLine(), text, siteLink].filter(Boolean).join('\n\n').trim();

// Реклама «как есть» в общей очереди Instagram — и при выходе, и при поднятии.
// load отдаёт { kind, buffer } и зовётся в самом задании.
function scheduleAdInstagram(load, caption, { priority = false } = {}) {
  return schedule(
    async () => {
      inFlight += 1;
      try {
        return await deliverRawMedia({ ...(await load()), caption });
      } finally {
        inFlight -= 1;
      }
    },
    { priority }
  );
}

// Один пост в Threads: текстом, картинкой или роликом. Файл выкладываем наружу
// здесь, вплотную к публикации, а не когда объявление встало в очередь: между
// постами до десяти минут, а ссылка живёт двадцать (см. hosting.js), и перед
// рекламой в очереди может стоять несколько других.
//
// Не вышло с файлом — пробуем тем же текстом: реклама без картинки лучше, чем
// реклама, которой нет. Упор в антиспам (подкод 2207051) не обходим — вторая
// попытка его только продлит.
async function publishToThreads(item) {
  const opts = {
    topicTag: THREADS_TOPIC_TAG,
    ...(item.onStory ? { onStory: item.onStory } : {}),
    ...(item.link ? { link: item.link } : {}),
  };
  const base = backendUrl();

  let media = null;
  if (base && item.media && item.media.buffer) {
    const isVideo = item.media.kind === 'video';
    const name = hosting.put(isVideo ? video.fileName() : card.stillName(), item.media.buffer);
    media = { isVideo, url: `${base}/api/social/${isVideo ? 'video' : 'image'}/${name}` };
  } else if (base && item.card) {
    try {
      const image = await card.renderStill(item.card, {});
      media = { isVideo: false, url: `${base}/api/social/image/${hosting.put(card.stillName(), image)}` };
    } catch (err) {
      console.log(`[threads] карточка не нарисовалась (${err.message}) — пост уйдёт текстом`);
    }
  }

  if (media) {
    try {
      return media.isVideo
        ? await threads.publishVideo(media.url, item.text, opts)
        : await threads.publishImage(media.url, item.text, opts);
    } catch (err) {
      if (net.isHardLimit(err) || !item.text) throw err;
      console.log(`[threads] с ${media.isVideo ? 'роликом' : 'картинкой'} не вышло (${err.message}) — публикую текстом`);
    }
  }
  return threads.publishText(item.text, opts);
}

// Ставит пост в очередь Threads и отчитывается сам, когда до него дошло: между
// постами до десяти минут, столько ждать ответом на сообщение нельзя.
// item — { text, media?: { kind, buffer }, card?: { parsed, listingType } }.
// Текст уходит в отчёт: по нему рекламу потом можно выложить ещё раз
// (см. adTracker.js).
function scheduleThreads(item, title, ctx, priority = false) {
  const skip = priority ? null : async () => ((await isClosed(item.link)) ? CLOSED : null);
  paceThreads(() => post('threads', () => publishToThreads(item)), { priority, skip })
    .then(async (result) => {
      const retryId = result.posted || result.closed ? null : remember({ threadsItem: item, priority }, ['threads']);
      if (threadsHandler) await threadsHandler({ ...result, title, ctx, retryId, text: item.text });
    })
    .catch((err) => console.error('Автопостинг (threads):', err));
  return paceThreads.queued({ priority });
}

// Пост только в Threads — для повтора рекламы, которая недобирает просмотры
// (см. кнопку «поднять» в telegram/bot.js). В Instagram повтор не идёт: там у
// нас потолок постов в сутки, а гарантию просмотров мы даём по Threads.
function postToThreads(item, title, ctx, { priority = true } = {}) {
  if (!threads.isConfigured()) return null;
  return scheduleThreads(item, title, ctx, priority);
}

// Поднятие рекламы по расписанию (см. telegram/adRaises.js): тот же пост ещё
// раз — в Threads и в Instagram, без очереди, как и сама реклама. Итог отдаём
// тому, кто поднимал, а не в onThreads: сообщение о каждом из шести поднятий
// было бы шумом в чате, их считает сводка. card — объявление для картинки,
// когда своего файла у рекламы нет: Instagram без картинки пост не примет.
// threads / instagram — поднимать ли там; null в ответе — не поднимали.
async function raiseAd({
  text = '',
  threadsText = '',
  media = null,
  card: cardData = null,
  siteLink = '',
  threads: toThreads = true,
  instagram: toInstagram = true,
}) {
  // Карточку рисуем один раз на обе площадки и только когда до неё дошло.
  let still = null;
  const image = () => (still = still || card.renderStill(cardData, {}));

  // Текст поста отдаём наверх: если кампании у рекламы ещё нет, этот пост для
  // неё первый, и по его тексту выйдут следующие (см. adRaises.share).
  const caption = threadsText || video.threadsCaption(text, tag(siteLink, 'threads'), { ad: true });
  const toThreadsDone = async () => {
    if (!toThreads) return null;
    if (!threads.isConfigured()) return { posted: false, reason: 'Threads не подключён' };
    const result = await paceThreads(
      () =>
        post('threads', async () => {
          // Карточка не нарисовалась — пост уйдёт текстом, как в publishToThreads.
          const buffer = !media && cardData ? await image().catch(() => null) : null;
          return publishToThreads({ text: caption, media: media || (buffer && { kind: 'image', buffer }) });
        }),
      { priority: true }
    );
    return { ...result, text: caption };
  };

  const toInstagramDone = async () => {
    if (!toInstagram) return null;
    if (!instagram.isConfigured()) return { posted: false, reason: 'Instagram не подключён' };
    if (!media && !cardData) return { posted: false, reason: 'нечего показать: у рекламы нет ни файла, ни карточки' };
    return scheduleAdInstagram(async () => media || { kind: 'image', buffer: await image() }, adCaption(text, siteLink), {
      priority: true,
    }).catch((err) => ({ posted: false, reason: err.message }));
  };

  const [threadsResult, instagramResult] = await Promise.all([toThreadsDone(), toInstagramDone()]);
  return { threads: threadsResult, instagram: instagramResult };
}

// Свой продукт (см. telegram/products.js): текст и фото или видео — в Threads
// и в Instagram. Видео — роликом в Threads и Reels в Instagram. Одно фото —
// пост картинкой, несколько — каруселью, без фото и видео — в Threads текстом,
// а в Instagram никак: без картинки он поста не примет.
//
// Место в очередях — как у платной рекламы: на продуктах админ зарабатывает.
// В конце общей очереди Threads продукт стоял за всеми объявлениями из групп:
// при посте раз в десять минут полсотни объявлений впереди — это восемь часов,
// и перезапуск Render стирал очередь раньше, чем до продукта доходило. А в
// Instagram упирался в свою суточную норму, которую выбирают ролики объявлений.
// Теперь он встаёт перед обычными и идёт под потолком площадки (см. adLimit в
// quota.js).
// Промежутки между постами те же: они держат антиспам площадок, и обгонять их
// нельзя никому. Фото выкладываем наружу в самом задании, вплотную к
// публикации, — ссылка живёт двадцать минут. Ролик присылают готовым, как
// рекламу, и площадки берут его как есть — перекодировать незачем.
//
// Возвращает обещание { threads, instagram } — оба в форме post().
// Для услуги (см. telegram/serviceShare.js): caption — своя подпись в Instagram, link — нажимаемая карточка под
// текстовым постом Threads (услугу сняли, пока ждали очереди, — не выходит), targets — куда.
async function shareProduct({ text, caption = text, link = '', threadsImages = [], instagramImages = [], video: clip = null, targets = ['threads', 'instagram'] }) {
  const base = backendUrl();
  // Одно фото — пост картинкой, несколько — каруселью.
  const publishPhotos = (api, buffers, words) => {
    const urls = buffers.map((buffer) => `${base}/api/social/image/${hosting.put(card.stillName(), buffer)}`);
    return urls.length > 1 ? api.publishCarousel(urls, words) : api.publishImage(urls[0], words);
  };
  const skip = async () => (await isClosed(link)) && CLOSED;
  const clipUrl = () => `${base}/api/social/video/${hosting.put(video.fileName(), clip)}`;
  const what = clip ? 'видео' : 'фото';

  const toThreads = async () => {
    if (!threads.isConfigured()) return { posted: false, reason: 'Threads не подключён' };
    if ((clip || threadsImages.length) && !base) {
      return { posted: false, reason: `не задан адрес бэкенда — ${what} Threads не забрать` };
    }
    const publish = () => {
      if (clip) return threads.publishVideo(clipUrl(), text);
      if (threadsImages.length) return publishPhotos(threads, threadsImages, text);
      return link ? publishToThreads({ text, link }) : threads.publishText(text);
    };
    return paceThreads(() => post('threads', publish), { priority: true, skip });
  };

  const toInstagram = async () => {
    if (!instagram.isConfigured()) return { posted: false, reason: 'Instagram не подключён' };
    if (!clip && !instagramImages.length) return { posted: false, reason: 'без фото и видео Instagram пост не принимает' };
    if (!base) return { posted: false, reason: `не задан адрес бэкенда — ${what} Instagram не забрать` };
    return schedule(
      async () => {
        await quota.sync(instagram.publishingLimit);
        if (!quota.take(quota.adLimit())) return quotaFailure(quota.adLimit());
        return post('insta', () =>
          clip ? instagram.publishReel(clipUrl(), caption, video.COVER_MS) : publishPhotos(instagram, instagramImages, caption)
        );
      },
      { priority: true, skip }
    );
  };

  const jobs = { threads: toThreads, instagram: toInstagram };
  return Object.fromEntries(await Promise.all(targets.map(async (name) => [name, await jobs[name]()])));
}

// Рубрика (см. telegram/rubrics.js): подборка из базы по расписанию — пост в
// Threads и, если есть объявления для кадров, ролик в Instagram. Обе очереди —
// как у рекламы: «в 9:00» за потоком объявлений из групп превратилось бы в
// «к обеду», а ролик не должен ждать места в своей суточной норме. Пометки
// «реклама» нет: это наша подборка, — зато есть строка «подпишись».
// Возвращает { threads, instagram } в форме post(); null — туда не шли. Не вышло — с
// retryId: повторяет сам выпуск (см. retryLater в telegram/rubrics.js).
// morning — кадр-список «Утро на Шабашке» первым в ролике (см. drawMorning в
// card.js); есть только у утреннего топа. onStory — положить пост Threads ещё и в
// историю Instagram (см. publish в threads.js); итог приходит туда же. chat — короткий
// адрес WhatsApp-группы для подписи ролика; пусто — группы нет. link — куда ведёт
// нажимаемая карточка под постом Threads.
async function shareRubric({ text, items = [], collection, cta, morning, onStory, link, chat = '' }) {
  const orRetry = (result, job, name) => (result.posted ? result : { ...result, retryId: remember(job, [name]) });
  const toThreads = async () => {
    if (!threads.isConfigured()) return null;
    const threadsItem = { text, onStory, link };
    const result = await paceThreads(() => post('threads', () => publishToThreads(threadsItem)), { priority: true });
    return orRetry(result, { threadsItem, priority: true }, 'threads');
  };
  const toInstagram = async () => {
    if (!instagram.isConfigured() || !items.length) return null;
    const job = {
      items: items.map(bare),
      listingType: items[0].listingType,
      collection,
      cta,
      ...(morning ? { morning } : {}),
      digest: true,
      targets: ['instagram'],
      priority: true,
      ad: false,
      follow: follow.line(),
      crosspost: [channels.chatLine(chat), follow.THREADS_LINE].filter(Boolean).join('\n'),
    };
    return orRetry(await scheduleInstagram(job, true), job, 'instagram');
  };
  const [threadsResult, instagramResult] = await Promise.all([toThreads(), toInstagram()]);
  return { threads: threadsResult, instagram: instagramResult };
}

// История в Instagram (см. telegram/stories.js). Идёт под площадочной нормой, как
// рубрика: живёт она сутки, и ждать места ей нельзя. null — Instagram не настроен.
async function shareStory(image) {
  if (!instagram.isConfigured()) return null;
  const base = backendUrl();
  if (!base) return { posted: false, reason: 'не задан адрес бэкенда — картинку Instagram не забрать' };
  return schedule(
    async () => {
      await quota.sync(instagram.publishingLimit);
      if (!quota.take(quota.adLimit())) return quotaFailure(quota.adLimit());
      const url = `${base}/api/social/image/${hosting.put(card.stillName(), image)}`;
      return post('insta', () => instagram.publishStory(url));
    },
    { priority: true }
  );
}

// Объявление уходит в Threads по одному и текстом, а в очередь на ролик — ждать
// компанию. Threads пачками не собираем: своей квоты Instagram он не тратит,
// лимиты у него заметно щедрее, и отдельными постами объявление и находят
// чаще, и появляется оно там раньше.
// priority — платная реклама (/ad в боте): ставим её перед теми, кто ещё ждёт
// своей очереди на площадку. Промежутки между постами при этом не трогаем —
// они защищают от антиспама Threads и от часового лимита Instagram, и обгонять
// их нельзя никому.
// repeat — строка «🔁 Снова ищут · впервые …» у повтора (см. publish в
// telegram/imports.js). Повтор идёт в Threads с этой пометкой, а в очередь
// Instagram не встаёт: там суточная норма, и место займёт новое объявление.
// chat — прямая ссылка на WhatsApp-группу для зова под постом (см. channels.js).
async function shareListing(parsed, listingType, siteLink, ctx, { priority = false, repeat = '', chat = '' } = {}) {
  const skipped = [];
  const result = { threads: null, skipped, batchSize: BATCH_SIZE };

  if (threads.isConfigured()) {
    // Ссылка — с меткой Threads (см. sourceTag.js): иначе Метрика пишет такой
    // заход в «прямые». Подписка в бота (см. subLine.js) — вместо «Все N за
    // сутки» и не рядом с «подпишись»: два зова в одном посте спорят.
    const followLine = priority ? '' : follow.next();
    const subscribe = priority || followLine ? '' : subLine.line(listingType, parsed, siteLink);
    // Где нет ни «подпишись», ни подписки в бота, — иногда зов в WhatsApp-канал и
    // Telegram-группу (см. channels.js) вместо «Все N за сутки».
    const channelLine = priority || followLine || subscribe ? '' : channels.next(siteLink, chat);
    const text = video.threadsText(priority ? parsed : forPost(parsed), listingType, tag(siteLink, 'threads'), {
      ad: priority,
      follow: followLine,
      more: priority ? '' : subscribe || channelLine || more.line(listingType, siteLink),
      repeat: priority ? '' : repeat,
    });
    const withCard = THREADS_CARDS === 'all' || (THREADS_CARDS === 'ads' && priority);
    result.threadsQueued = true;
    result.threadsWaiting = scheduleThreads(
      { text, card: withCard ? { parsed: priority ? parsed : forPost(parsed), listingType } : null, link: cardLink(siteLink) },
      parsed.title,
      // card в ctx — чтобы повтор рекламы (кнопка «поднять») вышел таким же
      // постом, как первый: с той же карточкой или тем же текстом.
      { ...ctx, ad: priority, card: withCard ? { parsed, listingType } : null },
      priority
    );
  } else {
    skipped.push('threads');
    console.log('[threads] не настроен — пропускаю');
  }

  if (repeat && !priority) {
    result.repeatSkipped = true;
  } else if (instagram.isConfigured()) {
    // at — когда объявление встало в очередь: по нему выбирается, чья пачка
    // выезжает следующей, и по нему же очередь чистится от просроченных.
    const entry = { parsed, listingType, siteLink, ctx, priority, at: Date.now() };
    // Реклама едет своим роликом, без попутчиков и без расписания: за неё
    // заплатили, и ни ждать два с половиной часа, ни делить ролик с чужими
    // объявлениями она не должна — рекламодатель платит за свой пост.
    if (priority) runBatch([entry]).catch((err) => console.error('Автопостинг (реклама):', err));
    else queueFor(queueKey(listingType, parsed)).push(entry);
    result.queued = true;
    // Название с оглядкой на размер пачки: ролик из одного объявления называется
    // «Вакансия дня», и обещать в ответе «Вакансии дня» нельзя — в Instagram
    // уедет не то, что написано в чате.
    result.collection = card.collectionTitle(queueKey(listingType, parsed), isHot(entry) ? 1 : BATCH_SIZE);
  } else {
    skipped.push('instagram');
    console.log('[instagram] не настроен — пропускаю');
  }

  // Ненастроенную площадку раньше пропускали молча — и молчание нельзя было
  // отличить от «всё хорошо». Отдаём её наверх отдельно от провалов: повторять
  // тут нечего, дело не в сбое, а в незаданных переменных окружения.
  if (skipped.length === 2) result.reason = 'Ни Threads, ни Instagram не настроены';

  // Сколько объявлений этого типа ждёт ролика вместе с этим и когда выйдет
  // ближайший: объявление больше не уезжает в ту же секунду, и сказать об этом
  // надо прямо, иначе молчание Instagram читается как сбой.
  result.waiting = queueFor(queueKey(listingType, parsed)).length;
  result.releaseInMin = nextReleaseInMin();

  // Реклама уже уехала сама (см. выше) — ни очереди, ни расписания у неё нет.
  if (priority) {
    result.waiting = 0;
    result.releaseInMin = 0;
  }

  return result;
}

// Настоящие суточные нормы обеих площадок — для команды /limits в боте. Числа
// считает Meta, а не мы, и у каждой площадки они свои: у Instagram сотня на все
// публикации разом (ролики, картинки, карусели — один общий счётчик), у Threads
// двести пятьдесят только на посты. Ходим сюда по требованию: коду это не нужно,
// нужно человеку.
//
// Отказ одной площадки не должен прятать числа другой, поэтому ошибку каждой
// заворачиваем отдельно; ненастроенная площадка отдаёт null — про неё в отчёте
// сказать нечего.
// Подтянуть в счётчик настоящее число публикаций — для /stats. Показывать там
// догадку, когда точное число стоит одного вызова, незачем; ошибку sync глотает
// сам и оставляет прежний счётчик.
const syncQuota = () => quota.sync(instagram.publishingLimit);

// Подписчики на сейчас — для сводки (см. telegram/summary.js). Площадка, которая
// не настроена или не ответила, отдаёт null: сводка обойдётся без её числа.
async function followers() {
  const ask = (platform) => (platform.isConfigured() ? platform.followers().catch(() => null) : null);
  const [th, ig] = await Promise.all([ask(threads), ask(instagram)]);
  return { threads: th, instagram: ig };
}

async function limits() {
  const ask = (platform) =>
    platform.isConfigured()
      ? platform.publishingLimit().catch((err) => ({ error: err.message }))
      : null;
  const [ig, th] = await Promise.all([ask(instagram), ask(threads)]);
  return { instagram: ig, threads: th };
}

// Снять объявление с площадок. Зовётся, когда автор нашёл работника и попросил
// убрать объявление: висит оно в четырёх местах сразу, и снятое с одного сайта
// по-прежнему приводит людей к закрытой вакансии.
//
// В Threads пост удаляем сами. Ролик в Instagram — нет: удаление медиа Meta даёт
// только приложениям на Facebook Login с разрешением instagram_manage_contents,
// а мы работаем через Instagram Login. Поэтому возвращаем ссылку на пост — в
// приложении это два касания вместо поисков ролика в ленте.
//
// Ни один отказ не считается провалом всего снятия: с сайта объявление к этому
// моменту уже убрано, и оборванный запрос к Meta не повод об этом молчать.
async function unpublish({ threadsPostId, instagramMediaId }) {
  const result = { threads: null, instagram: null };

  if (threadsPostId && threads.isConfigured()) {
    try {
      await threads.remove(threadsPostId);
      result.threads = { removed: true };
    } catch (err) {
      // Не удалили — даём ссылку, чтобы удалить руками. Чаще всего это отказ по
      // правам: удаление требует разрешения threads_delete, которого у старых
      // токенов нет, а ссылку отдаёт и токен без него.
      const link = await threads.permalink(threadsPostId).catch(() => '');
      result.threads = {
        removed: false,
        reason: err.message,
        permission: threads.isPermissionError(err),
        link,
      };
    }
  }

  if (instagramMediaId && instagram.isConfigured()) {
    try {
      result.instagram = { link: await instagram.permalink(instagramMediaId) };
    } catch (err) {
      result.instagram = { link: '', reason: err.message };
    }
  }

  return result;
}

// Что написано в постах сейчас: { threads, instagram }, у каждого { text, link }. null — не спросить
// (площадка не настроена, поста нет) или не ответила.
async function postTexts({ threadsPostId, instagramMediaId }) {
  const read = async (site, id) => (id && site.isConfigured() ? site.postText(id).catch(() => null) : null);
  const [forThreads, forInstagram] = await Promise.all([read(threads, threadsPostId), read(instagram, instagramMediaId)]);
  return { threads: forThreads, instagram: forInstagram };
}

module.exports = {
  postTexts,
  queueKey,
  shareListing,
  shareMedia,
  shareProduct,
  shareRubric,
  shareStory,
  raiseAd,
  postToThreads,
  unpublish,
  shareDigest,
  flushNow,
  startReleases,
  release,
  nextReleaseInMin,
  limits,
  followers,
  syncQuota,
  retry,
  onReel,
  onThreads,
  setOpenCheck,
  pending,
  queued,
  queuedByType,
  collectionTitle: card.collectionTitle,
  threadsQueued: (opts) => paceThreads.queued(opts),
  quota,
  tokens,
  adTracker,
  leads,
  threadsConfigured: () => threads.isConfigured(),
  adLine: () => video.adLine(),
  accountInsights: (range) => threads.accountInsights(range),
  threadsPermalink: (id) => threads.permalink(id),
  threadsInsights: (id) => threads.insights(id),
  instagramPermalink: (id) => instagram.permalink(id),
  isPermissionError: (err) => threads.isPermissionError(err),
  BATCH_SIZE,
  RELEASE_INTERVAL_MIN: Math.round(RELEASE_INTERVAL_MS / 60000),
  THREADS_INTERVAL_MIN: Math.round(THREADS_INTERVAL_MS / 60000),
  router: hosting.router,
};
