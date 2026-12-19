const net = require('net');

// «fetch failed» — связь с чужим сервером не установилась или оборвалась.
//
// Откуда она бралась (20 декабря 2026): у адресов вроде api.telegram.org есть и
// IPv4, и IPv6. Node 20+ пробует их по очереди и на каждую попытку даёт 250 мс.
// Один потерянный пакет повторяется только через секунду, а после сна процесс
// занят запуском — и попытка по IPv4 не успевала. Дальше Node шёл на IPv6,
// которого на Render нет, и сдавался: ETIMEDOUT + ENETUNREACH, хотя сервер
// работал. Так терялись видео продуктов и ответы админу. Даём на попытку пять
// секунд: за это время пакет успевает уйти повторно дважды. Касается всех
// запросов сразу — Telegram, Threads, Instagram, Groq.
const CONNECT_ATTEMPT_MS = 5000;

function allowSlowConnect() {
  if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
    net.setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);
  }
}

// Обрыв связи, а не отказ сервера. «terminated» — ответ оборвался посередине.
const BROKEN = /fetch failed|^terminated$/i;
const isBroken = (err) => BROKEN.test((err && err.message) || '');

// Все ошибки попытки: у Node их несколько, по одной на адрес.
function causes(err) {
  const cause = err && err.cause;
  if (!cause) return [];
  return Array.isArray(cause.errors) && cause.errors.length ? cause.errors : [cause];
}

// Соединения не было вовсе — значит, запрос точно не дошёл, и повторить его
// безопасно, даже если он что-то отправляет.
function neverConnected(err) {
  const list = causes(err);
  return (
    isBroken(err) &&
    list.length > 0 &&
    list.every((c) => ['connect', 'getaddrinfo'].includes(c.syscall) || c.code === 'UND_ERR_CONNECT_TIMEOUT')
  );
}

const codeOf = (err) => {
  const cause = err && err.cause;
  return (cause && (cause.code || (causes(err)[0] || {}).code)) || '';
};

// Причину — в текст ошибки: «fetch failed» без кода в логах не говорит ничего.
function withCode(err) {
  const code = codeOf(err);
  if (!isBroken(err) || !code || err.message.includes(code)) return err;
  return new Error(`fetch failed (${code})`, { cause: err.cause });
}

// То же для человека в чате.
function failText(err) {
  if (!isBroken(err)) return String((err && err.message) || err);
  const code = codeOf(err) || ((/\(([A-Z_]+)\)/.exec(err.message) || [])[1] || '');
  return `связь оборвалась${code ? ` (${code})` : ''}`;
}

module.exports = { allowSlowConnect, isBroken, neverConnected, withCode, failText, CONNECT_ATTEMPT_MS };
