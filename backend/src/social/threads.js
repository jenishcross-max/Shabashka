// Публикация в Threads и всё, что вокруг неё: картинки и видео рекламы,
// статистика постов для отчёта рекламодателю, ответы под постами.
// API отдельное от инстаграмного: свой хост, свой идентификатор профиля и свой
// токен, даже если аккаунт Threads заведён на том же Instagram.
const { sleep, isRetryable, isHardLimit, withRetry, TIMEOUT_MS } = require('./net');
const tokens = require('./tokens');

const USER_ID = process.env.THREADS_USER_ID || '';
const HOST = 'graph.threads.net';
const VERSION = 'v1.0';

// Пауза перед повторной проверкой контейнера при сорвавшейся публикации
// (см. publishContainer).
const RETRY_CHECK_DELAY_MS = 5000;

// «Объект не найден» на публикации: контейнер уже FINISHED, но публикация его ещё не видит. Поста при таком ответе
// нет точно, поэтому тот же контейнер пробуем снова. Так 1 января 2027 не вышел утренний пост с картинкой.
const NOT_SEEN_SUBCODE = 4279009;
const NOT_SEEN_RETRIES = 3;

// Meta просит подождать, прежде чем публиковать контейнер. Текстовый пост почти
// всегда готов сразу, поэтому не спим фиксированные полминуты, а спрашиваем
// статус. Картинке нужно чуть больше, видео — заметно больше: Meta его
// перекодирует у себя.
//
// Первый раз спрашиваем не сразу, а через паузу: свежий контейнер Meta называет
// FINISHED раньше, чем его видят публикация и карусель. 14 октября так упали
// карусель Scroll Book («дети недействительны») и обычный пост («объект не
// найден») — оба через секунду после FINISHED на первой проверке, а
// контейнеры, проверенные через паузу, не падали ни разу.
const STATUS_INTERVAL_MS = 5000;
const STATUS_ATTEMPTS = { TEXT: 6, IMAGE: 12, VIDEO: 36, CAROUSEL: 12 };

// Сколько картинок Meta принимает в одной карусели.
const CAROUSEL_MAX = 20;

// Тег темы у Threads один на пост — второй и дальше в тексте становятся просто
// словами с решёткой. Так и выглядели наши посты: «шабашка #вакансиибишкек
// #жумуш», где первое слово стало тегом, а остальное осталось хвостом, который
// только занимал место у описания. Теперь тег уходит отдельным полем, а текст
// остаётся чистым. Ограничения Meta: от 1 до 50 знаков, без точки и амперсанда.
function cleanTag(tag) {
  const clean = String(tag || '')
    .replace(/^#+/, '')
    .replace(/[.&]/g, '')
    .trim()
    .slice(0, 50);
  return clean || '';
}

function isConfigured() {
  return Boolean(USER_ID && tokens.get('threads'));
}

// Отказ по правам: у токена нет нужного разрешения (threads_manage_insights,
// threads_read_replies). Повторять такое бесполезно, а сказать об этом админу
// надо один раз и понятными словами — см. permissionHint.
function isPermissionError(err) {
  return Boolean(err) && (err.code === 10 || err.code === 200 || /permission/i.test(err.message || ''));
}

// step — что именно делали: Meta на половину отказов отвечает «An unknown error
// occurred» и больше ничем, и такую строку без шага, кода и трейса не с чем
// сопоставить. fbtrace_id — единственное, по чему Meta потом найдёт сам запрос.
async function call(step, method, path, params) {
  const url = new URL(`https://${HOST}/${VERSION}/${path}`);
  const body = new URLSearchParams({ ...params, access_token: tokens.get('threads') });

  // Токен и параметры у DELETE идут строкой запроса, как у GET: тела у него нет.
  const inUrl = method === 'GET' || method === 'DELETE';
  const res = await fetch(inUrl ? `${url}?${body}` : url, {
    method,
    body: inUrl ? undefined : body,
    // Срок нужен, чтобы зависший запрос не держал очередь постов (см. net.js).
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    const e = data.error || {};
    const detail = [
      e.code ? `код ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''}` : '',
      e.fbtrace_id ? `трейс ${e.fbtrace_id}` : '',
    ].filter(Boolean);
    const err = new Error(
      `${step}: ${e.error_user_msg || e.message || res.status}${detail.length ? ` (${detail.join(', ')})` : ''}`
    );
    // По коду решаем, повторять ли: см. isTransientApiError в net.js.
    err.code = e.code;
    err.subcode = e.error_subcode;
    err.permission = isPermissionError(err);
    throw err;
  }
  return data;
}

// Всё, кроме самой публикации, повторяем сразу: наружу эти запросы ничего не
// выкладывают, так что и сетевой обрыв, и временный отказ Meta здесь безобидны.
const safeCall = (step, method, path, params) =>
  withRetry('threads', 3, () => call(step, method, path, params), isRetryable);

function statusOf(creationId) {
  return safeCall('статус поста', 'GET', creationId, { fields: 'status,error_message' });
}

// Ждём, пока контейнер станет FINISHED. Публикация неготового отвечает тем же
// «An unknown error occurred», то есть ничем.
async function waitReady(creationId, attempts) {
  for (let i = 0; i < attempts; i += 1) {
    await sleep(STATUS_INTERVAL_MS);
    let status;
    let message;
    try {
      ({ status, error_message: message } = await statusOf(creationId));
    } catch (err) {
      // Статус — вспомогательный запрос. Не ответил — публикуем как раньше,
      // сразу: отказаться от поста из-за неудачной проверки было бы хуже.
      console.log(`[threads] статус контейнера ${creationId} не узнать (${err.message})`);
      return 'UNKNOWN';
    }
    console.log(`[threads] контейнер ${creationId}: ${status}`);
    if (status === 'FINISHED' || status === 'PUBLISHED') return status;
    if (status === 'ERROR' || status === 'EXPIRED') {
      throw new Error(`пост не принят (${status}${message ? `: ${message}` : ''})`);
    }
  }
  throw new Error('пост слишком долго готовится');
}

// Повтор публикации мог бы выложить второй такой же пост, поэтому перед ним
// сначала смотрим, не опубликовался ли контейнер с первого раза.
async function publishContainer(creationId, onAnswer = () => {}, notSeen = NOT_SEEN_RETRIES) {
  try {
    const answer = await call('публикация', 'POST', `${USER_ID}/threads_publish`, { creation_id: creationId });
    onAnswer(answer);
    return answer.id;
  } catch (err) {
    if (err.subcode === NOT_SEEN_SUBCODE && notSeen > 0) {
      console.log(`[threads] контейнер ${creationId} ещё не виден публикации — жду`);
      await sleep(RETRY_CHECK_DELAY_MS);
      return publishContainer(creationId, onAnswer, notSeen - 1);
    }
    if (!isRetryable(err)) throw err;
    console.log(`[threads] публикация не прошла (${err.message}) — проверяю контейнер`);
    await sleep(RETRY_CHECK_DELAY_MS);
    if ((await statusOf(creationId)).status === 'PUBLISHED') {
      console.log(`[threads] пост всё-таки опубликован (контейнер ${creationId})`);
      return creationId;
    }
    const { id } = await call('публикация', 'POST', `${USER_ID}/threads_publish`, { creation_id: creationId });
    return id;
  }
}

// Общий путь всех трёх видов поста: контейнер, ожидание, публикация.
//
// onStory — положить пост ещё и в историю связанного Instagram: своих историй у
// Threads нет, но с марта 2026 API умеет такую передачу (crossreshare_to_ig). Ей
// нужно разрешение threads_share_to_instagram. Не приняла Meta — тот же пост
// выходит без истории; дело в разрешении — до перезапуска больше не просим.
// Чем кончилось, узнаёт onStory({ shared, denied }).
//
// link — карточка со ссылкой под постом (link_attachment), её Meta берёт только у
// текстовых постов. Нужна потому, что адрес в тексте у нас не нажимается: шабашка.com
// написан кириллицей, и Threads считает его обычными словами (проверено на живых постах
// 20 декабря 2026; латинские адреса у других нажимаются). В 500 знаков карточка не входит.
// Не приняла Meta — сразу или уже при публикации — пост выходит без неё.
let storyDenied = false;

async function publish(mediaType, fields, { topicTag, onStory, link } = {}) {
  const tag = cleanTag(topicTag);
  const card = link && mediaType === 'TEXT' ? { link_attachment: link } : null;
  const create = (extra = {}) =>
    safeCall('создание поста', 'POST', `${USER_ID}/threads`, {
      media_type: mediaType,
      ...fields,
      ...(tag ? { topic_tag: tag } : {}),
      ...extra,
    });
  let answer = {};
  const release = async ({ id }) => {
    const ready = await waitReady(id, STATUS_ATTEMPTS[mediaType]);
    return ready === 'PUBLISHED' ? id : publishContainer(id, (data) => (answer = data));
  };
  let container = null;
  let toStory = Boolean(onStory) && !storyDenied;
  if (toStory) {
    try {
      container = await create({ ...card, crossreshare_to_ig: 'true' });
    } catch (err) {
      toStory = false;
      storyDenied = isPermissionError(err);
      console.log(`[threads] в историю Instagram не взяли (${err.message}) — пост выходит без неё`);
    }
  }
  if (!container && card) {
    container = await create(card).catch((err) => {
      console.log(`[threads] карточку со ссылкой не взяли (${err.message}) — пост выходит без неё`);
      return null;
    });
  }
  const postId = await release(container || (await create())).catch(async (err) => {
    // Контейнер с карточкой или историей Meta взяла, а выложить отказалась. Пост важнее: пробуем
    // голым. Не пробуем, если это лимит (вторая попытка его продлит) или обрыв — пост мог выйти.
    if (!container || isRetryable(err) || isHardLimit(err)) throw err;
    console.log(`[threads] с карточкой не вышло (${err.message}) — публикую без неё`);
    toStory = false;
    return release(await create());
  });
  if (onStory) onStory({ shared: toStory && answer.crossreshare_to_ig_status === 'SUCCESS', denied: storyDenied });
  return postId;
}

// Текст для Threads собирается свой, с адресом объявления (см. video.threadsText).
// Нажимается здесь только латинский адрес; наш — карточкой, opts.link (см. publish).
function publishText(text, opts) {
  return publish('TEXT', { text }, opts);
}

// Пост с картинкой. Для рекламы это сама её суть: рекламодатель платит за то,
// чтобы его заметили в ленте, а картинку в ленте замечают раньше текста. Threads
// приходит за файлом сам, по ссылке, — как и Instagram (см. hosting.js).
function publishImage(imageUrl, text, opts) {
  return publish('IMAGE', { image_url: imageUrl, ...(text ? { text } : {}) }, opts);
}

// Ролик рекламодателя — тем же путём, только ждать дольше: Meta его перекодирует.
function publishVideo(videoUrl, text, opts) {
  return publish('VIDEO', { video_url: videoUrl, ...(text ? { text } : {}) }, opts);
}

// Карусель — несколько картинок одним постом. Так выходят свои продукты
// (см. telegram/products.js): там фото — это и есть товар. Каждая картинка —
// свой контейнер с пометкой is_carousel_item, потом общий — со списком детей и
// текстом. Картинок от двух до двадцати.
async function publishCarousel(imageUrls, text, opts) {
  const children = [];
  for (const url of imageUrls.slice(0, CAROUSEL_MAX)) {
    const { id } = await safeCall('картинка карусели', 'POST', `${USER_ID}/threads`, {
      media_type: 'IMAGE',
      image_url: url,
      is_carousel_item: 'true',
    });
    await waitReady(id, STATUS_ATTEMPTS.IMAGE);
    children.push(id);
  }
  return publish('CAROUSEL', { children: children.join(','), ...(text ? { text } : {}) }, opts);
}

// Снимает пост. Нужно, когда автор объявления нашёл работника и попросил убрать
// его: на сайте карточку удаляем сами, а пост в Threads без этого висел бы
// дальше и приводил людей к закрытой вакансии.
//
// Своя норма у удалений — сотня в сутки, отдельно от нормы на публикации. Нам её
// не выбрать: столько объявлений за день и не выходит.
async function remove(postId) {
  await safeCall('удаление поста', 'DELETE', String(postId), {});
}

// Даст ли ключ удалять: ok | denied (см. removalKeys.js).
async function removalState() {
  const { data } = await safeCall('права ключа', 'GET', 'debug_token', { input_token: tokens.get('threads') });
  return ((data && data.scopes) || []).includes('threads_delete') ? 'ok' : 'denied';
}

// Своя норма у Threads считается отдельно от инстаграмной и заметно щедрее —
// 250 постов за скользящие сутки против сотни. Сюда ходим только по команде
// /limits: коду это число не нужно, публикации в Threads в него не упираются.
async function publishingLimit() {
  const { data } = await safeCall('норма публикаций', 'GET', `${USER_ID}/threads_publishing_limit`, {
    fields: 'quota_usage,config',
  });
  const row = (data && data[0]) || {};
  return {
    used: Number(row.quota_usage) || 0,
    total: Number(row.config && row.config.quota_total) || 0,
  };
}

// Из ответа insights — число по имени метрики. У метрик поста значение лежит в
// values[0].value, у метрик аккаунта — в total_value.value, а просмотры
// аккаунта приходят рядом значений по дням, и их надо сложить.
function metric(data, name) {
  const row = (data || []).find((item) => item.name === name);
  if (!row) return null;
  if (row.total_value && Number.isFinite(Number(row.total_value.value))) return Number(row.total_value.value);
  const values = Array.isArray(row.values) ? row.values : [];
  if (!values.length) return null;
  return values.reduce((sum, v) => sum + (Number(v.value) || 0), 0);
}

const POST_METRICS = ['views', 'likes', 'replies', 'reposts', 'quotes', 'shares'];

// Статистика одного поста — то, что рекламодатель получает в отчёте. Нужно
// разрешение threads_manage_insights; без него Meta отвечает кодом 10, и об
// этом скажет вызывающий (см. isPermissionError).
async function insights(mediaId) {
  const { data } = await safeCall('статистика поста', 'GET', `${mediaId}/insights`, {
    metric: POST_METRICS.join(','),
  });
  return Object.fromEntries(POST_METRICS.map((name) => [name, metric(data, name) || 0]));
}

// Ссылка на пост. Из числового id её не собрать: в адресе стоит shortcode,
// который знает только Meta.
async function permalink(mediaId) {
  const { permalink: link } = await safeCall('ссылка на пост', 'GET', String(mediaId), { fields: 'permalink' });
  return link || '';
}

// Что сейчас написано в посте: в вышедших до 21 декабря 2026 стоит номер (см. closeListing.js).
async function postText(mediaId) {
  const { text, permalink: link } = await safeCall('текст поста', 'GET', String(mediaId), { fields: 'text,permalink' });
  return { text: text || '', link: link || '' };
}

// Подписчики на сейчас. За период Meta их не отдаёт — только число на сейчас,
// отдельным запросом без дат.
async function followers() {
  const { data } = await safeCall('подписчики Threads', 'GET', `${USER_ID}/threads_insights`, {
    metric: 'followers_count',
  });
  return metric(data, 'followers_count');
}

// Статистика аккаунта за период — для /threads: сколько просмотров набирает
// лента. Этими числами и продаётся реклама. since/until — в секундах Unix.
async function accountInsights({ since, until }) {
  const { data } = await safeCall('статистика аккаунта', 'GET', `${USER_ID}/threads_insights`, {
    metric: 'views,likes,replies,reposts,quotes',
    since: String(since),
    until: String(until),
  });
  let count = null;
  try {
    count = await followers();
  } catch (err) {
    console.log(`[threads] подписчиков не узнать (${err.message})`);
  }
  return {
    views: metric(data, 'views') || 0,
    likes: metric(data, 'likes') || 0,
    replies: metric(data, 'replies') || 0,
    reposts: metric(data, 'reposts') || 0,
    quotes: metric(data, 'quotes') || 0,
    followers: count,
  };
}

// Свои последние посты — для просмотра ответов под ними (см. leads.js).
async function recentPosts(limit = 15) {
  const { data } = await safeCall('свои посты', 'GET', `${USER_ID}/threads`, {
    fields: 'id,timestamp,permalink',
    limit: String(limit),
  });
  return (data || []).map((post) => ({
    id: post.id,
    at: Date.parse(post.timestamp) || 0,
    permalink: post.permalink || '',
  }));
}

// Ответы под постом. Нужно разрешение threads_read_replies.
async function replies(mediaId) {
  const { data } = await safeCall('ответы под постом', 'GET', `${mediaId}/replies`, {
    fields: 'id,text,username,timestamp,permalink,is_reply_owned_by_me',
    reverse: 'false',
  });
  return (data || []).map((reply) => ({
    id: reply.id,
    text: reply.text || '',
    username: reply.username || '',
    // Свой ответ заявкой не бывает: админ под постом пишет «реклама — 50 сом»,
    // и без этой пометки бот присылал бы его же слова как чужой вопрос.
    mine: Boolean(reply.is_reply_owned_by_me),
    at: Date.parse(reply.timestamp) || 0,
    permalink: reply.permalink || '',
  }));
}

module.exports = {
  isConfigured,
  isPermissionError,
  cleanTag,
  publishText,
  publishImage,
  publishCarousel,
  publishVideo,
  publishingLimit,
  // Право threads_delete видно только по ответу Meta: ключ публикации пробуем всегда.
  canRemove: isConfigured,
  remove,
  removalState,
  insights,
  permalink,
  postText,
  accountInsights,
  followers,
  recentPosts,
  replies,
  metric,
};
