// Тонкая обёртка над Telegram Bot API. Полноценная библиотека тут не нужна:
// боту хватает шести методов, а лишняя зависимость — лишний повод для поломки
// на деплое.
const { isBroken, neverConnected, withCode } = require('../connection');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const BASE = `https://api.telegram.org/bot${TOKEN}`;

// Сколько ждём ответа, прежде чем считать запрос зависшим. Без этого срока
// оборванное на середине соединение висит, пока его не закроет та сторона, —
// а вызывают эти методы из очереди разбора, и один такой запрос останавливал
// бота молча: объявления копились, а в чат не приходило ничего.
// Обычному вызову хватает минуты, но getUpdates — длинный опрос и сам держит
// соединение полминуты, так что срок тут общий и с запасом.
const CALL_TIMEOUT_MS = 60 * 1000;
// Ролик заливается файлом, а 20-мегабайтная реклама качается обратно, — этим
// минуты мало, особенно с бесплатного Render.
const UPLOAD_TIMEOUT_MS = 3 * 60 * 1000;

// Связь рвётся ненадолго, и тот же запрос через секунду проходит. Но повторять
// можно не всё: если соединение было, сообщение могло и дойти — второе такое же
// админу или в канал не нужно. Поэтому отправку повторяем, только когда до
// Telegram точно не достучались, а чтение (safe) — при любом обрыве.
const RETRY_DELAYS_MS = [1000, 3000];
const SAFE = /^(get|set|answerCallbackQuery)/;

async function request(label, safe, run) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (err) {
      const again = neverConnected(err) || (safe && isBroken(err));
      if (!again || attempt >= RETRY_DELAYS_MS.length) throw withCode(err);
      console.log(`[telegram] ${label}: ${withCode(err).message} — пробую ещё раз`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

// Метод Telegram: init — что отправить, срок ожидания у каждой попытки свой.
function post(method, init, timeoutMs) {
  return request(method, SAFE.test(method), async () => {
    const res = await fetch(`${BASE}/${method}`, { method: 'POST', ...init, signal: AbortSignal.timeout(timeoutMs) });
    const data = await res.json();
    if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || res.status}`);
    return data.result;
  });
}

function call(method, payload) {
  const init = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}) };
  return post(method, init, CALL_TIMEOUT_MS);
}

// Экранирование под parse_mode=HTML — единственный режим, который не ломается
// от случайных подчёркиваний и звёздочек в чужом тексте объявления.
function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Больше 4096 знаков Telegram в одно сообщение не берёт и отвечает «message is
// too long» — вместо ответа админ получал ошибку. Считает он в UTF-16, как и
// String.length, и уже после разбора разметки, так что мерить сырой HTML — с
// запасом. Длинное режем на части: по пустой строке, иначе по переводу строки,
// и только в крайнем случае посреди строки — но не внутри «&amp;», не внутри
// тега, не между открывающим и закрывающим тегом и не посреди эмодзи.
const MAX_TEXT = 4096;

function splitText(text, max = MAX_TEXT) {
  const parts = [];
  let rest = String(text ?? '');
  while (rest.length > max) {
    const head = rest.slice(0, max);
    let cut = head.lastIndexOf('\n\n');
    if (cut < max / 2) cut = head.lastIndexOf('\n');
    if (cut < max / 2) {
      cut = max;
      if (head.lastIndexOf('&') > head.lastIndexOf(';')) cut = head.lastIndexOf('&');
      if (head.lastIndexOf('<') > head.lastIndexOf('>')) cut = Math.min(cut, head.lastIndexOf('<'));
      const open = [];
      for (const tag of head.slice(0, cut).matchAll(/<(\/?)([a-z]+)[^>]*>/gi)) {
        if (!tag[1]) open.push(tag.index);
        else open.pop();
      }
      if (open.length && open[0] > 0) cut = open[0];
      // Резать раньше некуда — лучше разрубить, чем встать в вечный цикл.
      if (cut <= 0) cut = max;
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1] || '')) cut -= 1;
    }
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n+/, '');
  }
  parts.push(rest);
  return parts;
}

// Кнопки — у последней части: под ней их и ищут. Её же и возвращаем — по
// message_id этого сообщения бот потом правит карточку.
async function sendMessage(chatId, text, extra) {
  const parts = splitText(text);
  let result;
  for (let i = 0; i < parts.length; i += 1) {
    result = await call('sendMessage', {
      chat_id: chatId,
      text: parts[i],
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(i === parts.length - 1 ? extra : {}),
    });
  }
  return result;
}

function editMessageText(chatId, messageId, text, extra) {
  return call('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

// Апдейты после перезапуска теперь доходят (см. index.js), а кнопку нажали
// минуты назад: Telegram отвечает «query is too old». Нажатие всё равно надо
// выполнить — поэтому эту ошибку глотаем, остальные отдаём наверх.
function answerCallbackQuery(id, text) {
  return call('answerCallbackQuery', { callback_query_id: id, text: text || '' }).catch((err) => {
    if (/query is too old|query id is invalid/i.test(err.message)) return false;
    throw err;
  });
}

// Ролик заливается файлом, а не ссылкой, поэтому здесь multipart вместо JSON.
async function sendVideo(chatId, buffer, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption || '');
  form.append('video', new Blob([buffer], { type: 'video/mp4' }), 'shabashka.mp4');

  return post('sendVideo', { body: form }, UPLOAD_TIMEOUT_MS);
}

// Картинка файлом: чек и фото рекламы из директа Threads приходят не из
// Telegram, file_id у них нет (см. src/dm). Подпись — до 1024 знаков, в HTML.
async function sendPhoto(chatId, buffer, caption, extra = {}) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) {
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
  }
  if (extra.reply_markup) form.append('reply_markup', JSON.stringify(extra.reply_markup));
  form.append('photo', new Blob([buffer], { type: 'image/jpeg' }), 'photo.jpg');

  return post('sendPhoto', { body: form }, UPLOAD_TIMEOUT_MS);
}

// Фото по ссылкам — работы мастера из хранилища (см. serviceReview.js): Telegram скачивает их сам.
function sendPhotoUrls(chatId, urls) {
  // Без звука: следом идёт карточка с кнопками, звенит она.
  return urls.length === 1
    ? call('sendPhoto', { chat_id: chatId, photo: urls[0], disable_notification: true })
    : call('sendMediaGroup', { chat_id: chatId, media: urls.map((media) => ({ type: 'photo', media })), disable_notification: true });
}

// Копия чужого сообщения — со всем, что в нём было: видео, картинкой, кружком,
// альбомом. Нужна для рекламы «как есть» (см. publishRawAd в bot.js): своей
// отправкой мы бы пересобирали контент и теряли то, чего не умеем, а копия
// уходит в канал ровно такой, какой её прислали. Подпись при этом можно
// заменить — приписываем ссылку на сайт. У сообщения без медиа подпись менять
// нечему: там копируется сам текст, и caption Telegram молча игнорирует.
function copyMessage(chatId, fromChatId, messageId, caption) {
  return call('copyMessage', {
    chat_id: chatId,
    from_chat_id: fromChatId,
    message_id: messageId,
    ...(caption ? { caption, parse_mode: 'HTML' } : {}),
  });
}

// Картинка приходит как file_id — реальный файл нужно забрать в два шага.
async function downloadFile(fileId) {
  const file = await call('getFile', { file_id: fileId });
  return request('файл', true, async () => {
    const res = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${file.file_path}`, {
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Не удалось скачать файл: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  });
}

module.exports = {
  call,
  esc,
  sendMessage,
  splitText,
  editMessageText,
  answerCallbackQuery,
  sendVideo,
  sendPhoto,
  copyMessage,
  sendPhotoUrls,
  downloadFile,
  RETRY_DELAYS_MS,
  hasToken: () => Boolean(TOKEN),
};
