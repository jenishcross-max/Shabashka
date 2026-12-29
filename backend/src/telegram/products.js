// «🛍 Мои продукты» — то, что админ продаёт сам: пригласительные на свадьбы и
// праздники, приложение Scroll Book и что появится дальше. Не объявления за
// других, а своя реклама, и выходит она своим путём: в Threads и Instagram, по
// кнопке и по расписанию.
//
// У продукта несколько вариантов текста, несколько фото и видео. Каждый выход
// берёт следующий текст и начинает карусель со следующего фото: одинаковый
// пост раз в два дня лента быстро перестаёт показывать, а люди — читать. Видео
// выходят каждое своим постом, по очереди с фото (см. mediaOf в productViews.js).
//
// «👥 В наши группы» (29 декабря 2026) — тот же текст с одним фото выходит ещё в Telegram- и WhatsApp-группу.
// По умолчанию выключено.
//
// Ввод — пошаговый, прямо в чате: «➕ Добавить продукт» → название → тексты,
// фото и видео в любом порядке → «Готово» → расписание. Пока бот ждёт тексты,
// обычные объявления в этот чат не разбираются: всё присланное — продукту.
// Команда или кнопка меню ввод прерывает.
const tg = require('./api');
const store = require('./productStore');
const views = require('./productViews');
const social = require('../social');
const photos = require('../social/photos');
const { clamp } = require('./format');
const { bishkekHour } = require('../keepalive');
const { failText } = require('../connection');

// Сколько ждём продолжения ввода. Забытое ожидание не должно вечером съесть
// чужое объявление, присланное на разбор.
const INPUT_TTL_MS = 30 * 60 * 1000;
// Альбом приходит пачкой сообщений — отвечаем одним, когда пачка кончилась.
const ACK_DELAY_MS = 1500;
const TICK_MS = 10 * 60 * 1000;
// Просмотры поста в Threads спрашиваем не на каждое нажатие.
const VIEWS_TTL_MS = 10 * 60 * 1000;
const VIEWS_POSTS = 3;

// chatId → { kind: 'name' | 'content', id, fresh, until, texts, photos, videos, full, timer }
const inputs = new Map();

function stopInput(chatId) {
  const state = inputs.get(chatId);
  if (state && state.timer) clearTimeout(state.timer);
  inputs.delete(chatId);
}

function startInput(chatId, state) {
  stopInput(chatId);
  inputs.set(chatId, { ...state, until: Date.now() + INPUT_TTL_MS, texts: 0, photos: 0, videos: 0, full: [] });
}

function inputOf(chatId) {
  const state = inputs.get(chatId);
  if (!state) return null;
  if (state.until < Date.now()) {
    stopInput(chatId);
    return null;
  }
  return state;
}

// Самый крупный размер сжатого фото или картинка, присланная файлом.
function photoOf(message) {
  if (Array.isArray(message.photo) && message.photo.length) {
    return { file_id: message.photo[message.photo.length - 1].file_id, kind: 'photo' };
  }
  if (message.document && String(message.document.mime_type || '').startsWith('image/')) {
    return { file_id: message.document.file_id, kind: 'document' };
  }
  return null;
}

// Видео, присланное роликом или файлом. size и duration — чтобы сразу
// отказать в том, что площадки потом всё равно не примут (см. videoProblem).
// Гифки (animation) не берём: Telegram отдаёт их без звука, и как Reels они
// выглядят случайно попавшими.
function videoOf(message) {
  if (message.video) {
    const v = message.video;
    return { file_id: v.file_id, kind: 'video', size: v.file_size || 0, duration: v.duration || 0 };
  }
  if (message.document && String(message.document.mime_type || '').startsWith('video/')) {
    return { file_id: message.document.file_id, kind: 'document', size: message.document.file_size || 0, duration: 0 };
  }
  return null;
}

// Каждый выход начинается со следующего фото.
function rotate(list, turn) {
  if (!list.length) return list;
  const k = turn % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}

async function sendView(chatId, view) {
  await tg.sendMessage(chatId, view.text, view.extra);
}

function scheduleAck(chatId, state) {
  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(async () => {
    state.timer = null;
    const { texts, photos: added, videos, full } = state;
    state.texts = 0;
    state.photos = 0;
    state.videos = 0;
    state.full = [];
    try {
      const product = await store.get(state.id);
      if (!product) {
        stopInput(chatId);
        await tg.sendMessage(chatId, 'Этого продукта уже нет — сохранять некуда.');
        return;
      }
      await sendView(chatId, views.savedView({ product, texts, photos: added, videos, full }));
    } catch (err) {
      console.error('[продукты] ответ на присланное:', err.message);
    }
  }, ACK_DELAY_MS);
  if (state.timer.unref) state.timer.unref();
}

// Сообщение в чат, пока бот ждёт ввод для продукта. true — сообщение съедено
// здесь, false — пусть бот разбирает его как обычно.
// isMenuKey — текст кнопки меню внизу экрана (см. menu.KEYS).
async function onMessage(message, { isMenuKey = () => false } = {}) {
  const chatId = message.chat.id;
  const state = inputOf(chatId);
  if (!state) return false;

  const text = (message.text || message.caption || '').trim();
  if (message.text && /^\/cancel\b/i.test(text)) {
    stopInput(chatId);
    await tg.sendMessage(chatId, 'Ок, отменил.');
    return true;
  }
  // Команда или кнопка меню — админ занялся другим. Глотать её как текст
  // продукта нельзя: «/stats» вышел бы постом в Threads.
  if (message.text && (text.startsWith('/') || isMenuKey(text))) {
    stopInput(chatId);
    return false;
  }

  if (state.kind === 'name') {
    if (!message.text || !text) {
      await tg.sendMessage(chatId, 'Пришлите название текстом — например, «Пригласительные».');
      return true;
    }
    const product = await store.create(clamp(text, 60));
    startInput(chatId, { kind: 'content', id: product.id, fresh: true });
    await sendView(chatId, views.contentPrompt(product, { fresh: true }));
    return true;
  }

  const photo = photoOf(message);
  const clip = videoOf(message);
  if (!photo && !clip && !text) {
    await tg.sendMessage(chatId, 'Сюда — только тексты, фото и видео. Гифки и другие файлы продукту не прикрепить.');
    return true;
  }
  state.until = Date.now() + INPUT_TTL_MS;

  // Неподходящее видео не сохраняем, а с ним и подпись: она была к этому ролику.
  const problem = clip ? views.videoProblem(clip) : '';
  if (problem) {
    await tg.sendMessage(chatId, problem);
    return true;
  }

  if (text) {
    if (text.length > views.TEXT_MAX) {
      await tg.sendMessage(chatId, views.tooLongText(text.length));
    } else if (await store.addText(state.id, text)) {
      state.texts += 1;
    } else if (!state.full.includes('texts')) {
      state.full.push('texts');
    }
  }
  if (photo) {
    if (await store.addPhoto(state.id, photo)) state.photos += 1;
    else if (!state.full.includes('photos')) state.full.push('photos');
  }
  if (clip) {
    if (await store.addVideo(state.id, clip)) state.videos += 1;
    else if (!state.full.includes('videos')) state.full.push('videos');
  }
  if (state.texts || state.photos || state.videos || state.full.length) scheduleAck(chatId, state);
  return true;
}

// Просмотры последних постов в Threads — для карточки продукта и сводки.
const viewsCache = new Map();
async function threadsViews(posts, limit = VIEWS_POSTS) {
  const ids = posts
    .filter((p) => p.platform === 'threads' && p.post_id)
    .slice(0, limit)
    .map((p) => p.post_id);
  const pairs = await Promise.all(
    ids.map(async (id) => {
      const cached = viewsCache.get(id);
      if (cached && Date.now() - cached.at < VIEWS_TTL_MS) return [id, cached.views];
      try {
        const { views: seen } = await social.threadsInsights(id);
        viewsCache.set(id, { at: Date.now(), views: seen });
        return [id, seen];
      } catch {
        // Нет прав на статистику или Meta не ответила — карточка и без чисел.
        return [id, null];
      }
    })
  );
  return Object.fromEntries(pairs.filter(([, v]) => Number.isFinite(v)));
}

async function listView() {
  return views.listView(await store.list());
}

// Блок сводки (см. summary.js): что из продуктов вышло сегодня, куда и сколько
// набрало в Threads, а что не вышло — почему. На продуктах админ зарабатывает,
// и «не выходят» должно быть видно в сводке, без захода в каждую карточку.
//
// lines — подробно; out и problems — для короткой сводки: что вышло и что сломалось.
async function summary(now = Date.now()) {
  const list = await store.list();
  if (!list.length) return { lines: [], out: [], problems: [] };
  const day = new Date(now + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const posts = await store.postsSince(new Date(`${day}T00:00:00+06:00`));
  const seen = await threadsViews(posts, posts.length);
  const mine = list.map((product) => [product, posts.filter((p) => p.product_id === product.id)]);
  return {
    lines: ['🛍 Мои продукты', ...mine.map(([product, own]) => views.summaryLine(product, own, seen, now))],
    out: mine.map(([product, own]) => views.shortLine(product, own, seen)).filter(Boolean),
    problems: mine.flatMap(([product, own]) => views.problemLines(product, own)),
  };
}

async function cardView(id) {
  const product = await store.get(id);
  if (!product) return listView();
  const posts = await store.posts(id);
  return views.cardView({ product, posts, views: await threadsViews(posts) });
}

// mainKind — «photo» для фото, «video» для видео; «document» — то же,
// присланное файлом: в одном альбоме Telegram их не мешает.
async function sendAlbum(chatId, items, mainKind = 'photo') {
  const method = { photo: 'sendPhoto', video: 'sendVideo', document: 'sendDocument' };
  for (const kind of [mainKind, 'document']) {
    const group = items.filter((p) => p.kind === kind);
    if (group.length === 1) {
      await tg.call(method[kind], { chat_id: chatId, [kind]: group[0].file_id });
    } else if (group.length > 1) {
      await tg.call('sendMediaGroup', { chat_id: chatId, media: group.map((p) => ({ type: kind, media: p.file_id })) });
    }
  }
}

// Ссылка на вышедший пост: из id её не собрать, адрес знает только Meta.
async function linkOf(platform, id) {
  try {
    return platform === 'threads' ? await social.threadsPermalink(id) : await social.instagramPermalink(id);
  } catch {
    return '';
  }
}

// Продукты, которые выходят прямо сейчас. Второе нажатие «Опубликовать», пока
// первый пост ждёт очереди Threads, выложило бы продукт дважды подряд: turn к
// тому моменту уже сдвинут, и claim его пропустил бы.
const publishing = new Set();

// Как писать в наши группы — от бота: telegram(html, jpeg) → { id, link }, whatsapp(text, picture) → true или
// null, если группы нет. Без них продукт выходит только в Threads и Instagram.
let groupDeps = null;
const useGroups = (deps) => {
  groupDeps = deps;
};

// Тот же текст — в обе группы, с одним фото: ролик до 20 МБ там никто не ждёт. Возвращает
// [{ platform, result, link }], как у площадок.
async function toGroups(product, text, ready, notes) {
  if (!product.to_groups || !groupDeps) return [];
  const image = ready || (await preparePhotos(rotate(product.photos, product.turn).slice(0, 1), notes)).threads[0] || null;
  const send = async (platform, run) => {
    try {
      const done = await run();
      return done && { platform, result: { posted: true, id: done.id || 'ok' }, link: done.link || '' };
    } catch (err) {
      return { platform, result: { posted: false, reason: failText(err) }, link: '' };
    }
  };
  const sent = [
    await send('telegram', () => groupDeps.telegram(tg.esc(text), image)),
    await send('whatsapp', async () => groupDeps.whatsapp(text, image && (await photos.forChat(image)))),
  ];
  return sent.filter(Boolean);
}

// Выход продукта — по кнопке или по расписанию. report — куда писать (чат
// админа). Возвращает, когда обе площадки ответили: между постами в Threads
// до десяти минут, поэтому кнопка сама этого не ждёт.
async function publish(id, report, opts) {
  if (publishing.has(Number(id))) return report({ text: 'Этот продукт уже выходит — дождитесь отчёта.' });
  publishing.add(Number(id));
  try {
    return await publishOnce(id, report, opts);
  } finally {
    publishing.delete(Number(id));
  }
}

// Фото из Telegram — в JPEG для обеих площадок. Отдельной функцией, чтобы
// скачанные исходники (до десятка файлов по несколько мегабайт) отпускались
// сразу, а не висели в памяти, пока пост ждёт своей очереди в Threads.
async function preparePhotos(list, notes) {
  const buffers = [];
  for (const photo of list) {
    try {
      buffers.push(await tg.downloadFile(photo.file_id));
    } catch (err) {
      notes.push(`одно фото не скачалось из Telegram (${failText(err)})`);
    }
  }
  try {
    return await photos.prepare(buffers);
  } catch (err) {
    notes.push(`фото не обработались (${err.message}) — в Threads пост уйдёт текстом`);
    return { threads: [], instagram: [] };
  }
}

async function publishOnce(id, report, { quiet = false } = {}) {
  const product = await store.get(id);
  if (!product) return report({ text: 'Этого продукта уже нет.' });
  if (!product.texts.length) {
    return report({ text: `У «${tg.esc(product.name)}» нет ни одного текста — публиковать нечего.` });
  }
  // Кнопка в одном процессе и расписание в другом (пока Render переключает
  // версии, живут оба) — выйдет только тот, кто застал turn прежним.
  if (!(await store.claim(product.id, product.turn))) {
    return report({ text: `«${tg.esc(product.name)}» уже выходит — дождитесь отчёта.` });
  }

  const textNo = product.turn % product.texts.length;
  const text = product.texts[textNo];
  const notes = [];

  // Видео скачиваем целиком (до 20 МБ) и фото тогда не готовим: в пост идёт
  // что-то одно. Не скачалось — выход не пропадает, идёт с фото.
  let media = views.mediaOf(product, product.turn);
  let clip = null;
  if (media.kind === 'video') {
    try {
      clip = await tg.downloadFile(product.videos[media.index].file_id);
    } catch (err) {
      notes.push(`видео не скачалось из Telegram (${failText(err)}) — пост ушёл с фото`);
      media = { kind: 'photos' };
    }
  }
  const prepared = clip
    ? { threads: [], instagram: [] }
    : await preparePhotos(rotate(product.photos, product.turn), notes);
  const attached = clip ? `видео №${media.index + 1} из ${media.total}` : `фото: ${prepared.threads.length}`;

  // Встаёт перед обычными объявлениями — впереди только срочные.
  // По расписанию — без этого сообщения: админ ничего не нажимал, хватит итога.
  const ahead = social.threadsQueued({ priority: true });
  if (!quiet) await report({
    text: [
      `🚀 «${tg.esc(product.name)}» — в очередь: текст №${textNo + 1} из ${product.texts.length}, ${attached}.`,
      ahead
        ? `В Threads перед ним ${ahead} — посты выходят раз в ${social.THREADS_INTERVAL_MIN} мин. Отчёт пришлю, когда выйдет.`
        : 'Отчёт пришлю, когда выйдет.',
    ].join('\n'),
  });

  const result = await social.shareProduct({
    text,
    threadsImages: prepared.threads,
    instagramImages: prepared.instagram,
    ...(clip ? { video: clip } : {}),
  });

  const outcome = {};
  const log = (platform, r, link) =>
    store
      .logPost({ productId: product.id, platform, postId: r.posted ? String(r.id) : null, link, textNo, note: r.reason || null })
      .catch((err) => console.error('[продукты] не записал выход:', err.message));
  for (const platform of ['threads', 'instagram']) {
    const r = result[platform];
    const link = r.posted ? await linkOf(platform, r.id) : '';
    outcome[platform] = { result: r, link };
    await log(platform, r, link);
  }
  // Не вышло нигде — тот же текст пойдёт в следующий раз, и группы ждут его же: иначе увидели бы дважды.
  let groups = [];
  if (!result.threads.posted && !result.instagram.posted) await store.unclaim(product.id);
  else groups = await toGroups(product, text, prepared.threads[0], notes);
  for (const g of groups) await log(g.platform, g.result, g.link);
  // По расписанию и всё вышло — молчим (владелец, 27 декабря 2026: «очень много сообщений»): в сводке есть
  // строка «🛍 Продукты».
  const allOut = result.threads.posted && result.instagram.posted && groups.every((g) => g.result.posted);
  if (quiet && allOut && !notes.length) return undefined;

  return report(
    views.publishedView({ product, textNo, media, threads: outcome.threads, instagram: outcome.instagram, groups, notes })
  );
}

function publishInBackground(id, report) {
  publish(id, report).catch(async (err) => {
    console.error('[продукты] выход:', err);
    await report({ text: `⚠️ Продукт не вышел: ${tg.esc(failText(err))}` }).catch(() => {});
  });
}

// Кнопки раздела: callback_data «pr:<что>:<id>:<аргумент>».
// show — как бот показывает экраны: правит сообщение с кнопкой или шлёт новое.
async function onCallback(query, [sub, rawId, arg], { show }) {
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;
  const id = Number(rawId);
  const answer = (text) => tg.answerCallbackQuery(query.id, text);
  const toChat = (view) => tg.sendMessage(chatId, view.text, view.extra);

  switch (sub) {
    case 'new':
      await answer();
      startInput(chatId, { kind: 'name' });
      return sendView(chatId, views.namePrompt());

    case 'cancel':
      stopInput(chatId);
      await answer('Отменил');
      return show(chatId, await listView(), messageId);

    case 'open':
      await answer();
      return show(chatId, await cardView(id), messageId);

    case 'add': {
      const product = await store.get(id);
      if (!product) return answer('Этого продукта уже нет');
      await answer();
      startInput(chatId, { kind: 'content', id });
      return sendView(chatId, views.contentPrompt(product));
    }

    case 'done': {
      const state = inputOf(chatId);
      const fresh = Boolean(state && state.fresh && state.id === id);
      stopInput(chatId);
      const product = await store.get(id);
      if (!product) return answer('Этого продукта уже нет');
      await answer();
      return show(chatId, fresh ? views.scheduleView(product) : await cardView(id), messageId);
    }

    case 'pub':
      await answer('Публикую');
      return publishInBackground(id, toChat);

    case 'txt':
    case 'pho':
    case 'vid':
    case 'sch':
    case 'del': {
      const product = await store.get(id);
      if (!product) return answer('Этого продукта уже нет');
      await answer();
      const view = {
        txt: () => views.textsView(product),
        pho: () => views.photosView(product, store.MAX_PHOTOS),
        vid: () => views.videosView(product, store.MAX_VIDEOS),
        sch: () => views.scheduleView(product),
        del: () => views.confirmDeleteView(product),
      }[sub]();
      return show(chatId, view, messageId);
    }

    case 'delt':
    case 'delp':
    case 'delv': {
      const how = {
        delt: [store.removeText, 'Текст убран', (p) => views.textsView(p)],
        delp: [store.removePhoto, 'Фото убрано', (p) => views.photosView(p, store.MAX_PHOTOS)],
        delv: [store.removeVideo, 'Видео убрано', (p) => views.videosView(p, store.MAX_VIDEOS)],
      }[sub];
      const product = await how[0](id, Number(arg));
      if (!product) return answer('Этого продукта уже нет');
      await answer(how[1]);
      return show(chatId, how[2](product), messageId);
    }

    case 'show': {
      const product = await store.get(id);
      if (!product || !product.photos.length) return answer('Фото нет');
      await answer();
      return sendAlbum(chatId, product.photos);
    }

    case 'showv': {
      const product = await store.get(id);
      if (!product || !(product.videos || []).length) return answer('Видео нет');
      await answer();
      return sendAlbum(chatId, product.videos, 'video');
    }

    case 'every':
    case 'times': {
      // «times» — сколько раз в день: это «каждый день», только чаще.
      const days = sub === 'times' ? 1 : Number(arg) || 0;
      const perDay = sub === 'times' ? Number(arg) : null;
      const product = await store.setEvery(id, days, perDay);
      if (!product) return answer('Этого продукта уже нет');
      await answer(views.everyText(product.every_days, product.per_day));
      return show(chatId, await cardView(id), messageId);
    }

    case 'pause': {
      const current = await store.get(id);
      if (!current) return answer('Этого продукта уже нет');
      await store.setPaused(id, !current.paused);
      await answer(current.paused ? 'Снова по расписанию' : 'На паузе — сам выходить не будет');
      return show(chatId, await cardView(id), messageId);
    }

    case 'grp': {
      const current = await store.get(id);
      if (!current) return answer('Этого продукта уже нет');
      await store.setGroups(id, !current.to_groups);
      await answer(current.to_groups ? 'В группы больше не пойдёт' : 'Следующий выход — и в группы');
      return show(chatId, await cardView(id), messageId);
    }

    case 'delok':
      await store.remove(id);
      stopInput(chatId);
      await answer('Удалено');
      return show(chatId, await listView(), messageId);

    default:
      return answer();
  }
}

// Расписание: раз в десять минут — один продукт, чей срок подошёл. По одному,
// а не всех разом: три продукта подряд в ленте — это уже поток рекламы.
let busy = false;
async function tick(report, now = Date.now()) {
  if (busy) return;
  const hour = bishkekHour(new Date(now));
  if (hour < views.DAY_FROM || hour >= views.DAY_TO) return;
  busy = true;
  try {
    const product = await store.due(views.WINDOW_MIN);
    if (product) await publish(product.id, report, { quiet: true });
  } catch (err) {
    console.error('[продукты] расписание:', err.message);
  } finally {
    busy = false;
  }
}

// report — куда писать о выходах по расписанию: чат админа.
function start({ report }) {
  const run = () => tick(report);
  setInterval(run, TICK_MS).unref();
  setTimeout(run, 60 * 1000).unref();
}

module.exports = { onMessage, onCallback, listView, summary, publish, tick, start, useGroups };
