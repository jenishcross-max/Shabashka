const { domainToUnicode } = require('url');

const tg = require('./api');
// Кто имеет право публиковать через бота. Список общий с уведомлениями о жалобах
// (см. notify.js): это те же люди и тот же чат.
const { ADMIN_IDS, isAllowed, notifyAdmins } = require('./notify');
const extract = require('./extract');
const { abroadWork } = require('../abroad');
const students = require('../students');
const imports = require('./imports');
const deferred = require('./deferred');
const queue = require('./queue');
const social = require('../social');
const follow = require('../social/follow');
const more = require('../social/more');
const dm = require('../dm');
const instagramDmView = require('./instagramDmView');
const spam = require('../spam');
const digestRepo = require('../digestRepo');
const feedStats = require('./feedStats');
const blocklist = require('./blocklist');
const leader = require('../leader');
const summary = require('./summary');
const rejected = require('./rejected');
const adGroups = require('./adGroups');
const menu = require('./menu');
const products = require('./products');
const subscriptions = require('./subscriptions');
const commands = require('./commands');
const throttle = require('./throttle');
const rubrics = require('./rubrics');
const rubricPosts = require('./rubricPosts');
const rubricsRepo = require('../rubricsRepo');
const stories = require('./stories');
const adRaises = require('./adRaises');
const adRemoval = require('./adRemoval');
const taskShare = require('./taskShare');
const outreach = require('./outreach');
const groupPost = require('./groupPost');
const findListing = require('./findListing');
const closeListing = require('./closeListing');
const reports = require('./reports');
const { isBroken, failText } = require('../connection');
const whatsapp = require('../whatsapp');
const { chatUrl } = require('../waChat');
const { channelLink } = require('../whatsapp/channel');
const { telegramGroup, telegramGroupLink } = require('../telegramGroup');
const groupPromo = require('./groupPromo');
const groupSeekers = require('./groupSeekers');
const groupGuard = require('./groupGuard');
const taskEvents = require('../taskEvents');
const vacancyEvents = require('../vacancyEvents');
const siteShare = require('./siteShare');
const serviceEvents = require('../serviceEvents');
const serviceReview = require('./serviceReview');
const serviceShare = require('./serviceShare');
const announcement = require('./announcement');
const serviceForm = require('./serviceForm');
const masterReviews = require('./masterReviews');
const photoStorage = require('../photoStorage');
const tasksRepo = require('../tasksRepo');
const { tag } = require('../sourceTag');
const { num, plural, viewsWord, clamp, clock, whenText, agoText, repeatLine } = require('./format');
const { payText } = require('../salaryUnit');
const EMPLOYMENT_TYPES = require('../employmentTypes');
const EXPERIENCE_LEVELS = require('../experienceLevels');

const EMPLOYMENT_LABELS = Object.fromEntries(EMPLOYMENT_TYPES.map((t) => [t.value, t.label]));
const EXPERIENCE_LABELS = Object.fromEntries(EXPERIENCE_LEVELS.map((t) => [t.value, t.label]));

const SITE_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
// Публичный канал, куда бот сам постит опубликованные объявления. Не задан —
// просто пропускаем этот шаг, остальная публикация работает как раньше.
const CHANNEL_ID = process.env.TELEGRAM_CHANNEL_ID || '';

// board — объявление не про работу. С октября 2026 это раздел «Объявления»
// на сайте, и у каждого своя страница (раньше — записка на доске с якорем).
const LISTING_PATHS = { vacancy: 'vacancies', order: 'orders', board: 'ads' };

// Посты из чужих групп бот публикует молча: карточку, очередь площадок и
// отчёты по ним не присылает, а считает для сводки (см. summary.js). Из групп
// их выходит под сотню в день, и по пять сообщений на каждый топили в чате то,
// что требует решения: оплату рекламы, отказ площадки, вопрос из директа.
// Снять лишнее можно из /last. SOURCE_REPORTS=full возвращает отчёт по каждому.
const GROUP_REPORTS = String(process.env.SOURCE_REPORTS || 'summary').trim();
const isQuiet = (source) => source === 'channel' && GROUP_REPORTS !== 'full';

// Текст объявления для публикации — без внутренних пометок вроде ⚠️ note,
// которые имеют смысл только админу. Возвращает обычный текст без HTML-разметки:
// caller сам решает, экранировать его для Telegram или взять как есть
// для wa.me-ссылки.
// Домен у сайта кириллический, и в ссылке он лежит в punycode-виде
// (xn--80aaac0cyed.com) — так его понимают DNS и браузеры. Читать такое человеку
// невозможно, поэтому во всех текстах показываем развёрнутый адрес без схемы:
// «шабашка.com/orders/131». В Telegram ссылка уходит настоящим тегом с исходным
// адресом, WhatsApp нажимает и такой. А Threads кириллический адрес ссылкой не
// считает — там нужна карточка (link в social/threads.js).
function prettyLink(link) {
  if (!link) return '';
  try {
    const u = new URL(link);
    // Якорь оставляем: у записки на доске своей страницы нет, и адрес без #p12
    // привёл бы в общую ленту вместо конкретного объявления.
    return `${domainToUnicode(u.host)}${u.pathname}${u.search}${u.hash}`.replace(/\/$/, '');
  } catch {
    return link;
  }
}

// Имя бота — для команд в группе вида /subs@имя: чужому боту не отвечаем (см.
// onGroupMessage в subscriptions.js). Меняется только со сменой токена.
let botUsername = null;
async function botName() {
  if (!botUsername) botUsername = (await tg.call('getMe')).username || null;
  return botUsername;
}

// Что нужно подписке на вакансии (см. subscriptions.js): как писать, отвечать на
// кнопку, менять кнопки под сообщением и как показывать ссылки на сайт.
const subscriptionDeps = {
  botName,
  send: (chatId, text, extra) => tg.sendMessage(chatId, text, extra),
  answer: (id, text) => tg.answerCallbackQuery(id, text),
  edit: (chatId, messageId, extra) =>
    tg.call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, ...extra }),
  siteUrl: SITE_URL,
  pretty: prettyLink,
};

// Ответ ищущему работу в нашей группе (см. groupSeekers.js): три свежих заказа
// за сутки и кнопки «вся подработка» и «получать вакансии».
const seekerDeps = {
  botName,
  groupId: CHANNEL_ID,
  siteUrl: SITE_URL,
  pretty: prettyLink,
  send: (chatId, text, extra) => tg.sendMessage(chatId, text, extra),
};

// Модератор нашей группы (см. groupGuard.js): мусор удаляет, за наркотики,
// казино, интим и чужие документы запрещает писать. GROUP_GUARD=off — выключить.
// GROUP_GUARD_ALLOW — чьи ссылки t.me можно (через запятую), кроме своей группы
// и бота: например канал партнёра.
const guardDeps = {
  groupId: CHANNEL_ID,
  enabled: !/^(off|no|нет|-)$/i.test(String(process.env.GROUP_GUARD || '').trim()),
  isAdmin: isAllowed,
  // Админы группы, назначенные в самом Telegram: их не проверяем.
  admins: (chatId) => tg.call('getChatAdministrators', { chat_id: chatId }),
  // Привязанный к группе канал: его посты от имени канала — свои.
  chat: (chatId) => tg.call('getChat', { chat_id: chatId }),
  call: (method, payload) => tg.call(method, payload),
  report: (text, extra) => notifyAdmins(text, extra),
  answer: (id, text) => tg.answerCallbackQuery(id, text),
  edit: (chatId, messageId, extra) =>
    tg.call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, ...extra }),
};
const GUARD_ALLOW = String(process.env.GROUP_GUARD_ALLOW || '')
  .split(',')
  .map((s) => s.trim().replace(/^@/, ''))
  .filter(Boolean);

// Сообщение группы — модератору. true — убрано. Ссылки на свою группу и на бота
// разрешены: имя бота узнаём у Telegram один раз (см. botName).
async function guardGroup(message, opts) {
  const chat = message && message.chat;
  if (!guardDeps.enabled || !CHANNEL_ID || !chat || !['group', 'supergroup'].includes(chat.type)) return false;
  const allowUsernames = [chat.username, ...(await ownUsernames())].filter(Boolean);
  return groupGuard.onMessage(message, { ...guardDeps, allowUsernames }, Date.now(), opts);
}
// Чьи ссылки t.me — свои: бот, наша группа и разрешённые в GROUP_GUARD_ALLOW.
async function ownUsernames() {
  const bot = await botName().catch(() => null);
  return [bot, CHANNEL_ID.startsWith('@') ? CHANNEL_ID.slice(1) : '', ...GUARD_ALLOW].filter(Boolean);
}

// Биржа (см. taskShare.js): карточка новой задачи админам и раздача по кнопке —
// в Threads, Telegram-канал и подписчикам на задачи.
const taskShareDeps = {
  ...subscriptionDeps,
  edit: (chatId, messageId, text) => tg.editMessageText(chatId, messageId, text),
  adminIds: [...ADMIN_IDS],
  load: (id) => tasksRepo.get(id),
  channel: CHANNEL_ID ? (html) => tg.sendMessage(CHANNEL_ID, html) : null,
  threads: social.threadsConfigured() ? (text) => social.shareRubric({ text }).then((r) => r.threads) : null,
  report: (text) => notifyAdmins(text),
  subscribers: {
    count: () => subscriptions.taskSubscribers(),
    notify: (task) => subscriptions.notifyTask(task, subscriptionDeps),
  },
};

// Вакансии с сайта (см. siteShare.js): постоянных работодателей бот раздаёт сам,
// новых и со ссылками — только из меню, «💼 Вакансии с сайта».
const siteShareDeps = {
  review: true,
  spread: (importId, parsed, vacancy) => spreadSiteVacancy(importId, parsed, vacancy),
  send: (chatId, text, extra) => tg.sendMessage(chatId, text, extra),
  answer: (id, text) => tg.answerCallbackQuery(id, text),
  edit: (chatId, messageId, text) => tg.editMessageText(chatId, messageId, text),
  link: (id) => listingUrl('vacancy', id),
  pretty: prettyLink,
};

// Новая услуга — пост «У нас появился новый мастер» во всех соцсетях (см. serviceShare.js).
// С ним же выходит объявление (announcement.js).
const serviceShareDeps = {
  site: SITE_URL,
  link: (id) => listingUrl('board', id),
  pretty: prettyLink,
  telegram: async (html, photo) => {
    if (!CHANNEL_ID) throw new Error('не задан TELEGRAM_CHANNEL_ID');
    const sent = photo ? await tg.sendPhoto(CHANNEL_ID, photo, html) : await tg.sendMessage(CHANNEL_ID, html);
    return channelPostLink(sent.message_id);
  },
  whatsappReady: () => whatsapp.ready(),
  whatsapp: (text) => whatsapp.share(text),
  social: (job) => social.shareProduct(job),
  postLink: (platform, id) => (platform === 'threads' ? social.threadsPermalink(id) : social.instagramPermalink(id)),
  report: (html) => tg.sendMessage(adminChat(), html),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()),
};

// Свои продукты — ещё и в наши группы, если это включено у продукта (см. products.js).
products.useGroups({
  telegram: async (html, image) => {
    if (!CHANNEL_ID) throw new Error('не задан TELEGRAM_CHANNEL_ID');
    const sent = image ? await tg.sendPhoto(CHANNEL_ID, image, html) : await tg.sendMessage(CHANNEL_ID, html);
    return { id: sent.message_id, link: channelPostLink(sent.message_id) };
  },
  whatsapp: (text, picture) => whatsapp.groupPost(text, picture),
});

// Услуги с сайта (см. serviceReview.js): выходят только после «Опубликовать».
const serviceReviewDeps = {
  adminIds: [...ADMIN_IDS],
  send: (chatId, text, extra) => tg.sendMessage(chatId, text, extra),
  album: (chatId, urls) => tg.sendPhotoUrls(chatId, urls),
  answer: (id, text) => tg.answerCallbackQuery(id, text),
  edit: (chatId, messageId, text, extra) => tg.editMessageText(chatId, messageId, text, extra),
  link: (id) => prettyLink(listingUrl('board', id)),
  masterLink: (id) => prettyLink(`${SITE_URL}/mastera/${id}`),
  // Решение — мастеру в личку, если он подал услугу через бота.
  tell: (chatId, text) => tg.sendMessage(chatId, text),
  forget: (paths) => photoStorage.remove(paths).catch((err) => console.error('[услуги] фото мастера не удалил:', err.message)),
  photoUrl: (path) => photoStorage.publicUrl(path),
  approved: (ad) => serviceShare.share(ad, serviceShareDeps),
};

// Анкета мастера (см. serviceForm.js): услуги прямо в боте, без регистрации.
const serviceFormDeps = { ...subscriptionDeps, download: (fileId) => tg.downloadFile(fileId) };

// Списки сайта и Telegram-группа — для рубрик, WhatsApp и историй (см. stories.js).
const listUrl = (type) => (SITE_URL && LISTING_PATHS[type] ? `${SITE_URL}/${LISTING_PATHS[type]}` : '');
// WhatsApp-группа: откуда зовём, такая и ссылка (см. waChat.js). Группы нет — пусто, и нигде не зовём.
const waChat = async (from = '') => chatUrl(SITE_URL, await whatsapp.groupUrl(), from);
const storyDeps = {
  siteUrl: listUrl,
  pretty: prettyLink,
  telegramUrl: prettyLink(telegramGroupLink(SITE_URL, 'whatsapp')),
  waChat,
};

// «✍️ Написать в группу» (см. groupPost.js): пост админа от имени бота.
const groupPostDeps = {
  ...subscriptionDeps,
  channelId: CHANNEL_ID,
  copy: (to, from, messageId) => tg.copyMessage(to, from, messageId),
  edit: (chatId, messageId, text) => tg.editMessageText(chatId, messageId, text),
  esc: tg.esc,
};

// «🔎 Найти» (см. findListing.js): объявление по номеру, ссылке,
// телефону или словам. Ссылка на «объявление» — та же, что у записки доски.
const findDeps = {
  ...subscriptionDeps,
  esc: tg.esc,
  url: (type, id) => listingUrl(type === 'ad' ? 'board' : type, id),
  // «🔒 Закрыть» (см. closeListing.js): посты остаются, пост в группе — «⛔ Набор закрыт».
  editPost: (messageId, parsed) => markPostClosed(messageId, parsed),
  postLink: (messageId) => channelPostLink(messageId),
  postTexts: (ids) => social.postTexts(ids),
  digests: async (type, id) =>
    Promise.all(
      (await rubricPosts.withPhoneOf(type, id)).map(async (post) => ({
        ...post,
        link: await social.threadsPermalink(post.id).catch(() => ''),
      }))
    ),
  cancelAd: (importId) => adRaises.cancel(importId),
  removeThreads: async (importId) => {
    const row = await imports.get(importId);
    const away = row ? await social.unpublish({ threadsPostId: row.threads_post_id }) : {};
    return away.threads ? threadsLine(away.threads) : '🧵 Поста в Threads уже нет.';
  },
  // «t.me/Shabashkacom/123» — наш пост? Тогда его номер.
  ownPost: (post) => {
    const [, chat, id] = /^(.+)\/(\d+)$/.exec(post) || [];
    const ours = [telegramGroup(), channelPostLink(1).replace(/\/1$/, '')]
      .filter(Boolean)
      .map((link) => link.replace(/^https?:\/\//, '').toLowerCase());
    return chat && ours.includes(chat.toLowerCase()) ? Number(id) : null;
  },
};

// Поднятия рекламы (см. adRaises.js): по расписанию, кнопкой «🔁 Поднять
// сейчас» и повтор застрявшей после перезапуска.
const raiseDeps = {
  report: (chatId, text) => tg.sendMessage(chatId || adminChat(), text),
  siteLink: (ad) => prettyLink(adSiteUrl(ad)),
};

function publicText(parsed, listingType, siteLink) {
  const isVacancy = listingType === 'vacancy';
  const isBoard = listingType === 'board';
  const lines = [`${students.label(listingType, parsed)}: ${parsed.title || 'Без заголовка'}`, ''];

  // У записки на доске нет категории — там остаётся один город
  const meta = (isBoard ? [parsed.city] : [parsed.category, parsed.city]).filter(Boolean).join(' · ');
  if (meta) lines.push(meta);
  if (isVacancy) {
    const empExp = [EMPLOYMENT_LABELS[parsed.employment_type], EXPERIENCE_LABELS[parsed.experience]]
      .filter(Boolean)
      .join(' · ');
    if (empExp) lines.push(empExp);
  }
  if (parsed.address) lines.push(`📍 ${parsed.address}`);
  const pay = payText(listingType, parsed.budget);
  if (pay) lines.push(`💰 ${pay}`);
  if (parsed.phone) lines.push(`📞 ${parsed.phone}`);
  if (parsed.work_format === 'online') lines.push('💻 Удалённо');
  if (parsed.description) lines.push('', parsed.description);
  if (siteLink) lines.push('', siteLink);

  return lines.join('\n');
}

// Соцсети публикуются уже после того, как объявление ушло на сайт: Threads —
// почти сразу, текстом, а Instagram — с задержкой, ему нужен ролик, а
// кодирование и обработка на стороне Meta занимают до пары минут. Держать ради
// этого подтверждение публикации было бы странно, поэтому шаг отдельный и
// отвечает своим сообщением, а провал соцсетей публикацию не отменяет.
const SITE_LABELS = { instagram: '📸 Instagram', threads: '🧵 Threads' };

function retryKeyboard(retryId) {
  return {
    reply_markup: {
      inline_keyboard: [[{ text: '🔁 Попробовать опубликовать ещё раз', callback_data: `rt:${retryId}` }]],
    },
  };
}

// Отчёт по площадкам. Ненастроенную площадку тоже называем: раньше её
// пропускали молча, и «в Threads ничего не публикуется» выглядело как сбой
// публикации, хотя дело было в незаданном токене. В провалы она не идёт —
// повторять нечего, и ролик в чат из-за неё отдавать не за чем.
function socialReport(result) {
  // Порядок — как в публикации: Threads первым, Instagram последним.
  const sites = ['threads', 'instagram'].filter((name) => result[name]);
  const failed = sites.filter((name) => !result[name].posted);
  const lines = sites
    .filter((name) => result[name].posted)
    .map((name) => `${SITE_LABELS[name]}: опубликовано`);
  for (const name of failed) lines.push(`${SITE_LABELS[name]}: ${tg.esc(result[name].reason)}`);
  // Только когда есть с чем сравнить: если не настроено вообще ничего, об этом
  // скажет result.reason, и повторять то же самое двумя строками незачем.
  if (sites.length) {
    for (const name of result.skipped || []) lines.push(`${SITE_LABELS[name]}: не настроен`);
  }
  return { sites, failed, lines };
}

// true, если хоть одна из недобитых площадок упёрлась не во временный сбой, а
// в потолок, который часами не сдвинется (суточная квота Instagram, антиспам
// Threads) — см. isHardLimit в social/net.js. Частые автопопытки тут не
// помогают, а только тратят ту же квоту или продлевают подозрение, поэтому
// такие случаи идут не обычным каскадом, а одним долгим ожиданием
// (LIMIT_RETRY_DELAY_MS в scheduleAutoRetry).
function hasHardLimit(result, failed) {
  return failed.some((name) => result[name] && result[name].hardLimit);
}

// Автоматические повторы, если что-то не опубликовалось: без них админу
// пришлось бы самому нажимать «Попробовать ещё раз» на каждый недобитый ролик,
// а по факту чаще всего дело во временном сбое площадки — токен протухает
// редко, а сеть или лимит Meta отпускают сами.
// Кнопка при этом никуда не девается — ей можно поторопить, не дожидаясь паузы.
//
// Пауза растёт, а не держится на пяти минутах: сетевой сбой проходит за минуты,
// а «User is performing too many actions» в Instagram — это троттлинг на часы, и
// частые попытки в него же и упираются, только тратя лимит приложения. Всего
// расписание тянется около шести часов (TTL задания в social/index.js — восемь).
const MINUTE_MS = 60 * 1000;
const AUTO_RETRY_DELAYS = [5, 10, 20, 30, 45, 60, 60, 60, 60].map((m) => m * MINUTE_MS);
const AUTO_RETRY_SPAN = 'почти шесть часов';

// Суточная норма площадки — не сбой, и пятиминутными повторами её не пройти:
// окно у Instagram скользящее, место освобождается ровно через сутки после той
// публикации, которая его заняла. Раньше на этом каскад останавливался совсем,
// и ролик ждал, пока админ вспомнит про кнопку, — а чаще всего не вспоминал, и
// объявление оставалось на сайте, но не в Instagram. Теперь бот обнуляет
// расписание и возвращается через десять часов: к этому времени первые за
// прошлые сутки публикации из окна уже выпали, а сам он ждать не заставляет.
const LIMIT_RETRY_DELAY_MS = 10 * 60 * 60 * 1000;
// Сколько раз так ждать. Два захода — это сутки с лишним; если и после них
// места нет, дело не в норме, а в том, что аккаунт занят чем-то ещё, и держать
// ролик в памяти дальше незачем — остаётся кнопка.
const LIMIT_RETRY_MAX = 2;

// Повтор удался — в счётчики сводки. Провал повтора не считаем: он уже
// посчитан с первой попытки, а девять неудачных заходов — это одна неудача.
function countRetried(result) {
  if (result.threads && result.threads.posted) feedStats.bump('th.ok');
  if (result.instagram && result.instagram.posted) feedStats.bump(result.instagram.asImage ? 'ig.image' : 'ig.reel');
}

// Пост вышел с повтора: записываем его, как и вышедший сразу, — иначе ни удалить, ни посчитать просмотры.
// Возвращает строки, если объявление за это время сняли и пост пришлось убрать.
async function onRetried(result) {
  const contexts = (result.contexts || []).filter((ctx) => ctx && ctx.importId);
  const [first] = contexts;
  if (!first || result.digest) return null;
  const threadsId = result.threads && result.threads.posted ? result.threads.id : null;
  const reelId = result.instagram && result.instagram.posted ? result.instagram.id : null;
  const note = (err) => console.error('[повтор] пост не записан:', err.message);
  if (threadsId && !first.campaignId) await imports.setPosts(first.importId, { threadsPostId: threadsId }).catch(note);
  if (reelId) for (const ctx of contexts) await imports.setPosts(ctx.importId, { instagramMediaId: reelId }).catch(note);
  if (contexts.length === 1) {
    const late = await adRemoval.late(first.importId, { threads: [threadsId].filter(Boolean), instagram: [reelId].filter(Boolean) });
    if (late) return late.lines;
  }
  if (threadsId) await trackAd(first, { id: threadsId, title: result.title, text: result.threadsItem && result.threadsItem.text }).catch(note);
  return null;
}

// Пост рекламы — в кампанию: по ней бот следит за просмотрами и находит все посты, когда рекламу снимают.
// Первый заводит её, следующие добавляются. Возвращает номер новой кампании.
async function trackAd(ctx, { id, title, text }) {
  if (ctx.campaignId) {
    await social.adTracker.addPost(ctx.campaignId, id);
    return null;
  }
  if (!ctx.ad) return null;
  return social.adTracker.track({
    chatId: ctx.chatId,
    importId: ctx.importId || null,
    title,
    threadsText: text,
    media: ctx.adMedia || null,
    card: ctx.card || null,
    postId: id,
  });
}

// quiet — пост из группы: повторяем так же, но в чат об этом не пишем.
function scheduleAutoRetry(chatId, retryId, attempt = 0, waited = 0, quiet = false) {
  // Ожидание нормы идёт своим сроком и не тратит попытку каскада: вернувшись
  // через десять часов, бот начинает расписание заново, как с первой публикации.
  const delay = attempt === 0 && waited ? LIMIT_RETRY_DELAY_MS : AUTO_RETRY_DELAYS[attempt];
  setTimeout(async () => {
    let result;
    try {
      result = await social.retry(retryId);
    } catch (err) {
      console.error('Автопостинг (авто-повтор):', err);
      return;
    }
    if (!result) return; // ролик выветрился из памяти — дальше только вручную, из сообщения выше
    countRetried(result);
    const removed = await onRetried(result);
    if (removed) {
      if (!quiet) await tg.sendMessage(chatId, ['🗑 Пост вышел уже после снятия:', ...removed].join('\n')).catch(() => {});
      return;
    }

    const { sites, failed, lines } = socialReport(result);
    // reason — это причина, по которой до площадок вообще не дошло (ни одна не
    // настроена). Без этой строки провал выглядел бы как успех.
    if (result.reason) lines.push(`🎬 ${tg.esc(result.reason)}`);

    if (!failed.length && !result.reason) {
      if (sites.length && !quiet) {
        await tg
          .sendMessage(chatId, `${sites.map((n) => SITE_LABELS[n]).join(' и ')} — опубликовано (сам, с повторной попытки)`)
          .catch(() => {});
      }
      return;
    }

    if (hasHardLimit(result, failed)) {
      // Квота или антиспам-блокировка сама за минуты не пройдёт — дальнейшие
      // попытки каждые 5-60 минут только жгли бы её впустую. Каскад обнуляем и
      // возвращаемся к ролику через десять часов, когда окно сдвинется.
      if (waited < LIMIT_RETRY_MAX && result.retryId) {
        scheduleAutoRetry(chatId, result.retryId, 0, waited + 1, quiet);
        if (quiet) return;
        await tg
          .sendMessage(
            chatId,
            `⏳ Упёрлись в лимит площадки: ${lines.join('; ')}\nПопробую сам через 10 часов — присылать заново не нужно.`
          )
          .catch(() => {});
        return;
      }
      if (quiet) return;
      await tg
        .sendMessage(
          chatId,
          `⏳ Лимит площадки не отпустил и через ${waited * 10} часов: ${lines.join('; ')}\nДальше только кнопкой в сообщении с роликом.`
        )
        .catch(() => {});
      return;
    }

    if (attempt + 1 < AUTO_RETRY_DELAYS.length && result.retryId) {
      scheduleAutoRetry(chatId, result.retryId, attempt + 1, waited, quiet);
      return;
    }

    // Автопопытки кончились — дальше только руками по кнопке в исходном сообщении.
    if (quiet) return;
    await tg
      .sendMessage(chatId, `⚠️ Само не получилось за ${AUTO_RETRY_SPAN}: ${lines.join('; ')}`)
      .catch(() => {});
  }, delay);
}

// Ни одна площадка больше не отвечает сразу: в Threads объявление уходит по
// одному, но не залпом (его антиспам ловит частоту), а в Instagram — пачкой по
// три (квота считает посты, а не объявления). Поэтому здесь только расписка о
// приёме: что куда встало в очередь. Чем кончилось, скажут отдельные сообщения
// из social.onThreads и social.onReel ниже.
// importId едет в ctx до самых отчётов: пост в Threads и ролик уходят минутами
// позже, и связать их с объявлением можно только так. Без этого снятие
// объявления знало бы про один сайт (см. imports.setPosts).
// dmChatId — реклама оплачена в директе Threads (см. src/dm): когда пост выйдет,
// ссылку на него получит сам рекламодатель.
// quiet — пост из группы (см. isQuiet): на площадки уходит так же, но расписки
// о приёме в чат нет.
async function shareToSocial(
  chatId,
  parsed,
  listingType,
  siteLink,
  { priority = false, importId = null, dmChatId = null, quiet = false, repeat = '' } = {}
) {
  try {
    const result = await social.shareListing(
      parsed,
      listingType,
      siteLink,
      { chatId, importId, ...(quiet ? { quiet: true } : {}), ...(dmChatId ? { dmChatId, dmLink: siteLink } : {}) },
      { priority, repeat, chat: prettyLink(await waChat('threads')) }
    );
    if (quiet) return;
    const lines = [];
    if (result.reason) lines.push(`🎬 ${tg.esc(result.reason)}`);
    for (const name of result.skipped || []) lines.push(`${SITE_LABELS[name]}: не настроен`);

    if (result.threadsQueued) {
      lines.push(
        result.threadsWaiting <= 1
          ? '🧵 Threads: публикую'
          : `🧵 Threads: ${result.threadsWaiting}-й в очереди, посты идут раз в ${social.THREADS_INTERVAL_MIN} мин`
      );
    }

    if (result.repeatSkipped) lines.push('🎬 Instagram: повтор в очередь не ставлю — место займёт новое объявление');

    if (result.queued) {
      // Ролик выходит по расписанию, а не сразу (см. RELEASE_INTERVAL_MS в
      // social/index.js), и молчание Instagram читалось бы как сбой. Поэтому
      // говорим и сколько объявлений ждёт вместе с этим, и когда ближайший
      // выпуск. У платной рекламы расписания нет — она уезжает сразу.
      lines.push(
        result.releaseInMin
          ? `🎬 «${tg.esc(result.collection)}»: в очереди ${result.waiting}, до ${social.BATCH_SIZE} в ролике, выпуск раз в ${result.releaseInMin} мин`
          : `🎬 «${tg.esc(result.collection)}» — собираю ролик`
      );
    }

    if (lines.length) await tg.sendMessage(chatId, lines.join('\n'));
  } catch (err) {
    if (quiet) {
      console.error('Соцсети (пост из группы):', err.message);
      return;
    }
    await tg.sendMessage(chatId, `⚠️ Соцсети: ${tg.esc(failText(err))}`);
  }
}

// Отчёт по посту в Threads. Как и у ролика, приходит не в ответ на объявление,
// а когда до поста дошла очередь, — поэтому называем заголовок, иначе непонятно,
// за какое из объявлений оно отчитывается.
social.onThreads(async ({ title, ctx, posted, closed, reason, hardLimit, retryId, id, text }) => {
  const chatId = ctx && ctx.chatId;
  // Закрыли на сайте, пока пост ждал очереди, — не сбой: ни в счётчик, ни в повторы.
  if (closed) {
    if (chatId && !ctx.quiet) {
      await tg
        .sendMessage(chatId, `🧵 В Threads не выкладываю — объявление уже закрыто: ${tg.esc(clamp(title || 'без заголовка', 80))}`)
        .catch(() => {});
    }
    return;
  }
  feedStats.bump(posted ? 'th.ok' : 'th.fail');
  // Запоминаем до отчёта и независимо от него: чат мог отвалиться, а пост уже
  // висит, и снимать его потом всё равно придётся. Повтор рекламы (campaignId)
  // карточку на сайте не заменяет — снимать по ней надо первый пост.
  if (posted && ctx && ctx.importId && !ctx.campaignId) {
    await imports.setPosts(ctx.importId, { threadsPostId: id }).catch((err) =>
      console.error('[снятие] id поста Threads не записан:', err.message)
    );
  }

  // Сняли, пока пост ждал очереди: иначе он остался бы в ленте без единой кнопки, которая его убирает.
  const late = posted && ctx ? await adRemoval.late(ctx.importId, { threads: [id] }) : null;
  if (late) {
    const words = `🗑 «${tg.esc(clamp(title || 'без заголовка', 80))}» вышла уже после снятия:\n${late.lines.join('\n')}`;
    if (chatId && !ctx.quiet) await tg.sendMessage(chatId, words).catch(() => {});
    return;
  }

  // Реклама: пост заводит кампанию, за которой бот следит сутки и потом
  // отчитывается просмотрами (см. social/adTracker.js). Повтор кнопкой
  // «поднять» добавляется к той же кампании — просмотры складываются.
  let tracked = false;
  let campaignId = null;
  if (posted && ctx && (ctx.ad || ctx.campaignId)) {
    try {
      campaignId = await trackAd(ctx, { id, title, text });
      tracked = true;
    } catch (err) {
      console.error('[реклама] кампания не заведена:', err.message);
    }
  }

  // Реклама из директа: ссылку на пост — рекламодателю, туда же, где он платил.
  // Своим ходом: отчёт админу ждать её незачем.
  if (posted && ctx && ctx.dmChatId && !ctx.campaignId) {
    social
      .threadsPermalink(id)
      .catch(() => '')
      .then((link) => dm.onPosted(ctx.dmChatId, link || ctx.dmLink || '', campaignId))
      .catch((err) => console.error('[директ] ссылка на пост не ушла:', err.message));
  }

  if (!chatId) return;
  // Пост из группы: в чат не пишем, в сводке он уже посчитан. Не вышел —
  // повторяем так же, как обычный, только молча.
  if (ctx.quiet) {
    if (!posted && retryId) scheduleAutoRetry(chatId, retryId, 0, hardLimit ? 1 : 0, true);
    return;
  }
  const what = tg.esc(clamp(title || 'без заголовка', 80));

  if (posted) {
    const lines = [`🧵 Threads — опубликовано: ${what}`];
    if (tracked && !ctx.campaignId) {
      lines.push(
        `📊 Слежу за просмотрами: через ${Math.round(social.adTracker.WARN_AFTER_MS / 3600000)} ч скажу, если реклама отстаёт, через сутки пришлю отчёт.`
      );
    }
    if (tracked && ctx.campaignId) lines.push('📊 Просмотры этого поста сложатся с первым в отчёте.');
    await tg.sendMessage(chatId, lines.join('\n')).catch(() => {});
    return;
  }

  const lines = [`🧵 Threads: ${tg.esc(reason)}`, what];
  if (hardLimit) {
    lines.push('Упёрлись в антиспам Threads — вернусь через 10 часов, когда он отпустит. Можно и вручную.');
  }
  await tg
    .sendMessage(chatId, lines.join('\n'), retryId ? retryKeyboard(retryId) : undefined)
    .catch(() => {});
  // Как и у ролика: антиспам Threads держит часами, поэтому не бросаем, а
  // возвращаемся через десять часов.
  if (retryId) scheduleAutoRetry(chatId, retryId, 0, hardLimit ? 1 : 0);
});

// Отчёт по уехавшему ролику. Приходит не в ответ на конкретное объявление, а
// когда ролик доехал до площадки, поэтому перечисляем, что именно в него попало, —
// иначе по сообщению не понять, за какие объявления оно отчитывается.
async function reportReel(chatId, result) {
  const collection = tg.esc(result.collection || social.collectionTitle(result.listingType));
  const titles = result.items.map(
    (item, i) => `${i + 1}. ${tg.esc(clamp(item.parsed.title || 'без заголовка', 80))}`
  );

  if (result.instagram.posted) {
    // Дайджест админ заказал кнопкой и ждёт именно ролик — его отдаём и при
    // удачной публикации. Обычный выпуск собирается сам, и слать его в чат
    // каждый раз незачем: он уже в Instagram.
    if (result.digest && result.buffer) {
      await tg.sendVideo(chatId, result.buffer, clamp(result.caption, 1024)).catch(() => {});
    }
    // Ролик мог не доехать и уехать картинкой (см. withImageFallback в
    // social/index.js). Молчать об этом нельзя: в ленте это обычный пост, а не
    // Reels, и по отчёту «опубликовано» админ ждал бы ролика и пошёл бы его искать.
    const head = result.instagram.asImage
      ? [
          `📸 Instagram — опубликовано ${result.instagram.asCarousel ? 'каруселью картинок' : 'картинкой'}, «${collection}»`,
          `Ролик не вышел: ${tg.esc(result.instagram.videoReason)}`,
        ]
      : [`📸 Instagram — опубликовано, «${collection}»`];
    await tg.sendMessage(chatId, [...head, ...titles].join('\n')).catch(() => {});
    return;
  }

  // Не вышло — отдаём готовый mp4 с подписью, чтобы можно было выложить
  // руками. Ролика может не быть совсем, если сорвалась сборка: тогда в чат
  // отдавать нечего, но объявления уже на сайте, в Telegram и в Threads.
  // Подпись у Telegram влезает в 1024 знака, а у многословного объявления (и тем
  // более у дайджеста) она длиннее — в Instagram уходит полная, здесь начало.
  if (result.buffer) {
    await tg.sendVideo(chatId, result.buffer, clamp(result.caption, 1024)).catch(() => {});
  }

  const stuck = result.retryId && result.instagram.hardLimit;
  const lines = [`📸 Instagram, «${collection}»: ${tg.esc(result.instagram.reason)}`, ...titles];
  if (result.retryId) {
    lines.push(
      stuck
        ? 'Упёрлись в лимит площадки — вернусь к ролику через 10 часов, когда окно сдвинется. Ролик выше, можно и вручную.'
        : result.buffer
        ? 'Бот попробует ещё раз сам. Ролик выше — можно опубликовать и вручную.'
        : 'Бот соберёт ролик заново и попробует опубликовать сам.'
    );
  }
  await tg
    .sendMessage(chatId, lines.join('\n'), result.retryId ? retryKeyboard(result.retryId) : undefined)
    .catch(() => {});
  // Упёрлись в суточную норму — расписание из пятиминутных попыток тут ни к
  // чему, но и бросать ролик нельзя: ждём десять часов и начинаем заново
  // (см. LIMIT_RETRY_DELAY_MS). waited = 1 — это и есть «первое ожидание».
  if (result.retryId) scheduleAutoRetry(chatId, result.retryId, 0, stuck ? 1 : 0);
}

// Счётчик сводки для ответа Instagram. Отказ из-за суточной нормы — своя или
// потолок Meta (подкод 2207042) — не поломка: ролик ждёт места и уйдёт
// автоповтором, поэтому он идёт в «ig.wait», а «ig.fail» остаётся для ошибок.
function igCounter(result, kind) {
  if (result.posted) return `ig.${kind}`;
  return result.quota || result.hardLimit ? 'ig.wait' : 'ig.fail';
}

// Куда слать отчёт, решаем по самим объявлениям, а не по настройкам: пачка
// собирается из того, что присылали в чат, и отчёт должен вернуться туда же.
social.onReel(async (result) => {
  // Ролик один на всю пачку, поэтому его id получают все объявления из неё:
  // сняли любое — ссылка ведёт в тот самый пост. Дайджест пропускаем: он
  // собран из уже опубликованного и к отдельному объявлению не привязан.
  if (result.instagram && result.instagram.posted && !result.digest) {
    for (const ctx of result.contexts || []) {
      if (!ctx || !ctx.importId) continue;
      await imports
        .setPosts(ctx.importId, { instagramMediaId: result.instagram.id })
        .catch((err) => console.error('[снятие] id ролика не записан:', err.message));
    }
  }

  if (result.instagram) feedStats.bump(igCounter(result.instagram, result.instagram.asImage ? 'image' : 'reel'));
  // Пробный ролик (см. social/trial.js) — ещё и отдельным счётчиком.
  if (result.instagram && result.instagram.posted && result.instagram.trial) feedStats.bump('ig.trial');

  // Объявление сняли, пока ролик выходил. С соседями — остаётся: они ещё нужны.
  const [only, neighbour] = (!result.digest && result.instagram && result.instagram.posted && result.contexts) || [];
  const late = only && !neighbour ? await adRemoval.late(only.importId, { instagram: [result.instagram.id] }) : null;
  if (late) {
    if (only.chatId && !only.quiet) {
      await tg.sendMessage(only.chatId, `🗑 Ролик вышел уже после снятия:\n${late.lines.join('\n')}`).catch(() => {});
    }
    return;
  }

  // Отчёт — только туда, где ролик ждут: посты из групп в нём идут молча.
  const contexts = (result.contexts || []).filter(Boolean);
  const chats = [...new Set(contexts.filter((c) => !c.quiet).map((c) => c.chatId).filter(Boolean))];
  for (const chatId of chats) await reportReel(chatId, result);
  // Ролик целиком из постов групп: отчёта нет, но не вышел — повторяем молча.
  if (!chats.length && result.retryId) {
    const quietChat = contexts.map((c) => c.chatId).find(Boolean);
    const stuck = Boolean(result.instagram && result.instagram.hardLimit);
    if (quietChat) scheduleAutoRetry(quietChat, result.retryId, 0, stuck ? 1 : 0, true);
  }
});

// Повтор по кнопке. Ролик уже собран и лежит в памяти процесса, заново кодировать
// его не надо — попытка занимает столько, сколько площадка обрабатывает видео.
async function retrySocial(chatId, retryId) {
  const result = await social.retry(retryId);
  if (!result) {
    await tg.sendMessage(
      chatId,
      '🎬 Повторять нечего: объявление уже закрыто на сайте, прошло больше двенадцати часов или сервер перезапускался. Если оно ещё нужно — выложите вручную из сообщения выше.'
    );
    return;
  }

  const removed = await onRetried(result);
  if (removed) {
    await tg.sendMessage(chatId, ['🗑 Пост вышел уже после снятия:', ...removed].join('\n'));
    return;
  }

  const { failed, lines } = socialReport(result);
  if (result.reason) lines.push(`🎬 ${tg.esc(result.reason)}`);

  if (!failed.length && !result.reason) {
    await tg.sendMessage(chatId, [...lines, '🔁 С повторной попытки получилось.'].join('\n'));
    return;
  }

  lines.push('Бот попробует ещё раз сам. Ролик выше — можно опубликовать и вручную.');
  await tg.sendMessage(
    chatId,
    lines.join('\n'),
    result.retryId ? retryKeyboard(result.retryId) : undefined
  );
}

// Подборка с сайта: пять случайных объявлений за двое суток одним роликом.
// Обычный выпуск собирается из того, что админ только что прислал, и в тихий
// день его просто не из чего собрать — а лента при этом пустеет. Здесь наоборот:
// берём то, что уже лежит на сайте, и зовём на сайт же концовкой.
const DIGEST_TYPES = [
  ['order', '🧰 Заказы'],
  ['vacancy', '💼 Вакансии'],
  ['board', '📌 Объявления'],
];

// Меньше трёх карточек — это не «Топ-5», а два объявления с громким заголовком.
// Такой ролик лучше не выпускать вовсе: он тратит место в суточной квоте.
const DIGEST_MIN = 3;

// Слова-синонимы /now. Набор нарочно короткий и без «давай» с «поехали»: чем
// шире список, тем выше шанс, что обычная фраза случайно выпустит ролик и
// потратит место в суточной квоте Instagram.
const FLUSH_WORDS = new Set(['выпусти', 'выпускай', 'публикуй']);

function topPrompt() {
  return [
    `🎬 Соберу ролик из ${digestRepo.SIZE} случайных объявлений с сайта за ${digestRepo.DAYS} дня`,
    'и в конце позову на сайт. Что берём?',
  ].join('\n');
}

function digestMenu() {
  return {
    reply_markup: {
      inline_keyboard: [DIGEST_TYPES.map(([type, label]) => ({ text: label, callback_data: `dg:${type}` }))],
    },
  };
}

// Адрес объявления на сайте — тот же, что и в карточке после публикации.
// Ссылка на пост в канале — для «уберите вручную»: у публичного канала по
// имени, у закрытого (-100…) — t.me/c/…, она открывается у его участников.
function channelPostLink(messageId) {
  const channel = String(CHANNEL_ID);
  if (!messageId || !channel) return '';
  if (channel.startsWith('@')) return `https://t.me/${channel.slice(1)}/${messageId}`;
  if (/^-100\d+$/.test(channel)) return `https://t.me/c/${channel.slice(4)}/${messageId}`;
  return '';
}

// Пост в группе у закрытого объявления (аудит 10.12, п.9). Удалить свой пост
// старше 48 часов бот не может, а править — может: вместо текста с номером
// остаётся «⛔ Набор закрыт», кнопки WhatsApp и подписки уходят. Раньше пост
// висел с живым номером, и люди звонили на занятое место.
const CLOSED_MARK = '⛔ Набор закрыт · Иш бүттү';
const REMOVED_MARK = '⛔ Объявление снято с Шабашки.';

function closedPostText(parsed, { removed = false } = {}) {
  const site = SITE_URL ? `\n\nСвежие вакансии — <a href="${tag(SITE_URL, 'telegram')}">${tg.esc(prettyLink(SITE_URL))}</a>` : '';
  if (removed) return `${REMOVED_MARK}${site}`;
  const title = parsed && parsed.title ? `\n<s>${tg.esc(clamp(parsed.title, 120))}</s>` : '';
  return `${CLOSED_MARK}${title}${site}`;
}

async function markPostClosed(messageId, parsed, opts) {
  if (!CHANNEL_ID || !messageId) return false;
  await tg.editMessageText(CHANNEL_ID, messageId, closedPostText(parsed, opts), {
    reply_markup: { inline_keyboard: [] },
  });
  return true;
}

// Telegram отвечает на частые правки в одной группе «Too Many Requests»: идём
// по одному с паузой и за проход правим не больше CLOSED_EDITS_MAX постов.
const CLOSED_EDITS_MAX = 40;
const CLOSED_EDIT_PAUSE_MS = 3000;

// Посты находим сразу, правим следом сами по себе: карточку могут вот-вот удалить (см. closedOnSite),
// а правки идут с паузой, и ждать их незачем.
async function markClosedPosts(closed) {
  if (!CHANNEL_ID) return;
  const posts = [];
  for (const type of ['vacancy', 'order']) posts.push(...(await imports.channelPostsOf(type, closed[type] || [])));
  editClosedPosts(posts.slice(0, CLOSED_EDITS_MAX)).catch((err) => console.error('[закрыто]', err.message));
}

async function editClosedPosts(posts) {
  let edited = 0;
  for (const post of posts) {
    try {
      if (await markPostClosed(post.channel_message_id, post.parsed)) edited += 1;
    } catch (err) {
      // «message is not modified» — уже поправлен; «not found» — удалён руками.
      if (!/not modified|not found/i.test(err.message)) {
        console.error(`[закрыто] пост ${post.channel_message_id} не поправить:`, err.message);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, CLOSED_EDIT_PAUSE_MS));
  }
  if (edited) console.log(`[закрыто] поправил посты закрытых в группе: ${edited}`);
}

function listingUrl(listingType, id) {
  if (!SITE_URL) return '';
  return `${SITE_URL}/${LISTING_PATHS[listingType]}/${id}`;
}

const listingLink = (listingType, id) => prettyLink(listingUrl(listingType, id));

async function makeDigest(chatId, listingType) {
  const { items, total } = await digestRepo.pick(listingType);
  const what = digestRepo.word(listingType, 5);

  if (items.length < DIGEST_MIN) {
    await tg.sendMessage(
      chatId,
      `🎬 За ${digestRepo.DAYS} дня набралось только ${items.length} — на подборку мало. Нужно хотя бы ${DIGEST_MIN}.`
    );
    return;
  }

  const collection = digestRepo.collectionTitle(listingType, items.length);
  const started = social.shareDigest(
    items.map((item) => ({ ...item, siteLink: listingLink(item.listingType, item.id) })),
    {
      collection,
      day: digestRepo.windowLabel(),
      cta: digestRepo.cta(listingType, items.length, total),
    },
    { chatId }
  );

  if (!started) {
    await tg.sendMessage(chatId, '📸 Instagram не настроен — собирать подборку некуда.');
    return;
  }

  await tg.sendMessage(
    chatId,
    [
      `🎬 Собираю «${tg.esc(collection)}» — ${items.length} из ${total} ${tg.esc(what)} за ${digestRepo.DAYS} дня.`,
      'Ролик пришлю сюда и выложу в Instagram — это минуты.',
    ].join('\n')
  );
}

// Подписи типов для кнопок — те же, что и у подборки: пусть в боте один тип
// всегда выглядит одинаково, каким бы способом его ни выбирали.
const TYPE_LABELS = Object.fromEntries(DIGEST_TYPES);

function flushMenu(byType) {
  return {
    reply_markup: {
      inline_keyboard: [
        byType.map((q) => ({
          // Число на кнопке — не украшение: от него зависит, стоит ли выпускать
          // сейчас, и без него пришлось бы держать в голове ответ /stats.
          // Студенческая очередь — «vacancy_students» (см. queueKey в social).
          text: `${
            q.listingType.endsWith('_students')
              ? `🎓 ${TYPE_LABELS[q.listingType.split('_')[0]] || q.listingType}`
              : TYPE_LABELS[q.listingType] || q.listingType
          } ${q.count}`,
          callback_data: `fl:${q.listingType}`,
        })),
      ],
    },
  };
}

// Досрочный выпуск: собрать ролик из того, что уже ждёт в очереди, не дожидаясь
// полной пачки. При social.BATCH_SIZE = 1 очередь пуста почти всегда, и команда
// нужна разве что после сбоя — смысл она держит на случай возврата к пачкам.
async function flushQueue(chatId, listingType) {
  const sent = social.flushNow(listingType);
  if (!sent) {
    // Между показом кнопок и нажатием очередь могла уехать сама, набрав пачку.
    await tg.sendMessage(chatId, '🎬 Очередь уже пуста — видимо, ролик уехал сам.');
    return;
  }

  const collection = social.collectionTitle(listingType, sent);
  await tg.sendMessage(
    chatId,
    [
      `🎬 Собираю «${tg.esc(collection)}» — ${sent} ${tg.esc(digestRepo.word(listingType.split('_')[0], sent))}.`,
      'Ролик пришлю сюда и выложу в Instagram.',
    ].join('\n')
  );
}

// Что выпускать, спрашиваем только когда ждёт больше одного типа: очередь у
// каждого типа своя, и ролик собирается из объявлений одного типа.
async function onFlushCommand(chatId) {
  const byType = social.queuedByType();

  if (!byType.length) {
    await tg.sendMessage(
      chatId,
      '🎬 Ролика никто не ждёт — очередь пуста. Пришлите объявление текстом или соберите подборку с сайта: /top'
    );
    return;
  }

  if (byType.length === 1) {
    await flushQueue(chatId, byType[0].listingType);
    return;
  }

  await tg.sendMessage(chatId, '🎬 Ролика ждут объявления разных типов. Что выпускаем?', flushMenu(byType));
}

// /stats — та же сводка, что приходит по расписанию (см. summary.js), плюс
// технические строки: очереди, ролики в работе, квота Instagram. По ним видно,
// почему бот замолчал. Перед показом подтягиваем настоящее число публикаций у
// Instagram: свой счётчик обнуляется вместе с процессом.
async function statsFullText() {
  await social.syncQuota();
  const { text } = await summary.build({ tech: true, extra: pendingLines() });
  return text;
}

// Короткая — её и открывают /stats и «📊 Сводка».
async function statsView() {
  const { short, extra } = await summary.build({ waiting: serviceReview.waiting });
  return menu.withBack({ text: short, extra });
}

// Отложенные до лимита — только когда они есть: «отложено: 0» было бы шумом.
function pendingLines() {
  return pending.size ? [`⏳ Отложено до лимита: ${pending.size}`] : [];
}

// Настоящие суточные нормы площадок — числами от самой Meta, без наших догадок.
// Нужна эта команда не каждый день, а когда объявления перестали уходить и надо
// понять, упёрлись мы в потолок или сломалось что-то другое.
async function limitsText() {
  const { instagram: ig, threads: th } = await social.limits();

  const line = (icon, name, limit, note) => {
    if (!limit) return `${icon} ${name}: не настроен`;
    // Площадка не ответила — говорим об этом прямо. Ноль вместо числа выглядел
    // бы как «всё свободно», а это ровно противоположный вывод.
    if (limit.error) return `${icon} ${name}: не спросить — ${tg.esc(limit.error)}`;
    const free = Math.max(0, limit.total - limit.used);
    return `${icon} ${name}: ${limit.used} из ${limit.total} за сутки, свободно ${free} ${note}`;
  };

  return [
    line('📸', 'Instagram', ig, '(ролики, картинки и карусели — один общий счётчик)'),
    line('🧵', 'Threads', th, '(посты)'),
    '',
    // Свой потолок называем отдельно: по одной строке Meta «12 из 100» казалось
    // бы, что бот выложит сотню, а он остановится раньше (см. OWN_LIMIT в quota.js).
    `Сам бот выкладывает в Instagram не больше ${social.quota.hardLimit()} публикаций за сутки —`,
    `по ролику раз в ${social.RELEASE_INTERVAL_MIN} минут, до ${social.BATCH_SIZE} объявлений в каждом.`,
    `Последние ${social.quota.RESERVE} из них — только картинками: ролики до них не дотягиваются.`,
    'Платная реклама по /ad идёт сверх этого потолка — до нормы Meta выше.',
    '',
    'Сутки скользящие: место освобождается через 24 часа после каждой публикации,',
    'а не в полночь.',
    '',
    ...(await social.removalKeys.lines()),
  ].join('\n');
}

// Вакансия, поданная на сайте (см. siteShare.js): на сайте она уже есть —
// осталось то же, что после публикации объявления из чата: пост в группу с
// кнопкой подписки и Threads с Instagram. Тихо, без карточки админу: разбирать
// тут нечего, а снять её можно через «🔎 Найти».
async function spreadSiteVacancy(importId, parsed, vacancy) {
  const siteLink = listingUrl('vacancy', vacancy.id);
  const shown = prettyLink(siteLink);
  if (CHANNEL_ID) {
    const channelTag = siteLink ? `\n\n<a href="${tag(siteLink, 'telegram')}">${tg.esc(shown)}</a>` : '';
    const bot = await botName().catch(() => null);
    const inChannel = await tg.sendMessage(
      CHANNEL_ID,
      `${tg.esc(publicText(parsed, 'vacancy', ''))}${channelTag}`,
      subscriptions.groupButton('vacancy', parsed, SITE_URL, { bot, id: vacancy.id })
    );
    await imports.setPosts(importId, { channelMessageId: inChannel.message_id });
  }
  await shareToSocial(adminChat(), parsed, 'vacancy', shown, { importId, quiet: true });
}

// Публикует объявление сразу, ничего не переспрашивая. Недостающие поля
// достраивает imports.applyDefaults — что именно дописали, показываем в ответе,
// чтобы подмена города или категории не прошла незамеченной.
// quiet — пост из группы: на сайт, в канал и на площадки уходит так же, но
// карточки в чат нет (см. isQuiet). Возвращает тип — для счётчиков сводки.
async function publishOne(chatId, id, parsed, priority = false, { quiet = false } = {}) {
  const { parsed: ready, filled } = await imports.applyDefaults(parsed);
  if (filled.length) await imports.setParsed(id, ready);

  const result = await imports.publish(id);
  const siteLink = listingUrl(result.type, result.id);
  const shown = prettyLink(siteLink);
  // Текст без ссылки: в сообщения Telegram она добавляется тегом отдельно, а в
  // WhatsApp уходит обычной строкой — разметку там показывать нечем.
  // Платное объявление и в канале, и в WhatsApp помечено так же, как в соцсетях
  // (см. adLine в social/video.js).
  const adMark = priority && social.adLine() ? `${social.adLine()}\n` : '';
  // Повтор того же объявления — с пометкой «🔁 Снова ищут · впервые 6 дек.»
  // (аудит 10.12, п.8): в группе он не выглядит дублем, в Instagram не едет.
  const repeat = result.repeat && !priority ? repeatLine(result.firstAt) : '';
  const repeatMark = repeat ? `${repeat}\n` : '';
  const body = `${adMark}${repeatMark}${publicText(ready, result.type, '')}`;
  const publicMsg = `${adMark}${publicText(ready, result.type, shown)}`;
  const linkTag = siteLink ? `\n\n<a href="${siteLink}">${tg.esc(shown)}</a>` : '';
  // В канал — с меткой Telegram (см. sourceTag.js), админу — без: его заходы
  // каналу не засчитываем.
  const channelTag = siteLink ? `\n\n<a href="${tag(siteLink, 'telegram')}">${tg.esc(shown)}</a>` : '';

  // Канал — необязательный шаг: если пост туда не ушёл (бот не админ, канал
  // не задан), публикация на сайте всё равно должна засчитаться.
  let channelLine = '';
  if (CHANNEL_ID) {
    try {
      // Под постом — WhatsApp работодателя и, под вакансией, подписка в боте
      // прямой ссылкой (см. groupButton в subscriptions.js).
      const bot = priority ? null : await botName().catch(() => null);
      const subscribe = priority
        ? undefined
        : subscriptions.groupButton(result.type, ready, SITE_URL, { bot, id: result.id });
      const inChannel = await tg.sendMessage(CHANNEL_ID, `${tg.esc(body)}${channelTag}`, subscribe);
      await imports.setPosts(id, { channelMessageId: inChannel.message_id });
      channelLine = '📢 Выложено в Telegram-канал';
    } catch (err) {
      channelLine = `⚠️ В канал не ушло: ${tg.esc(failText(err))}`;
    }
  }

  if (quiet) {
    shareToSocial(chatId, ready, result.type, shown, { priority, importId: id, quiet: true, repeat }).catch((err) =>
      console.error('Соцсети:', err)
    );
    return result.type;
  }

  // wa.me/?text= открывает выбор чата в WhatsApp с готовым текстом — куда
  // отправить, решает админ: автопостинга в каналы WhatsApp у Meta нет.
  const waLink = `https://wa.me/?text=${encodeURIComponent(publicMsg)}`;

  // Показываем объявление целиком, а не одним заголовком: подтверждения перед
  // публикацией больше нет, и единственная возможность заметить, что модель
  // разобрала чужую переписку или перепутала телефон, — прочитать текст здесь,
  // рядом с кнопкой удаления.
  const isBoard = result.type === 'board';
  const lines = [
    isBoard ? '✅ Опубликовал в «Объявления»' : '✅ Опубликовано',
    '',
    `${tg.esc(clamp(body, 3000))}${linkTag}`,
    '',
  ];
  if (channelLine) lines.push(channelLine);
  lines.push(`📱 <a href="${waLink}">Отправить в WhatsApp</a>`);
  if (filled.length) lines.push(`✍️ Дописал сам: ${tg.esc(filled.join(', '))}`);

  // «🚫 Спам» — снять и больше не брать из групп посты с этим номером (см.
  // blocklist.js). У рекламы такой кнопки нет: её прислали сами.
  const buttons = [closeButton(result), { text: '🗑 Удалить', callback_data: `del:${id}` }];
  if (!priority && ready.phone) buttons.push({ text: '🚫 Спам', callback_data: `spm:${id}` });
  const sent = await tg.sendMessage(chatId, lines.join('\n'), {
    reply_markup: { inline_keyboard: [buttons] },
  });
  await imports.setCard(id, chatId, sent.message_id);

  // Намеренно без await: ролик едет своим ходом, следующее объявление из пачки
  // не должно ждать кодирования и загрузки на площадки.
  shareToSocial(chatId, ready, result.type, shown, { priority, importId: id, repeat }).catch((err) =>
    console.error('Соцсети:', err)
  );
  return result.type;
}

// «🔒 Закрыть» под карточкой: result — из imports.publish, где «Объявления» зовутся board.
const closeButton = ({ type, id }) => ({ text: '🔒 Закрыть', callback_data: `cl:${type === 'board' ? 'ad' : type}:${id}` });

// Что в сообщении есть, кроме текста. Нужно только рекламе: обычное объявление
// бот берёт со скриншота, а видео и гифку разобрать нечем в принципе.
// Размеры и длительность ролика нужны группам Telegram: юзер-сессия заливает
// файл заново, и без них ролик показался бы квадратиком (см. adGroups.js).
const videoOf = (v) => ({ kind: 'video', fileId: v.file_id, width: v.width, height: v.height, duration: v.duration });

function mediaOf(message) {
  const mime = message.document ? String(message.document.mime_type || '') : '';
  if (message.video) return videoOf(message.video);
  // Гифка в Telegram — это mp4 без звука, Instagram примет её так же, как ролик.
  if (message.animation) return videoOf(message.animation);
  if (mime.startsWith('video/')) return { kind: 'video', fileId: message.document.file_id };

  const photo = photoFileId(message);
  return photo ? { kind: 'image', fileId: photo } : null;
}

// Реклама «как есть»: сам контент модель не трогает — он уходит в канал и в
// Instagram в том виде, в каком его прислали. Этим путём выходит то, чего она не
// разберёт в принципе (видео, готовый макет), и то, что не влезло в её
// бесплатный лимит. Объявление всё равно должно выйти — за него заплачено.
//
// Карточка на сайте при этом собирается как обычно: тип, город, категорию и
// зарплату по возможности разбирает модель (см. adFields ниже), а чего не
// хватит — допишет applyDefaults.
// Поля рекламы, которую публикуем как есть. Тип у неё такой же, как у любого
// другого объявления: вакансию надо положить в вакансии, разовый заказ — в
// заказы, и только остальное — на доску. Раньше всё «как есть» уходило на
// доску, и оплаченная вакансия оказывалась в ленте коротких записок вместо
// своего раздела. Поэтому текст всё-таки показываем модели: сам контент она не
// трогает — ролик и макет уходят в том виде, в каком их прислали, — а по
// подписи говорит, что это и куда класть, заодно разбирая город, категорию и
// зарплату.
//
// classify = false там, где этот же текст модели уже показывали и она не
// справилась: второй заход кончится тем же отказом и только сожжёт суточный
// лимит.
//
// Когда модели нет, тип берём по словам. Раньше в этом случае всё падало на
// доску, и оплаченная вакансия на десяток поваров выходила короткой запиской
// «Требуются:» с ценой «договорная». Признаки нужны оба сразу — и «требуются»,
// и разговор про деньги или график: ошибиться типом у оплаченной рекламы так же
// некрасиво, как свалить её на доску. Не сошлось — доска, она принимает что
// угодно. «Ищем:» — не только «ищем сотрудника»: «ОФИЦИАНТЫ — общий сбор!
// Ищем: от 18 лет…» с графиком и доходом — та же вакансия.
const VACANCY_HINTS = /требуе(тся|мся)|требуются|вакансия|ищем|на постоянную работу|жумуш(чу)? керек|кызматкер керек/i;
const PAY_HINTS = /зарплат|оклад|оплата|доход|график|смен|айлык|төлө/i;

function guessType(text) {
  return VACANCY_HINTS.test(text) && PAY_HINTS.test(text) ? 'vacancy' : 'board';
}

// Первая строка объявления часто оказывается шапкой — «Требуются:», «Срочно!».
// Одна такая на карточке и в ролике ничего не говорит, поэтому к короткой
// строке или строке с двоеточием на конце подклеиваем следующую, обрезав у неё
// значки и эмодзи в начале.
function headline(text) {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return 'Реклама';
  const [first, second] = lines;
  if (!second || (first.length >= 12 && !/[:!]$/.test(first))) return first;
  return `${first.replace(/[:!]+$/, '')}: ${second.replace(/^[^\p{L}\p{N}]+/u, '')}`;
}

async function adFields(text, classify) {
  const byHand = {
    is_listing: true,
    listing_type: guessType(text),
    title: clamp(headline(text), 80),
    description: text,
    // Реклама: номер +7 в ней тоже номер (см. normalizePhone в phone.js).
    phone: extract.phoneFrom(text, { foreign: true }) || '',
    city: '',
    category: '',
    address: '',
    // Те же значения, что даёт разбор (см. normalize в extract.js): пустая
    // строка вместо суммы роняла публикацию вакансии ошибкой Postgres.
    budget: null,
    employment_type: 'gig',
    experience: 'no_experience',
    work_format: 'offline',
  };
  byHand.for_students = byHand.listing_type !== 'board' && students.forStudents(text);
  if (!classify) return byHand;

  try {
    const [parsed] = await extract.fromText(text, { ad: true });
    if (!parsed || !parsed.is_listing || parsed.listing_type === 'other') return byHand;
    // Описание всегда своё, из присланного текста. Модель возвращает список, и
    // в нём столько объявлений, сколько она разглядела: в одной рекламе кофейни
    // это и бариста, и техничка, и повара. Взяли бы описание у первого — из
    // оплаченной рекламы пропали бы остальные. Тип, город, категорию и зарплату
    // берём у первого: раздел и деньги у такой пачки общие.
    //
    // Заголовок и телефон — разобранные, если они есть: модель иногда
    // возвращает пустую строку, и подставлять её вместо живого текста нельзя.
    return {
      ...parsed,
      title: parsed.title || byHand.title,
      description: byHand.description,
      phone: parsed.phone || byHand.phone,
    };
  } catch (err) {
    console.error('[реклама] тип не определить:', err.message);
    return byHand;
  }
}

// dmChatId — реклама оплачена в директе Threads: ссылку на вышедший пост бот
// отправит рекламодателю туда же (см. onThreads и src/dm).
async function publishRawAd(chatId, message, text, media, priority, { classify = true, dmChatId = null } = {}) {
  const lines = [];
  let id = null;
  let ready = null;
  let siteLink = '';
  let listingType = 'board';

  if (text.length > 15) {
    const parsed = await adFields(text, classify);
    listingType = parsed.listing_type;
    id = await imports.create({ source: 'telegram', rawText: text, parsed, chatId, ad: true });
    if (id) {
      ready = (await imports.applyDefaults(parsed)).parsed;
      await imports.setParsed(id, ready);
      const published = await imports.publish(id);
      feedStats.bump('ad.ok');
      if (parsed.for_students) feedStats.bump('students');
      listingType = published.type;
      siteLink = listingUrl(published.type, published.id);
      lines.push(
        `✅ Опубликовал: ${
          published.type === 'vacancy' ? 'вакансия' : published.type === 'board' ? 'объявление' : 'заказ'
        }`
      );
      // Номер тут не обязателен, в отличие от обычного объявления: в рекламе
      // контакт часто нарисован прямо на макете. Но сказать об этом надо —
      // кнопки WhatsApp на такой карточке не будет.
      if (!parsed.phone) lines.push('⚠️ Номера в тексте нет — кнопки WhatsApp на сайте не будет');
    } else {
      lines.push('♻️ На сайт не стал: такое же объявление приходило в этот час');
    }
  } else {
    lines.push('📄 На сайт не стал: без текста карточке нечего показать');
  }

  const shown = prettyLink(siteLink);
  // Ссылка — только в канал, поэтому сразу с меткой Telegram (см. sourceTag.js).
  const linkTag = siteLink ? `\n\n<a href="${tag(siteLink, 'telegram')}">${tg.esc(shown)}</a>` : '';

  if (CHANNEL_ID) {
    try {
      // Копией, а не своей отправкой: пересобирая контент, мы потеряли бы всё,
      // чего не умеем — кружок, альбом, гифку. Подпись в канале при этом своя,
      // со ссылкой на сайт. У Telegram она ограничена 1024 знаками.
      const adMark = priority && social.adLine() ? `${tg.esc(social.adLine())}\n\n` : '';
      const inChannel = media
        ? await tg.copyMessage(CHANNEL_ID, chatId, message.message_id, `${adMark}${tg.esc(clamp(text, 880))}${linkTag}`)
        : await tg.sendMessage(CHANNEL_ID, `${adMark}${tg.esc(text)}${linkTag}`);
      await imports.setPosts(id, { channelMessageId: inChannel.message_id });
      lines.push('📢 Выложено в Telegram-канал');
    } catch (err) {
      lines.push(`⚠️ В канал не ушло: ${tg.esc(failText(err))}`);
    }
  }

  if (media) {
    try {
      const buffer = await tg.downloadFile(media.fileId);
      // Подписи для площадок собирает social: в Instagram — целиком, в Threads —
      // ужатой до его пятисот знаков. В ctx — всё, что нужно для отчёта по
      // просмотрам и для повтора: карточка на сайте и сам файл в Telegram.
      const result = social.shareMedia(
        { kind: media.kind, buffer, text, siteLink: shown, title: headline(text) },
        {
          chatId,
          importId: id,
          adMedia: priority ? { kind: media.kind, fileId: media.fileId } : null,
          ...(dmChatId ? { dmChatId, dmLink: shown } : {}),
        },
        { priority }
      );
      const caption = result.caption || text;
      for (const name of result.skipped) lines.push(`${SITE_LABELS[name]}: не настроен`);
      if (result.threadsQueued) {
        lines.push(media.kind === 'video' ? '🧵 Threads: отправляю ваш ролик' : '🧵 Threads: отправляю картинку');
      }
      if (result.instagramQueued) {
        lines.push(media.kind === 'video' ? '🎬 Instagram: отправляю ваш ролик' : '📸 Instagram: отправляю картинку');
        // Ответ площадки придёт через минуты — отдельным сообщением, как и у
        // обычного объявления.
        result.done
          .then(async (posted) => {
            if (!posted) return null;
            feedStats.bump(igCounter(posted, media.kind === 'video' ? 'reel' : 'image'));
            if (posted.posted) {
              // Для снятия и чтобы после перезапуска не выложить её туда второй
              // раз (см. adRaises.resend).
              await imports.setPosts(id, { instagramMediaId: posted.id }).catch(() => {});
              const late = await adRemoval.late(id, { instagram: [posted.id] });
              if (late) return tg.sendMessage(chatId, `🗑 Реклама вышла уже после снятия:\n${late.lines.join('\n')}`);
              return tg.sendMessage(chatId, '📸 Instagram: реклама опубликована');
            }
            // Файл у админа уже есть — он сам его и прислал, — а вот подписи
            // нет: в ней ссылка на карточку и хештеги, которые собирали мы.
            // Отдаём её отдельным сообщением, чтобы выложить руками можно было
            // копированием, а не переписыванием.
            return tg.sendMessage(
              chatId,
              [
                `📸 Instagram: ${tg.esc(posted.reason)}`,
                'Выложите ваш файл руками, подпись к нему:',
                '',
                tg.esc(caption),
              ].join('\n')
            );
          })
          .catch((err) => console.error('Реклама (Instagram):', err));
      }
    } catch (err) {
      // Телеграм не отдаёт боту файлы тяжелее 20 МБ — и это единственное, что
      // тут обычно ломается. На сайте и в канале реклама к этому моменту уже
      // есть, поэтому не падаем, а говорим, чего именно не хватило.
      lines.push(`⚠️ В соцсети не ушло: ${tg.esc(failText(err))}`);
    }
  } else if (ready) {
    // Текстовая реклама без картинки идёт на площадки обычной дорогой: там ей
    // соберут ролик из макета, как и всякому другому объявлению.
    shareToSocial(chatId, ready, listingType, shown, { priority, importId: id, dmChatId }).catch((err) =>
      console.error('Соцсети:', err)
    );
  }

  // В группы Telegram, из которых бот берёт вакансии (см. adGroups.js), — тем
  // же текстом и файлом. Только то, что вышло на сайт: повтор в тот же час и
  // реклама без текста туда не идут.
  if (id) {
    const line = groupsLine(await queueGroups(id, chatId, text, media));
    if (line) lines.push(line);
    const raises = raisesLine(await planRaises(id, chatId));
    if (raises) lines.push(raises);
  }

  const sent = await tg.sendMessage(
    chatId,
    // «Как есть» — про сам контент: ролик и макет уходят такими, какими их
    // прислали. Тип при этом разобран, и в отчёте это должно быть видно —
    // иначе непонятно, почему реклама оказалась в вакансиях.
    [`📣 Реклама, контент выложен как есть.`, '', ...lines].join('\n'),
    id
      ? {
          reply_markup: {
            inline_keyboard: [
              [{ text: '🗑 Удалить', callback_data: `del:${id}` }],
            ],
          },
        }
      : undefined
  );
  if (id) await imports.setCard(id, chatId, sent.message_id);
  return { id, siteLink: shown };
}

// Поставить рекламу в группы Telegram. Ошибка базы рекламу не роняет: на
// сайте и в канале она к этому моменту уже есть.
function queueGroups(importId, chatId, text, media = null) {
  return adGroups.enqueue({ importId, chatId, text, media }).catch((err) => ({ queued: 0, reason: err.message }));
}

// Поднятия рекламы по расписанию (см. adRaises.js). Ошибка базы рекламу не
// роняет — она уже вышла, поднятия можно запланировать из её карточки.
function planRaises(importId, chatId) {
  return adRaises.plan(importId, chatId).catch((err) => ({ count: 0, reason: err.message }));
}

function raisesLine(result) {
  if (result.reason) return `⚠️ Поднятия не запланированы: ${tg.esc(result.reason)}`;
  if (!result.count) return '';
  return `🔁 Поднятия: ${menu.raisePlanText(result.plan)}`;
}

// Строка отчёта про группы. silent — групп нет вовсе (автоимпорт не настроен):
// тогда и говорить не о чем.
function groupsLine(result) {
  if (!result || result.silent) return '';
  if (!result.queued) return `👥 В группы Telegram не ушло: ${tg.esc(result.reason)}`;
  const n = result.queued;
  return `👥 Группы Telegram: ${n} ${plural(n, ['группа', 'группы', 'групп'])}, по одной с паузами${
    n > 1 ? ` — последняя ≈ в ${clock(result.lastAt)}` : ''
  }. Итог — в «📣 Реклама»`;
}

// Отказ по загранице (см. abroad.js). Причину показываем со словом, на котором
// сработала проверка: так сразу видно, если она ошиблась.
function abroadText(reason) {
  return `🚫 Не публикую: ${tg.esc(reason)}.\nШабашка выкладывает только работу в Кыргызстане.`;
}

// Отказ по запрещённому (оформление на чужие документы, см. spam.js): такое не
// выкладываем и за деньги.
function bannedText(reason) {
  return `🚫 Не публикую: ${tg.esc(reason)}.\nТакое Шабашка не выкладывает и за деньги.`;
}

async function handleParsed(chatId, listings, { source, rawText, priority = false, ad = false, author = null }) {
  const quiet = isQuiet(source);
  const real = listings.filter((p) => p.is_listing && p.listing_type !== 'other');
  if (real.length === 0) {
    // Пост из группы: почему не вышел, уже посчитано в sourceWatcher.
    if (quiet) return { published: 0, duplicates: 0 };
    const abroad = listings.find((p) => p.abroad);
    const banned = listings.find((p) => p.forbidden);
    if (abroad || banned) {
      // Здесь молчать нельзя и по рекламе: публикации «как есть» за этим
      // отказом не будет (см. adJob в onMessage).
      await tg.sendMessage(chatId, abroad ? abroadText(abroad.note) : bannedText(banned.note));
    } else if (!ad) {
      // За отказом по рекламе тут же идёт публикация «как есть» — молчим, чтобы
      // не пугать админа отказом, за которым сразу следует успех.
      const note = listings[0] && listings[0].note;
      await tg.sendMessage(chatId, `🚫 Не похоже на объявление.${note ? `\n${tg.esc(note)}` : ''}`);
    }
    return { published: 0, duplicates: 0 };
  }

  // По самим карточкам не видно, сколько объявлений было в сообщении: одна
  // карточка — это и «объявление было одно», и «модель разобрала одно из пяти».
  // Строкой выше разница заметна сразу, без лазанья в логи.
  const skipped = listings.filter((p) => !real.includes(p));
  if (!quiet && (real.length > 1 || skipped.length)) {
    const lines = [`🔍 Объявлений: ${real.length}`];
    if (skipped.length) {
      // Причины отказа показываем, а не прячем: фильтр строгий и иногда рубит
      // настоящий заказ, а заметить это можно только здесь — карточки-то нет.
      lines.push(`Пропустил ${skipped.length}:`);
      for (const p of skipped.slice(0, 5)) {
        const what = p.title || 'без названия';
        lines.push(`• ${tg.esc(what)}${p.note ? ` — ${tg.esc(p.note)}` : ''}`);
      }
      if (skipped.length > 5) lines.push(`• …и ещё ${skipped.length - 5}`);
    }
    await tg.sendMessage(chatId, lines.join('\n'));
  }

  let published = 0;
  let duplicates = 0;
  let firstId = null;
  for (const parsed of real) {
    const id = await imports.create({ source, rawText, parsed, chatId, ad: priority, author });
    if (id === null && quiet) {
      feedStats.bump('grp.dup');
      continue;
    }
    if (id === null) {
      duplicates += 1;
      await tg.sendMessage(
        chatId,
        priority
          ? `♻️ «${tg.esc(parsed.title || 'без названия')}» уже вышла в этот час — второй раз не публикую. Поднять её — «🔁 Поднять сейчас» в 📣 Реклама.`
          : `♻️ «${tg.esc(parsed.title || 'без названия')}» уже приходило в этот час — пропускаю. Через час можно опубликовать заново.`
      );
      continue;
    }
    // Без номера объявлению негде получить отклик: автор — не зарегистрированный
    // пользователь, который читает свою почту на сайте, а служебный аккаунт бота,
    // а WhatsApp-ссылка ведёт в никуда без телефона. Публиковать такое некому и незачем.
    if (!parsed.phone) {
      await imports.reject(id);
      if (quiet) {
        feedStats.bump('grp.nophone');
        continue;
      }
      await tg.sendMessage(
        chatId,
        `🚫 «${tg.esc(parsed.title || 'без названия')}» без номера — не публикую, откликнуться было бы некуда.`
      );
      continue;
    }
    try {
      const type = await publishOne(chatId, id, parsed, priority, { quiet });
      if (!priority) feedStats.bump(source === 'channel' ? `grp.ok.${type}` : 'adm.ok');
      if (parsed.for_students) feedStats.bump('students');
      published += 1;
      if (!firstId) firstId = id;
    } catch (err) {
      // Одно неудачное объявление не должно ронять всю пачку из сообщения.
      if (quiet) {
        console.error(`[источник] «${parsed.title || 'без названия'}» не опубликовалось:`, err.message);
        feedStats.fail(err.message);
        continue;
      }
      await tg.sendMessage(
        chatId,
        `⚠️ «${tg.esc(parsed.title || 'без названия')}» не опубликовалось: ${tg.esc(failText(err))}`
      );
    }
  }

  // Реклама в сводке — одна на сообщение, сколько бы вакансий модель в ней ни
  // разглядела: «кафе ищет бариста, повара и техничку» — это одна реклама.
  if (priority && published) feedStats.bump('ad.ok');
  // И в группы Telegram — тоже одним постом на сообщение, тем текстом, каким
  // его написал рекламодатель, а не нашими карточками по одной на вакансию.
  if (priority && firstId && rawText) {
    const line = [groupsLine(await queueGroups(firstId, chatId, rawText)), raisesLine(await planRaises(firstId, chatId))]
      .filter(Boolean)
      .join('\n');
    if (line) await tg.sendMessage(chatId, line).catch(() => {});
  }
  // Сколько объявлений вышло — по этому числу реклама решает, не пора ли
  // выкладывать как есть (см. parseJob). Но повтор — не провал разбора: та же
  // реклама уже висит, и «как есть» она вышла бы второй раз, да ещё на доску —
  // тип там угадывается по словам.
  return { published, duplicates };
}

// «через 40 секунд» / «через 3 минуты» — прикидка, а не обещание: сколько
// придётся ждать на самом деле, знает только Groq по остатку лимита.
function waitText(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes >= 2) return `≈ ${minutes} мин`;
  return `≈ ${Math.max(1, Math.round(ms / 30000)) * 30} сек`;
}

// Платная реклама. Людям, которые пишут «разместите за деньги», платное
// объявление нельзя ставить в общий ряд: пачка объявлений разбирается минутами,
// а посты в Threads идут раз в десять минут — реклама уехала бы последней.
// Команда /ad помечает объявление, и дальше пометка едет с ним по всем трём
// очередям: разбор, Threads, ролик в Instagram.
//
// Промежутки между постами пометка не отменяет: они держат не порядок, а
// антиспам Threads и часовой лимит Instagram, и обгонять их нельзя никому.
//
// Вне очереди — ещё не «сразу». Дорожки разбора у Groq общие, и когда суточный
// лимит выбран, первым в очереди стоять бесполезно: реклама откладывается со
// всеми и ждёт часами. Для такого случая есть «/ad_fast» — та же реклама, но
// мимо модели совсем: тип берётся по словам, заголовок из первых строк
// (см. adFields), и объявление уходит на сайт, в канал и на площадки в ту же
// секунду. Платим за это разбором: города, категории и зарплаты в карточке не
// будет — только то, что видно в самом тексте.
const AD_TTL_MS = 30 * 60 * 1000;
// chatId → { until, fast }: до какого момента ждём рекламное объявление и надо
// ли выкладывать его без разбора. Срок нужен затем, чтобы забытая пометка не
// всплыла вечером на чужом объявлении.
const adWaiting = new Map();
const adExpected = (chatId) => (adWaiting.get(chatId) || { until: 0 }).until > Date.now();

// «/ad» отдельным сообщением помечает следующее объявление, «/ad текст» — само
// это сообщение. Возвращает и снимает пометку: одна команда — одна реклама.
function takeAd(chatId) {
  const mark = adWaiting.get(chatId);
  if (!mark) return null;
  adWaiting.delete(chatId);
  return mark.until > Date.now() ? mark : null;
}

// Отложенные объявления.
//
// Лимит модели — единственный отказ, который проходит сам собой: минутный
// отпускает через десяток секунд, суточный — через часы. Раньше в этот момент
// админ получал «⚠️ Ошибка: лимиты» и дальше помнил про объявление сам:
// караулил, когда лимит вернётся, и пересылал текст заново. Теперь объявление
// не теряется — бот запоминает его и возвращается к нему в названный Groq срок.
//
// Живёт в памяти процесса, как и очередь разбора: перезапуск Render отложенное
// теряет. Хранить в базе мешает то же, что и там: «доразбор через сутки после
// падения» всё равно никому не нужен — объявление к тому времени протухнет.
const PENDING_MAX_ATTEMPTS = 6;
// Минута сверху к названному сроку: лимит на той стороне считается скользящим
// окном, и возвращаться ровно в названную секунду — значит нарваться на тот же
// отказ и потратить попытку впустую.
const PENDING_MARGIN_MS = 60 * 1000;
// Даже когда до конца суточного лимита несколько часов, раз в час пробуем
// всё равно: считается он по скользящим суткам и часто отпускает раньше, чем
// обещал в ответе.
const PENDING_MAX_DELAY_MS = 60 * 60 * 1000;

// Только для отчёта в /stats: сколько объявлений сейчас лежит отложенными.
const pending = new Set();

// «в 14:05» для долгого ожидания и «через ≈ 2 мин» для короткого: до часа дня
// проще считать минутами, а вот «через 3 часа 40 минут» уже ни о чём не говорит.
function pendingText(delay) {
  if (delay < 10 * 60 * 1000) return `через ${waitText(delay)}`;
  const at = new Date(Date.now() + delay);
  return `в ${at.toLocaleTimeString('ru-RU', {
    timeZone: 'Asia/Bishkek',
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

// Строку в базе убираем ровно один раз: и когда до объявления дошли руки, и
// когда его выложили кнопкой, не дожидаясь. Ошибку глотаем — объявление к
// этому моменту уже в работе, и падать из-за неубранной строки незачем.
function forget(entry) {
  if (!entry.rowId) return;
  const id = entry.rowId;
  entry.rowId = null;
  deferred.remove(id).catch((err) => console.error('[отложенное] строка не убрана:', err.message));
}

// row — строка из базы, если объявление вернулось после перезапуска: тогда
// заново её писать не надо, надо дожить до срока и убрать старую.
function park(chatId, job, retryAt, attempt, priority, ad, rowId = null) {
  const delay = Math.min(
    Math.max(retryAt - Date.now(), 0) + PENDING_MARGIN_MS,
    PENDING_MAX_DELAY_MS
  );

  const entry = { delay, done: false, rowId };
  pending.add(entry);

  // В базу — чтобы обещание «вернусь сам» пережило перезапуск Render
  // (см. deferred.js). Намеренно без await: ответ админу ждать записи не
  // должен, а таймер ниже всё равно сработает не раньше чем через минуту.
  if (!rowId && ad) {
    deferred
      .add({ chatId, messageId: ad.message && ad.message.message_id, text: ad.text, ad: true, attempt, retryAt })
      .then((id) => {
        // Кнопка могла сработать, пока шла запись, — тогда строку надо сразу
        // и убрать, иначе она воскреснет после перезапуска уже выложенной.
        entry.rowId = id;
        if (entry.done) forget(entry);
      })
      .catch((err) => console.error('[отложенное] не записал:', err.message));
  }

  entry.timer = setTimeout(() => {
    entry.done = true;
    pending.delete(entry);
    forget(entry);
    // Обратно в ту же очередь, а не мимо неё: к этому моменту админ мог
    // прислать новую пачку, и отложенное должно встать в общий ряд.
    enqueue(chatId, job, { attempt: attempt + 1, priority, ad });
    tg.sendMessage(chatId, '🔁 Лимит отпустил — возвращаюсь к отложенному объявлению.').catch(() => {});
  }, delay);

  return entry;
}

// Отложенную рекламу можно не ждать. Набирать «/ad_fast» и вставлять текст
// заново ради этого не нужно: объявление у нас уже есть, поэтому к сообщению об
// ожидании прикладывается кнопка, которая выкладывает его без разбора прямо
// сейчас. Ключ — счётчик, а не id объявления: на сайте его ещё нет.
let adNowSeq = 0;
const adNow = new Map();

// Кнопку, до которой не дошли руки, надо однажды забыть: бот вернулся к
// объявлению сам, сообщение уехало вверх по чату, а запись о нём вместе с
// текстом объявления осталась бы в памяти до перезапуска. Чистим при добавлении
// новой — отдельный таймер ради пары объектов в день заводить незачем.
function sweepAdNow() {
  for (const [key, ad] of adNow) {
    if (ad.parked.done) adNow.delete(key);
  }
}

function cancelPending(entry) {
  clearTimeout(entry.timer);
  entry.done = true;
  pending.delete(entry);
  forget(entry);
}


// Что бот делает с присланным текстом: разбирает, публикует, а рекламу, которую
// модель не осилила, выкладывает как есть. Отдельной функцией, а не замыканием
// внутри обработчика сообщения, потому что та же работа запускается ещё в двух
// местах: из отложенного, когда лимит отпустил, и после перезапуска, когда
// отложенное поднимают из базы (см. restoreDeferred). message нужен только
// рекламе — с него снимается копия в канал; у воскрешённого объявления от него
// остаётся один message_id, и этого достаточно.
// trusted — пост вернули из /spam кнопкой «Не спам» (см. rejected.js).
function parseJob(chatId, message, text, isAd, { trusted = false } = {}) {
  return async () => {
    let parsed = null;
    try {
      parsed = await extract.fromText(text, { ad: isAd, trusted });
    } catch (err) {
      if (!isAd || err.retryAt) throw err;
      await tg.sendMessage(chatId, `⚠️ Разобрать не вышло: ${tg.esc(failText(err))}`);
    }
    const { published, duplicates } = parsed
      ? await handleParsed(chatId, parsed, { source: 'telegram', rawText: text, priority: isAd, ad: isAd })
      : { published: 0, duplicates: 0 };
    // classify: false — этот же текст модель только что не осилила, второй
    // заход кончится тем же и лишь потратит суточный лимит. Работу за
    // границей «как есть» не выкладываем: это не сбой разбора, а отказ.
    // Повтор — тоже: та же реклама уже вышла (см. handleParsed).
    const refused = parsed && parsed.some((p) => p.abroad || p.forbidden);
    if (isAd && !published && !refused && !duplicates) {
      await publishRawAd(chatId, message, text, null, true, { classify: false });
    }
  };
}

// Разбор ставим в очередь и отвечаем сразу: пачка из десятка объявлений
// разбирается несколько минут, и держать всё это время обработчик апдейта
// нельзя — при long polling на нём встали бы и все остальные сообщения.
function enqueue(chatId, job, { attempt = 0, priority = false, ad = null } = {}) {
  return queue.add(async () => {
    try {
      await job();
    } catch (err) {
      // retryAt ставит extract.js и только на 429 — значит, отказ временный и
      // ждать его есть смысл. Отозванный ключ или сломанная модель такой
      // пометки не получают и по-прежнему приходят ошибкой сразу.
      if (err.retryAt && attempt < PENDING_MAX_ATTEMPTS) {
        const parked = park(chatId, job, err.retryAt, attempt, priority, ad);
        const lines = [
          `⏳ Лимиты разбора выбраны. Объявление не потеряно — отложил и вернусь к нему сам ${pendingText(parked.delay)}. Присылать заново не нужно.`,
        ];
        let markup;
        if (ad) {
          const key = String((adNowSeq += 1));
          sweepAdNow();
          adNow.set(key, { ...ad, chatId, parked });
          lines.push('', 'Ждать не обязательно — кнопка выложит рекламу сразу, без разбора.');
          markup = {
            reply_markup: {
              inline_keyboard: [[{ text: '⚡ Выложить сразу, без разбора', callback_data: `an:${key}` }]],
            },
          };
        }
        await tg.sendMessage(chatId, lines.join('\n'), markup).catch(() => {});
        return;
      }

      console.error('Telegram queue:', err);

      // Реклама после всех попыток не пропадает. Разбор ей нужен — с ним в
      // карточке город, категория и зарплата, — но если лимиты не отпустили за
      // шесть заходов (это часы), ждать больше нечего: выкладываем как есть.
      // Заплатили за публикацию, а не за разбор.
      if (ad && err.retryAt) {
        await tg
          .sendMessage(chatId, '⏳ Лимиты разбора так и не отпустили — выкладываю рекламу как есть, без разбора.')
          .catch(() => {});
        await publishRawAd(chatId, ad.message, ad.text, null, true, { classify: false }).catch(async (rawErr) => {
          console.error('Реклама без разбора:', rawErr);
          await tg.sendMessage(chatId, `⚠️ Ошибка: ${tg.esc(failText(rawErr))}`).catch(() => {});
        });
        return;
      }

      const detail = err.retryAt
        ? `лимиты разбора не отпустили за ${PENDING_MAX_ATTEMPTS} попыток, объявление придётся прислать заново (${err.message})`
        : failText(err);
      await tg.sendMessage(chatId, `⚠️ Ошибка: ${tg.esc(detail)}`).catch(() => {});
    }
  }, { priority });
}

// Из скриншота берём самый крупный размер: Telegram отдаёт лесенку превью,
// а на мелком тексте объявления не разобрать.
function photoFileId(message) {
  if (Array.isArray(message.photo) && message.photo.length) {
    return message.photo[message.photo.length - 1].file_id;
  }
  // Скриншот, отправленный «как файл» — так его шлют, чтобы не терять качество
  if (message.document && String(message.document.mime_type || '').startsWith('image/')) {
    return message.document.file_id;
  }
  return null;
}

// Раздел справки — только когда «Кому написать» включено (OUTREACH=on, см. menu.js).
const outreachHelp = () => [
  '📨 Кому написать',
  '',
  `/outreach — кому написать: по ${outreach.BATCH} авторов свежих объявлений из групп,`,
  'у каждого кнопки Telegram (по нику автора из группы, иначе по номеру) и WhatsApp',
  'с готовым текстом: «ваше объявление на Шабашке, вот ссылка» и приглашение',
  'разместить следующее самому, а ниже — сам пост в группе. Отправляете вы сами, проверив текст.',
  `Не больше ${outreach.DAILY} в день — WhatsApp блокирует номера, которые пачками`,
  'пишут незнакомым. Одному номеру предлагаю написать только раз.',
  `Пачки приходят и сами — следом за сводкой, пока за день не набралось ${outreach.DAILY}.`,
  '',
];

// Справка. Первой частью едут кнопки внизу экрана: по /start их и ждут.
async function sendHelp(chatId) {
  // Двумя сообщениями: одним справка не влезает в 4096 знаков Telegram. Делим
  // по смыслу — как публикую и какие есть команды, — а не где пришлось.
  const help = [
    [
      '☰ Меню — кнопки внизу экрана и /menu: реклама с просмотрами, сводка,',
      'посты из групп, группы для рекламы. Команды ниже работают и так.',
      '',
      '🔁 Поднятия рекламы — «☰ Меню»: платная реклама сама поднимается после',
      'выхода (по умолчанию 3 дня в 09:00 и 13:00) на сайте, в Threads, Instagram и',
      'группах. План рекламы — в «📣 Реклама» → «ℹ️» → «🔁 Поднятия».',
      '',
      '🛍 Мои продукты — /products или «☰ Меню»: свои товары (пригласительные,',
      'Scroll Book). У каждого несколько текстов и фото; бот выкладывает их в',
      'Threads и Instagram по кнопке и по расписанию, каждый раз со следующим текстом.',
      '',
      '👋 Пересылай сообщение из чата или кидай текст объявления.',
      'Публикую сразу, ничего не переспрашивая: объявление уходит на сайт,',
      'в Telegram-канал и роликом в Instagram и Threads. Если объявлений в сообщении',
      'несколько — опубликую каждое.',
      '',
      '🖼 Скриншоты я не читаю: картинка стоит вдвое дороже разбора и съедает',
      'суточную норму, а объявления в чатах всё равно пишут текстом. Пришли текст —',
      'разберу точнее, и за день выйдет вдвое больше объявлений.',
      '',
      'Заказ и вакансия становятся карточкой на сайте. Всё остальное — продажа дома',
      'или машины, аренда, «делаем ремонт под ключ», поиск работы для себя —',
      'уходит в 🏷 Объявления: с видом и рубрикой, без срока. Ролик и пост в канале',
      'при этом делаются точно так же.',
      '',
      'Чего не хватает — дописываю сам (город → Бишкек, категория → Другое)',
      'и пишу об этом в ответе. В ответ присылаю текст объявления целиком,',
      'как он ушёл на сайт, и кнопку 🗑 «Удалить» — прочитал, и если',
      'в разбор попало лишнее, сразу убрал. Снимает она разом с сайта,',
      'из канала, Threads и Instagram. Если в ролике есть чужие объявления,',
      'ролик остаётся: даёт на него ссылку.',
      '',
      'В соцсети объявление уходит не мгновенно, и это нарочно: в Threads —',
      `по одному, но не чаще раза в ${social.THREADS_INTERVAL_MIN} минут (иначе он ловит антиспам),`,
      `в Instagram — роликом раз в ${social.RELEASE_INTERVAL_MIN} минут. Первыми и по одному на ролик едут`,
      'заказы, оплата за день, склад, стройка и уборка: их смотрят больше всего.',
      `Остальные — до ${social.BATCH_SIZE} объявления в каждом, с названием по профессии или типу.`,
      '',
      'Компанию объявление не ждёт: подошло время — ролик уезжает хоть',
      'с одной карточкой. Про каждый напишу отдельно, когда дойдёт очередь.',
      'Не дожидаться расписания — /now.',
    ],
    [
      '/ad — платная реклама. Пришлите её следующим сообщением или сразу вместе',
      'с командой: «/ad Открылся салон…», а к картинке или видео — подписью.',
      'Такое объявление идёт вне очереди (разбор, Threads, ролик) и не',
      'отбраковывается отсевом — кроме запрещённого. Под неё отложена последняя',
      'модель разбора: посты из групп её не трогают, и когда они выберут',
      'суточную норму остальных, реклама всё равно разберётся.',
      '',
      'Рекламой можно прислать что угодно: готовый ролик, гифку, макет картинкой.',
      'Файл уйдёт в канал и в Instagram своим видом, без нашего макета, а подпись',
      'разберу как обычное объявление — вакансия попадёт в вакансии, разовая',
      'работа в заказы, остальное в объявления. Не разберу подпись — опубликую',
      'объявлением (заголовок — первая строка, телефон — первый номер из текста).',
      'Номер в тексте не обязателен, но без него на сайте не будет кнопки WhatsApp.',
      'Файл тяжелее 20 МБ Telegram боту не отдаёт — такой ролик сожмите заранее.',
      '',
      '/ad_fast — то же самое, но без разбора. Нужна, когда суточный лимит модели',
      'выбран: «вне очереди» тогда не помогает — дорожки общие, и реклама ждёт',
      'освобождения вместе со всеми. По этой команде объявление уходит на сайт,',
      'в канал и на площадки сразу. Тип определю по словам («требуются» плюс',
      'разговор про оплату — вакансия, иначе объявление), заголовок соберу из первых',
      'строк. Города, категории и зарплаты в карточке не будет — их называет',
      'модель, а к ней мы не идём. Промежутки между постами остаются: они держат',
      `антиспам Threads (${social.THREADS_INTERVAL_MIN} минут) и часовой лимит Instagram, и снимать их нельзя —`,
      'за залп Threads блокирует на часы. Если суточная норма Instagram занята,',
      'ролик всё равно соберу и пришлю сюда файлом — выложите руками.',
      '',
      '/now — выпустить то, что почему-то ещё стоит в очереди, не дожидаясь своего',
      'хода. Работает и словом: напишите «выпусти», «выпускай» или «публикуй».',
      '',
      'Если ролик не ушёл в Instagram (у Meta часто рвётся соединение, а на бесплатном',
      'сервере сборка видео иногда не влезает в память), то же объявление уедет',
      'обычным постом с картинкой — тот же макет, та же подпись, просто без видео.',
      'Об этом напишу в отчёте. Если не прошла и картинка, пришлю сам ролик и кнопку',
      '🔁 «Попробовать опубликовать ещё раз» — нажал, и он поедет заново, без пересборки.',
      '',
      'Пачку объявлений можно кинуть разом: поставлю в очередь и разберу по одному',
      '(бесплатный Groq успевает около двух разборов в минуту на ключ).',
      '',
      'Если лимиты разбора выбраны, объявление не пропадает: откладываю его и',
      'возвращаюсь сам, когда лимит отпустит — присылать заново не нужно.',
      'Отложенное живёт в памяти бота, поэтому переживает ожидание, но не',
      'перезапуск сервера.',
      '',
      `/top — ролик-подборка с сайта: ${digestRepo.SIZE} случайных объявлений за ${digestRepo.DAYS} дня`,
      '(«Топ-5 вакансий»), в конце — сколько их всего ждёт на сайте. Спрошу, что брать:',
      'заказы, вакансии или объявления с доски. Пригодится в тихий день, когда новых',
      'объявлений нет, а лента не должна простаивать.',
      '',
      '/stats — короткая сводка за сегодня: сколько вышло, отклики, подписчики,',
      'реклама с просмотрами и что не вышло. «📋 Подробно» под ней — всё остальное:',
      'что отсеяно и почему, переходы, модели разбора и очереди.',
      `Сама сводка приходит ${summary.HOURS.length ? `в ${summary.HOURS.map((h) => `${h}:00`).join(', ')}` : 'только по /stats'}.`,
      '',
      '/limits — суточные нормы Instagram и Threads числами от самой Meta:',
      'сколько уже потрачено и сколько осталось.',
    ],
    [
      '📣 Реклама в Threads',
      '',
      'Реклама уходит в Threads с картинкой: своей, если прислали, или',
      'карточкой объявления. Ролик в Instagram у неё свой, без попутчиков',
      'и без расписания.',
      '',
      `За каждой рекламой слежу. Через ${Math.round(social.adTracker.WARN_AFTER_MS / 3600000)} ч смотрю, как она идёт, и если к`,
      `суткам до ${social.adTracker.GOAL} просмотров может не дотянуть — пишу и даю кнопку`,
      '🔁 «Поднять в Threads»: реклама выйдет ещё раз, и просмотры сложатся.',
      `Поднимать можно до ${social.adTracker.MAX_BOOSTS} раз. Через сутки присылаю отчёт — просмотры,`,
      'лайки, ответы и выполнена ли гарантия. Его можно переслать рекламодателю.',
      '',
      '/ads — вся реклама, сначала новая. Нажмите на любую — просмотры и лайки',
      'в Threads, где она вышла, что с группами, отчёт для рекламодателя,',
      'кнопки «🔁 Поднять сейчас» (туда же, куда поднятия по плану, не чаще',
      'раза в полчаса) и «🗑 Удалить все посты» — и первый, и все поднятия, везде сразу.',
      'Сервер перезапустился, пока реклама ждала очереди Threads, — через',
      'пять минут после старта выложу её туда сам и напишу.',
      '/threads — статистика аккаунта за сутки и неделю, в среднем на пост:',
      'этими числами удобно отвечать тем, кто спрашивает про рекламу.',
      '',
      'Если под постом в Threads спрашивают про рекламу («сколько стоит',
      'разместить», «прайс»), пришлю этот ответ сюда со ссылкой — чтобы заявка',
      'не потерялась среди вопросов про вакансии.',
      '',
      '👥 Реклама в группах Telegram',
      '',
      'Каждая реклама уходит и в группы, из которых я беру вакансии, — тем же',
      'текстом и с той же картинкой или роликом. Пишет аккаунт, который читает',
      `группы: по одной группе, с паузой ≈${Math.round(adGroups.GAP_MS / 1000)} с, и в одну группу не чаще раза`,
      `в ${Math.round(adGroups.COOLDOWN_MS / 60000)} мин — иначе Telegram примет это за рассылку и ограничит аккаунт.`,
      'Группу, где писать нельзя (только админы, бан), пропускаю сутки и пишу почему.',
      '«Удалить» под рекламой снимает её и из групп.',
      '',
      '/groups — куда уходит реклама: выключить группу или всю рассылку.',
    ],
    [
      '🤖 Директ Instagram',
      '',
      'Отвечаю в личных сообщениях Instagram по-кыргызски и по-русски: где взять',
      'номер, какие есть вакансии, как подать и как убрать объявление. Частые',
      'вопросы понимаю сам, ИИ беру только на непонятные.',
      'О рекламе, жалобах и о том, чего не знаю, пишу вам сюда — и молчу в той',
      'переписке 12 часов. Напишете человеку сами — тоже замолчу.',
      'В Threads так нельзя: Meta не даёт ботам читать там личные сообщения.',
      '',
      '/dm (или «💬 Ответы» внизу экрана) — кто что спросил и что я ответил: нажмите',
      'на человека — вся переписка. Там же «Ждут вас» и включить или выключить.',
    ],
    [
      '📥 Посты из групп',
      '',
      'Их я публикую молча — без карточки и отчётов по каждому: из групп',
      'их выходит под сотню в день, и за ними терялось важное. Что вышло',
      'и что отсеяно, видно в сводке (/stats).',
      '',
      '/last (или «📥 Из групп») — всё опубликованное, сначала новое, по 10 на',
      'страницу; вкладки «Из групп», «Мои» и «Всё». Под списком кнопки: 🗑 — снять отовсюду,',
      `🚫 — снять и ${blocklist.DEFAULT_DAYS} дней не брать из групп посты с этим номером. Та же 🚫`,
      'есть под карточкой того, что прислали вы.',
      '',
      'Сетевой маркетинг («помощник администратора в офис, карьерный рост,',
      'всему научим») и оформление на чужие документы («доверенность',
      'на машину из Китая, деньги сразу») отсеиваю и без модели, по словам.',
      `Номер запоминаю сам только за оформление на чужие документы, на ${blocklist.AUTO_DAYS} дней,`,
      'и не трогаю номера с открытыми объявлениями. Одно и то же объявление, разосланное',
      'по десятку групп, разбираю один раз — норма модели уходит на новое.',
      '',
      '/spam — что отсеяно как мусор, с причиной. Ошибся — нажмите ✅:',
      'номер уйдёт из чёрного списка, а пост — на разбор заново.',
      '/blocklist — весь чёрный список номеров с причиной и сроком, ✅ — разблокировать.',
      '',
      '🎓 Для студентов. Если в объявлении прямо написано «можно студентам»,',
      '«для студентов» или «совмещать с учёбой», ставлю пометку сам: на сайте',
      'оно попадает в фильтр «Для студентов», в канале и Threads начинается',
      'с «🎓 Вакансия для студентов», а в Instagram выходит отдельным синим',
      'выпуском — первый экран «Вакансия для студентов», он же обложка.',
    ],
    [
      ...(menu.OUTREACH_ON ? outreachHelp() : ['✍️ Написать в группу', '']),
      '/post (или «☰ Меню → ✍️ Написать в группу») — ваше сообщение в группу',
      'с объявлениями от имени бота Шабашки, а не с вашего аккаунта. Текст, фото',
      'или видео с подписью; перед отправкой переспрошу.',
      '',
      '«🔎 Найти» внизу экрана (или /find 6683) — нажмите и напишите телефон, номер',
      'объявления, ссылку или слова. Телефон, номер и ссылку узнаю и без кнопки.',
      'Под найденным 🗑 — снять с сайта, из канала, Threads и Instagram (у рекламы — все',
      'её посты сразу), 🚫 — снять всё с этого номера и больше не брать его посты из групп.',
      '',
      '/whatsapp — WhatsApp-канал: подборки свежих вакансий 5 раз в день со второго',
      'номера. /whatsapp link — код, чтобы привязать номер; /whatsapp now — подборка сейчас;',
      '/whatsapp group — создать группу для общения: мусор в ней бот убирает сам.',
      '',
      '/story — выложить историю в Instagram, WhatsApp-канал и группу сейчас. Сами они',
      'выходят четыре раза в день: в 10:00, 14:00, 17:00 и 21:00.',
      '',
      'В группе под каждой вакансией — кнопка «🔔 Получать вакансии»: одно нажатие, и',
      'человек подписан в боте. На /subs в группе бот отвечает, куда нажать, а раз в день',
      '(в 19:00) сам пишет туда, как подписаться и где наш WhatsApp-канал. На вопрос',
      '«шабашка барбы?» или «есть работа?» в группе отвечает свежей подработкой.',
    ],
  ];
  for (const [i, part] of help.entries()) {
    await tg.sendMessage(chatId, part.join('\n'), i === 0 ? menu.KEYBOARD : undefined);
  }
}

async function onMessage(message) {
  const chatId = message.chat.id;
  const userId = message.from && message.from.id;
  const admin = isAllowed(userId);
  // Модератор группы — первым, до ограничителя частоты: иначе флудер сверх
  // нормы проходил бы мимо него молча (см. groupGuard.js).
  if (await guardGroup(message)) return;
  // Посторонний сверх нормы — молча мимо: завалить бота сообщениями нельзя.
  if (!admin && !throttle.allow(userId)) return;

  // Мастер подаёт свои услуги (см. serviceForm.js) — открыто всем. До подписки: ссылка с сайта у них похожая.
  if (await serviceForm.onMessage(message, serviceFormDeps, { isMenuKey: (t) => admin && Boolean(menu.KEYS[t]) })) return;

  // Подписка на новые вакансии (см. subscriptions.js) — публичная часть бота:
  // /start, /subs, /stop и ссылка с сайта. Админу /start по-прежнему
  // показывает справку, ему здесь только ссылка с сайта и /subs.
  if (await subscriptions.onMessage(message, subscriptionDeps, { admin })) return;

  if (!admin) {
    // В своей группе отвечаем тому, кто ищет работу: свежая подработка и кнопка
    // в бота (см. groupSeekers.js). На всё остальное в группе молчим: если
    // кто-то случайно кинет скриншот, бот не должен отвечать всей группе.
    if (await groupSeekers.onMessage(message, seekerDeps)) return;
    // В личке — куда нажать соискателю и куда идти работодателю: раньше здесь
    // было «только для администраторов», и тот, кто пришёл разместить вакансию,
    // уходил ни с чем (аудит 12 ноября 2026, см. docs/research). Свою вакансию
    // он размещает на сайте — ИИ-разбор от посторонних в боте открыл бы дорогу
    // спаму. ID — по /id, он нужен только новому админу.
    if (message.chat.type === 'private') {
      if (String(message.text || '').trim() === '/id') {
        await tg.sendMessage(chatId, `Ваш ID: ${userId}`);
        return;
      }
      const post = SITE_URL ? `${SITE_URL}/vacancies/new` : '';
      await tg.sendMessage(
        chatId,
        [
          'Я присылаю новые вакансии — выберите свою работу: /start',
          '',
          'Вы мастер? Выложите свои услуги с ценами бесплатно: /usluga',
          ...(post ? ['', `Нужен работник? Разместите вакансию бесплатно: <a href="${post}">${tg.esc(prettyLink(post))}</a>`] : []),
        ].join('\n')
      );
    }
    return;
  }

  // Всё админское — только в личке. В общей группе админ просто разговаривает, а бот разбирал бы
  // его слова как объявление и отвечал при всех.
  if (['group', 'supergroup', 'channel'].includes(message.chat.type)) return;

  // Ждём тексты и фото для своего продукта (см. products.js) — присланное
  // идёт туда, а не на разбор как объявление.
  if (await products.onMessage(message, { isMenuKey: (t) => Boolean(menu.KEYS[t]) })) return;
  // Ждём пост для группы (см. groupPost.js) — тоже не объявление.
  if (await groupPost.onMessage(message, groupPostDeps, { isMenuKey: (t) => Boolean(menu.KEYS[t]) })) return;
  // /find и запрос следом за «🔎 Найти» (см. findListing.js).
  if (await findListing.onMessage(message, findDeps, { isMenuKey: (t) => Boolean(menu.KEYS[t]) })) return;

  const raw = (message.text || message.caption || '').trim();

  // «/ad» можно послать и отдельным сообщением, и вместе с текстом объявления
  // («/ad Открылся салон…»), и подписью к скриншоту. Команду отрезаем — дальше
  // объявление идёт обычной дорогой, просто с пометкой.
  //
  // «/ad_fast» (или «/adfast») — та же реклама, но без разбора: когда лимиты
  // Groq выбраны, ждать освобождения незачем.
  const adPrefix = /^\/ad(_?fast)?(?:@\S+)?\b[\s:,-]*/i.exec(raw);
  const text = adPrefix ? raw.slice(adPrefix[0].length).trim() : raw;

  // Голая команда — значит, объявление придёт следующим сообщением.
  if (adPrefix && !text && !mediaOf(message)) {
    const fast = Boolean(adPrefix[1]);
    adWaiting.set(chatId, { until: Date.now() + AD_TTL_MS, fast });
    await tg.sendMessage(
      chatId,
      [
        '📣 Жду рекламное объявление — пришлите его следующим сообщением: текстом, картинкой или видео.',
        '',
        ...(fast
          ? [
              'Разбирать не буду — выложу сразу, как пришло. Тип определю по словам,',
              'заголовок соберу из первых строк. Города, категории и зарплаты',
              'в карточке не будет: их называет модель, а к ней мы не пойдём.',
            ]
          : [
              'Оно пойдёт без очереди: разберу первым, в Threads и Instagram отправлю',
              'первым и отсевом не отброшу. Промежутки между постами останутся прежними —',
              'они держат антиспам площадок, а не порядок.',
            ]),
        '',
        `Пометка ждёт ${Math.round(AD_TTL_MS / 60000)} минут и тратится на одно объявление.`,
      ].join('\n')
    );
    return;
  }

  if (text === '/start' || text === '/help') {
    await sendHelp(chatId);
    return;
  }

  // Меню (см. menu.js): кнопки внизу экрана присылают свой текст, «☰ Меню» и
  // /menu открывают остальное.
  const section = menu.KEYS[text];
  if (text === '/menu' || section) {
    if (section) await offerKeyboard(chatId);
    await openSection(chatId, section || 'home');
    if (!section) await offerKeyboard(chatId);
    return;
  }

  if (text === '/post') {
    await groupPost.prompt(chatId, groupPostDeps);
    return;
  }

  if (text === '/groups') {
    await openSection(chatId, 'groups');
    return;
  }

  if (text === '/products') {
    await openSection(chatId, 'products');
    return;
  }

  if (text === '/stats') {
    await openSection(chatId, 'stats');
    return;
  }

  if (text === '/limits') {
    await tg.sendMessage(chatId, await limitsText());
    return;
  }

  if (text === '/ads') {
    await openSection(chatId, 'ads');
    return;
  }

  if (text === '/threads') {
    await tg.sendMessage(chatId, await threadsStatsText());
    return;
  }

  if (text === '/spam') {
    const { text: report, extra } = spamText();
    await tg.sendMessage(chatId, report, extra);
    return;
  }

  if (text === '/blocklist') {
    const { text: report, extra } = await blocklistText();
    await tg.sendMessage(chatId, report, extra);
    return;
  }

  if (text === '/last') {
    const { text: report, extra } = await publishedView();
    await tg.sendMessage(chatId, report, extra);
    return;
  }

  if (text === '/dm') {
    await openSection(chatId, 'dm');
    return;
  }

  // «Выпускай» словом — потому что команду эту дают на бегу, и вспоминать её
  // имя в такой момент не хочется. Короткие слова до этой проверки всё равно
  // ни во что не превращались: объявлением текст становится только с 15 знаков.
  if (text === '/now' || FLUSH_WORDS.has(text.toLowerCase())) {
    await onFlushCommand(chatId);
    return;
  }

  if (text === '/top') {
    await tg.sendMessage(chatId, topPrompt(), digestMenu());
    return;
  }

  if (text === '/outreach') {
    await outreach.send(chatId, subscriptionDeps);
    return;
  }

  // WhatsApp-канал (см. whatsapp/index.js): состояние, привязка, подборка сейчас.
  // Второй кусок — только у группы: off или ссылка на готовую (см. whatsapp/group.js).
  const wa = text.match(/^\/whatsapp(?:\s+(\w+))?(?:\s+(\S+))?$/);
  if (wa) {
    await tg.sendMessage(chatId, await whatsapp.command(wa[1] || '', wa[2] || ''));
    return;
  }

  // История сейчас, не дожидаясь часа (см. stories.js): /story или /story top.
  const story = text.match(/^\/story(?:\s+(\w+))?$/);
  if (story) {
    await tg.sendMessage(chatId, await stories.command(story[1] || '', storyDeps));
    return;
  }

  // Номер, телефон, ссылка или одно-два слова — это вопрос, а не объявление:
  // ищем сразу, «🔎 Найти» нажимать не обязательно. Только в личке: в группе
  // админ просто разговаривает. Ждём рекламу после /ad — не мешаем.
  const bare =
    message.chat.type === 'private' && !adPrefix && !mediaOf(message) && !text.startsWith('/') && !adExpected(chatId);
  if (bare && (findListing.looksLikeQuery(text) || (text.length > 1 && text.length <= 15))) {
    await findListing.find(chatId, text, findDeps);
    return;
  }

  // Пометку тратим здесь, а не в начале обработчика: между «/ad» и самим
  // объявлением админ может успеть спросить /stats, и съедать её на этом
  // вопросе было бы обидно.
  const media = mediaOf(message);
  const fileId = photoFileId(message);
  const marked = adPrefix ? null : (media || text.length > 15) && takeAd(chatId);
  const isAd = Boolean(adPrefix) || Boolean(marked);
  // «Без разбора» — свойство команды, а не сообщения: пометка от «/ad_fast»
  // доезжает до следующего сообщения такой же.
  const fast = adPrefix ? Boolean(adPrefix[1]) : Boolean(marked && marked.fast);

  // Работу за границей не выкладываем и за деньги (см. abroad.js). Проверяем до
  // всех веток рекламы: срочная, с роликом и с картинкой идут мимо модели, и
  // другого места для проверки у них нет. Что нарисовано на самом макете, бот
  // не читает — там проверить нечем.
  const abroad = isAd ? abroadWork(text) : '';
  if (abroad) {
    await tg.sendMessage(chatId, abroadText(`работа за границей («${abroad}»)`));
    return;
  }
  // Оформление на чужие документы за деньги — тоже до всех веток: срочная
  // реклама и реклама с файлом мимо модели, и проверить их больше негде.
  const banned = isAd ? spam.check(text, { ad: true }) : null;
  if (banned) {
    await tg.sendMessage(chatId, bannedText(spam.describe(banned)));
    return;
  }

  // Видео и гифку модель не читает вовсе — такая реклама идёт как есть и мимо
  // очереди разбора: Groq в ней не участвует, и занимать им дорожку незачем.
  if (isAd && media && media.kind === 'video') {
    await tg.sendMessage(
      chatId,
      fast
        ? '📣 Срочная реклама с готовым роликом — выкладываю сразу, подпись не разбираю.'
        : '📣 Реклама с готовым роликом — выкладываю как есть.'
    );
    publishRawAd(chatId, message, text, media, true, { classify: !fast }).catch((err) => {
      console.error('Реклама:', err);
      tg.sendMessage(chatId, `⚠️ Ошибка: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  // Картинку модель больше не читает (см. шапку extract.js): объявления в этих
  // чатах пишут текстом, а скриншот стоил вдвое дороже разбора и съедал
  // суточную норму токенов. Реклама — исключение: её контент публикуется как
  // есть, а тип и поля собираются по подписи.
  if (fileId) {
    if (isAd) {
      await tg.sendMessage(
        chatId,
        fast
          ? '📣 Срочная реклама картинкой — выкладываю сразу, подпись не разбираю.'
          : '📣 Реклама картинкой — выкладываю как есть, разберу подпись.'
      );
      publishRawAd(chatId, message, text, media, true, { classify: !fast }).catch((err) => {
        console.error('Реклама:', err);
        tg.sendMessage(chatId, `⚠️ Ошибка: ${tg.esc(failText(err))}`).catch(() => {});
      });
      return;
    }

    // Подпись под картинкой чаще всего и есть само объявление — тогда разбирать
    // есть что и без самой картинки.
    if (text.length > 15 && extract.hasPhone(text)) {
      await tg.sendMessage(chatId, '🖼 Картинку не читаю — разбираю подпись к ней.');
    } else {
      await tg.sendMessage(
        chatId,
        [
          '🖼 Скриншоты я больше не читаю — только текст.',
          '',
          'Перешлите само сообщение из чата или скопируйте текст объявления сюда:',
          'так разбор точнее и дешевле, и объявлений за день выходит больше.',
          'Если это платная реклама — пришлите её с командой /ad, тогда картинка',
          'уйдёт в канал и в Instagram как есть.',
        ].join('\n')
      );
      return;
    }
  }

  if (text.length > 15) {
    // Срочная реклама к модели не идёт вовсе — ни в очередь разбора, ни в
    // отложенные. Ждать в ней нечего: дорожки Groq общие, и когда суточный
    // лимит выбран, место в начале очереди ничего не решает — объявление
    // простоит те же часы. Всё остальное (сайт, канал, Threads, ролик) идёт
    // обычной дорогой и вне очереди, как у «/ad».
    if (fast) {
      await tg.sendMessage(chatId, '📣 Срочная реклама — выкладываю сразу, без разбора.');
      publishRawAd(chatId, message, text, null, true, { classify: false }).catch((err) => {
        console.error('Реклама:', err);
        tg.sendMessage(chatId, `⚠️ Ошибка: ${tg.esc(failText(err))}`).catch(() => {});
      });
      return;
    }

    const position = enqueue(chatId, parseJob(chatId, message, text, isAd), {
      priority: isAd,
      ad: isAd ? { message, text } : null,
    });
    if (isAd) {
      await tg.sendMessage(chatId, '📣 Реклама — разбираю вне очереди.');
    } else if (position > 1) {
      await tg.sendMessage(
        chatId,
        `📥 В очереди — ${position}-й, дойду ${waitText((position - 1) * extract.PACE_MS)}.`
      );
    }
    return;
  }

  await tg.sendMessage(chatId, 'Пришли текст объявления или перешли сообщение из чата.');
}

async function onCallback(query) {
  const userId = query.from.id;
  if (!isAllowed(userId) && !throttle.allow(userId)) return;
  // Кнопки подписки (см. subscriptions.js) и анкеты мастера (serviceForm.js) нажимает кто угодно.
  if (await serviceForm.onCallback(query, serviceFormDeps)) return;
  if (await subscriptions.onCallback(query, subscriptionDeps)) return;
  if (!isAllowed(userId)) {
    await tg.answerCallbackQuery(query.id, 'Нет доступа');
    return;
  }
  // «↩️ Разрешить писать» под отчётом модератора группы (см. groupGuard.js).
  if (await groupGuard.onCallback(query, guardDeps)) return;
  // То же для WhatsApp-группы (см. whatsapp/group.js).
  if (await whatsapp.onCallback(query, guardDeps)) return;
  // Биржа: «Раздать» под новой задачей и «Ещё» в списке «Кому написать».
  if (await taskShare.onCallback(query, taskShareDeps)) return;
  // «Раздать» под вакансией с сайта, которую бот не раздал сам (см. siteShare.js).
  if (await siteShare.onCallback(query, siteShareDeps)) return;
  // «Опубликовать» и «Отклонить» под новой услугой (см. serviceReview.js).
  if (await serviceReview.onCallback(query, serviceReviewDeps)) return;
  // «Убрать отзыв» о мастере (см. masterReviews.js).
  if (await masterReviews.onCallback(query, serviceReviewDeps)) return;
  if (await outreach.onCallback(query, subscriptionDeps)) return;
  if (await groupPost.onCallback(query, groupPostDeps)) return;
  if (await findListing.onCallback(query, findDeps)) return;
  if (await closeListing.onCallback(query, findDeps)) return;
  // «Закрыть», «Оставить» и «Вернуть» под жалобой с сайта (см. reports.js).
  if (await reports.onCallback(query, subscriptionDeps)) return;

  const [action, rawId, arg2, arg3] = String(query.data || '').split(':');
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;

  // «☰ Меню → 🔁 Поднятия рекламы»: rawId — что меняем, arg2 — значение.
  if (action === 'rs') {
    if (rawId === 'noop') {
      await tg.answerCallbackQuery(query.id, 'Выберите число дней в строке ниже');
      return;
    }
    if (rawId === 'd') await adRaises.setDays(arg2);
    else if (rawId === 't') await adRaises.setTimes(arg2);
    else if (rawId === 'p') await adRaises.toggle(arg2);
    await tg.answerCallbackQuery(query.id, 'Сохранил — для новой рекламы');
    await show(chatId, await raiseSettingsView(), messageId);
    return;
  }

  // Поднятия одной рекламы: rawId — v (показать), s (остановить), e (ещё день),
  // r (заново по настройкам), a (спросить, продлить ли на срок), n (продлить);
  // arg2 — реклама, arg3 — страница списка.
  if (action === 'rz') {
    const importId = Number(arg2);
    if (rawId === 'a' || rawId === 'n') {
      const ad = await imports.get(importId);
      if (!ad || ad.status !== 'published') {
        await tg.answerCallbackQuery(query.id, 'Реклама снята — продлевать нечего');
        return;
      }
      if (rawId === 'a') {
        await tg.answerCallbackQuery(query.id);
        const view = menu.renewConfirmView({ ad, renewal: await adRaises.renewal(importId), page: Number(arg3) || 0 });
        await show(chatId, view, messageId);
        return;
      }
    }
    const done = {
      v: async () => '',
      s: async () => `Остановил: ${await adRaises.cancel(importId)}`,
      e: async () => `Добавил: ${await adRaises.extend(importId, chatId)}`,
      n: async () => {
        const count = await adRaises.renew(importId, chatId);
        return `Продлил: ещё ${count} ${plural(count, ['поднятие', 'поднятия', 'поднятий'])}`;
      },
      r: async () => {
        const result = await adRaises.restart(importId, chatId);
        return result.count ? `Запланировал: ${result.count}` : 'Поднятия выключены в настройках';
      },
    }[rawId];
    if (!done) {
      await tg.answerCallbackQuery(query.id);
      return;
    }
    await tg.answerCallbackQuery(query.id, await done());
    await show(chatId, await raisesView(importId, arg3), messageId);
    return;
  }

  // «🛍 Мои продукты» (см. products.js).
  if (action === 'pr') {
    await products.onCallback(query, [rawId, arg2, arg3], { show });
    return;
  }

  // Меню (см. menu.js): разделы открываются в том же сообщении.
  if (action === 'm') {
    await tg.answerCallbackQuery(query.id);
    await openSection(chatId, rawId, messageId);
    return;
  }

  // «📥 Из групп»: rawId — вкладка, arg2 — страница.
  if (action === 'lp') {
    await tg.answerCallbackQuery(query.id);
    await show(chatId, await publishedView(rawId, arg2), messageId);
    return;
  }

  // Список рекламы, страница rawId.
  if (action === 'al') {
    await tg.answerCallbackQuery(query.id);
    await show(chatId, await adsListView(rawId), messageId);
    return;
  }

  // «ℹ️» по рекламе rawId; arg2 — страница списка, куда вернуться; f — спросить
  // Threads заново, не дожидаясь четверти часа.
  if (action === 'ai') {
    const force = arg3 === 'f';
    await tg.answerCallbackQuery(query.id, force ? 'Спрашиваю свежие числа' : '');
    await show(chatId, await adInfoView(rawId, arg2, { force }), messageId);
    return;
  }

  // «🔁 Поднять сейчас» из карточки рекламы: rawId — реклама, arg2 — страница.
  // Ждать площадки нельзя, поднятие уходит своим ходом и отчитывается в чат.
  // Кнопку убираем сразу: второе нажатие подняло бы рекламу дважды.
  if (action === 'rn') {
    const { mode, waitMin } = await adRaises.nowMode(await imports.get(Number(rawId)));
    if (mode === 'gone' || mode === 'soon') {
      await tg.answerCallbackQuery(
        query.id,
        mode === 'gone' ? 'Реклама уже снята' : `Только что выходила — поднять можно через ${waitMin} мин`
      );
      return;
    }
    await tg.answerCallbackQuery(query.id, mode === 'resend' ? 'Выкладываю в Threads' : 'Поднимаю рекламу');
    await show(chatId, await adInfoView(rawId, arg2, { noBoost: true }), messageId);
    adRaises.raiseNow(Number(rawId), chatId, raiseDeps).catch(async (err) => {
      console.error('Поднять сейчас:', err);
      await tg.sendMessage(chatId, `⚠️ Поднять не вышло: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  // «Поднять в Threads» из карточек, выданных до «🔁 Поднять сейчас»: rawId —
  // кампания, arg2 — реклама, arg3 — страница.
  if (action === 'ib') {
    await tg.answerCallbackQuery(query.id, 'Поднимаю рекламу в Threads');
    await show(chatId, await adInfoView(arg2, arg3, { noBoost: true }), messageId);
    boostAd(chatId, rawId).catch(async (err) => {
      console.error('Повтор рекламы:', err);
      await tg.sendMessage(chatId, `⚠️ Поднять не вышло: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  // «🗑 Удалить все посты» из карточки рекламы — сначала вопрос (см. confirmRemoveView).
  if (action === 'ax') {
    const ad = await imports.get(Number(rawId));
    if (!ad || ad.status !== 'published') {
      await tg.answerCallbackQuery(query.id, 'Уже снято');
      return;
    }
    await tg.answerCallbackQuery(query.id);
    await show(chatId, menu.confirmRemoveView(ad, Number(arg2) || 0), messageId);
    return;
  }

  // «🗑 Удалить оставшиеся» под отчётом: площадка в тот раз не ответила или ключу только что дали право.
  if (action === 'ap') {
    const ad = await imports.get(Number(rawId));
    await tg.answerCallbackQuery(query.id, ad ? 'Удаляю' : 'Объявление не найдено');
    if (!ad) return;
    const { lines, left } = await adRemoval.run(ad);
    const head = `🗑 <b>${tg.esc((ad.parsed && ad.parsed.title) || 'без названия')}</b>`;
    await tg.editMessageText(chatId, messageId, [head, ...lines].join('\n'), adRemoval.leftKeyboard(ad.id, left));
    return;
  }

  // Группы для рекламы: вся рассылка (ge) и одна группа (gt).
  if (action === 'ge') {
    await adGroups.setEnabled(rawId === '1');
    await tg.answerCallbackQuery(query.id, rawId === '1' ? 'Рассылка в группы включена' : 'Рассылка в группы выключена');
    await show(chatId, menu.groupsView(await adGroups.overview()), messageId);
    return;
  }

  if (action === 'gt') {
    const result = await adGroups.toggle(rawId);
    await tg.answerCallbackQuery(
      query.id,
      !result ? 'Этой группы уже нет в настройках' : result.on ? 'Группа включена' : 'Группа выключена — реклама в неё не пойдёт'
    );
    await show(chatId, menu.groupsView(await adGroups.overview()), messageId);
    return;
  }

  if (action === 'rt') {
    // Ответить Telegram надо в пару секунд, а площадка обрабатывает ролик минуту
    // и дольше — поэтому попытка уезжает своим ходом. Кнопку сразу убираем: два
    // нажатия подряд означали бы два поста об одном объявлении.
    await tg.answerCallbackQuery(query.id, 'Пробую ещё раз — напишу, чем кончилось');
    await tg
      .call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId })
      .catch(() => {}); // кнопки уже нет — не повод падать
    retrySocial(chatId, rawId).catch(async (err) => {
      console.error('Повтор публикации:', err);
      await tg.sendMessage(chatId, `⚠️ Повтор не вышел: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  if (action === 'dg') {
    // Выборка из базы, сборка пяти карточек и загрузка на площадку — это минуты,
    // а ответить Telegram надо в пару секунд. Кнопки убираем сразу: два нажатия
    // подряд означали бы два ролика и два места в суточной квоте.
    await tg.answerCallbackQuery(query.id, 'Собираю подборку');
    await tg
      .call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId })
      .catch(() => {});
    makeDigest(chatId, rawId).catch(async (err) => {
      console.error('Подборка:', err);
      await tg.sendMessage(chatId, `⚠️ Подборка не вышла: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  if (action === 'an') {
    const ad = adNow.get(rawId);
    // Кнопка живёт дольше самого ожидания: бот мог вернуться к объявлению сам,
    // пока сообщение висело в чате. Тогда публиковать второй раз нельзя.
    adNow.delete(rawId);
    if (!ad || ad.parked.done) {
      await tg.answerCallbackQuery(query.id, 'Бот уже вернулся к этому объявлению');
      return;
    }
    cancelPending(ad.parked);
    await tg.answerCallbackQuery(query.id, 'Выкладываю без разбора');
    await tg
      .call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId })
      .catch(() => {});
    publishRawAd(ad.chatId, ad.message, ad.text, null, true, { classify: false }).catch(async (err) => {
      console.error('Реклама без разбора:', err);
      await tg.sendMessage(chatId, `⚠️ Ошибка: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  if (action === 'ab') {
    // Кнопку убираем сразу: второе нажатие подняло бы рекламу второй раз.
    await tg.answerCallbackQuery(query.id, 'Поднимаю рекламу в Threads');
    await tg
      .call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId })
      .catch(() => {});
    boostAd(chatId, rawId).catch(async (err) => {
      console.error('Повтор рекламы:', err);
      await tg.sendMessage(chatId, `⚠️ Поднять не вышло: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  if (action === 'ar') {
    await tg.answerCallbackQuery(query.id, 'Собираю отчёт');
    (async () => {
      const campaign = await social.adTracker.get(Number(rawId));
      if (!campaign) {
        await tg.sendMessage(chatId, '📊 Этой рекламы уже нет в базе.');
        return;
      }
      let posts;
      let totals;
      try {
        ({ posts, totals } = await social.adTracker.refresh(campaign, { force: true }));
      } catch (err) {
        posts = await social.adTracker.postsOf(campaign.id);
        totals = social.adTracker.totalsOf(posts);
      }
      const final = social.adTracker.ageOf(campaign) >= social.adTracker.REPORT_AFTER_MS;
      const unavailable = social.adTracker.staleStats(posts);
      await tg.sendMessage(chatId, adReportText(campaign, totals, posts, { final, unavailable }));
    })().catch(async (err) => {
      console.error('Отчёт по рекламе:', err);
      await tg.sendMessage(chatId, `⚠️ Отчёт не собрать: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  // Директ Threads: решение по чеку и кто ведёт разговор (см. onDmEvent).
  if (action === 'dmok' || action === 'dmno') {
    // Кнопки убираем сразу: второе нажатие опубликовало бы рекламу дважды.
    await tg.answerCallbackQuery(query.id, action === 'dmok' ? 'Публикую' : 'Скажу, что оплаты нет');
    await tg.call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId }).catch(() => {});
    const verdict = await (action === 'dmok' ? dm.approve(Number(rawId)) : dm.reject(Number(rawId)));
    await tg.sendMessage(chatId, `🧾 Чек: ${tg.esc(verdict)}.`);
    return;
  }

  if (action === 'dmp' || action === 'dmr') {
    const ok = await (action === 'dmp' ? dm.pause(Number(rawId), 24) : dm.resume(Number(rawId)));
    await tg.answerCallbackQuery(
      query.id,
      !ok ? 'Разговор не найден' : action === 'dmp' ? 'Бот молчит в этом разговоре сутки' : 'Разговор снова ведёт бот'
    );
    // Нажали в самой переписке — показываем её с новым состоянием. Под уведомлением оставляем его текст.
    if (arg2) await show(chatId, await igChatView(rawId, arg2), messageId);
    return;
  }

  // «💬 Автоответчик»: rawId — вкладка (a — все, w — ждут владельца), arg2 — страница.
  if (action === 'dml') {
    await tg.answerCallbackQuery(query.id);
    await show(chatId, await igListView(rawId, arg2), messageId);
    return;
  }

  // Переписка rawId; arg2 — вкладка и страница, куда вернуться («a0»), arg3 — какая её часть.
  if (action === 'dmc') {
    await tg.answerCallbackQuery(query.id);
    await show(chatId, await igChatView(rawId, arg2, arg3), messageId);
    return;
  }

  // Автоответчик Instagram: включить или выключить (см. dm/instagram.js).
  if (action === 'igdm') {
    await dm.instagram.turn(rawId === 'on');
    await tg.answerCallbackQuery(query.id, rawId === 'on' ? 'Включил: отвечаю на новые сообщения' : 'Выключил');
    await show(chatId, await igListView(), messageId);
    return;
  }

  // «✅ Разблокировать» в /blocklist: номер — из списка, список — заново.
  if (action === 'bu') {
    const phone = `+${String(rawId).replace(/\D/g, '')}`;
    const freed = await blocklist.remove([phone]).catch((err) => {
      console.error('[чёрный список] не снять:', err.message);
      return 0;
    });
    await tg.answerCallbackQuery(query.id, freed ? `${phone} разблокирован` : 'Не вышло снять номер');
    const { text: report, extra } = await blocklistText();
    await tg.editMessageText(chatId, messageId, report, extra).catch(() => {});
    return;
  }

  // «✅ Не спам» в /spam: номер — из чёрного списка, пост — на разбор заново,
  // уже как присланный админом (с карточкой и кнопкой «Удалить»).
  if (action === 'ns') {
    const entry = rejected.take(rawId);
    if (!entry) {
      await tg.answerCallbackQuery(query.id, 'Этого поста уже нет в списке');
      return;
    }
    await tg.answerCallbackQuery(query.id, 'Разбираю заново');
    const freed = await blocklist.remove(entry.phones).catch((err) => {
      console.error('[чёрный список] не снять:', err.message);
      return 0;
    });
    enqueue(chatId, parseJob(chatId, { message_id: messageId }, entry.text, false, { trusted: true }));
    await tg.sendMessage(
      chatId,
      [
        `✅ Разбираю заново: «${tg.esc(clamp(entry.text.replace(/\s+/g, ' '), 80))}»`,
        ...(freed ? [`Номер ${tg.esc(entry.phones.join(', '))} убрал из чёрного списка.`] : []),
        'Проверку на сетевой маркетинг для него пропускаю. Если и модель скажет «не объявление» — выложите его через /ad_fast.',
      ].join('\n')
    );
    return;
  }

  if (action === 'fl') {
    // Кнопки убираем сразу: второе нажатие выпустило бы второй ролик — уже
    // пустой, но место в суточной квоте Instagram он бы занял.
    await tg.answerCallbackQuery(query.id, 'Собираю ролик');
    await tg
      .call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId })
      .catch(() => {});
    flushQueue(chatId, rawId).catch(async (err) => {
      console.error('Досрочный выпуск:', err);
      await tg.sendMessage(chatId, `⚠️ Выпустить не вышло: ${tg.esc(failText(err))}`).catch(() => {});
    });
    return;
  }

  const id = parseInt(rawId, 10);

  const row = Number.isInteger(id) ? await imports.get(id) : null;
  if (!row) {
    await tg.answerCallbackQuery(query.id, 'Объявление не найдено');
    return;
  }

  // del и spm — кнопки под карточкой: отчёт о снятии встаёт на место карточки.
  // ldel и lspm — те же кнопки в списке «📥 Из групп» (/last): список трогать нельзя, по нему
  // снимают дальше, поэтому отчёт приходит отдельным сообщением.
  // spm и lspm заодно запоминают номер: посты с ним из групп больше не берём.
  if (['del', 'spm', 'ldel', 'lspm'].includes(action)) {
    if (row.status !== 'published') {
      await tg.answerCallbackQuery(query.id, 'Уже снято');
      return;
    }
    const asSpam = action === 'spm' || action === 'lspm';
    try {
      await imports.remove(id);
      await tg.answerCallbackQuery(query.id, asSpam ? 'Снимаю и запоминаю номер' : 'Снимаю объявление');
      const report = await unpublishReport(row);
      const lines = [`🗑 <b>${tg.esc(row.parsed.title || 'без названия')}</b>`, ...report.lines];
      if (asSpam && row.parsed.phone) {
        await blocklist.add([row.parsed.phone], `админ отметил спамом: ${String(row.parsed.title || '').slice(0, 120)}`);
        lines.push(
          `🚫 Номер ${tg.esc(row.parsed.phone)} — в чёрном списке на ${blocklist.DEFAULT_DAYS} дней: посты с ним из групп больше не беру.`
        );
      }
      const extra = adRemoval.leftKeyboard(id, report.left);
      if (action === 'del' || action === 'spm') await tg.editMessageText(chatId, messageId, lines.join('\n'), extra);
      else await tg.sendMessage(chatId, lines.join('\n'), extra);
    } catch (err) {
      await tg.answerCallbackQuery(query.id, err.message.slice(0, 190));
    }
  }
}

// /spam — что из групп отсеяно как мусор (см. rejected.js). Фильтр по словам
// и модель иногда ошибаются, а посты из групп бот публикует молча — увидеть
// ошибку можно только здесь.
const SPAM_LIMIT = 10;

function spamText() {
  const items = rejected.list(SPAM_LIMIT);
  if (!items.length) {
    return { text: '🧹 С последнего перезапуска из групп ничего не отсеяно как сетевое или запрещённое.' };
  }
  const lines = ['🧹 Отсеяно из групп как мусор:'];
  const buttons = [];
  for (const [i, item] of items.entries()) {
    lines.push(
      `${i + 1}. «${tg.esc(clamp(item.text.replace(/\s+/g, ' '), 110))}»`,
      `   — ${tg.esc(clamp(item.reason, 120))} · ${agoText(Date.now() - item.at)}`
    );
    buttons.push({ text: `✅ ${i + 1}`, callback_data: `ns:${item.id}` });
  }
  lines.push('', '✅ — это не спам: убрать номер из чёрного списка и разобрать пост заново.');
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(buttons.slice(i, i + 5));
  return { text: lines.join('\n'), extra: { reply_markup: { inline_keyboard: rows } } };
}

// /blocklist — номера, посты с которыми бот из групп не берёт (см.
// blocklist.js). Раньше список жил только в базе: увидеть, кого и за что
// заблокировал фильтр, и снять ошибку было нельзя (аудит 10.12, п.6).
const BLOCKLIST_LIMIT = 15;

async function blocklistText() {
  const [items, total] = await Promise.all([blocklist.list(BLOCKLIST_LIMIT), blocklist.size()]);
  if (!items.length) return { text: '🚫 Чёрный список пуст: посты из групп бот разбирает со всех номеров.' };
  const lines = [`🚫 <b>Чёрный список номеров</b> — ${total}. Посты с ними из групп бот не разбирает.`];
  const buttons = [];
  for (const [i, item] of items.entries()) {
    const days = Math.max(1, Math.ceil((new Date(item.expires_at).getTime() - Date.now()) / 86400000));
    lines.push(
      `${i + 1}. ${tg.esc(item.phone)} — ${tg.esc(clamp(item.reason || 'без причины', 90))}`,
      `   добавлен ${agoText(Date.now() - new Date(item.created_at).getTime())}, ещё ${days} дн.`
    );
    buttons.push({ text: `✅ ${i + 1}`, callback_data: `bu:${String(item.phone).replace(/\D/g, '')}` });
  }
  if (total > items.length) lines.push(`…и ещё ${total - items.length}, показаны последние ${items.length}.`);
  lines.push(
    '',
    `✅ — разблокировать номер. Сам бот блокирует только за оформление на чужие документы и на ${blocklist.AUTO_DAYS} дней; номера с открытыми объявлениями не трогает.`
  );
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(buttons.slice(i, i + 5));
  return { text: lines.join('\n'), extra: { reply_markup: { inline_keyboard: rows } } };
}

// «📥 Из групп» и /last — всё опубликованное, по десять на страницу, сначала
// новое. Посты из групп бот публикует молча, без карточки на каждое (см.
// isQuiet), и снять лишнее можно только отсюда. from — вкладка: groups (из
// групп), mine (присланное вручную) или all.
async function publishedView(from = 'groups', page = 0) {
  const tab = menu.PUBLISHED_TABS[from] ? from : 'groups';
  const total = await imports.countPublished(tab);
  const pages = Math.max(1, Math.ceil(total / menu.PUBLISHED_PAGE));
  const current = Math.min(Math.max(0, Number(page) || 0), pages - 1);
  const rows = await imports.listPublished({
    from: tab,
    limit: menu.PUBLISHED_PAGE,
    offset: current * menu.PUBLISHED_PAGE,
  });
  return menu.publishedView({
    rows: rows.map((row) => ({
      ...row,
      type: row.vacancy_id ? 'vacancy' : row.order_id ? 'order' : row.ad_id || row.board_post_id ? 'board' : null,
      url: row.live ? adSiteUrl(row) : '',
      // Для «🔒»; у записок старой доски закрывать нечего — только снять.
      closeId: row.vacancy_id ? `vacancy:${row.vacancy_id}` : row.order_id ? `order:${row.order_id}` : row.ad_id ? `ad:${row.ad_id}` : '',
    })),
    from: tab,
    page: current,
    pages,
    total,
    blockDays: blocklist.DEFAULT_DAYS,
  });
}

// Чем кончилось удаление поста в Threads (away.threads из social.unpublish).
function threadsLine(t) {
  if (t.removed) return '🧵 Пост в Threads удалён.';
  const open = t.link ? `<a href="${t.link}">откройте пост</a>` : 'найдите пост в профиле';
  // Отказ по правам — не сбой: у токена нет threads_delete. Говорим, что
  // сделать с постом сейчас и как сделать, чтобы дальше бот удалял сам.
  if (t.permission) {
    return `🧵 Threads: ${open} и удалите. Сам удалить не могу — у ключа Threads нет разрешения threads_delete (как его добавить — в README, «Ключи для удаления»).`;
  }
  return `⚠️ Threads не отдал пост (${tg.esc(t.reason)}) — ${open} и удалите вручную.`;
}

// Пост в Threads и ролик обычного объявления. В ролике обычно три объявления (см. video.js): удалить его —
// снять и соседей, которых никто не просил убирать. Поэтому сами удаляем только ролик без соседей; не
// узнали, есть ли они, — не удаляем.
async function listingPostLines(row) {
  const others = row.instagram_media_id
    ? await imports.othersInReel(row.instagram_media_id, row.id).catch(() => null)
    : 0;
  const away = await social.unpublish({
    threadsPostId: row.threads_post_id,
    instagramMediaId: row.instagram_media_id,
    keepReel: others !== 0,
  });
  const lines = away.threads ? [threadsLine(away.threads)] : [];
  if (!away.instagram) return lines;
  if (away.instagram.removed) return [...lines, '📸 Ролик в Instagram удалён.'];
  lines.push(
    away.instagram.link
      ? `📸 Instagram: <a href="${away.instagram.link}">откройте пост</a> и удалите.`
      : '📸 Instagram: пост остался, удалите его в приложении.'
  );
  if (others) {
    lines.push(
      `   В этом ролике ещё ${others} ${plural(others, ['объявление', 'объявления', 'объявлений'])} — удаляйте, только если и они уже не нужны.`
    );
  }
  return lines;
}

// Куда объявление ушло, оттуда его и снимаем. Автор пишет «нашли людей» — и
// снятая с сайта карточка ничего не меняет, пока пост в канале и в Threads
// по-прежнему приводит к нему звонящих.
//
// Пост в канале удаляет сам бот: он его и публиковал, а Telegram разрешает боту
// убирать свои сообщения там, где он админ. Threads и Instagram — social/removal.js: у обычного
// объявления один пост и один ролик, у рекламы — ещё все поднятия (adRemoval.js).
//
// { lines, left }: left — сколько постов рекламы осталось, под отчётом тогда кнопка.
async function unpublishReport(row) {
  const lines = ['Снято с сайта.'];
  let left = 0;

  if (row.channel_message_id && CHANNEL_ID) {
    try {
      await tg.call('deleteMessage', { chat_id: CHANNEL_ID, message_id: row.channel_message_id });
      lines.push('📢 Пост в Telegram-канале удалён.');
    } catch (err) {
      if (/message to delete not found/i.test(err.message)) {
        // Пост уже убрали руками — снимать нечего, и это не ошибка.
        lines.push('📢 Пост в Telegram-канале уже удалён.');
      } else {
        // Телеграм не даёт боту удалять свои сообщения старше 48 часов — а
        // объявления снимают и через неделю. Править свой пост он может:
        // вместо номера остаётся «⛔ Объявление снято» (аудит 10.12, п.9).
        // Не вышло и это — тогда только руками, по ссылке.
        const marked = await markPostClosed(row.channel_message_id, row.parsed, { removed: true }).catch(() => false);
        const link = channelPostLink(row.channel_message_id);
        lines.push(
          marked
            ? '📢 Пост в Telegram-канале старше 48 ч — удалить нельзя, заменил текст на «⛔ Объявление снято».'
            : `⚠️ Пост в канале не удалить (${tg.esc(failText(err))}) — уберите вручную${
                link ? `: <a href="${link}">открыть пост</a>` : ''
              }.`
        );
      }
    }
  }

  if (row.is_ad) {
    // Сначала отмена: поднятие, которое ещё не вышло, не должно выйти посреди удаления.
    const cancelled = await adRaises.cancel(row.id).catch(() => 0);
    if (cancelled) lines.push(`🔁 Поднятия отменены: ${cancelled}.`);
    const posts = await adRemoval.run(row);
    lines.push(...posts.lines);
    left = posts.left;
  } else {
    lines.push(...(await listingPostLines(row)));
  }

  // Выпуски «Утро», «Вечер» и другие: 20 и 21 декабря 2026 номер стоял и в них. Сами не удаляем —
  // в посте ещё четыре чужих объявления, — а говорим, где он остался.
  const listing = row.vacancy_id ? ['vacancy', row.vacancy_id] : ['order', row.order_id];
  for (const post of await rubricPosts.withPhoneOf(...listing).catch(() => [])) {
    const link = await social.threadsPermalink(post.id).catch(() => '');
    lines.push(
      `🧵 Номер есть ещё в выпуске «${tg.esc(post.title)}»${link ? `: <a href="${link}">откройте пост</a>` : ' в Threads'}. ` +
        `Там и другие объявления (${post.others}) — удаляйте, только если просят убрать номер.`
    );
  }

  // Реклама в группах Telegram: ждущие посты отменяем, вышедшие удаляем.
  if (row.is_ad) {
    const groups = await adGroups
      .unpublish(row.id)
      .catch((err) => ({ cancelled: 0, deleted: 0, failed: [{ title: 'группы', reason: err.message }] }));
    if (groups.deleted) lines.push(`👥 Из групп Telegram удалено: ${groups.deleted}.`);
    if (groups.cancelled) lines.push(`👥 В группы больше не уйдёт: отменил ${groups.cancelled}.`);
    for (const f of groups.failed) {
      const name = f.link ? `<a href="${f.link}">${tg.esc(f.title)}</a>` : tg.esc(f.title);
      lines.push(`⚠️ ${name}: не удалить (${tg.esc(f.reason)}) — уберите вручную.`);
    }
  }

  // Ни одного поста в базе: объявление вышло до того, как бот начал их
  // запоминать, либо на площадки не уезжало вовсе.
  if (lines.length === 1) lines.push('Постов на площадках за этим объявлением не записано.');
  return { lines, left };
}

// Поднять отложенное после перезапуска. Зовётся один раз при старте бота
// (см. telegram/index.js): таймеры и текст объявлений умерли вместе с прошлым
// процессом, а обещание «вернусь сам» осталось — и строки в базе вместе с ним.
//
// Объявления не разбираем прямо сейчас, а ставим на тот же срок, который
// назвала модель: лимит, из-за которого объявление и отложили, перезапуском не
// отпускает. Срок уже прошёл — park поставит минимальную паузу и вернётся к
// нему почти сразу.
async function restoreDeferred() {
  let rows;
  try {
    rows = await deferred.restorable();
  } catch (err) {
    console.error('[отложенное] не прочитать из базы:', err.message);
    return 0;
  }
  if (!rows.length) return 0;

  const byChat = new Map();
  for (const row of rows) {
    const message = { message_id: row.messageId };
    const ad = row.ad ? { message, text: row.text } : null;
    const job = parseJob(row.chatId, message, row.text, row.ad);
    park(row.chatId, job, row.retryAt, row.attempt, row.ad, ad, row.id);
    byChat.set(row.chatId, (byChat.get(row.chatId) || 0) + 1);
  }

  console.log(`[отложенное] после перезапуска вернул ${rows.length} объявление(й)`);
  // Говорим в тот же чат, где обещали вернуться: иначе выходит, что бот молчал
  // всё время простоя, а потом объявление появилось само и непонятно откуда.
  for (const [chatId, count] of byChat) {
    await tg
      .sendMessage(
        chatId,
        `♻️ Сервер перезапускался. Отложенных объявлений не потерял: ${count} — вернусь к ним, как обещал.`
      )
      .catch(() => {});
  }
  return rows.length;
}


// Отчёт по рекламе. Сделан так, чтобы его можно было переслать рекламодателю
// как есть: название, когда вышла, сколько набрала и выполнена ли гарантия.
function adReportText(campaign, totals, posts, { final, unavailable = false }) {
  const link = (posts.find((post) => post.permalink) || {}).permalink;
  const hours = Math.max(1, Math.round(social.adTracker.ageOf(campaign) / 3600000));
  const goal = Number(campaign.goal) || social.adTracker.GOAL;
  const lines = [
    final ? '📊 Отчёт по рекламе в Threads' : `📊 Реклама в Threads — ${hours} ч с публикации`,
    `«${tg.esc(clamp(campaign.title || 'реклама', 80))}»`,
    `Вышла: ${whenText(campaign.created_at)}`,
  ];
  // Threads не отдал свежие числа: нули тут были бы неправдой (аудит, п.7).
  if (unavailable) {
    lines.push('👁 Статистика Threads сейчас недоступна — просмотры не получить.');
    lines.push('Откройте пост в приложении Threads: там просмотры видны.');
    if (link) lines.push(`<a href="${link}">Пост в Threads</a>`);
    return lines.join('\n');
  }
  lines.push(
    `👁 ${num(totals.views)} ${viewsWord(totals.views)} · ❤️ ${num(totals.likes)} · 💬 ${num(totals.replies)} · 🔁 ${num(
      totals.reposts + totals.quotes
    )}`
  );
  if (totals.boosts) lines.push(`Постов: ${totals.posts} (повторов: ${totals.boosts})`);
  if (totals.views >= goal) {
    lines.push(final ? `✅ Гарантия ${num(goal)}+ просмотров за сутки выполнена` : `✅ ${num(goal)} уже набрано`);
  } else {
    lines.push(
      final
        ? `⚠️ До гарантии ${num(goal)} не хватило ${num(goal - totals.views)}`
        : `До ${num(goal)} осталось ${num(goal - totals.views)}`
    );
  }
  if (link) lines.push(`<a href="${link}">Пост в Threads</a>`);
  return lines.join('\n');
}

function boostKeyboard(campaignId) {
  return {
    reply_markup: {
      inline_keyboard: [[{ text: '🔁 Поднять в Threads', callback_data: `ab:${campaignId}` }]],
    },
  };
}

// Итог через сутки. Если не дотянули — кнопка повтора: повтор после суток уже
// не «добирает» гарантию, но рекламодателю можно отдать обещанное.
async function onAdReport(campaign, totals, posts, { boostable, unavailable = false }) {
  const goal = Number(campaign.goal) || social.adTracker.GOAL;
  const short = !unavailable && totals.views < goal;
  // Рекламодателю из директа отчёт уходит сам — но только выполненный: как
  // быть с недобором, решает админ, а не бот (см. onReport в src/dm). Без
  // свежей статистики рекламодателю не пишем ничего — ни нулей, ни догадок.
  const client = unavailable
    ? null
    : await dm.onReport(campaign.id, totals, goal).catch((err) => {
        console.error('[директ] отчёт рекламодателю не ушёл:', err.message);
        return null;
      });
  const lines = [adReportText(campaign, totals, posts, { final: true, unavailable })];
  if (unavailable) {
    lines.push('', '✉️ Рекламодателю отчёт не отправлял: без чисел Threads его не составить.');
  }
  if (client === 'sent') lines.push('', '✉️ Отчёт отправлен рекламодателю в директ Threads.');
  if (client === 'short') {
    lines.push('', '✉️ Рекламодателю из директа отчёт не отправлял — недобор. Поднимите рекламу или ответьте ему сами.');
  }
  await tg.sendMessage(campaign.chat_id, lines.join('\n'), short && boostable ? boostKeyboard(campaign.id) : undefined);
}

// Реклама отстаёт — предлагаем поднять, пока сутки не прошли.
async function onAdWarn(campaign, totals, posts, { boostable }) {
  const goal = Number(campaign.goal) || social.adTracker.GOAL;
  const hours = Math.round(social.adTracker.ageOf(campaign) / 3600000);
  const lines = [
    `⏳ Реклама «${tg.esc(clamp(campaign.title || 'реклама', 60))}» за ${hours} ч набрала ${num(totals.views)} ${viewsWord(
      totals.views
    )} — к суткам до ${num(goal)} может не дотянуть.`,
  ];
  if (boostable) lines.push('Поднять её повтором? Просмотры нового поста сложатся с этими.');
  await tg.sendMessage(campaign.chat_id, lines.join('\n'), boostable ? boostKeyboard(campaign.id) : undefined);
}

async function onAdStatsDenied() {
  await notifyAdmins(
    [
      '📊 Threads не отдаёт статистику постов: у токена нет разрешения threads_manage_insights.',
      'Отчёты по просмотрам рекламы заработают, когда это разрешение будет включено в приложении Meta',
      'и в Render будет вписан новый токен.',
    ].join('\n')
  );
}

// Заявка из ответов под постом (см. social/leads.js).
async function onLead(reply) {
  const lines = [
    '💬 Похоже на заявку на рекламу — ответ в Threads',
    `${reply.username ? `@${tg.esc(reply.username)}: ` : ''}«${tg.esc(clamp(reply.text, 400))}»`,
  ];
  if (reply.permalink) lines.push(`<a href="${reply.permalink}">Открыть и ответить</a>`);
  await notifyAdmins(lines.join('\n'));
}

async function onLeadsDenied() {
  await notifyAdmins(
    '💬 Ответы под постами Threads не читаются: у токена нет разрешения threads_read_replies — заявки из комментариев бот не видит.'
  );
}

// ИИ-продавец в директе Threads (см. src/dm). Сам разговор ведёт он, а сюда
// приходит то, что должен знать или решить админ: копия принятого чека, чек на
// проверку, просьба позвать человека.

const adminChat = () => [...ADMIN_IDS][0];
// У Instagram peer — внутренний номер переписки, имя — в peer_name.
const peerName = (chat) =>
  chat.channel === 'instagram'
    ? `@${tg.esc(chat.peer_name || 'без имени')}`
    : `@${tg.esc(chat.peer)}${chat.peer_name ? ` (${tg.esc(chat.peer_name)})` : ''}`;

const DM_STAGES = {
  new: 'только начал',
  offered: 'назвал цену',
  awaiting_payment: 'ждёт чек',
  awaiting_text: 'оплатил, ждёт текст',
  checking: 'чек на проверке',
  publishing: 'публикуется',
  published: 'реклама вышла',
  declined: 'отказался',
};

const RECEIPT_REASONS = {
  not_receipt: 'на картинке не чек',
  not_success: 'перевод не прошёл',
  amount: 'сумма меньше цены',
  recipient: 'получатель не наш',
  old: 'чек не свежий',
  duplicate: 'этот чек уже присылали',
};

// Что модель прочитала на чеке — одной строкой.
function checkLine(check) {
  if (!check) return 'Модель чек не прочитала — посмотрите сами.';
  const parts = [
    check.amount !== null ? `${num(check.amount)} ${check.currency && check.currency !== 'KGS' ? check.currency : 'сом'}` : 'сумма не видна',
    [check.recipient, check.account].filter(Boolean).join(' ') || 'получатель не виден',
    check.datetime || 'дата не видна',
    check.bank,
  ].filter(Boolean);
  return `Чек: ${tg.esc(parts.join(' · '))}`;
}

// Реклама, оплаченная в директе. Идёт тем же путём, что и «/ad»: сайт, канал,
// Threads, Instagram, отчёт по просмотрам. Сначала бот присылает объявление
// админу: с этого сообщения снимается копия в канал, у картинки появляется
// file_id для повтора рекламы, а у админа — карточка с кнопкой «Удалить».
async function publishFromDm({ chat, text, image }) {
  const chatId = adminChat();
  if (!chatId) throw new Error('не задан TELEGRAM_ADMIN_IDS');
  const abroad = abroadWork(text);
  if (abroad) return { refused: `работа за границей («${abroad}»)` };
  // Директ ведёт бот без админа — сетевой найм тут не пропускаем даже за деньги.
  const banned = spam.check(text);
  if (banned) return { refused: spam.describe(banned) };
  if (!image && text.length <= 15) throw new Error('в рекламе ни картинки, ни текста');

  const header = `📣 Реклама из директа Threads — ${peerName(chat)}`;
  const message = image
    ? await tg.sendPhoto(chatId, image, `${header}\n\n${tg.esc(clamp(text, 850))}`)
    : await tg.sendMessage(chatId, `${header}\n\n${tg.esc(text)}`);
  const result = await publishRawAd(chatId, message, text, image ? mediaOf(message) : null, true, {
    classify: true,
    dmChatId: chat.id,
  });
  return { threads: social.threadsConfigured(), siteLink: result.siteLink };
}

function dmKeyboard(rows) {
  return { reply_markup: { inline_keyboard: rows } };
}

async function onDmEvent(event) {
  const chatId = adminChat();
  if (!chatId) return;
  const { chat } = event;
  const who = chat ? peerName(chat) : '';

  switch (event.type) {
    case 'paid': {
      const lines = [
        `💰 Оплата рекламы в директе Threads — ${who}`,
        checkLine(event.check),
        ...(event.warnings || []).map((w) => `⚠️ ${tg.esc(w)}`),
        '',
        'Чек проверил ИИ по скриншоту — сверьте с МБанком. Если денег нет, снимите рекламу кнопкой «Удалить» под её карточкой.',
      ];
      await tg.sendPhoto(chatId, event.image, lines.join('\n').slice(0, 1024));
      return;
    }
    case 'review': {
      const lines = [
        `🧾 Чек из директа Threads — ${who} — нужна ваша проверка`,
        `Почему не принял сам: ${tg.esc(RECEIPT_REASONS[event.reason] || 'модель не смогла прочитать картинку')}`,
        checkLine(event.check),
        '',
        'Человеку сказал, что оплата на проверке.',
      ];
      await tg.sendPhoto(
        chatId,
        event.image,
        lines.join('\n').slice(0, 1024),
        dmKeyboard([
          [
            { text: '✅ Оплата есть — публиковать', callback_data: `dmok:${chat.id}` },
            { text: '❌ Оплаты нет', callback_data: `dmno:${chat.id}` },
          ],
        ])
      );
      return;
    }
    case 'handoff':
      await tg.sendMessage(
        chatId,
        [
          `🙋 Директ Threads — ${who} просит человека:`,
          `«${tg.esc(clamp(event.text || '', 600))}»`,
          '',
          'Бот в этом разговоре молчит 12 ч — ответьте в Threads сами.',
        ].join('\n'),
        dmKeyboard([[{ text: '🤖 Вернуть разговор боту', callback_data: `dmr:${chat.id}` }]])
      );
      return;
    case 'noMbank':
      await tg.sendMessage(
        chatId,
        `💳 ${who} в директе Threads согласился на рекламу, а номер МБанка не задан (MBANK_NUMBER в Render). Пришлите ему реквизиты сами.`
      );
      return;
    case 'forbidden':
      await tg.sendMessage(
        chatId,
        [`🚫 Директ Threads — ${who}: отказал, реклама похожа на запрещённую.`, `«${tg.esc(clamp(event.text || '', 600))}»`].join('\n')
      );
      return;
    case 'refused':
      await tg.sendMessage(
        chatId,
        `🚫 Оплаченную рекламу ${who} из директа не выложил: ${tg.esc(event.reason)}. Деньги получены — договоритесь с ним сами.`
      );
      return;
    case 'publishFailed':
      await tg.sendMessage(
        chatId,
        `⚠️ Оплаченная реклама ${who} из директа не вышла: ${tg.esc(event.error)}. Выложите её сами через /ad — человеку сказал, что администратор в курсе.`
      );
      return;
    case 'bridgeDown':
      await tg.sendMessage(
        chatId,
        '🔌 Автоответчик директа Threads молчит больше 30 минут. Проверьте, что компьютер включён, Chrome открыт, а в Threads вы вошли.'
      );
      return;
    case 'bridgeUp':
      await tg.sendMessage(chatId, '🔌 Автоответчик директа Threads снова на связи.');
      return;
    default: {
      // Всё, что с «ig», — автоответчик Instagram.
      const view = instagramDmView.message(event);
      if (view) await tg.sendMessage(chatId, view.text, view.extra);
    }
  }
}

// «💬 Автоответчик» (/dm): кому ответил в Instagram и что. tab: a — все, w — ждут владельца.
async function igListView(tab = 'a', page = 0) {
  const at = { tab: tab === 'w' ? 'w' : 'a', page: Math.max(0, Number(page) || 0) };
  const [status, found] = await Promise.all([dm.instagram.status(), dm.instagram.chats({ page: at.page, waiting: at.tab === 'w' })]);
  const view = instagramDmView.listView({ status, ...found, ...at });
  // Продавец в Threads выключен: ему нужен Chrome на включённом компьютере. Кнопка — только если им пользуются.
  if (process.env.DM_BRIDGE_KEY) {
    view.extra.reply_markup.inline_keyboard.unshift([{ text: '🧵 Директ Threads', callback_data: 'm:dmthreads' }]);
  }
  return view;
}

// back — вкладка и страница списка, из которого открыли переписку («a0»).
async function igChatView(id, back, part) {
  const from = /^[aw]\d+$/.test(back || '') ? back : 'a0';
  const chat = await dm.instagram.chat(Number(id));
  if (!chat || !chat.history.length) return igListView(from[0], from.slice(1));
  return instagramDmView.chatView({ chat, back: from, part: Number(part) || 0 });
}

// Директ Threads: жив ли мост и о чём разговоры. Под списком — кнопки: забрать разговор себе или вернуть боту.
async function dmStatusText() {
  const { lastSync, chats: recent } = await dm.status();
  const chats = recent.filter((chat) => chat.channel !== 'instagram');
  const lines = [
    '🧵 Автоответчик директа Threads',
    lastSync ? `Расширение в Chrome: на связи ${agoText(Date.now() - lastSync)}` : 'Расширение в Chrome: с запуска сервера на связь не выходило',
    process.env.MBANK_NUMBER ? '💳 Номер МБанка задан' : '⚠️ Не задан MBANK_NUMBER — реквизиты бот не пришлёт',
  ];

  const buttons = [];
  if (!chats.length) lines.push('', 'Разговоров пока не было.');
  else lines.push('', 'Разговоры:');
  for (const [i, chat] of chats.entries()) {
    const pausedNow = chat.paused_until && new Date(chat.paused_until).getTime() > Date.now();
    const last = [...(chat.history || [])].reverse().find((h) => h.from === 'them');
    lines.push(
      `${i + 1}. ${peerName(chat)} — ${DM_STAGES[chat.stage] || chat.stage}, ${agoText(Date.now() - new Date(chat.updated_at).getTime())}${
        pausedNow ? ' · ⏸ бот молчит' : ''
      }`
    );
    if (last && last.text) lines.push(`   «${tg.esc(clamp(last.text, 80))}»`);
    buttons.push(
      pausedNow
        ? { text: `▶️ ${i + 1}`, callback_data: `dmr:${chat.id}` }
        : { text: `⏸ ${i + 1}`, callback_data: `dmp:${chat.id}` }
    );
  }
  if (buttons.length) lines.push('', '⏸ — отвечу сам (бот молчит сутки), ▶️ — вернуть разговор боту.');
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(buttons.slice(i, i + 5));
  return { text: lines.join('\n'), extra: rows.length ? dmKeyboard(rows) : undefined };
}

// Запускается вместе с ботом (см. telegram/index.js): слежка за рекламой и за
// ответами в Threads отчитываются в Telegram, поэтому без бота им некуда.
function startWatchers() {
  // Список команд у синей кнопки «Меню» рядом с полем ввода.
  // Подписчикам — команды подписки, админам в их личке — админские (см. commands.js).
  commands.setCommands(tg, [...ADMIN_IDS]).catch((err) => console.error('Команды бота:', err.message));
  commands.describeBot(tg).catch((err) => console.error('Описание бота:', err.message));
  announceMenu().catch((err) => console.error('Меню бота:', err.message));
  // Таймеры, которые пишут людям или в группы, — только в главном процессе:
  // при деплое старый и новый живут вместе, и сводка с подборкой приходили
  // дважды (см. leader.js, аудит 10.12, п.10).
  leader.whenLeader('реклама', () =>
    social.adTracker.start({ onReport: onAdReport, onWarn: onAdWarn, onDenied: onAdStatsDenied })
  );
  // Закрытое по сроку — пост в группе на «⛔ Набор закрыт» (аудит 10.12, п.9).
  // Требуем здесь, а не в шапке: staleListings тянет базу, а bot.js грузят и тесты без неё.
  require('../staleListings').setOnClosed(markClosedPosts);
  social.setOpenCheck(require('../moderation').isOpen);
  leader.whenLeader('ключи удаления', () => social.removalKeys.start(feedStats, notifyAdmins));
  leader.whenLeader('заявки', () => social.leads.start({ onLead, onDenied: onLeadsDenied }));
  dm.start({ publish: publishFromDm, admin: onDmEvent });
  leader.whenLeader('директ Instagram', () => dm.instagram.start({ admin: onDmEvent }));
  // Следом за сводкой — «Кому написать», если включено (OUTREACH=on, см. menu.js): админ открывает её и так,
  // а помнить про /outreach не нужно. Пять авторов за раз и десять в день (outreach.js) —
  // значит, в первых двух сводках дня.
  const reportChat = () => process.env.SOURCE_REPORT_CHAT_ID || adminChat();
  leader.whenLeader('сводка', () =>
    summary.start((text, extra) => tg.sendMessage(reportChat(), text, extra), {
      extra: pendingLines,
      waiting: serviceReview.waiting,
      after: async () => {
        if (menu.OUTREACH_ON) await outreach.send(reportChat(), subscriptionDeps, { quiet: true });
      },
    })
  );
  // Рассылка новых вакансий подписчикам — раз в час днём.
  leader.whenLeader('подписка', () => subscriptions.start(subscriptionDeps));
  // Новая задача на бирже — карточка админам с кнопкой «Раздать».
  taskEvents.onCreated((task) => taskShare.announce(task, taskShareDeps));
  // Новая вакансия с сайта — в группу, Threads и Instagram (см. siteShare.js).
  vacancyEvents.onCreated((vacancy) => siteShare.share(vacancy, siteShareDeps));
  // Новая услуга — карточка с фото и «Опубликовать» (см. serviceReview.js).
  serviceEvents.onSubmitted((ad) => serviceReview.announce(ad, serviceReviewDeps));
  serviceEvents.onReviewed((review) => masterReviews.announce(review, serviceReviewDeps));
  leader.whenLeader('продукты', () =>
    products.start({
      report: (view) => tg.sendMessage(process.env.SOURCE_REPORT_CHAT_ID || adminChat(), view.text, view.extra),
    })
  );
  leader.whenLeader('поднятия', () => adRaises.start(raiseDeps));
  // Числа за сутки для строк «подпишись» и «все N за сутки» (см.
  // social/follow.js и social/more.js).
  const countDaily = () =>
    rubricsRepo
      .freshCounts({ hours: 24 })
      .then((counts) => {
        follow.setDaily(counts.vacancy + counts.order);
        more.setCounts(counts);
      })
      .catch((err) => console.error('[подписка] число за сутки:', err.message));
  countDaily();
  setInterval(countDaily, 60 * 60 * 1000).unref();
  leader.whenLeader('рубрики', () =>
    rubrics.start({
      siteUrl: listUrl,
      pretty: prettyLink,
      channel: CHANNEL_ID ? (html, extra) => tg.sendMessage(CHANNEL_ID, html, extra) : null,
      waChat,
      report: (text) => tg.sendMessage(reportChat(), text),
    })
  );
  // Подборки в WhatsApp-канал — со второго номера, если задан WA_CHANNEL.
  // Одна сессия WhatsApp из двух процессов выбивает сама себя — тоже в главном.
  leader.whenLeader('WhatsApp', () =>
    whatsapp.start({
      siteUrl: listUrl,
      pretty: prettyLink,
      botUrl: SITE_URL ? `${SITE_URL}/s/menu/whatsapp` : '',
      telegramUrl: storyDeps.telegramUrl,
      allowed: ownUsernames,
    })
  );
  if (SITE_URL) leader.whenLeader('объявление', () => announcement.start(serviceShareDeps));
  // Истории в Instagram и WhatsApp-группе (см. stories.js).
  leader.whenLeader('истории', () => stories.start(storyDeps));
  // Раз в день — пост в группу: как получать вакансии в боте и где WhatsApp-канал.
  // Кнопка канала — через шабашка.com/w/telegram: переход виден в сводке.
  leader.whenLeader('пост дня', () =>
    groupPromo.start({
      botName,
      chatId: CHANNEL_ID,
      siteUrl: SITE_URL,
      waChannel: channelLink(process.env.WA_CHANNEL, SITE_URL, 'telegram'),
      waChat,
      send: (chatId, html, extra) => tg.sendMessage(chatId, html, extra),
    })
  );
}

// Повтор рекламы кнопкой. Выходит тем же постом, что и первый: с файлом
// рекламодателя (его заново берём из Telegram по file_id), с карточкой или
// просто текстом. Только в Threads — гарантию даём по нему.
async function boostAd(chatId, campaignId) {
  const campaign = await social.adTracker.get(Number(campaignId));
  if (!campaign) {
    await tg.sendMessage(chatId, '🔁 Этой рекламы уже нет в базе.');
    return;
  }
  if (!(await social.adTracker.canBoost(campaign))) {
    await tg.sendMessage(
      chatId,
      `🔁 «${tg.esc(clamp(campaign.title, 60))}» уже поднимали ${social.adTracker.MAX_BOOSTS} раза — больше не буду, это уже засоряет ленту.`
    );
    return;
  }

  let media = null;
  let card = null;
  const note = [];
  if ((campaign.media_kind === 'image' || campaign.media_kind === 'video') && campaign.media_file_id) {
    try {
      media = { kind: campaign.media_kind, buffer: await tg.downloadFile(campaign.media_file_id) };
    } catch (err) {
      note.push(`Файл рекламы не скачать (${tg.esc(failText(err))}) — подниму текстом.`);
    }
  } else if (campaign.media_kind === 'card' && campaign.card) {
    card = typeof campaign.card === 'string' ? JSON.parse(campaign.card) : campaign.card;
  }

  const waiting = social.postToThreads(
    { text: campaign.threads_text, media, card },
    campaign.title,
    { chatId, campaignId: campaign.id, importId: campaign.import_id, ad: true },
    { priority: true }
  );
  if (waiting === null) {
    await tg.sendMessage(chatId, '🧵 Threads не настроен — поднимать некуда.');
    return;
  }
  boostedAt.set(String(campaign.id), Date.now());
  await tg.sendMessage(
    chatId,
    [
      `🔁 Поднимаю «${tg.esc(clamp(campaign.title, 60))}» в Threads новым постом${
        waiting > 1 ? ` — ${waiting}-й в очереди` : ''
      }.`,
      'Просмотры сложатся с первым постом в отчёте.',
      ...note,
    ].join('\n')
  );
}

// Раздел меню — в том же сообщении, если его можно поправить, иначе новым.
// Поправить нельзя, если текст длиннее одного сообщения или сообщение старое.
async function show(chatId, view, messageId = null) {
  if (messageId && view.text.length <= 4096) {
    try {
      await tg.editMessageText(chatId, messageId, view.text, view.extra);
      return;
    } catch (err) {
      // Нажали «Обновить», а числа те же — Telegram отвечает ошибкой, и это не беда.
      if (/not modified/i.test(err.message)) return;
    }
  }
  await tg.sendMessage(chatId, view.text, view.extra);
}

async function sectionView(section) {
  switch (section) {
    case 'home':
      return menu.homeView();
    case 'more':
      return menu.moreView();
    case 'ads':
      return adsListView(0);
    case 'stats':
      return statsView();
    case 'statsfull':
      return menu.fullStatsView(await statsFullText());
    case 'last':
      return publishedView();
    case 'spam':
      return menu.withBack(spamText());
    case 'groups':
      return menu.groupsView(await adGroups.overview());
    case 'products':
      return products.listView();
    case 'raise':
      return raiseSettingsView();
    case 'threads':
      return menu.withBack({ text: await threadsStatsText() });
    case 'limits':
      return menu.withBack({ text: await limitsText() });
    case 'dm':
      return igListView();
    case 'dmthreads':
      return menu.withBack(await dmStatusText());
    case 'top':
      return menu.withBack({ text: topPrompt(), extra: digestMenu() });
    case 'adhow':
      return menu.adHowView({
        warnHours: Math.round(social.adTracker.WARN_AFTER_MS / 3600000),
        goal: social.adTracker.GOAL,
      });
    default:
      return null;
  }
}

// messageId — нажали кнопку в меню: раздел встанет на его место.
async function openSection(chatId, section, messageId = null) {
  if (section === 'now') return onFlushCommand(chatId);
  if (section === 'help') return sendHelp(chatId);
  if (section === 'find') return findListing.prompt(chatId, findDeps);
  if (section === 'site') {
    const shown = await siteShare.show(chatId, siteShareDeps);
    return shown ? null : tg.sendMessage(chatId, '💼 Все вакансии с сайта за две недели уже вышли в соцсетях или закрыты.');
  }
  const view = await sectionView(section);
  if (view) await show(chatId, view, messageId);
  return null;
}

// Кнопки внизу экрана показываем один раз: Telegram помнит их сам, а
// напоминание при каждом /menu было бы шумом. Поменяли набор кнопок — поднимите
// KEYBOARD_VERSION, иначе у админа останутся старые.
const KEYBOARD_VERSION = 3;
async function offerKeyboard(chatId) {
  const key = `menu:keyboard:${KEYBOARD_VERSION}:${chatId}`;
  if (await feedStats.getSetting(key).catch(() => '1')) return;
  await tg.sendMessage(
    chatId,
    [
      '⌨️ Внизу экрана — кнопки: 🔎 Найти, 📊 Сводка, 💬 Ответы, 📣 Реклама, 📥 Из групп и ☰ Меню.',
      '«💬 Ответы» — кто что спросил в директе Instagram и что я ответил.',
      '«🔎 Найти» — нажмите и напишите телефон, номер объявления или слова. Телефон',
      'и номер можно прислать и просто так, без кнопки.',
    ].join('\n'),
    menu.KEYBOARD
  );
  await feedStats.setSetting(key, '1').catch(() => {});
}

// Только что поднятая реклама: пока повтор ждёт очереди Threads, постов у
// кампании столько же, сколько было, и «🔁 Поднять сейчас» вернулась бы на
// месте — adRaises.nowMode видит только то, что уже вышло.
const boostedAt = new Map();
const BOOST_GUARD_MS = 30 * 60 * 1000;
const justBoosted = (campaignId) => Date.now() - (boostedAt.get(String(campaignId)) || 0) < BOOST_GUARD_MS;

// «📣 Реклама» в меню и /ads: сначала новая. Числа у кампаний, по которым
// ещё не было отчёта, освежаем — трекер сам спрашивает Threads только на
// шестом часу и через сутки, и в списке висели бы нули.
async function adsListView(page = 0) {
  const total = await imports.countAds();
  const pages = Math.max(1, Math.ceil(total / menu.PAGE_SIZE));
  const current = Math.min(Math.max(0, Number(page) || 0), pages - 1);
  const rows = await imports.listAds({ limit: menu.PAGE_SIZE, offset: current * menu.PAGE_SIZE });
  for (const row of rows) {
    if (!row.campaign_id || row.reported_at) continue;
    try {
      const { totals } = await social.adTracker.refresh({ id: row.campaign_id });
      row.views = totals.views;
    } catch {
      // свежих нет — покажем записанные
    }
  }
  return menu.adsListView({ rows, page: current, pages, total, goal: social.adTracker.GOAL });
}

// «ℹ️» по рекламе: карточка на сайте, Threads, наш канал и группы Telegram.
async function adInfoView(importId, page = 0, { force = false, noBoost = false } = {}) {
  const ad = await imports.get(Number(importId));
  if (!ad) return menu.withBack({ text: '📣 Этой рекламы уже нет в базе.' });
  const campaign = await social.adTracker.byImport(ad.id).catch(() => null);
  let posts = [];
  let totals = null;
  let denied = false;
  if (campaign) {
    try {
      ({ posts, totals } = await social.adTracker.refresh(campaign, { force }));
    } catch (err) {
      denied = Boolean(err.permission);
      posts = await social.adTracker.postsOf(campaign.id);
      totals = social.adTracker.totalsOf(posts);
    }
  }
  // Что сделает «🔁 Поднять сейчас» (см. adRaises.nowMode). Только что
  // нажатую кнопку не возвращаем: поднятие ещё ждёт очереди площадок.
  const raise = noBoost || (campaign && justBoosted(campaign.id)) ? null : await adRaises.nowMode(ad).catch(() => null);
  const [groups, channel] = await Promise.all([
    adGroups.forImport(ad.id, { views: true }).catch(() => []),
    ad.channel_message_id ? adGroups.channelViews(CHANNEL_ID, ad.channel_message_id).catch(() => null) : null,
  ]);
  const siteLink = adSiteUrl(ad);
  const raises = adRaises.summarize(await adRaises.rows(ad.id).catch(() => []));
  const plan = await adRaises.settings().catch(() => null);
  return menu.adInfoView({
    ad,
    campaign,
    posts,
    totals,
    denied,
    groups,
    channel,
    siteLink,
    siteLabel: prettyLink(siteLink),
    page: Number(page) || 0,
    raise,
    goal: social.adTracker.GOAL,
    reportAfterMs: social.adTracker.REPORT_AFTER_MS,
    raises,
    renewDays: plan ? adRaises.period(plan).days : undefined,
  });
}

// Адрес карточки рекламы на сайте — по тому, чем она стала.
function adSiteUrl(ad) {
  if (ad.vacancy_id) return listingUrl('vacancy', ad.vacancy_id);
  if (ad.order_id) return listingUrl('order', ad.order_id);
  if (ad.ad_id) return listingUrl('board', ad.ad_id);
  // Старая записка на доске: страницы у неё нет, «Объявления» — ближе всего.
  return ad.board_post_id && SITE_URL ? `${SITE_URL}/ads` : '';
}

async function raiseSettingsView() {
  const plan = await adRaises.settings();
  return menu.raiseSettingsView(plan, {
    dayOptions: adRaises.DAY_OPTIONS,
    timePresets: adRaises.TIME_PRESETS,
    active: adRaises.active(plan),
  });
}

async function raisesView(importId, page = 0) {
  const ad = await imports.get(Number(importId));
  if (!ad) return menu.withBack({ text: '📣 Этой рекламы уже нет в базе.' });
  const list = await adRaises.rows(ad.id);
  return menu.raisesView({ ad, list, summary: adRaises.summarize(list), page: Number(page) || 0 });
}

// В боте появилось меню — один раз говорим об этом админу и показываем
// кнопки внизу экрана: иначе о нём узнали бы, только набрав /menu наугад.
async function announceMenu() {
  const chatId = adminChat();
  if (!chatId) return;
  await offerKeyboard(chatId);
}


// /threads — статистика аккаунта. Этими числами реклама и продаётся: в шапке
// профиля обещано «1000+ просмотров за сутки», и здесь видно, насколько
// обещание честное — сколько лента набирает в целом и в среднем на пост.
async function threadsStatsText() {
  if (!social.threadsConfigured()) return '🧵 Threads не настроен.';
  const now = Math.floor(Date.now() / 1000);
  let day;
  let week;
  try {
    [day, week] = await Promise.all([
      social.accountInsights({ since: now - 24 * 3600, until: now }),
      social.accountInsights({ since: now - 7 * 24 * 3600, until: now }),
    ]);
  } catch (err) {
    if (social.isPermissionError(err)) {
      return '🧵 Статистику Threads не отдаёт: у токена нет разрешения threads_manage_insights.';
    }
    return `🧵 Статистику Threads не получить: ${tg.esc(failText(err))}`;
  }

  const [posts, ads] = await Promise.all([
    imports.countThreadsPosts(7).catch(() => 0),
    social.adTracker.summary(7).catch(() => ({ reported: 0, met: 0 })),
  ]);

  const lines = [
    '🧵 Threads',
    `За сутки: 👁 ${num(day.views)} · ❤️ ${num(day.likes)} · 💬 ${num(day.replies)}`,
    `За 7 дней: 👁 ${num(week.views)} · ❤️ ${num(week.likes)} · 💬 ${num(week.replies)} · 🔁 ${num(
      week.reposts + week.quotes
    )}`,
  ];
  if (week.followers !== null) lines.push(`Подписчиков: ${num(week.followers)}`);
  // Просмотры аккаунта — это все посты, а в posts только объявления бота;
  // посты руками из приложения сюда не попадают. Поэтому «примерно».
  if (posts) lines.push(`В среднем на пост за неделю: ≈${num(Math.round(week.views / posts))} (${num(posts)} постов)`);
  if (ads.reported) lines.push(`Реклама за неделю: ${ads.reported}, гарантию набрали ${ads.met}`);
  return lines.join('\n');
}

// Обрыв связи — не поломка: то же самое через секунду проходит, так и говорим.
function errorLine(err) {
  if (!isBroken(err)) return `⚠️ Ошибка: ${tg.esc(err.message)}`;
  const text = failText(err);
  return `⚠️ ${text[0].toUpperCase()}${text.slice(1)}. Нажмите или отправьте ещё раз.`;
}

async function handleUpdate(update) {
  try {
    if (update.message) await onMessage(update.message);
    else if (update.callback_query) await onCallback(update.callback_query);
    // Правка сообщения в группе: спамер пишет «всем привет», а ссылку или
    // рекламу дописывает потом. Больше правки ни для чего не нужны.
    else if (update.edited_message) await guardGroup(update.edited_message, { edited: true });
  } catch (err) {
    console.error('Telegram bot:', err);
    const chat =
      (update.message && update.message.chat) || (update.callback_query && update.callback_query.message.chat);
    // В группе ошибку увидели бы все — там она остаётся только в логах.
    const chatId = chat && !['group', 'supergroup', 'channel'].includes(chat.type) && chat.id;
    if (chatId) {
      await tg
        .sendMessage(chatId, errorLine(err))
        .catch(() => {}); // сообщить не вышло — в логах ошибка уже есть
    }
  }
}

module.exports = {
  closedPostText,
  handleUpdate,
  restoreDeferred,
  startWatchers,
  isConfigured: () => tg.hasToken() && ADMIN_IDS.size > 0,
  // Тот же путь публикации, которым идут скриншоты из личных сообщений —
  // используется автоимпортом из чужого канала (см. sourceWatcher.js), чтобы
  // не заводить вторую копию логики очереди/дедупа/публикации/отчётов.
  ingestFromSource: async (...args) => (await handleParsed(...args)).published,
};
