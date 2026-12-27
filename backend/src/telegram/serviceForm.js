// Мастер подаёт услугу прямо в боте, без регистрации на сайте (владелец, 23 декабря 2026). Пять ответов:
// работы с ценами одним сообщением, город, район, фото, свой номер кнопкой. Дальше — та же дорога, что с
// сайта: те же правила (adsRules.js) и «Опубликовать» у владельца (serviceReview.js).
//
// Черновик лежит в базе (service_drafts): бесплатный Render перезапускается, и человек начинал бы заново.
// Аккаунт и фото появляются только после «Отправить»: брошенная на середине анкета следов не оставляет.
// Аккаунт узнаём по Telegram (users.telegram_id), входа на сайт по нему нет — услугами мастер
// управляет здесь же, по /usluga.
const crypto = require('node:crypto');
const db = require('../db');
const repo = require('../adsRepo');
const masters = require('../mastersRepo');
const storage = require('../photoStorage');
const service = require('../serviceRules');
const serviceEvents = require('../serviceEvents');
const { validateAd, MAX_PHOTOS } = require('../adsRules');
const { withPhotoUrls } = require('../adsView');
const { parseWorks, templateOf, categoryOf, titleOf } = require('../serviceText');
const { GROUPS, worksOf } = require('../serviceWorks');
const { invalidate } = require('../cache');
const { money } = require('../money');
const { normalizePhone, displayPhone } = require('../phone');
const CITIES = require('../cities');
const { esc } = require('./api');
const { SLUG } = require('./serviceInvite');

const MAX_PENDING = 3;
const PHOTO_SIDE = 1280; // до такого же размера снимок ужимает сайт
const START = new RegExp(`^/(?:usluga|start\\s+sub_${SLUG})(?:@\\w+)?$`, 'i');

const one = ({ rows }) => rows[0] || null;
const inline = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const button = (text, data) => ({ text, callback_data: `sf:${data}` });
const CANCEL = button('Отменить', 'cancel');
const noKeyboard = { reply_markup: { remove_keyboard: true } };

// ---------- Черновик ----------

const load = async (chatId) =>
  one(await db.query("SELECT step, data FROM service_drafts WHERE chat_id = $1 AND updated_at > NOW() - INTERVAL '7 days'", [chatId]));
const put = (chatId, step, data = {}) =>
  db.query(
    `UPDATE service_drafts SET step = $2, data = data || $3::jsonb, updated_at = NOW() WHERE chat_id = $1`,
    [chatId, step, JSON.stringify(data)]
  );
const begin = (chatId, data) =>
  db.query(
    `INSERT INTO service_drafts (chat_id, step, data) VALUES ($1, 'works', $2::jsonb)
     ON CONFLICT (chat_id) DO UPDATE SET step = 'works', data = EXCLUDED.data, updated_at = NOW()`,
    [chatId, JSON.stringify(data)]
  );
const forget = (chatId) => db.query('DELETE FROM service_drafts WHERE chat_id = $1', [chatId]);

// Альбом приходит отдельными сообщениями почти разом — поэтому складывает база, а не мы.
async function addPhoto(chatId, fileId) {
  const row = one(
    await db.query(
      `UPDATE service_drafts SET data = jsonb_set(data, '{photos}', COALESCE(data->'photos', '[]'::jsonb) || to_jsonb($2::text)), updated_at = NOW()
        WHERE chat_id = $1 AND step = 'photos' AND jsonb_array_length(COALESCE(data->'photos', '[]'::jsonb)) < $3
        RETURNING jsonb_array_length(data->'photos') AS n`,
      [chatId, fileId, MAX_PHOTOS]
    )
  );
  return row ? row.n : null;
}

// «Отправить» нажали дважды — заберёт черновик только первое нажатие. Две минуты — на случай, если сервер
// перезапустился посреди отправки.
const claim = async (chatId) =>
  one(
    await db.query(
      `UPDATE service_drafts SET step = 'sending', updated_at = NOW()
        WHERE chat_id = $1 AND (step = 'confirm' OR (step = 'sending' AND updated_at < NOW() - INTERVAL '2 minutes'))
        RETURNING data`,
      [chatId]
    )
  );

// ---------- Аккаунт ----------

const accountOf = async (telegramId) => one(await db.query('SELECT * FROM users WHERE telegram_id = $1', [telegramId]));

// Почта обязательна в таблице, а у человека из бота её нет: ставим адрес, которого не бывает. Пароль тоже
// ненастоящий — войти с ним нельзя.
async function saveAccount(telegramId, { name, phone, confirmed, city }) {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, city, password_hash, email_verified, telegram_id, telegram_phone)
     VALUES ($1, $2, $3, $4, 'telegram', false, $5, $6)
     ON CONFLICT (telegram_id) DO UPDATE SET name = EXCLUDED.name,
       telegram_phone = COALESCE(EXCLUDED.telegram_phone, users.telegram_phone)
     RETURNING *`,
    [name, `tg-${crypto.randomUUID()}@telegram.invalid`, phone, city, telegramId, confirmed ? phone : null]
  );
  return rows[0];
}

// ---------- Вопросы ----------

const EXAMPLE = 'Шпаклёвка стен — 100 сом за м²\nПокраска — 80 сом за м²\nРаботаю 7 лет, инструмент свой';
const pairs = (list) => Array.from({ length: Math.ceil(list.length / 2) }, (_, i) => list.slice(i * 2, i * 2 + 2));
const groupKeys = (action, groups = GROUPS) => pairs(groups.map(({ id, label }) => button(label, `${action}:${id}`)));

// Группы, в которых услугу найдут на сайте: главная и те, чьи работы есть в прайсе (worksRepo.js).
const foundIn = ({ category, prices }) =>
  [...new Set([category, ...prices.flatMap(({ name }) => worksOf(name).map(({ group }) => group))])].map((id) => service.CATEGORY_LABELS[id]).join(', ');
// Главная группа. Мастер выбрал её сам — верим, если хоть одна работа из неё.
function mainGroup({ prices, text, picked }) {
  const names = prices.map(({ name }) => name).join('\n');
  const groups = worksOf(names).map(({ group }) => group);
  if (picked && (!groups.length || groups.includes(picked))) return picked;
  return groups.length ? categoryOf(names) : categoryOf(text);
}

const ask = {
  works: (chatId, deps, lead = '🛠 <b>Напишите, что вы делаете и сколько это стоит</b>') =>
    deps.send(
      chatId,
      `${lead}\n\nКаждая работа — с новой строки, с ценой. Ниже можно добавить пару слов о себе. Например:\n\n<i>${esc(EXAMPLE)}</i>\n\nИли выберите раздел — пришлю готовый список работ, останется вписать цены.`,
      inline([...groupKeys('grp', GROUPS.filter(({ works }) => works.length)), [CANCEL]])
    ),
  template: (chatId, deps, { label, works }) =>
    deps.send(
      chatId,
      `📂 <b>${label}</b>\n\nНажмите на список, он скопируется. Вставьте его в сообщение, впишите цены вместо «?» и отправьте. Строки без цены я пропущу, свои работы можно дописать.\n\n<pre>${esc(templateOf(works))}</pre>`,
      inline([[button('← Другой раздел', 'again')], [CANCEL]])
    ),
  city: (chatId, deps) => {
    const cities = CITIES.map((city, i) => button(city, `city:${i}`));
    const rows = [];
    for (let i = 0; i < cities.length; i += 2) rows.push(cities.slice(i, i + 2));
    return deps.send(chatId, '📍 В каком городе работаете?', inline([...rows, [button('Другой', 'city:other')]]));
  },
  otherCity: (chatId, deps) => deps.send(chatId, 'Напишите, какой город или село.'),
  address: (chatId, deps) => deps.send(chatId, '📍 Какой район или ориентир? Например: Асанбай. Точный адрес не нужен.'),
  photos: (chatId, deps) =>
    deps.send(chatId, `📷 Пришлите фото своих работ, от одного до ${MAX_PHOTOS}. Только свои: чужие не опубликуем.`),
  phone: (chatId, deps) =>
    deps.send(
      chatId,
      '📱 На какой номер WhatsApp писать заказчикам?\n\nНажмите кнопку внизу — отправите номер этого Telegram. Если WhatsApp на другом номере, просто напишите его.',
      { reply_markup: { keyboard: [[{ text: '📱 Отправить мой номер', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } }
    ),
  confirm: async (chatId, deps) => {
    const { data } = await load(chatId);
    const text = [
      'Проверьте, так увидят заказчики:',
      '',
      `<b>${esc(titleOf(data.prices))}</b>`,
      ...data.prices.map((row) => `• ${esc(row.name)} — ${money(row.price)} сом ${service.UNIT_LABELS[row.unit]}`),
      ...(data.about ? ['', esc(data.about)] : []),
      '',
      `📍 ${esc(`${data.city}, ${data.address}`)}`,
      `👤 ${esc(data.name)} · ${esc(displayPhone(data.phone))}`,
      `📂 ${foundIn(data)}`,
      ...(data.photos?.length ? [`🖼 Фото: ${data.photos.length}`] : []),
      '',
      'Другое имя — просто напишите его. Имя, номер, район и фото увидят все на сайте.',
      '',
      data.quiet
        ? '🔕 В соцсетях не публикуем, услуга будет только на сайте.'
        : '📣 Когда услуга выйдет на сайте, мы расскажем о ней в наших соцсетях: Telegram, WhatsApp, Threads и Instagram. Напишем имя, район, работы и цены — без номера и без фото.',
      '',
      `Услуги пока в тестовом режиме, возможны ошибки. Отправляя, вы соглашаетесь с <a href="${esc(`${deps.siteUrl}/terms`)}">условиями</a> и <a href="${esc(`${deps.siteUrl}/privacy`)}">политикой</a>: фото и цены ваши, за работу перед заказчиком отвечаете вы.${process.env.WA_MASTER_PHONE ? ' Когда кому-то понадобится такая работа, бот спросит вас здесь.' : ''}`,
    ].join('\n');
    return deps.send(
      chatId,
      text,
      inline([[button('✅ Отправить на проверку', 'send')], [button('📂 Сменить раздел', 'cat'), button('✏️ Заполнить заново', 'again')], [data.quiet ? button('📣 Можно и в соцсетях', 'quiet:0') : button('🔕 Не публиковать в соцсетях', 'quiet:1')], [CANCEL]])
    );
  },
};

async function go(chatId, step, data, deps) {
  await put(chatId, step, data);
  await ask[step](chatId, deps);
}

// Новая анкета — если можно. from — кто пишет: имя для сайта берём из Telegram, поправить можно в конце.
async function start(chatId, from, deps) {
  const user = await accountOf(from.id);
  if (user?.is_blocked) return deps.send(chatId, 'Ваш аккаунт заблокирован: подать услугу нельзя.');
  const waiting = user ? (await services(user.id)).filter((ad) => ad.status === 'pending').length : 0;
  if (waiting >= MAX_PENDING) return deps.send(chatId, `У вас уже ${waiting} услуги на проверке. Дождитесь ответа, потом подадите ещё.`);
  await begin(chatId, { name: user?.name || nameFrom(from.first_name) || 'Мастер' });
  return ask.works(chatId, deps);
}

// Имя на сайте: буквы, а не значки и номера.
function nameFrom(text) {
  const name = String(text || '').replace(/[^\p{L}\s.'-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return /\p{L}{2}/u.test(name) && name.length <= 40 ? name : null;
}

// ---------- Мои услуги ----------

const services = async (userId) => (await repo.mine(userId)).filter((ad) => ad.kind === 'service');
const STATUS = { open: '✅ На сайте', pending: '⏳ На проверке', rejected: '❌ Не опубликована', closed: '🔒 Закрыта', removed: '🚫 Снята по жалобе' };
const LISTED = 10;

async function showMine(chatId, user, deps) {
  const list = (await services(user.id)).slice(0, LISTED);
  const line = (ad) => {
    const link = `${deps.siteUrl}/ads/${ad.id}`;
    const more = ad.status === 'open' ? `\n<a href="${esc(link)}">${esc(deps.pretty(link))}</a>` : ad.review_note ? `\n${esc(ad.review_note)}` : '';
    return `<b>${esc(ad.title)}</b>\n${STATUS[ad.status]}${more}`;
  };
  const short = (title) => (title.length > 28 ? `${title.slice(0, 27)}…` : title);
  const rows = list.flatMap((ad) =>
    ad.status === 'open'
      ? [[button(`🔒 Закрыть «${short(ad.title)}»`, `close:${ad.id}`)]]
      : ad.status === 'closed'
        ? [[button(`🔓 Открыть «${short(ad.title)}»`, `open:${ad.id}`)]]
        : []
  );
  await deps.send(chatId, ['🛠 <b>Ваши услуги</b>', ...list.map(line)].join('\n\n'), inline([...rows, [button('➕ Ещё одна услуга', 'new')]]));
}

// Закрыть и открыть — только свою. Без «Опубликовать» открывается на проверку, как и на сайте (routes/ads.js).
async function toggle(user, action, id) {
  const ad = await repo.get(id);
  if (!user || !ad || ad.user_id !== user.id) return false;
  const [from, to] = action === 'close' ? ['open', 'closed'] : ['closed', ad.approved_at ? 'open' : 'pending'];
  if (!(await repo.setStatus(id, user.id, from, to))) return false;
  invalidate('home:');
  if (to === 'pending') serviceEvents.submitted(withPhotoUrls(await repo.get(id)));
  return true;
}

// ---------- Ответы ----------

const albums = new Map(); // чат → альбом, на который уже ответили

const answers = {
  async works(chatId, message, deps, { group } = {}) {
    const { prices, about, ranges } = parseWorks(message.text);
    if (ranges.length) {
      return ask.works(chatId, deps, `Назовите одну цену: «${esc(ranges[0])}». Если цена бывает разной, напишите разными строками: «ровная стена — 100», «стена с ямами — 150».`);
    }
    if (!prices.length && /\?\s*сом/i.test(message.text || '')) return deps.send(chatId, 'Впишите хотя бы одну цену вместо «?» и отправьте список ещё раз.');
    if (!prices.length) return ask.works(chatId, deps, 'Не нашёл цену. Напишите работу и сколько она стоит.');
    if (prices.length > service.MAX_PRICES) return deps.send(chatId, `Больше ${service.MAX_PRICES} работ в одну услугу не поместится. Пришлите список покороче.`);
    return go(chatId, 'city', { prices, about, category: mainGroup({ prices, text: message.text, picked: group }) }, deps);
  },
  city: (chatId, message, deps) => answers.otherCity(chatId, message, deps),
  otherCity(chatId, { text }, deps) {
    const city = String(text || '').trim();
    if (!/\p{L}{2}/u.test(city) || city.length > 60) return ask.city(chatId, deps);
    return go(chatId, 'address', { city }, deps);
  },
  address(chatId, { text }, deps) {
    const address = String(text || '').trim();
    if (!address || address.length > 200) return ask.address(chatId, deps);
    return go(chatId, storage.configured ? 'photos' : 'phone', { address }, deps);
  },
  async photos(chatId, message, deps) {
    if (!message.photo) return deps.send(chatId, 'Жду фото работ. Отправьте их как фото, не файлом.');
    const fits = message.photo.filter((size) => Math.max(size.width, size.height) <= PHOTO_SIDE);
    const n = await addPhoto(chatId, (fits.at(-1) || message.photo[0]).file_id);
    const album = message.media_group_id;
    if (album && albums.get(chatId) === album) return null;
    if (album) albums.set(chatId, album);
    const text = n === null || n >= MAX_PHOTOS ? `Больше ${MAX_PHOTOS} фото не нужно.` : album ? 'Фото получил. Можно прислать ещё.' : `Фото: ${n}. Можно прислать ещё.`;
    return deps.send(chatId, text, inline([[button('Готово', 'photos')]]));
  },
  async phone(chatId, message, deps) {
    const { contact } = message;
    if (contact && contact.user_id !== message.from.id) return deps.send(chatId, 'Это чужой контакт. Нужен свой номер: нажмите кнопку внизу или напишите его.');
    const phone = normalizePhone(contact ? contact.phone_number : message.text);
    if (!phone) return deps.send(chatId, 'Не похоже на номер. Напишите свой WhatsApp так: 0700 123 456.');
    if (await masters.phoneTaken(phone, (await accountOf(message.from.id))?.id ?? 0)) {
      const link = `${deps.siteUrl}/uslugi/new`;
      return deps.send(chatId, `Этот номер уже у другого мастера. Если это ваш аккаунт на сайте, добавьте услугу там: <a href="${esc(link)}">${esc(deps.pretty(link))}</a>. Или напишите другой номер.`);
    }
    await deps.send(chatId, 'Номер записал.', noKeyboard);
    return go(chatId, 'confirm', { phone, confirmed: Boolean(contact), quiet: false }, deps);
  },
  confirm(chatId, { text }, deps) {
    const name = /\d/.test(text || '') ? null : nameFrom(text);
    if (!name) return deps.send(chatId, 'Чтобы сменить имя, напишите только его. Остальное — «Заполнить заново».');
    return go(chatId, 'confirm', { name }, deps);
  },
  sending: (chatId, _message, deps) => deps.send(chatId, 'Отправляю, подождите немного.'),
};

async function submit(chatId, from, deps) {
  const draft = await claim(chatId);
  if (!draft) return;
  const { data } = draft;
  await deps.send(chatId, 'Отправляю…');
  const uploaded = [];
  try {
    const user = await saveAccount(from.id, data);
    const photos = (data.photos || []).map(() => storage.newPath(user.id));
    const { errors, result } = validateAd(
      {
        kind: 'service',
        category: data.category,
        title: titleOf(data.prices),
        description: data.about || `Делаю: ${data.prices.map((row) => row.name).join(', ')}.`,
        prices: data.prices,
        city: data.city,
        address: data.address,
        whatsapp_phone: data.phone,
        photos,
        share_ok: data.quiet === false, // анкета, начатая до 24.12.2026, о соцсетях не предупреждала
      },
      { userId: user.id, needPhotos: storage.configured }
    );
    if (errors.length) {
      await put(chatId, 'confirm');
      await deps.send(chatId, `${esc(errors[0])}.`, inline([[button('✏️ Заполнить заново', 'again')], [CANCEL]]));
      return;
    }
    for (const [i, path] of photos.entries()) {
      await storage.put(path, await deps.download(data.photos[i]));
      uploaded.push(path);
    }
    const id = await repo.create(user.id, result, 'pending');
    await forget(chatId);
    serviceEvents.submitted(withPhotoUrls(await repo.get(id)));
    await deps.send(chatId, '✅ Отправил на проверку. Мы посмотрим фото, цены и описание, и я напишу сюда, что решили.\n\nВаши услуги — /usluga');
  } catch (err) {
    console.error(`[услуги] из бота, чат ${chatId}:`, err.message);
    storage.remove(uploaded).catch(() => {});
    await put(chatId, 'confirm');
    await deps.send(chatId, 'Не получилось отправить. Всё, что вы написали, на месте — попробуйте ещё раз.', inline([[button('✅ Отправить на проверку', 'send')], [CANCEL]]));
  }
}

// Сообщение в личке. true — наше. isMenuKey — кнопки меню админа: они важнее анкеты.
async function onMessage(message, deps, { isMenuKey = () => false } = {}) {
  if (!message || message.chat.type !== 'private') return false;
  const chatId = message.chat.id;
  const text = String(message.text || '').trim();
  if (START.test(text)) {
    const user = await accountOf(message.from.id);
    if (user && !user.is_blocked && (await services(user.id)).length) await showMine(chatId, user, deps);
    else await start(chatId, message.from, deps);
    return true;
  }
  if (text.startsWith('/') || isMenuKey(text)) return false;
  const draft = await load(chatId);
  if (!draft) return false;
  await answers[draft.step](chatId, message, deps, draft.data);
  return true;
}

// Кнопки анкеты и «Моих услуг». true — наша.
async function onCallback(query, deps) {
  const [scope, action, value] = String(query.data || '').split(':');
  if (scope !== 'sf') return false;
  const chatId = query.message.chat.id;
  await deps.answer(query.id, '');

  if (action === 'new' || action === 'again') return start(chatId, query.from, deps).then(() => true);
  if (action === 'close' || action === 'open') {
    const user = await accountOf(query.from.id);
    if (await toggle(user, action, Number(value))) await showMine(chatId, user, deps);
    return true;
  }

  const draft = await load(chatId);
  if (action === 'cancel') {
    await forget(chatId);
    await deps.send(chatId, 'Отменил. Вернуться — /usluga.', noKeyboard);
  } else if (!draft) {
    await deps.send(chatId, 'Эта анкета уже закрыта. Начать новую — /usluga.');
  } else if (action === 'grp' && draft.step === 'works') {
    const group = GROUPS.find(({ id }) => id === value);
    if (!group) return true;
    await put(chatId, 'works', { group: group.id });
    await ask.template(chatId, deps, group);
  } else if (action === 'city' && ['city', 'otherCity'].includes(draft.step)) {
    if (CITIES[value]) await go(chatId, 'address', { city: CITIES[value] }, deps);
    else await go(chatId, 'otherCity', {}, deps);
  } else if (action === 'photos' && draft.step === 'photos') {
    if (draft.data.photos?.length) await go(chatId, 'phone', {}, deps);
    else await deps.send(chatId, 'Нужно хотя бы одно фото вашей работы.');
  } else if (action === 'cat' && draft.step === 'confirm') {
    if (service.CATEGORIES.includes(value)) await go(chatId, 'confirm', { category: value }, deps);
    else await deps.send(chatId, 'Выберите раздел', inline(groupKeys('cat')));
  } else if (action === 'quiet' && draft.step === 'confirm') {
    await go(chatId, 'confirm', { quiet: value === '1' }, deps);
  } else if (action === 'send') await submit(chatId, query.from, deps);
  return true;
}

module.exports = { onMessage, onCallback };
