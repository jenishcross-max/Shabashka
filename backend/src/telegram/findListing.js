// «🔎 Найти» — объявление по номеру, ссылке, телефону или словам, и под ним кнопки
// «🔒» (закрыть, посты остаются — closeListing.js) и «🗑» (снять отовсюду).
//
// Кнопка стоит внизу экрана (menu.js): нажал — и следующим сообщением написал,
// что искать. Номер, телефон и ссылку бот узнаёт и без кнопки (looksLikeQuery).
// Раньше поиск прятался в «☰ Меню», и владелец каждый раз набирал «/find …»
// заново, даже после опечатки в номере (20 декабря 2026).
//
// Снять объявление бот умел и раньше — кнопкой в «📥 Опубликованное», — но там
// они идут подряд по десять, а за день их выходят сотни: автор пишет «уберите
// вакансию 6683», и листать до неё нельзя. Здесь её находят одним сообщением.
//
// Ищем по самому сайту (вакансии, заказы, объявления), а не по списку
// пришедшего из групп: так находится и поданное людьми на сайте. Если
// объявление пришло через бота — у него есть посты на площадках, и «🗑» ведёт
// в ту же дорогу, что в «📥 Опубликованное» (ldel в bot.js): сайт, пост в
// канале, Threads, Instagram. Поданное на сайте в соцсети не
// уходило — его снимаем только с сайта, со снимком в журнал модерации.
const db = require('../db');
const moderation = require('../moderation');
const { invalidate } = require('../cache');
const blocklist = require('./blocklist');
const closeListing = require('./closeListing');
const { phonesIn, normalizePhone, displayPhone } = require('../phone');
const { plural, agoText, whenText } = require('./format');

const TTL_MS = 15 * 60 * 1000;
const LIMIT = 8;
// Сколько закрываем за раз по «Закрыть всё с номера».
const BAN_LIMIT = 30;
// Длиннее — уже не запрос, а новое объявление (см. onMessage).
const RETRY_MAX = 60;

// chatId → { until, retry }: до какого времени ждём запрос. В памяти: после
// перезапуска достаточно нажать кнопку ещё раз. retry — ждём после «ничего не
// нашёл», сам админ кнопку не нажимал.
const waiting = new Map();

const SITE_ONLY = 'В канал и соцсети не уходило: подано на сайте.';
const TYPES = {
  vacancy: {
    table: 'vacancies',
    column: 'vacancy_id',
    icon: '💼',
    label: 'вакансия',
    removed: (id) => `Вакансия № ${id} снята с сайта. ${SITE_ONLY}`,
  },
  order: { table: 'orders', column: 'order_id', icon: '🧰', label: 'заказ', removed: (id) => `Заказ № ${id} снят с сайта. ${SITE_ONLY}` },
  ad: {
    table: 'ads',
    column: 'ad_id',
    icon: '🏷',
    label: 'объявление',
    removed: (id) => `Объявление № ${id} снято с сайта. ${SITE_ONLY}`,
  },
};
const BY_PATH = { vacancies: 'vacancy', orders: 'order', ads: 'ad' };

// Пост в Telegram: https://t.me/bishkek_jumush/4512 или t.me/c/1234567/88.
const POST = /(?:^|[\s/])(t\.me\/(?:c\/)?\w+\/\d+)/i;
const PHONE_ONLY = (text, digits) => digits.length >= 9 && digits.length <= 13 && !/[^\d\s+()-]/.test(text);

// Что прислали: ссылку на объявление, его номер, телефон или слова. Номер на
// сайте — до семи цифр, телефон — от девяти: путать их не приходится. Вставили
// объявление целиком — ищем по номеру из него.
function parseQuery(raw) {
  const text = String(raw || '').trim();
  const link = text.match(/\/(vacancies|orders|ads)\/(\d+)/);
  if (link) return { type: BY_PATH[link[1]], id: Number(link[2]) };
  const post = text.match(POST);
  if (post) return { post: post[1] };
  const number = text.match(/^[#№]?\s*(\d{1,7})$/);
  if (number) return { id: Number(number[1]) };
  const digits = text.replace(/\D/g, '');
  if (PHONE_ONLY(text, digits)) return { phone: digits.slice(-9) };
  const [inside] = phonesIn(text);
  if (inside) return { phone: inside.slice(-9), text };
  return text.length >= 2 ? { text } : null;
}

// Одно это сообщение — уже запрос, и «🔎 Найти» нажимать не надо: номер,
// телефон или ссылка, и больше ничего. Слова сюда не входят: их от объявления
// не отличить.
function looksLikeQuery(raw) {
  const text = String(raw || '').trim();
  if (!text || /\n/.test(text)) return false;
  if (/^[#№]?\s*\d{3,7}$/.test(text)) return true;
  if (PHONE_ONLY(text, text.replace(/\D/g, ''))) return true;
  return !/\s/.test(text) && (/\/(vacancies|orders|ads)\/\d+/.test(text) || POST.test(text));
}

const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// Поиск по словам — когда фразы целиком в заголовке нет. 7 ноября 2026 админ
// искал «нужны 10 парней», а заказ назывался «Требуется грузчики срочно - 10
// парней», и бот ответил «ничего не нашёл». Общие слова, которыми пишут любое
// объявление, не в счёт; у остальных отрезаем окончание («парней», «парни» →
// «парн»), и в заголовке должны найтись все.
const COMMON = new Set([
  'нужен', 'нужна', 'нужны', 'нужно', 'требуется', 'требуются', 'срочно', 'ищем', 'ищу',
  'в', 'во', 'на', 'и', 'с', 'со', 'для', 'по', 'от', 'до', 'за', 'керек', 'тез', 'арада',
]);
const ENDING = /(?:ами|ями|ого|его|ому|ему|ов|ев|ей|ой|ий|ый|ая|яя|ое|ее|ые|ие|ам|ям|ах|ях|ом|ем|у|ю|а|я|ы|и|е|о|ь)$/u;
function stems(text) {
  const words = String(text)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^\p{L}\d]+/u)
    .filter((w) => w && !COMMON.has(w) && (w.length >= 2 || /\d/.test(w)))
    .map((w) => {
      const cut = w.replace(ENDING, '');
      return cut.length >= 4 ? cut : w;
    });
  return [...new Set(words)];
}

// До LIMIT совпадений, сначала новые. У каждого — пост из бота, если он был:
// по нему видно, где ещё висит объявление и откуда его снимет «🗑».
const PHONE_IS = "regexp_replace(COALESCE(whatsapp_phone, ''), '\\D', '', 'g') LIKE $1";

// ownPost — номер сообщения, если пост из нашей группы, иначе null (bot.js).
async function search(query, { ownPost = () => null } = {}) {
  if (query.id) return searchWhere(query, 'id = $1', [query.id]);
  if (query.post) {
    const cond = (type) =>
      `id IN (SELECT ${TYPES[type].column} FROM imported_listings
               WHERE status = 'published'
                 AND (regexp_replace(COALESCE(source_link, ''), '^https?://', '') = $1 OR channel_message_id = $2::bigint))`;
    return searchWhere(query, cond, [query.post, ownPost(query.post)]);
  }
  if (query.phone) {
    const byPhone = await searchWhere(query, PHONE_IS, [`%${query.phone}`]);
    if (byPhone.length || !query.text) return byPhone;
  }
  const exact = await searchWhere(query, 'title ILIKE $1', [`%${likeEscape(query.text)}%`]);
  if (exact.length) return exact;
  const words = stems(query.text);
  if (!words.length) return exact;
  // ё в заголовке ищем как е: «грузчёк» и «грузчек» — не забота админа.
  const all = (where) => words.map((_, i) => `translate(${where}, 'ёЁ', 'еЕ') ILIKE $${i + 1}`).join(' AND ');
  const values = words.map((w) => `%${likeEscape(w)}%`);
  const byTitle = await searchWhere(query, all('title'), values);
  // В заголовке нет — смотрим и в описание: адрес и название места обычно там.
  return byTitle.length ? byTitle : searchWhere(query, all("title || ' ' || COALESCE(description, '')"), values);
}

async function searchWhere(query, cond, values, limit = LIMIT) {
  const types = query.type ? [query.type] : Object.keys(TYPES);
  const parts = types.map(
    (type) =>
      `SELECT '${type}' AS type, id, title, city, whatsapp_phone AS phone, status, created_at
         FROM ${TYPES[type].table} WHERE ${typeof cond === 'function' ? cond(type) : cond}`
  );
  const { rows } = await db.query(
    `WITH found AS (${parts.join(' UNION ALL ')})
     SELECT f.*, i.id AS import_id, i.channel_message_id, i.threads_post_id, i.instagram_media_id, i.is_ad,
            i.source, i.source_link
       FROM found f
       LEFT JOIN LATERAL (
         SELECT * FROM imported_listings
          WHERE status = 'published'
            AND CASE f.type WHEN 'vacancy' THEN vacancy_id WHEN 'order' THEN order_id ELSE ad_id END = f.id
          ORDER BY id DESC LIMIT 1
       ) i ON true
      ORDER BY f.created_at DESC, f.id DESC
      LIMIT ${limit}`,
    values
  );
  return rows;
}

function describeQuery(query) {
  if (query.id) return `№ ${query.id}`;
  if (query.post) return query.post;
  if (query.phone) return `номер …${query.phone.slice(-6)}`;
  return `«${query.text}»`;
}

// Откуда взялось: владельцу пишут «я этого не выкладывал», и ответить надо
// ссылкой на исходный пост.
function sourceText(row, esc) {
  if (!row.import_id) return '';
  const group = /^https?:\/\/t\.me\/(\w+)\/\d+/.exec(row.source_link || '');
  if (row.source_link) {
    return `взято из <a href="${esc(row.source_link)}">${group && group[1] !== 'c' ? `@${group[1]}` : 'группы'}</a>`;
  }
  return row.source === 'channel' ? 'взято из группы' : '';
}

function ageOf(at) {
  const ms = Date.now() - new Date(at).getTime();
  return ms < 48 * 60 * 60 * 1000 ? agoText(ms) : whenText(at);
}

const AGAIN = [
  { text: '🔎 Искать ещё', callback_data: 'fd:start' },
  { text: '☰ Меню', callback_data: 'm:home' },
];
// Девять цифр кыргызского номера; чужой (+7 в рекламе) — пусто: список ведём по +996.
const tailOf = (phone) => (normalizePhone(phone) || '').slice(-9);

// Список найденного. Под каждым — «🔒 N» (закрыть, см. closeListing.js) и «🗑 N»: пришедшее через бота снимает дорога
// ldel (bot.js) — отовсюду; поданное на сайте — fd:del, только с сайта.
function resultsView(rows, query, { esc, url }) {
  if (!rows.length) {
    return {
      text: [
        `🔎 По запросу ${esc(describeQuery(query))} ничего не нашёл.`,
        '',
        'Проверьте, нет ли опечатки, и просто напишите ещё раз: номер, телефон, ссылку или другие слова.',
      ].join('\n'),
      extra: { reply_markup: { inline_keyboard: [AGAIN] } },
    };
  }
  const lines = [`🔎 <b>Нашёл: ${rows.length}</b>${rows.length === LIMIT ? ' (показываю первые)' : ''}`, ''];
  const close = [];
  const buttons = [];
  rows.forEach((row, i) => {
    const t = TYPES[row.type];
    const n = i + 1;
    const link = url(row.type, row.id);
    const title = esc(String(row.title || 'без названия').slice(0, 70));
    const where = ['сайт'];
    if (row.channel_message_id) where.push('канал');
    if (row.threads_post_id) where.push('Threads');
    if (row.instagram_media_id) where.push('Instagram');
    lines.push(
      `${n}. ${t.icon} ${link ? `<a href="${link}">${title}</a>` : title}`,
      [
        `${t.label} № ${row.id}`,
        row.city && esc(row.city),
        row.phone && esc(row.phone),
        row.status === 'open' ? `висит: ${where.join(', ')}` : 'уже закрыто',
        row.is_ad && '📣 реклама',
      ]
        .filter(Boolean)
        .join(' · '),
      [ageOf(row.created_at), sourceText(row, esc)].filter(Boolean).join(' · ')
    );
    if (row.status === 'open') close.push({ text: `🔒 ${n}`, callback_data: `cl:${row.type}:${row.id}` });
    buttons.push({
      text: `🗑 ${n}`,
      callback_data: row.import_id ? `ldel:${row.import_id}` : `fd:del:${row.type}:${row.id}`,
    });
  });
  lines.push('');
  if (close.length) lines.push('🔒 — закрыть: на сайте «Вакансия закрыта» без номера, посты и просмотры остаются.');
  lines.push('🗑 — снять отовсюду вместе с постами: сайт, канал, Threads, Instagram. Ролик с чужими объявлениями оставлю, дам ссылку.');
  const rows5 = [];
  for (const list of [close, buttons]) for (let i = 0; i < list.length; i += 4) rows5.push(list.slice(i, i + 4));
  // Всё найденное с одного номера — закрыть разом и больше с него не брать.
  const tails = [...new Set(rows.map((row) => tailOf(row.phone)))];
  if (tails.length === 1 && tails[0].length === 9) {
    rows5.push([{ text: `🚫 Закрыть всё с …${tails[0].slice(-6)} и больше не брать`, callback_data: `fd:ban:${tails[0]}` }]);
  }
  rows5.push(AGAIN);
  return { text: lines.join('\n'), extra: { reply_markup: { inline_keyboard: rows5 }, disable_web_page_preview: true } };
}

const PROMPT = [
  '🔎 <b>Что найти?</b>',
  'Напишите одним сообщением что-то одно:',
  '• телефон — 0700 123 456',
  '• номер объявления — 6683',
  '• слова — сантехник, повар в кафе',
  '• ссылку на объявление или на пост в группе',
  '',
  'Можно вставить и всё объявление целиком — найду по номеру из него.',
].join('\n');

async function prompt(chatId, deps) {
  waiting.set(chatId, { until: Date.now() + TTL_MS });
  await deps.send(chatId, PROMPT, {
    reply_markup: { inline_keyboard: [[{ text: '✖️ Отмена', callback_data: 'fd:cancel' }]] },
  });
}

// Поиск — по /find с запросом сразу или следом за кнопкой.
async function find(chatId, raw, deps) {
  const query = parseQuery(raw);
  if (!query) {
    await prompt(chatId, deps);
    return;
  }
  const rows = await search(query, deps);
  // Не нашёл — ждём следующий запрос: после опечатки кнопку снова не нажимают.
  if (rows.length) waiting.delete(chatId);
  else waiting.set(chatId, { until: Date.now() + TTL_MS, retry: true });
  const view = resultsView(rows, query, deps);
  await deps.send(chatId, view.text, view.extra);
}

const openWith = (tail) => searchWhere({}, `status = 'open' AND ${PHONE_IS}`, [`%${tail}`], BAN_LIMIT);
const LISTINGS = ['объявление', 'объявления', 'объявлений'];
const countText = (n) => `${n} ${plural(n, LISTINGS)}`;

// «🚫 Закрыть всё с номера»: сначала вопрос — в списке кнопка стоит рядом с другими.
async function askBan(chatId, tail, deps) {
  const rows = await openWith(tail);
  const phone = displayPhone(tail);
  const after = `Посты с ним из групп не буду брать ${blocklist.DEFAULT_DAYS} дней.`;
  await deps.send(
    chatId,
    rows.length
      ? [
          `🚫 <b>Закрыть ${countText(rows.length)} с номером ${phone}?</b>`,
          ...rows.map((row) => `• ${deps.esc(String(row.title || 'без названия').slice(0, 70))}${row.is_ad ? ' — 📣 реклама' : ''}`),
          '',
          after,
        ].join('\n')
      : `🚫 <b>Открытых объявлений с номером ${phone} нет.</b>\n${after}`,
    {
      reply_markup: {
        inline_keyboard: [
          [
            { text: rows.length ? 'Да, закрыть' : 'Да, не брать', callback_data: `fd:banok:${tail}` },
            { text: '✖️ Отмена', callback_data: 'fd:cancel' },
          ],
        ],
      },
    }
  );
}

// Номер — в чёрный список первым: пока закрываем, из группы может прийти ещё одно.
// Одно не закрылось — остальные всё равно закрываем, и об этом сказано в отчёте.
async function ban(chatId, tail, deps) {
  await blocklist.add([`+996${tail}`], 'админ закрыл все объявления номера через поиск');
  const lines = [];
  const buttons = [];
  let done = 0;
  for (const row of await openWith(tail)) {
    lines.push(`• ${deps.esc(String(row.title || 'без названия').slice(0, 70))}`);
    try {
      const closed = await closeListing.close(row.type, row.id, deps, 'закрыто через бота: все объявления номера');
      // Удачное не перечисляем — только то, что осталось сделать руками.
      if (closed) {
        lines.push(...closed.warn);
        buttons.push(...closed.buttons);
      }
      done += 1;
    } catch (err) {
      lines.push(`⚠️ Не закрылось: ${deps.esc(err.message)}`);
    }
  }
  await deps.send(
    chatId,
    [
      done ? `🔒 <b>Закрыл ${countText(done)}</b> с номером ${displayPhone(tail)}` : `🔒 Закрывать с номера ${displayPhone(tail)} нечего.`,
      ...lines,
      '',
      `🚫 Номер — в чёрном списке на ${blocklist.DEFAULT_DAYS} дней: посты с ним из групп не беру. Вернуть — /blocklist.`,
    ].join('\n'),
    { disable_web_page_preview: true, ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}) }
  );
}

// Сообщение админа. true — наше, дальше его не разбирать.
async function onMessage(message, deps, { isMenuKey = () => false } = {}) {
  const chatId = message.chat.id;
  const text = String(message.text || '').trim();

  const command = text.match(/^\/find(?:@\S+)?(?:\s+([^]*))?$/i);
  if (command) {
    waiting.delete(chatId);
    await find(chatId, command[1] || '', deps);
    return true;
  }

  const state = waiting.get(chatId);
  if (!state) return false;
  waiting.delete(chatId);
  if (state.until < Date.now()) return false;
  if (/^\/cancel\b/i.test(text)) {
    await deps.send(chatId, 'Ок, отменил.');
    return true;
  }
  // Команда, кнопка меню или фото — админ занялся другим.
  if (!text || text.startsWith('/') || isMenuKey(text)) return false;
  // После «ничего не нашёл» админ мог прислать уже новое объявление — оно длинное.
  if (state.retry && (text.length > RETRY_MAX || /\n/.test(text))) return false;
  await find(chatId, text, deps);
  return true;
}

// Кнопки. true — наша.
async function onCallback(query, deps) {
  const [scope, action, type, rawId] = String(query.data || '').split(':');
  if (scope !== 'fd') return false;
  const chatId = query.message.chat.id;

  if (action === 'start') {
    await deps.answer(query.id, '');
    await prompt(chatId, deps);
    return true;
  }

  if (action === 'cancel') {
    waiting.delete(chatId);
    await deps.answer(query.id, 'Отменил');
    return true;
  }

  if ((action === 'ban' || action === 'banok') && /^\d{9}$/.test(type || '')) {
    await deps.answer(query.id, action === 'ban' ? '' : 'Закрываю');
    await (action === 'ban' ? askBan : ban)(chatId, type, deps);
    return true;
  }

  if (action === 'del' && TYPES[type]) {
    const id = Number(rawId);
    const removed = await moderation.removeWithLog({
      listingType: type,
      listingId: id,
      actor: 'bot',
      reason: 'снято через бота: поиск',
    });
    await deps.answer(query.id, removed ? 'Снял с сайта' : 'Уже снято');
    if (removed) {
      invalidate('home:');
      await deps.send(chatId, `🗑 ${TYPES[type].removed(id)}`);
    }
    return true;
  }

  await deps.answer(query.id, '');
  return true;
}

module.exports = { parseQuery, looksLikeQuery, search, resultsView, prompt, find, onMessage, onCallback, TTL_MS };
