// Публикация Reels через Instagram Graph API. Три шага, иначе никак: сначала
// создаётся контейнер, Instagram сам скачивает ролик по ссылке и кодирует его,
// и только готовый контейнер можно опубликовать.
const { sleep, isRetryable, withRetry, TIMEOUT_MS } = require('./net');
// Токен продлевается сам и хранится в базе (см. tokens.js): переменная
// окружения — только отправная точка.
const tokens = require('./tokens');

const USER_ID = process.env.INSTAGRAM_USER_ID || '';
// graph.instagram.com — вариант «Instagram API with Instagram Login»: заводится
// на самом аккаунте, без страницы в Facebook. Кому нужен доступ через Facebook
// Login, тот ставит graph.facebook.com в этой переменной.
const HOST = process.env.INSTAGRAM_GRAPH_HOST || 'graph.instagram.com';
const VERSION = 'v23.0';

// Каждый опрос статуса — отдельный вызов Graph API, а они считаются в тот же
// часовой лимит приложения, что и публикация. Реже опрашиваем — тот же запас
// времени на кодирование (~2 минуты), но заметно меньше вызовов на ролик.
const POLL_INTERVAL_MS = 8000;
const POLL_ATTEMPTS = 15;

function isConfigured() {
  return Boolean(USER_ID && tokens.get('instagram'));
}

// step — что именно делали. Без него в чат уходит одна строка от Meta, а она
// сплошь и рядом «An unknown error occurred»: по такой не понять ни этапа, ни
// причины. Код нужен, чтобы решать, повторять ли (см. net.js), а fbtrace_id —
// единственное, по чему Meta потом найдёт сам запрос.
// json — сообщения в директ: их Meta описывает только JSON-ом с ключом в заголовке (instagramDm.js).
async function call(step, method, path, params, { host = HOST, token = tokens.get('instagram'), json = false } = {}) {
  const url = new URL(`https://${host}/${VERSION}/${path}`);
  const body = json ? JSON.stringify(params) : new URLSearchParams({ ...params, access_token: token });

  // У DELETE тела нет: ключ идёт строкой запроса, как у GET.
  const inUrl = method === 'GET' || method === 'DELETE';
  const res = await fetch(inUrl ? `${url}?${body}` : url, {
    method,
    body: inUrl ? undefined : body,
    ...(json && { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } }),
    // Без срока оборванный на середине запрос к Meta висит до бесконечности, а
    // за ним стоит очередь публикаций — см. TIMEOUT_MS в net.js.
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
    err.code = e.code;
    err.subcode = e.error_subcode;
    throw err;
  }
  return data;
}

// Создание контейнера и опрос статуса можно повторять сколько угодно: ничего
// наружу они не публикуют, так что и оборванное соединение, и временный отказ
// Meta здесь ничем не грозят.
const safeCall = (step, method, path, params) =>
  withRetry('insta', 3, () => call(step, method, path, params), isRetryable);

function status(creationId) {
  return safeCall('статус ролика', 'GET', creationId, { fields: 'status_code' }).then((d) => d.status_code);
}

async function waitReady(creationId) {
  for (let i = 0; i < POLL_ATTEMPTS; i++) {
    await sleep(POLL_INTERVAL_MS);
    const code = await status(creationId);
    console.log(`[insta] статус ролика ${creationId}: ${code}`);
    // PUBLISHED — если публикация уже прошла в предыдущей, оборвавшейся попытке
    if (code === 'FINISHED' || code === 'PUBLISHED') return code;
    if (code === 'ERROR' || code === 'EXPIRED') {
      throw new Error(`ролик не обработан (${code})`);
    }
  }
  throw new Error('ролик слишком долго обрабатывается');
}

// «Контейнер ещё не готов» — подкод 2207027. Встречается и у картинки, которую
// Meta будто бы отдаёт готовой сразу: в логах Render это «The media is not ready
// for publishing, please wait for a moment», после чего пост уходил в
// автоповторы на часы. Ждать тут надо секунды, а не часы.
const NOT_READY = 2207027;
const NOT_READY_ATTEMPTS = 4;

// Единственный шаг, который нельзя повторять слепо: если запрос до Instagram
// дошёл, а ответ потерялся по дороге, второй такой же запрос выложит второй
// ролик. Поэтому на сетевом сбое сначала спрашиваем контейнер, не опубликован
// ли он уже, и повторяем только если нет.
async function publishContainer(creationId) {
  try {
    return await publishWhenReady(creationId);
  } catch (err) {
    if (!isRetryable(err)) throw err;
    console.log(`[insta] публикация не прошла (${err.message}) — проверяю контейнер`);
    await sleep(POLL_INTERVAL_MS);
    if ((await status(creationId)) === 'PUBLISHED') {
      console.log(`[insta] ролик всё-таки опубликован (контейнер ${creationId})`);
      return creationId;
    }
    const { id } = await call('публикация', 'POST', `${USER_ID}/media_publish`, { creation_id: creationId });
    return id;
  }
}

// Публикация с терпением к «ещё не готов»: такой отказ ничего не публикует и
// квоту не тратит, так что повторять его безопасно.
async function publishWhenReady(creationId) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { id } = await call('публикация', 'POST', `${USER_ID}/media_publish`, { creation_id: creationId });
      return id;
    } catch (err) {
      if (err.subcode !== NOT_READY || attempt >= NOT_READY_ATTEMPTS) throw err;
      console.log(`[insta] контейнер ${creationId} ещё не готов — жду и пробую снова`);
      await sleep(POLL_INTERVAL_MS);
    }
  }
}

// videoUrl должен быть публично доступен — Instagram ходит за ним со своих
// серверов, локальный адрес или закрытый бэкенд он не откроет.
// thumbOffsetMs — с какой миллисекунды взять картинку для сетки профиля. Без
// него Instagram берёт первый кадр, а объявление к тому моменту ещё не выехало.
//
// trial — пробный ролик (Trial Reels, trial_params): его сначала видят только те,
// кто на аккаунт не подписан, а удачный сам выходит к подписчикам
// (SS_PERFORMANCE). Не приняла Meta пометку (#100: аккаунту или версии API она
// недоступна) — тот же ролик уходит обычным, и до перезапуска пометку больше не
// шлём: каждый отказ — лишний вызов в часовой лимит приложения.
const TRIAL_PARAMS = JSON.stringify({ graduation_strategy: 'SS_PERFORMANCE' });
const INVALID_PARAMETER = 100;
let trialRejected = false;

async function publishReel(videoUrl, caption, thumbOffsetMs, { trial = false } = {}) {
  const create = (extra = {}) =>
    safeCall('создание ролика', 'POST', `${USER_ID}/media`, {
      media_type: 'REELS',
      video_url: videoUrl,
      caption,
      ...(thumbOffsetMs ? { thumb_offset: String(thumbOffsetMs) } : {}),
      ...extra,
    });
  let container;
  if (trial && !trialRejected) {
    try {
      container = await create({ trial_params: TRIAL_PARAMS });
    } catch (err) {
      if (err.code !== INVALID_PARAMETER && !/trial/i.test(err.message)) throw err;
      // Тот же ролик без пометки. Не прошёл и он — дело не в пометке (например,
      // Meta не скачала видео): ошибка уходит наверх, пробные не выключаем.
      container = await create();
      trialRejected = true;
      console.log(`[insta] пробный ролик не принят (${err.message}) — выложен обычным, дальше без пометки`);
    }
  } else {
    container = await create();
  }
  const { id } = container;
  if ((await waitReady(id)) === 'PUBLISHED') return id;
  return publishContainer(id);
}

// Обычный пост картинкой — запасной ход, когда ролик не доехал (см.
// withImageFallback в index.js). Шагов здесь два, а не три: кодировать нечего,
// контейнер с картинкой Instagram отдаёт готовым, и опрашивать статус незачем.
// Отсюда и весь смысл запасного хода — картинка проходит там, где ролик
// спотыкается о сборку или обработку.
async function publishImage(imageUrl, caption) {
  const { id } = await safeCall('создание поста', 'POST', `${USER_ID}/media`, {
    image_url: imageUrl,
    caption,
  });
  return publishContainer(id);
}

// История — живёт сутки (см. telegram/stories.js). Картинка 1080×1920. Подписи,
// ссылок и стикеров API историям не даёт: всё, что нужно сказать, — на картинке.
async function publishStory(imageUrl) {
  const { id } = await safeCall('создание истории', 'POST', `${USER_ID}/media`, {
    media_type: 'STORIES',
    image_url: imageUrl,
  });
  return publishContainer(id);
}

// Карусель из нескольких фото — для своих продуктов (см. telegram/products.js).
// Каждое фото — свой контейнер с пометкой is_carousel_item, потом общий с
// подписью. В суточную норму карусель идёт одним постом. Фото — до десяти.
const CAROUSEL_MAX = 10;

async function publishCarousel(imageUrls, caption) {
  const children = [];
  for (const url of imageUrls.slice(0, CAROUSEL_MAX)) {
    const { id } = await safeCall('фото карусели', 'POST', `${USER_ID}/media`, {
      image_url: url,
      is_carousel_item: 'true',
    });
    children.push(id);
  }
  const { id } = await safeCall('создание карусели', 'POST', `${USER_ID}/media`, {
    media_type: 'CAROUSEL',
    children: children.join(','),
    caption,
  });
  return publishContainer(id);
}

// Сколько публикаций за скользящие сутки уже потрачено и сколько их всего
// положено. Считает это Instagram у себя и по аккаунту — вместе с постами,
// сделанными руками из приложения, и вместе с неудачными попытками. Свой
// счётчик в памяти процесса такого знать не может, поэтому число отсюда всегда
// вернее (см. sync в quota.js).
async function publishingLimit() {
  const { data } = await safeCall('норма публикаций', 'GET', `${USER_ID}/content_publishing_limit`, {
    fields: 'config,quota_usage',
  });
  const row = (data && data[0]) || {};
  return {
    used: Number(row.quota_usage) || 0,
    total: Number(row.config && row.config.quota_total) || 0,
  };
}

// Число подписчиков — для бейджа на главной. Тот же токен и тот же часовой
// лимит Graph API, что и у публикации, поэтому вызывать часто нельзя — кэш
// на стороне вызывающего кода должен быть в десятки минут, не в секунды.
async function followers() {
  const { followers_count } = await safeCall('подписчики', 'GET', USER_ID, {
    fields: 'followers_count',
  });
  return followers_count;
}

// Удалить пост. Meta даёт это только ключу Facebook с правом instagram_manage_contents: адрес другой, и
// ключ, которым публикуем, здесь не подходит (README, «Ключи для удаления»). Нет ключа — на посты даём
// ссылки, см. removal.js.
const deleteToken = () => process.env.INSTAGRAM_DELETE_TOKEN || '';
const canRemove = () => Boolean(deleteToken());

const facebook = (step, method, path, params = {}) =>
  withRetry('insta', 3, () => call(step, method, path, params, { host: 'graph.facebook.com', token: deleteToken() }), isRetryable);

const remove = (mediaId) => facebook('удаление поста', 'DELETE', String(mediaId));

// Сможет ли ключ Facebook удалять: ok | none | blind | denied (см. removalKeys.js). blind — ключ не нашёл наш
// последний пост: аккаунт к нему не подключён.
async function removalState() {
  if (!canRemove()) return 'none';
  const { data = [] } = await safeCall('последний пост', 'GET', `${USER_ID}/media`, { fields: 'id', limit: 1 });
  if (data[0]) {
    try {
      await facebook('пост по ключу Facebook', 'GET', data[0].id, { fields: 'id' });
    } catch (err) {
      if (isRetryable(err)) throw err;
      return 'blind';
    }
  }
  const rights = await facebook('права ключа', 'GET', 'me/permissions');
  const granted = (rights.data || []).some((r) => r.permission === 'instagram_manage_contents' && r.status === 'granted');
  return granted ? 'ok' : 'denied';
}

// Ссылка на опубликованный ролик — когда удалить его приходится руками.
//
// Из числового id ссылку не собрать: в адресе стоит shortcode, который знает
// только Meta. Отсюда лишний запрос — зато он ходит по тому же токену.
async function permalink(mediaId) {
  const { permalink: link } = await safeCall('ссылка на пост', 'GET', String(mediaId), {
    fields: 'permalink',
  });
  return link || '';
}

// Подпись к ролику на сейчас: в старых стоит номер (см. closeListing.js). Админ мог её уже поправить.
async function postText(mediaId) {
  const { caption, permalink: link } = await safeCall('подпись к ролику', 'GET', String(mediaId), {
    fields: 'caption,permalink',
  });
  return { text: caption || '', link: link || '' };
}

module.exports = {
  call,
  postText,
  isConfigured,
  publishReel,
  trialRejected: () => trialRejected,
  publishImage,
  publishStory,
  publishCarousel,
  publishingLimit,
  followers,
  permalink,
  canRemove,
  remove,
  removalState,
};
