// Пробный сервер: посмотреть сайт на этом компьютере, не трогая боевую базу и людей.
//
//   node backend/demo/server.js        и второй командой: npm run dev --prefix frontend
//   http://localhost:5173/api/demo     сайт и чат бота рядом
//
// Код настоящий — те же роуты и тот же модуль бота, что на Render. Ненастоящее вокруг: база — PGlite в
// памяти (как в тестах, src/db подменён, .env не читается), фото — тоже в памяти. Вместо Telegram и WhatsApp —
// страницы: /api/demo/bot — чат владельца, /api/demo/bot?who=master — мастера Азамата, /api/demo/wa —
// WhatsApp заказчицы. Остальные мастера отвечают боту сами через несколько секунд.
// Закрыли — всё забыто.
const crypto = require('node:crypto');
const express = require('express');
const { install, at } = require('../test/helpers/stub');
const { memoryDb } = require('../test/helpers/pglite');

const db = memoryDb();
const files = new Map(); // путь фото → { type, body }
const storage = {
  configured: true,
  newPath: (userId) => `u${userId}/${crypto.randomUUID()}.jpg`,
  publicUrl: (path) => `/api/demo/photo/${path}`,
  signUpload: async (path) => `/api/demo/photo/${path}`,
  put: async (path, body) => void files.set(path, body),
  remove: async (paths) => paths.forEach((path) => files.delete(path)),
};

// Чаты бота: 1 — владелец, 2 — мастер Азамат. Сообщения по порядку, как их видел бы человек.
const OWNER = 1;
const MASTER = { id: 2, first_name: 'Азамат' };
const MASTER_PHONE = '996700000009';
const CLIENT = { chat: 'wa:996700000002', phone: '+996700000002', name: 'Айгуль' };
const waChat = [];
const chats = { [OWNER]: [], [MASTER.id]: [] };
const keys = {}; // кнопка внизу экрана: чат → подпись
const post = (chatId, message) => {
  const chat = chats[chatId];
  chat.push({ id: chat.length + 1, ...message });
  return chat.at(-1);
};
const buttonsOf = (extra) => extra?.reply_markup?.inline_keyboard || [];
const send = async (chatId, html, extra) => {
  const markup = extra?.reply_markup || {};
  if (markup.keyboard) keys[chatId] = markup.keyboard[0][0].text;
  if (markup.remove_keyboard) delete keys[chatId];
  chats[chatId] ??= [];
  const message = post(chatId, { html, buttons: buttonsOf(extra) });
  robots(chatId, message);
  return message;
};

// Мастера без своего окна (telegram_id от 11): на «Свободны?» отвечают сами — иначе в пробе ждать некого.
const robots = (chatId, message) => {
  const yes = chatId > 10 && message.buttons.flat().find((b) => String(b.callback_data).startsWith('fm:yes'));
  if (!yes) return;
  const query = { id: 'demo', data: yes.callback_data, from: { id: chatId }, message: { chat: { id: chatId }, message_id: message.id } };
  setTimeout(() => findMaster.onCallback(query, findDeps).catch(console.error), 4000 + (chatId % 3) * 3000);
};

const requireSrc = install({
  [at('db/index.js')]: db,
  [at('photoStorage.js')]: storage,
  [at('whatsapp/index.js')]: { groupUrl: async () => '' }, // настоящий WhatsApp в пробе не нужен
  [at('telegram/notify.js')]: {
    ADMIN_IDS: new Set(['1']),
    isAllowed: () => true,
    notifyAdmins: async (text, extra) => void send(OWNER, text, extra),
  },
});

const { signToken } = requireSrc('middleware/auth.js');
const review = requireSrc('telegram/serviceReview.js');
const masterReviews = requireSrc('telegram/masterReviews.js');
const form = requireSrc('telegram/serviceForm.js');
const subscriptions = requireSrc('telegram/subscriptions.js');
const mastersRepo = requireSrc('mastersRepo.js');
const findMaster = requireSrc('findMaster.js');
const serviceShare = requireSrc('telegram/serviceShare.js');
const adsRepo = requireSrc('adsRepo.js');
const findDeps = {
  customer: async (_chat, text, extra = {}) => void waChat.push({ text, ...extra }),
  send,
  answer: async () => {},
  edit: async (chatId, id, html, extra) => Object.assign(chats[chatId][id - 1], { html, buttons: buttonsOf(extra) }),
  photoUrl: storage.publicUrl,
  siteUrl: 'http://localhost:5173',
  daily: 1000, // в пробе заявок — сколько хочется
};
setInterval(() => findMaster.tick(findDeps).catch(console.error), 60_000);
// Посты о новой услуге: в пробе никуда не уходят, их текст и карточка приходят в «Ваш бот».
const showPost = (where, html) => send(OWNER, `<i>Так выйдет: ${where}</i>\n\n${html}`);
const plainHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const shareDeps = {
  link: (id) => `http://localhost:5173/ads/${id}`,
  pretty: (link) => link.replace('http://localhost:5173', 'шабашка.com'),
  telegram: async (html) => (await showPost('Telegram-группа, WhatsApp-канал и группа', html), ''),
  whatsapp: async () => [{ place: 'WhatsApp-канал', posted: true }, { place: 'WhatsApp-группа', posted: true }],
  social: async ({ text, caption, instagramImages }) => {
    await showPost('Threads', plainHtml(text));
    const fileId = `card-${files.size}`;
    files.set(fileId, { type: 'image/jpeg', body: instagramImages[0] });
    post(OWNER, { photos: [`/api/demo/photo/${fileId}`] });
    await showPost('Instagram', plainHtml(caption));
    return { threads: { posted: true, id: '1' }, instagram: { posted: true, id: '1' } };
  },
  postLink: async () => '',
  report: (html) => send(OWNER, html),
  wait: async () => {},
};
const reviewDeps = {
  adminIds: ['1'],
  send,
  tell: send,
  album: async (chatId, photos) => post(chatId, { photos }),
  answer: async () => {},
  edit: async (chatId, id, html, extra) => Object.assign(chats[chatId][id - 1], { html, buttons: buttonsOf(extra) }),
  link: (id) => `шабашка.com/ads/${id}`,
  masterLink: (id) => `шабашка.com/mastera/${id}`,
  forget: storage.remove,
  approved: (ad) => Promise.all([findMaster.offer(ad, findDeps), serviceShare.share(ad, shareDeps)]),
  photoUrl: storage.publicUrl,
};
const formDeps = {
  send,
  answer: async () => {},
  edit: async (chatId, id, extra) => Object.assign(chats[chatId][id - 1], { buttons: buttonsOf(extra) }),
  download: async (fileId) => files.get(fileId),
  siteUrl: 'http://localhost:5173',
  pretty: (link) => link.replace('http://localhost:5173', 'шабашка.com'),
};
const serviceEvents = requireSrc('serviceEvents.js');
serviceEvents.onSubmitted((ad) => review.announce(ad, reviewDeps));
serviceEvents.onReviewed((item) => masterReviews.announce(item, reviewDeps));

// ---------- Пробные данные ----------

const PEOPLE = {
  master: { name: 'Нурлан', phone: '+996700000001' },
  client: { name: CLIENT.name, phone: CLIENT.phone },
  plumber: { name: 'Бакыт', phone: '+996700000003', telegram: 11 },
  mover: { name: 'Эрмек', phone: '+996700000006', telegram: 12 },
  azamat: { name: MASTER.first_name, phone: `+${MASTER_PHONE}`, telegram: MASTER.id }, // его чат с ботом — на экране
  finisher: { name: 'Марат', phone: '+996700000010', telegram: 13 },
  builder: { name: 'Талант', phone: '+996700000012', telegram: 14 },
  joiner: { name: 'Чынгыз', phone: '+996700000013', telegram: 15 },
  stylist: { name: 'Айпери', phone: '+996700000014', telegram: 16 },
  twin: { name: 'Бакыт', phone: '+996700000008' }, // второй аккаунт сантехника: попробовать подать с его же номером
  neighbor: { name: 'Динара', phone: '+996700000007' },
  owner: { name: 'Шабашка', phone: '+996700000004', role: 'admin' },
};

// Рисованные «фото работ»: настоящих чужих снимков в примере быть не должно.
const tiles = (a, b) =>
  `<rect width="800" height="600" fill="${b}"/>${Array.from({ length: 24 }, (_, i) => `<rect x="${(i % 6) * 134 + 6}" y="${Math.floor(i / 6) * 150 + 6}" width="124" height="138" rx="4" fill="${a}"/>`).join('')}`;
const van = `<rect width="800" height="600" fill="#bfe0f5"/><rect y="440" width="800" height="160" fill="#8a8f98"/><rect x="120" y="190" width="380" height="230" rx="10" fill="#fff"/><path d="M500 260h110l70 90v70H500z" fill="#dd2e28"/><circle cx="230" cy="430" r="46" fill="#1a1112"/><circle cx="580" cy="430" r="46" fill="#1a1112"/>`;
const face = (skin, hair, shirt, bg) =>
  `<rect width="800" height="600" fill="${bg}"/><path d="M190 600c0-130 90-190 210-190s210 60 210 190z" fill="${shirt}"/><rect x="350" y="350" width="100" height="100" fill="${skin}"/><ellipse cx="400" cy="260" rx="112" ry="134" fill="${skin}"/><path d="M284 250c-6-110 50-156 116-156s122 46 116 156c-20-56-50-76-116-76s-96 20-116 76z" fill="${hair}"/><circle cx="360" cy="266" r="10"/><circle cx="440" cy="266" r="10"/><path d="M358 326c26 24 58 24 84 0" fill="none" stroke="#7a3b2a" stroke-width="8" stroke-linecap="round"/>`;
const drawing = (inner) => ({
  type: 'image/svg+xml',
  body: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600">${inner}</svg>`),
});
const picture = (userId, inner) => {
  const path = storage.newPath(userId);
  files.set(path, drawing(inner));
  return path;
};

const people = {};
async function seed() {
  for (const table of ['orders', 'vacancies']) {
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false`);
    await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS bumped_at TIMESTAMPTZ`);
  }
  await db.query("INSERT INTO categories (name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING", [
    [...requireSrc('defaultCategories.js'), ...requireSrc('professionCategories.js')],
  ]);
  for (const [key, { name, phone, role = 'customer', telegram = null }] of Object.entries(PEOPLE)) {
    const { rows } = await db.query(
      `INSERT INTO users (name, email, phone, city, password_hash, email_verified, role, telegram_id, telegram_phone)
       VALUES ($1, $2, $3, 'Бишкек', 'x', true, $4, $5::bigint, CASE WHEN $5::bigint IS NULL THEN NULL ELSE $3 END) RETURNING *`,
      [name, `${key}@demo.test`, phone, role, telegram]
    );
    people[key] = rows[0];
  }

  const { plumber, mover, azamat, finisher, builder, joiner, stylist, client, neighbor, owner } = people;
  const add = async (who, ad) => {
    const [first] = ad.prices;
    const id = await adsRepo.create(
      who.id,
      { kind: 'service', city: 'Бишкек', whatsapp_phone: who.phone, price: first.price, price_unit: first.unit, ...ad },
      'pending'
    );
    await adsRepo.approve(id, 0);
  };
  await add(plumber, {
    category: 'plumbing',
    title: 'Сантехник, все виды работ',
    description: 'Работаю 9 лет, инструмент свой. Материалы покупаете вы, помогу выбрать. Выезд бесплатный, если работу делаем.',
    prices: [
      { name: 'Замена смесителя', price: 800, unit: 'piece' },
      { name: 'Установка унитаза', price: 2500, unit: 'piece' },
      { name: 'Разводка труб', price: 600, unit: 'point' },
    ],
    address: 'Восток-5',
    photos: [picture(plumber.id, tiles('#dff1f7', '#7fb4c7'))],
    owner_photo: picture(plumber.id, face('#e8b48f', '#2a1d18', '#3d6f8e', '#d6e8ee')),
  });
  await add(plumber, {
    category: 'appliance',
    title: 'Подключу стиральную и посудомоечную машину',
    description: 'Приеду со своими шлангами и кранами, проверю на протечку при вас.',
    prices: [{ name: 'Подключение машины', price: 1000, unit: 'piece' }],
    address: 'Восток-5',
    photos: [picture(plumber.id, tiles('#fff', '#c9d3d8'))],
  });
  await add(mover, {
    category: 'cargo',
    title: 'Перевозки на «Портере», есть грузчики',
    description: 'Переезды, мебель, стройматериалы. Кузов 3 метра, тент. Работаем без выходных.',
    prices: [
      { name: 'Рейс по городу', price: 1200, unit: 'trip' },
      { name: 'Грузчик', price: 400, unit: 'hour' },
    ],
    address: 'Дордой',
    photos: [picture(mover.id, van)],
  });
  await add(finisher, {
    category: 'repair',
    title: 'Отделка под ключ',
    description: 'Работаем вдвоём, убираем за собой. Материал посчитаю заранее.',
    prices: [
      { name: 'Поклейка обоев', price: 180, unit: 'm2' },
      { name: 'Покраска стен', price: 120, unit: 'm2' },
      { name: 'Укладка ламината', price: 250, unit: 'm2' },
    ],
    address: 'Моссовет',
    photos: [picture(finisher.id, tiles('#e4ecd8', '#8aa86a'))],
  });
  await add(azamat, {
    category: 'repair',
    title: 'Обои, шпаклёвка, покраска',
    description: 'Работаю 7 лет, инструмент свой.',
    prices: [
      { name: 'Поклейка обоев', price: 150, unit: 'm2' },
      { name: 'Шпаклёвка стен', price: 100, unit: 'm2' },
      { name: 'Покраска', price: 80, unit: 'm2' },
    ],
    address: 'Асанбай',
    photos: [picture(azamat.id, tiles('#f4e3c8', '#c99a5b'))],
  });
  await add(builder, {
    category: 'build',
    title: 'Кладка, сварка, заборы — бригада',
    description: 'Нас четверо, работаем по Бишкеку и пригородам. Леса и инструмент свои.',
    prices: [
      { name: 'Кладка кирпича', price: 450, unit: 'm2' },
      { name: 'Кладка газоблока', price: 350, unit: 'm2' },
      { name: 'Забор из профнастила', price: 900, unit: 'meter' },
      { name: 'Сварка', price: 300, unit: 'meter' },
      { name: 'Штукатурка фасада', price: 300, unit: 'm2' },
    ],
    address: 'Новопавловка',
    photos: [picture(builder.id, tiles('#c9694f', '#e9d9c8'))],
  });
  await add(joiner, {
    category: 'furniture',
    title: 'Сборка мебели и мелкие работы по дому',
    description: 'Приеду в тот же день, шуруповёрт и дюбели с собой.',
    prices: [
      { name: 'Сборка шкафа', price: 1500, unit: 'piece' },
      { name: 'Повесить карниз', price: 300, unit: 'piece' },
      { name: 'Замена розетки', price: 250, unit: 'point' },
    ],
    address: 'Аламедин-1',
    photos: [picture(joiner.id, tiles('#d99a57', '#7c4d23'))],
  });
  await add(stylist, {
    category: 'beauty',
    title: 'Маникюр с выездом',
    description: 'Инструменты стерилизую, материалы свои.',
    prices: [{ name: 'Маникюр с покрытием', price: 700, unit: 'total' }],
    address: 'Джал',
    photos: [picture(stylist.id, tiles('#ffc9d3', '#e88aa0'))],
  });
  await mastersRepo.saveReview(finisher.id, neighbor.id, { rating: 5, text: 'Поклеили зал за день, стыков не видно.' });
  await mastersRepo.saveReview(plumber.id, neighbor.id, { rating: 5, text: 'Поменял смеситель за полчаса, цена вышла как на сайте.' });
  const late = await mastersRepo.saveReview(plumber.id, mover.id, { rating: 4, text: 'Сделал хорошо, но приехал на час позже.' });
  await mastersRepo.setReply(late.id, plumber.id, 'Стоял в пробке на Чуй, предупредил по телефону. Спасибо за отзыв.');
  await mastersRepo.saveReview(mover.id, client.id, { rating: 5, text: 'Перевезли квартиру за два рейса, ничего не поцарапали.' });
  // Заказы, на которые откликаются мастера: после «WhatsApp» под ними появляется приглашение.
  for (const [title, category, budget, description] of [
    ['Поклеить обои в комнате', 'Ремонт', 6000, 'Комната 18 м², обои и клей есть. Нужно на этой неделе.'],
    ['Собрать шкаф-купе', 'Ремонт', 2500, 'Шкаф 2 метра, инструкция есть.'],
    ['Нужны 3 парня', 'Стройка и разнорабочие', 1800, 'Шпатлёвка и покраска, Асанбай. Оплата каждый день.'],
    ['Кафел койгонго уста керек', 'Ремонт', null, 'Ванная 12 м², материал бар.'],
    ['Бригада на кладку газоблока', 'Стройка и разнорабочие', 40000, 'Два этажа, 120 м², начать на этой неделе.'],
    ['Грузчики на переезд', 'Грузоперевозки', 1500, 'Четвёртый этаж, лифт есть.'],
  ]) {
    await db.query(
      `INSERT INTO orders (user_id, title, description, category, budget, city, whatsapp_phone)
       VALUES ($1, $2, $3, $4, $5, 'Бишкек', $6)`,
      [neighbor.id, title, description, category, budget, neighbor.phone]
    );
  }
  for (const [title, category, salary] of [
    ['Штукатуркага 2 бала керек', 'Стройка и разнорабочие', 45000],
    ['Маляр в строительную компанию', 'Стройка и разнорабочие', 50000],
    ['Сварщик на производство', 'Стройка и разнорабочие', 60000],
    ['Продавец в магазин обоев и кафеля', 'Продажи', 35000],
  ]) {
    await db.query(
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, salary_min, city, whatsapp_phone)
       VALUES ($1, $2, 'Подробности по WhatsApp.', $3, 'full', $4, 'Бишкек', $5)`,
      [neighbor.id, title, category, salary, neighbor.phone]
    );
  }
  // Взятое из групп: на /ubrat по номеру 0700 000 077 видно все три и как они закрываются.
  for (const [table, title, category, pinned] of [
    ['vacancies', 'Повар в столовую, центр', 'Общепит', 0],
    ['orders', 'Уборка квартиры после ремонта', 'Уборка', 0],
    ['vacancies', 'Кассир на вечернюю смену', 'Продажи', 1],
  ]) {
    await db.query(
      `INSERT INTO ${table} (user_id, title, description, category, city, whatsapp_phone, is_imported, pinned${table === 'vacancies' ? ', employment_type' : ''})
       VALUES ($1, $2, 'Из группы. Подробности по телефону.', $3, 'Бишкек', '+996700000077', TRUE, $4${table === 'vacancies' ? ", 'full'" : ''})`,
      [owner.id, title, category, pinned]
    );
  }
  await adsRepo.createImported({
    userId: owner.id,
    kind: 'service',
    category: 'build',
    title: 'Брусчатка төшөйбүз',
    description: 'Брусчатка, стяжка, бордюр. 370 сом кв метр, сапаттуу.',
    price: 370,
    priceUnit: 'm2',
    city: 'Бишкек',
    whatsappPhone: '+996700000005',
  });
}

// ---------- Страницы пробного режима ----------

const demo = express.Router();

demo.get('/photo/*', (req, res) => {
  const file = files.get(req.params[0]);
  if (!file) return res.sendStatus(404);
  res.type(file.type).send(file.body);
});
// Сайт шлёт фото формой, как в Supabase: из неё нужна одна часть — файл.
demo.put('/photo/*', express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
  const boundary = `\r\n--${/boundary=(.+)$/.exec(req.headers['content-type'] || '')?.[1]}`;
  const head = req.body.indexOf('filename=');
  const from = req.body.indexOf('\r\n\r\n', head) + 4;
  const to = req.body.indexOf(boundary, from);
  if (head < 0 || to < 0) return res.sendStatus(400);
  files.set(req.params[0], { type: 'image/jpeg', body: Buffer.from(req.body.subarray(from, to)) });
  res.json({ ok: true });
});

demo.get('/login/:who', (req, res) => {
  const user = people[req.params.who];
  const token = user ? JSON.stringify(signToken(user)) : 'null';
  const to = JSON.stringify(/^\/(?!\/)/.test(req.query.to || '') ? req.query.to : '/uslugi');
  res.send(`<!doctype html><script>
    ${user ? `localStorage.setItem('shabashka_token', ${token})` : "localStorage.removeItem('shabashka_token')"};
    location.replace(${to});
  </script>`);
});

const chatOf = (req) => (req.query.who === 'master' ? MASTER.id : OWNER);
demo.get('/bot/messages', (req, res) => res.json({ list: chats[chatOf(req)], key: keys[chatOf(req)] || null }));

// Что мастер написал боту — в тот же модуль, что и на Render.
async function say(message) {
  const full = { chat: { id: MASTER.id, type: 'private' }, from: MASTER, message_id: chats[MASTER.id].length, ...message };
  if (await form.onMessage(full, formDeps)) return;
  if (await subscriptions.onMessage(full, formDeps)) return;
  await send(MASTER.id, 'Я присылаю новые вакансии — выберите свою работу: /start\n\nВы мастер? Выложите свои услуги с ценами бесплатно: /usluga');
}
demo.post('/bot/say', express.json(), async (req, res) => {
  const text = String(req.body.text || '').slice(0, 4000);
  const contact = req.body.contact ? { phone_number: MASTER_PHONE, user_id: MASTER.id } : undefined;
  if (contact) delete keys[MASTER.id];
  post(MASTER.id, { mine: contact ? `Номер +${MASTER_PHONE}` : text });
  await say(contact ? { contact } : { text });
  res.json({ ok: true });
});
// Фото: своё файлом или пробное — нарисованное, чтобы не искать снимки ради пробы.
let photoSeq = 0;
demo.post('/bot/photo', express.raw({ type: 'image/*', limit: '20mb' }), async (req, res) => {
  const [a, b] = [['#f4e3c8', '#c99a5b'], ['#e4ecd8', '#8aa86a'], ['#e5e0f3', '#8f7fc0']][photoSeq % 3];
  const fileId = `tg-${(photoSeq += 1)}`;
  files.set(fileId, Buffer.isBuffer(req.body) && req.body.length ? { type: req.get('content-type'), body: req.body } : drawing(tiles(a, b)));
  post(MASTER.id, { mine: '', photos: [`/api/demo/photo/${fileId}`] });
  await say({ photo: [{ file_id: fileId, width: 800, height: 600 }] });
  res.json({ ok: true });
});

demo.post('/bot/press', express.json(), async (req, res) => {
  const chatId = chatOf(req);
  const message = chats[chatId][Number(req.body.id) - 1];
  if (!message) return res.sendStatus(404);
  // Telegram отдаёт боту текст без разметки.
  const text = message.html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const query = { id: 'demo', data: req.body.data, from: MASTER, message: { chat: { id: chatId }, message_id: message.id, text } };
  if (chatId === MASTER.id) {
    if (await findMaster.onCallback(query, findDeps)) return res.json({ ok: true });
    if (!(await form.onCallback(query, formDeps))) await subscriptions.onCallback(query, formDeps);
  } else if (!(await review.onCallback(query, reviewDeps))) await masterReviews.onCallback(query, reviewDeps);
  return res.json({ ok: true });
});

// WhatsApp заказчицы. «Прошло 10 минут» — чтобы не ждать их на самом деле.
demo.get('/wa/messages', (_req, res) => res.json(waChat));
demo.post('/wa/say', express.json(), async (req, res) => {
  const text = String(req.body.text || '').slice(0, 4000);
  waChat.push({ mine: true, text });
  await findMaster.onMessage({ ...CLIENT, text }, findDeps);
  res.json({ ok: true });
});
demo.post('/wa/later', async (_req, res) => {
  await findMaster.tick(findDeps, { minutes: 0 });
  res.json({ ok: true });
});
demo.get('/wa', (_req, res) => res.sendFile('whatsapp.html', { root: __dirname }));
demo.get('/bot', (_req, res) => res.sendFile('bot.html', { root: __dirname }));
demo.get('/', (_req, res) => res.sendFile('index.html', { root: __dirname }));

const app = express();
app.use('/api/demo', demo);
app.use(express.json());
for (const name of ['home', 'day', 'auth', 'orders', 'vacancies', 'conversations', 'tasks', 'ads', 'masters', 'works', 'mine']) {
  app.use(`/api/${name}`, requireSrc(`routes/${name}.js`));
}
// Кнопки «в Telegram»: вместо настоящего бота — его пробный чат.
app.get('/api/subscribe/:slug/:from?', (req, res) =>
  res.redirect(`/api/demo/bot?who=master&start=${req.params.slug === 'menu' ? '' : `sub_${encodeURIComponent(req.params.slug)}`}`)
);
// «Написать в WhatsApp» — тот же роут, что и на Render, но номер ведёт в пробный чат.
process.env.WA_MASTER_PHONE = CLIENT.phone;
const go = requireSrc('routes/go.js');
app.use('/api/go', (req, res, next) => {
  const redirect = res.redirect.bind(res);
  res.redirect = (code, to) => redirect(code, String(to).replace(/^https:\/\/wa\.me\/\d+/, '/api/demo/wa'));
  go(req, res, next);
});
app.use('/api', (_req, res) => res.status(404).json({ error: 'В пробном режиме этого нет' }));
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message });
});

// Только этот компьютер: снаружи пробный вход без пароля не открыть.
const PORT = 4000;
seed().then(() =>
  app.listen(PORT, 'localhost', () => console.log(`Пробный сервер: откройте http://localhost:5173/api/demo (данные в памяти, порт ${PORT})`))
);
