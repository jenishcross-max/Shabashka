// Личные сообщения Instagram через API Meta («Instagram API with Instagram Login»). Нужны автоответчику
// (dm/instagram.js). Ключ тот же, что у постов, но с правом instagram_business_manage_messages.
//
// Читаем опросом, а не вебхуком: для вебхука приложение должно быть опубликовано и пройти проверку Meta, а
// опросу хватает доступа к своему аккаунту. Отвечать Meta разрешает 24 часа после последнего сообщения человека.
// У Threads такого API нет вовсе (проверено 27 декабря 2026).
const instagram = require('./instagram');
const { withRetry, isRetryable } = require('./net');

// Meta разрешает читать переписки не чаще двух раз в секунду.
const GAP_MS = 550;
let nextAt = 0;
const turn = () => {
  const wait = Math.max(0, nextAt - Date.now());
  nextAt = Date.now() + wait + GAP_MS;
  return wait ? new Promise((resolve) => setTimeout(resolve, wait)) : null;
};

const get = (step, path, params) =>
  withRetry(
    'директ',
    3,
    async () => {
      await turn();
      return instagram.call(step, 'GET', path, params);
    },
    isRetryable
  );

const self = () => get('аккаунт', 'me', { fields: 'id,user_id,username' });

// Свежие переписки: { id, updated_time }.
const conversations = async (limit = 25) =>
  (await get('переписки', 'me/conversations', { platform: 'instagram', fields: 'id,updated_time', limit })).data || [];

// Сообщения переписки, новые первыми: { id, created_time }. Сам текст — отдельным запросом, так устроено у Meta.
const messageIds = async (id) => {
  const { messages } = await get('сообщения', String(id), { fields: 'messages' });
  return (messages && messages.data) || [];
};

const BASIC = 'id,created_time,from,to,message';
// Пересланный пост, ответ на историю, голосовое. В описании для Instagram Login этих полей нет, в общем
// справочнике Graph API — есть. Meta откажет — обойдёмся основными.
const FULL = `${BASIC},attachments,shares,story,is_unsupported`;
let fields = FULL;

async function message(id) {
  try {
    return await get('сообщение', String(id), { fields });
  } catch (err) {
    if (fields === BASIC || err.code !== 100 || !/field/i.test(err.message)) throw err;
    console.log(`[директ] полей поста и голосового Meta не даёт (${err.message}) — читаю только текст`);
    fields = BASIC;
    return get('сообщение', String(id), { fields });
  }
}

// Без повторов: после обрыва связи не узнать, дошёл ли ответ, а второй такой же человеку ни к чему.
const send = async (to, text) =>
  (await instagram.call('ответ в директ', 'POST', 'me/messages', { recipient: { id: String(to) }, message: { text } }, { json: true }))
    .message_id;

// Человек прислал ссылку на наш пост: в ней короткий код, а в базе лежит id.
const MEDIA_TTL_MS = 10 * 60 * 1000;
let media = { at: 0, byCode: new Map() };

async function mediaByCodes(codes) {
  if (!codes.length) return [];
  if (Date.now() - media.at > MEDIA_TTL_MS) {
    const { data = [] } = await get('свои посты', 'me/media', { fields: 'id,permalink', limit: 100 });
    const pairs = data.map(({ id, permalink }) => [(String(permalink).match(/\/(?:p|reel|tv)\/([\w-]+)/) || [])[1], String(id)]);
    media = { at: Date.now(), byCode: new Map(pairs) };
  }
  return codes.map((code) => media.byCode.get(code)).filter(Boolean);
}

// Ключу не дали права на сообщения или он протух; Meta просит обращаться реже.
const isDenied = (err) => [3, 10, 190, 200].includes(err && err.code);
const isBusy = (err) => [4, 17, 32, 613].includes(err && err.code);

module.exports = {
  isConfigured: instagram.isConfigured,
  self,
  conversations,
  messageIds,
  message,
  send,
  mediaByCodes,
  isDenied,
  isBusy,
};
