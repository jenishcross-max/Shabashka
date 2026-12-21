// «🔒 Закрыть» — вместо удаления. Человек пишет «уберите объявление», владелец удалял пост в Threads
// и ролик в Instagram — и терял просмотры, которые они ещё набрали бы (21 декабря 2026). Теперь
// закрывается карточка: на сайте «Вакансия закрыта», номера нет, пост в группе — «⛔ Набор закрыт»,
// а посты в соцсетях остаются и ведут на похожие вакансии.
//
// Номеров в новых постах нет (см. forPost в phone.js), но в вышедших до 21 декабря они есть, и тогда
// закрытием просьбу «уберите мой номер» не решить. Поэтому читаем, что в посте написано сейчас, и
// говорим, где номер остался: в Instagram его можно стереть из подписи, в Threads — только удалить пост.
const moderation = require('../moderation');
const imports = require('./imports');
const { invalidate } = require('../cache');
const { phonesIn } = require('../phone');
const { plural } = require('./format');

const NOUNS = { vacancy: 'Вакансия закрыта', order: 'Заказ закрыт', ad: 'Объявление закрыто' };
const PAUSE_MS = 1000; // Telegram не любит частых правок в одной группе

const last9 = (phone) => String(phone || '').replace(/\D/g, '').slice(-9);
const numbersOf = (row) => [row.whatsapp_phone, ...phonesIn([row.title, row.description].join('\n'))].map(last9).filter((n) => n.length === 9);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Сама карточка. null — закрыта раньше или её уже нет.
async function shut(type, id, reason = 'закрыто через бота') {
  const row = await moderation.closeWithLog({ listingType: type, listingId: id, actor: 'bot', reason });
  if (row) invalidate('home:');
  return row;
}

// Посты закрытого. done — что бот сделал сам, warn — что осталось руками.
async function settle(type, id, row, deps) {
  const posts = await imports.postsOf(type, id);
  const done = [];
  const warn = [];
  const buttons = [];

  const inChannel = posts.filter((post) => post.channel_message_id);
  let marked = 0;
  for (const [i, post] of inChannel.entries()) {
    if (i) await (deps.pause || wait)(PAUSE_MS);
    try {
      await deps.editPost(post.channel_message_id, post.parsed);
      marked += 1;
    } catch (err) {
      // «not modified» — уже поправлен, «not found» — удалён руками.
      if (/not modified|not found/i.test(err.message)) marked += 1;
      else warn.push(`⚠️ Пост в Telegram-группе не поправить (${deps.esc(err.message)}): ${deps.postLink(post.channel_message_id)}`);
    }
  }
  if (marked) done.push('📢 В Telegram-группе — «⛔ Набор закрыт».');

  const numbers = numbersOf(row);
  const hasNumber = (text) => {
    const digits = String(text || '').replace(/\D/g, '');
    return numbers.some((n) => digits.includes(n));
  };
  const seen = new Set(); // ролик один на несколько объявлений и повторов
  const places = new Set();
  const unread = new Set();
  for (const post of posts) {
    const ask = {};
    if (post.threads_post_id && !seen.has(`t${post.threads_post_id}`)) ask.threadsPostId = post.threads_post_id;
    if (post.instagram_media_id && !seen.has(`i${post.instagram_media_id}`)) ask.instagramMediaId = post.instagram_media_id;
    if (!ask.threadsPostId && !ask.instagramMediaId) continue;
    seen.add(`t${post.threads_post_id}`).add(`i${post.instagram_media_id}`);
    const { threads, instagram } = await deps.postTexts(ask);
    if (ask.threadsPostId) {
      places.add('Threads');
      if (!threads) unread.add('посте Threads');
      else if (hasNumber(threads.text)) {
        warn.push(`⚠️ В ${linked('посте Threads', threads.link)} стоит номер, а менять текст Threads не даёт. Просят убрать номер — удалите пост кнопкой ниже.`);
        buttons.push([{ text: '🗑 Удалить пост в Threads', callback_data: `cl:th:${post.id}` }]);
      }
    }
    if (ask.instagramMediaId) {
      places.add('Instagram');
      if (!instagram) unread.add('подписи к ролику');
      else if (hasNumber(instagram.text)) {
        warn.push(`⚠️ В ${linked('подписи к ролику', instagram.link)} стоит номер. Откройте ролик, «⋯» → «Редактировать» и сотрите номер: ролик и просмотры останутся.`);
      }
    }
  }
  for (const digest of await deps.digests(type, id).catch(() => [])) {
    warn.push(
      `⚠️ Номер есть и в выпуске «${linked(deps.esc(digest.title), digest.link)}» в Threads. Там ещё ${digest.others} ${plural(digest.others, ['объявление', 'объявления', 'объявлений'])} — удаляйте, только если просят убрать номер.`
    );
  }
  if (unread.size) warn.push(`⚠️ Не смог проверить, нет ли номера в ${[...unread].join(' и ')}.`);
  if (places.size) done.push(`🧵 Посты в ${[...places].join(' и ')} остались, просмотры не пропадут.`);

  const ads = posts.filter((post) => post.is_ad);
  for (const ad of ads) await deps.cancelAd(ad.id).catch(() => {});
  if (ads.length) done.push('🔁 Поднятия рекламы отменены.');

  return { row, done, warn, buttons };
}

// Для «закрыть всё с номера» (findListing.js): и карточка, и посты.
async function close(type, id, deps, reason) {
  const row = await shut(type, id, reason);
  return row && settle(type, id, row, deps);
}

const linked = (text, url) => (url ? `<a href="${url}">${text}</a>` : text);

function report(type, id, { row, done, warn, buttons }, deps) {
  const noun = NOUNS[type];
  return {
    text: [
      `🔒 <b>${noun}</b>: «${linked(deps.esc(row.title || 'без названия'), deps.url(type, id))}»`,
      '',
      'На сайте так и написано, номера там больше нет.',
      ...done,
      ...warn,
      '',
      'Ответ человеку — нажмите, чтобы скопировать:',
      `<code>Здравствуйте! Готово: ${noun.toLowerCase()}, номера на сайте больше нет.</code>`,
    ].join('\n'),
    extra: { disable_web_page_preview: true, ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}) },
  };
}

// cl:<vacancy|order|ad>:<id> — закрыть; cl:th:<импорт> — удалить старый пост с номером в Threads.
async function onCallback(query, deps) {
  const [scope, type, rawId] = String(query.data || '').split(':');
  if (scope !== 'cl') return false;
  const chatId = query.message.chat.id;
  const id = Number(rawId);

  if (type === 'th') {
    await deps.answer(query.id, 'Удаляю пост');
    await deps.send(chatId, await deps.removeThreads(id));
    return true;
  }
  const row = NOUNS[type] ? await shut(type, id) : null;
  // Ответить кнопке — до обхода постов: на него уходят секунды, а Telegram столько не ждёт.
  await deps.answer(query.id, row ? 'Закрыл' : 'Уже закрыто');
  if (row) {
    const view = report(type, id, await settle(type, id, row, deps), deps);
    await deps.send(chatId, view.text, view.extra);
  }
  return true;
}

module.exports = { close, onCallback, NOUNS };
