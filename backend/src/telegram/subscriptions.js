// Подписка на новые вакансии по профессии (исследование 18 октября 2026, см.
// docs/research/2026-10-18-marketing-research.md): человек нашёл одну вакансию,
// позвонил и ушёл — повода вернуться у него не было. Теперь бот раз в час
// присылает свежие вакансии по профессиям, которые человек отметил.
//
// Это публичная часть админского бота: подписаться может кто угодно — по
// ссылке с посадочной страницы (/start sub_<slug>, см. routes/subscribe.js) или
// просто написав боту /start. Админские команды по-прежнему только для админов
// (см. onMessage в bot.js).
//
// Профессии — посадочные страницы с категорией (см. landings.js): у каждой
// есть страница, на которую ведёт «ещё N» в рассылке.
const db = require('../db');
const landings = require('../landings');
const { money } = require('../money');
const { payText } = require('../salaryUnit');
const { tag } = require('../sourceTag');
const { esc } = require('./api');
const { displayPhone } = require('../phone');
const { groupLink, parseStart: splitStart } = require('./groupLink');
const feedStats = require('./feedStats');
const { isRide } = require('./groupSeekers');
const { isSeekerListing } = require('../seekers');
const serviceInvite = require('./serviceInvite');

const PROFESSIONS = landings.filter((l) => l.category);
// Задачи биржи — не профессия, а отдельная подписка для исполнителей: заказчик
// разместил задачу, админ её одобрил — подписчик получает её сразу, а не
// часовой подборкой (см. notifyTask и taskShare.js). Кто откликнулся первым,
// того заказчик и видит первым. В таблице — та же строка категории; у вакансий
// такой категории нет, и часовая подборка её не задевает.
const TASKS = { slug: 'birzha', category: 'Задачи биржи' };
// «🧰 Шабашка на сегодня» — новые заказы (разовая работа на день) каждые 15
// минут. Заменила кнопку «⚡ Задачи биржи»: заказов за неделю — два десятка, а
// задач биржи за всё время — одна (аудит 10 декабря 2026, п.4). Подписка на
// задачи осталась: ссылка sub_birzha с сайта работает, а кто уже подписан,
// видит свою кнопку и может её снять.
const ORDERS = { slug: 'shabashka', category: 'Шабашка на сегодня' };
// «Студентам» — тоже не профессия, а пометка «можно совмещать с учёбой» (см.
// students.js): в подборку идут вакансии с этой пометкой из любой категории.
// Студенты — заметная часть подписчиков из Threads, а своей кнопки у них не было.
const STUDENTS = { slug: 'studentam', category: 'Студентам' };
const bySlug = (slug) =>
  [TASKS, ORDERS, STUDENTS].find((s) => s.slug === slug) || PROFESSIONS.find((p) => p.slug === slug) || null;
const byCategory = (category) =>
  (category === STUDENTS.category ? STUDENTS : PROFESSIONS.find((p) => p.category === category)) || null;

// Шлём днём: с 9:00 до 21:59 по Бишкеку (UTC+6). Ночные вакансии придут
// утренней подборкой — курсор помнит, докуда дошли.
const HOUR_FROM = 9;
const HOUR_TO = 21;
const BISHKEK_OFFSET_H = 6;
const PER_CATEGORY = 5;
const SAMPLE = 3;
const CURSOR_KEY = 'subs:last_vacancy_id';
const EVERY_MS = 60 * 60 * 1000;
// Шабашка — на сегодня: ждать часовой подборки ей долго, работу разбирают за час.
const ORDERS_CURSOR_KEY = 'subs:last_order_id';
const ORDERS_EVERY_MS = 15 * 60 * 1000;
const ORDERS_SHOWN = 8;
// Telegram пускает около 30 сообщений в секунду на бота — держимся ниже.
const PAUSE_MS = 50;

// Воронка подписки в сводке (см. summary.js, аудит 12 ноября 2026): сколько
// пришли по ссылке (sub.start), подписались (sub.new), отписались (sub.off),
// заблокировали бота (sub.blocked) и сколько подборок ушло (sub.digest). RETURNING,
// а не rowCount: так число строк одинаково и у pg, и у PGlite в тестах.
//
// «Подписались» и «отписались» — люди, а не нажатия на профессии: человек,
// отметивший три профессии, — один подписчик, а снятая галочка у того, кто
// остался в боте, — не уход. 21 ноября 2026 сводка по нажатиям писала
// «подписались 27 · отписались 13», будто ушла половина, хотя подписчиков бота
// за день стало на 14 больше.
async function countOf(chatId) {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM subscriptions WHERE chat_id = $1', [chatId]);
  return rows[0].n;
}
async function subscribe(chatId, category) {
  const { rows } = await db.query(
    'INSERT INTO subscriptions (chat_id, category) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING chat_id',
    [chatId, category]
  );
  if (rows.length && (await countOf(chatId)) === 1) await feedStats.bump('sub.new');
}
async function unsubscribe(chatId, category) {
  const { rows } = await db.query('DELETE FROM subscriptions WHERE chat_id = $1 AND category = $2 RETURNING chat_id', [
    chatId,
    category,
  ]);
  if (rows.length && (await countOf(chatId)) === 0) await feedStats.bump('sub.off');
}
// blocked — убираем заблокировавшего бота: это не «отписался», а «ушёл молча».
async function unsubscribeAll(chatId, { blocked = false } = {}) {
  const { rows } = await db.query('DELETE FROM subscriptions WHERE chat_id = $1 RETURNING chat_id', [chatId]);
  if (rows.length) await feedStats.bump(blocked ? 'sub.blocked' : 'sub.off');
}

async function categoriesOf(chatId) {
  const { rows } = await db.query('SELECT category FROM subscriptions WHERE chat_id = $1 ORDER BY created_at, category', [
    chatId,
  ]);
  return rows.map((r) => r.category);
}

function keyboard(chosen) {
  const set = new Set(chosen);
  const buttons = PROFESSIONS.map((p) => ({
    text: `${set.has(p.category) ? '✅ ' : ''}${p.category}`,
    callback_data: `sub:${p.slug}`,
  }));
  const rows = [
    [{ text: `${set.has(ORDERS.category) ? '✅ ' : ''}🧰 Шабашка на сегодня — каждые 15 мин`, callback_data: `sub:${ORDERS.slug}` }],
    // Задачи биржи — только тем, кто уже подписан: снять галочку.
    ...(set.has(TASKS.category)
      ? [[{ text: `✅ ⚡ Задачи биржи — сразу`, callback_data: `sub:${TASKS.slug}` }]]
      : []),
    [{ text: `${set.has(STUDENTS.category) ? '✅ ' : ''}🎓 Студентам`, callback_data: `sub:${STUDENTS.slug}` }],
  ];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  rows.push([serviceInvite.BUTTON]);
  if (set.size) rows.push([{ text: '🔕 Отписаться от всех', callback_data: 'sub:off' }]);
  return { reply_markup: { inline_keyboard: rows } };
}

function menuText(chosen, lead = '') {
  return [
    ...(lead ? [lead, ''] : []),
    '🔔 Новые вакансии — прямо сюда.',
    `Нажмите на свою профессию: раз в час, с ${HOUR_FROM}:00 до ${HOUR_TO}:00, пришлю новые вакансии — и только когда они есть.`,
    'Кесибиңизди тандаңыз — жаңы вакансияларды саат сайын ушул жерге жиберем.',
    '',
    `🧰 Шабашка на сегодня — разовая работа на день: новые заказы пришлю каждые 15 минут, с ${HOUR_FROM}:00 до ${HOUR_TO}:00.`,
    ...(chosen.includes(TASKS.category) ? ['⚡ Задачи биржи — пришлю сразу, как появятся: предложите цену первым.'] : []),
    '',
    chosen.length ? `Сейчас: ${chosen.join(', ')}` : 'Пока ничего не выбрано.',
  ].join('\n');
}

async function showMenu(chatId, { send }, lead = '') {
  const chosen = await categoriesOf(chatId);
  await send(chatId, esc(menuText(chosen, lead)), keyboard(chosen));
}

// Первая рабочая профессия — зовём выложить свои услуги (см. serviceInvite.js). Один раз, а не после каждой.
async function inviteMaster(chatId, profession, before, deps) {
  if (!serviceInvite.TRADES.has(profession.category) || before.some((c) => serviceInvite.TRADES.has(c))) return;
  await serviceInvite.invite(chatId, deps);
}

// Ссылка из группы в бота — прямо в Telegram (см. groupLink.js).
const urlButton = (text, url) => ({ reply_markup: { inline_keyboard: [[{ text, url }]] } });

// Кнопка WhatsApp под постом в группе — через счётчик отклика (см.
// routes/contact.js): /c/<id> у вакансии, /co/<id> у заказа. Работодатели прямо
// просят «жазбай чалгыла», а номер под постом был только текстом (аудит
// 10 декабря 2026, п.3). Номера нет — кнопки нет: писать некуда.
const CONTACT_PATH = { vacancy: 'c', order: 'co' };
function whatsappButton(listingType, id, parsed, siteUrl) {
  const path = CONTACT_PATH[listingType];
  const phone = String((parsed && parsed.phone) || '').replace(/\D/g, '');
  if (!path || !id || !phone || !siteUrl) return null;
  return { text: '💬 Написать в WhatsApp', url: `${siteUrl}/${path}/${id}/telegram` };
}

// Кнопки под постом в Telegram-группе. Команду /subs там знают немногие, а
// кнопку поймёт любой: читает вакансию повара — одним нажатием подписывается на
// «Общепит», читает заказ — на «🧰 Шабашку на сегодня». Над ней — WhatsApp
// работодателя, если номер есть. Без адреса сайта ссылкам некуда вести — кнопок нет.
// opts: bot — имя бота (прямая ссылка), id — номер объявления на сайте.
function groupButton(listingType, parsed, siteUrl, { bot = null, id = null } = {}) {
  if (!siteUrl) return undefined;
  const rows = [];
  const write = whatsappButton(listingType, id, parsed, siteUrl);
  if (write) rows.push([write]);
  if (listingType === 'vacancy') {
    const profession = parsed ? byCategory(parsed.category) : null;
    const known = profession && profession !== STUDENTS;
    rows.push([
      {
        text: known ? `🔔 Получать вакансии «${profession.category}»` : '🔔 Получать новые вакансии',
        url: groupLink(siteUrl, known ? profession.slug : 'menu', { bot }),
      },
    ]);
  }
  if (listingType === 'order' && !isRide({ parsed })) {
    rows.push([{ text: '🔔 Получать шабашку на сегодня', url: groupLink(siteUrl, ORDERS.slug, { bot }) }]);
  }
  return rows.length ? { reply_markup: { inline_keyboard: rows } } : undefined;
}

// Команды подписки в группе. Подписка живёт в личке: в группе новые вакансии
// приходили бы всем сразу. Поэтому бот объясняет, куда нажать, — простыми
// словами: в группе много взрослых людей, им непонятно слово «рассылка».
const GROUP_COMMAND = /^\/(start|subs|stop)(?:@(\w+))?(?:\s|$)/i;

async function onGroupMessage(message, deps) {
  const match = String(message.text || '').trim().match(GROUP_COMMAND);
  if (!match) return false;
  const name = deps.botName ? await deps.botName().catch(() => null) : null;
  if (match[2] && name && match[2].toLowerCase() !== String(name).toLowerCase()) return false;
  const stop = match[1].toLowerCase() === 'stop';
  const text = stop
    ? '🔕 Отписаться можно в личке бота: нажмите «📲 Открыть бота» и отправьте /stop.'
    : [
        '🔔 Новые вакансии могут приходить вам прямо в Telegram — бесплатно.',
        '',
        '1. Нажмите кнопку «📲 Открыть бота» 👇',
        '2. Нажмите «Запустить»',
        '3. Выберите свою работу — готово!',
      ].join('\n');
  await deps.send(message.chat.id, esc(text), {
    reply_to_message_id: message.message_id,
    allow_sending_without_reply: true,
    ...urlButton('📲 Открыть бота', groupLink(deps.siteUrl, 'menu', { bot: name, from: 'r' })),
  });
  return true;
}

// Сообщение в личке. true — наше, дальше не разбирать. admin — у админа
// /start показывает его справку, поэтому ему здесь только подписка по ссылке.
// В группе — только ответ на команды подписки (см. onGroupMessage).
async function onMessage(message, deps, { admin = false } = {}) {
  if (!message) return false;
  if (message.chat.type === 'group' || message.chat.type === 'supergroup') return onGroupMessage(message, deps);
  if (message.chat.type !== 'private') return false;
  const chatId = message.chat.id;
  const text = String(message.text || '').trim();

  const link = text.match(/^\/start\s+sub_([\w-]+)$/);
  if (link) {
    await feedStats.bump('sub.start');
    const { slug, from } = splitStart(link[1], (raw) => Boolean(bySlug(raw)));
    // Пришёл по прямой ссылке из группы (см. groupLink): это и есть переход —
    // сайт его больше не видит.
    if (from) {
      await feedStats.bump('sub.click.telegram');
      await feedStats.bump(`sub.group.${from}`);
    }
    const profession = bySlug(slug);
    const before = await categoriesOf(chatId);
    if (profession) await subscribe(chatId, profession.category);
    await showMenu(chatId, deps, profession ? `✅ Подписал: ${profession.category}` : '');
    if (profession) {
      await sample(chatId, profession, deps);
      await inviteMaster(chatId, profession, before, deps);
    }
    return true;
  }
  if (text === '/subs' || (!admin && text === '/start')) {
    await showMenu(chatId, deps);
    return true;
  }
  if (text === '/stop') {
    await unsubscribeAll(chatId);
    await deps.send(chatId, 'Отписал от всего: вакансий и задач больше не пришлю. Вернуться — /start.');
    return true;
  }
  return false;
}

// Сразу после подписки — несколько последних вакансий по ней. Иначе человек
// нажимал кнопку и до следующего часа не видел ничего, кроме галочки, — и не
// понимал, что именно будет приходить. Пусто — молчим: меню уже ответило.
async function sample(chatId, profession, deps) {
  if (profession === TASKS) return;
  if (profession === ORDERS) {
    const orders = (await freshOrders({ limit: SAMPLE * 3 })).filter(isJob).slice(0, SAMPLE);
    if (!orders.length) return;
    await deps.send(
      chatId,
      ['Последние заказы — <b>Шабашка на сегодня</b>:', ...orders.map((o) => orderLine(o, deps))].join('\n\n')
    );
    return;
  }
  const students = profession === STUDENTS;
  const { rows } = await db.query(
    `SELECT id, title, city, salary_min, whatsapp_phone FROM vacancies
      WHERE status = 'open' AND ${students ? 'for_students' : 'category = $2'}
      ORDER BY id DESC LIMIT $1`,
    students ? [SAMPLE] : [SAMPLE, profession.category]
  );
  if (!rows.length) return;
  await deps.send(
    chatId,
    [`Последние вакансии — <b>${esc(profession.category)}</b>:`, ...rows.map((v) => vacancyLine(v, deps))].join('\n\n')
  );
}

// Кнопка под меню. true — наша.
async function onCallback(query, deps) {
  const { answer, edit } = deps;
  const data = String(query.data || '');
  if (!data.startsWith('sub:')) return false;
  const chatId = query.message.chat.id;
  const slug = data.slice(4);

  let note = '';
  let added = null;
  let before = [];
  if (slug === 'off') {
    await unsubscribeAll(chatId);
    note = 'Отписал от всех';
  } else {
    const profession = bySlug(slug);
    if (!profession) {
      await answer(query.id, 'Такой подписки уже нет');
      return true;
    }
    before = await categoriesOf(chatId);
    if (before.includes(profession.category)) {
      await unsubscribe(chatId, profession.category);
      note = `Отписал: ${profession.category}`;
    } else {
      await subscribe(chatId, profession.category);
      note = `Подписал: ${profession.category}`;
      added = profession;
    }
  }
  await answer(query.id, note);
  const chosen = await categoriesOf(chatId);
  await edit(chatId, query.message.message_id, keyboard(chosen));
  if (added) {
    await sample(chatId, added, deps);
    await inviteMaster(chatId, added, before, deps);
  }
  return true;
}

const bishkekHour = (now) => (now.getUTCHours() + BISHKEK_OFFSET_H) % 24;

async function readCursor(key = CURSOR_KEY) {
  const { rows } = await db.query('SELECT value FROM app_settings WHERE key = $1', [key]);
  return rows[0] ? Number(rows[0].value) : null;
}
const writeCursor = (id, key = CURSOR_KEY) =>
  db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, String(id)]
  );

// Ссылка тегом: в тексте — чистый адрес, а в самой ссылке — метка бота (см.
// sourceTag.js), чтобы Метрика отличала заходы из подборки от прямых.
const linkTo = (url, pretty) => `<a href="${esc(tag(url, 'bot'))}">${esc(pretty(url))}</a>`;

// Номер — прямо в строке: Telegram делает его нажимаемым, позвонить можно не
// уходя из бота. Работодатели просят «жазбай чалгыла» (звоните, не пишите), а
// номера в подборке не было (аудит 10 декабря 2026, п.3). Рядом «💬 WhatsApp» —
// через счётчик отклика (см. routes/contact.js и /c/:id/:from в netlify.toml).
// Нет номера — нет ни строки, ни кнопки: писать некуда, карточка по ссылке рядом.
function vacancyLine(v, { siteUrl, pretty }) {
  const sum = payText('vacancy', v.salary_min);
  const pay = sum ? `, ${sum}` : '';
  const shown = displayPhone(v.whatsapp_phone);
  const contact = shown
    ? `\n📞 ${esc(shown)} · <a href="${esc(`${siteUrl}/c/${v.id}/digest`)}">💬 WhatsApp</a>`
    : '';
  return `• ${esc(v.title)} — ${esc(v.city)}${pay}${contact}\n${linkTo(`${siteUrl}/vacancies/${v.id}`, pretty)}`;
}

function digestText(sections, deps) {
  const parts = ['🔔 <b>Новые вакансии</b>'];
  for (const { category, items } of sections) {
    const shown = items.slice(0, PER_CATEGORY);
    const lines = [`<b>${esc(category)}</b>`, ...shown.map((v) => vacancyLine(v, deps))];
    const rest = items.length - shown.length;
    const page = byCategory(category);
    if (rest > 0 && page) lines.push(`Ещё ${rest} — ${linkTo(`${deps.siteUrl}/rabota/${page.slug}`, deps.pretty)}`);
    parts.push(lines.join('\n'));
  }
  parts.push('Настроить профессии — /subs, отписаться — /stop');
  return parts.join('\n\n');
}

// Один проход рассылки. null — не время (ночь); иначе { sent, removed }.
// Каждому подписчику — одно сообщение по всем его профессиям, свежие вакансии
// первыми. Заблокировал бота — подписку убираем: слать ему больше некуда.
async function digest({ now = new Date(), pause = (ms) => new Promise((r) => setTimeout(r, ms)), ...deps }) {
  const hour = bishkekHour(now);
  if (hour < HOUR_FROM || hour > HOUR_TO) return null;

  const { rows: top } = await db.query('SELECT COALESCE(MAX(id), 0)::int AS id FROM vacancies');
  const maxId = top[0].id;
  const cursor = await readCursor();
  // Первый запуск только запоминает, докуда дошли: прошлые вакансии не шлём.
  if (cursor === null) {
    await writeCursor(maxId);
    return { sent: 0, removed: 0 };
  }

  const { rows: subscriptions } = await db.query('SELECT chat_id, category FROM subscriptions');
  const categories = [...new Set(subscriptions.map((s) => s.category))];
  const fresh = new Map();
  const add = (key, v) => fresh.set(key, [...(fresh.get(key) || []), v]);
  const students = categories.includes(STUDENTS.category);
  if (categories.length) {
    const { rows } = await db.query(
      `SELECT id, title, city, salary_min, whatsapp_phone, category, for_students FROM vacancies
        WHERE id > $1 AND id <= $2 AND status = 'open' AND (category = ANY($3::text[]) OR ($4 AND for_students))
        ORDER BY id DESC`,
      [cursor, maxId, categories, students]
    );
    for (const v of rows) {
      if (categories.includes(v.category)) add(v.category, v);
      if (students && v.for_students) add(STUDENTS.category, v);
    }
  }

  const chats = new Map();
  for (const { chat_id: chatId, category } of subscriptions) {
    if (fresh.has(category)) chats.set(chatId, [...(chats.get(chatId) || []), category]);
  }

  let sent = 0;
  let removed = 0;
  for (const [chatId, list] of chats) {
    // «Студентам» — последним и без вакансий, которые уже есть выше по
    // профессии: подписанный на «Общепит» и «Студентам» не получит одну
    // вакансию дважды в одном сообщении.
    const seen = new Set();
    const sections = [];
    for (const category of [...list].sort((a, b) => (a === STUDENTS.category) - (b === STUDENTS.category))) {
      const items = fresh.get(category).filter((v) => !seen.has(v.id));
      items.forEach((v) => seen.add(v.id));
      if (items.length) sections.push({ category, items });
    }
    if (!sections.length) continue;
    try {
      await deps.send(chatId, digestText(sections, deps));
      sent += 1;
    } catch (err) {
      if (/Forbidden|chat not found|user is deactivated/i.test(err.message)) {
        await unsubscribeAll(chatId, { blocked: true });
        removed += 1;
      } else {
        console.error(`[подписка] ${chatId}:`, err.message);
      }
    }
    await pause(PAUSE_MS);
  }
  await writeCursor(maxId);
  await feedStats.bump('sub.digest', sent);
  if (sent || removed) console.log(`[подписка] разослал: ${sent}, убрал заблокировавших: ${removed}`);
  return { sent, removed };
}

// Заказ — как вакансия в подборке (см. vacancyLine): номер прямо в строке и
// «💬 WhatsApp» через счётчик отклика (/co/<id>/digest, см. routes/contact.js).
function orderLine(o, { siteUrl, pretty }) {
  const pay = o.budget ? `, ${money(o.budget)} сом` : '';
  const shown = displayPhone(o.whatsapp_phone);
  const contact = shown
    ? `\n📞 ${esc(shown)} · <a href="${esc(`${siteUrl}/co/${o.id}/digest`)}">💬 WhatsApp</a>`
    : '';
  return `• ${esc(o.title)} — ${esc(o.city)}${pay}${contact}\n${linkTo(`${siteUrl}/orders/${o.id}`, pretty)}`;
}

function ordersText(orders, deps) {
  const shown = orders.slice(0, ORDERS_SHOWN);
  const rest = orders.length - shown.length;
  return [
    '🧰 <b>Шабашка на сегодня</b>',
    ...shown.map((o) => orderLine(o, deps)),
    ...(rest > 0 ? [`Ещё ${rest} — ${linkTo(`${deps.siteUrl}/orders`, deps.pretty)}`] : []),
    'Настроить подписки — /subs, отписаться — /stop',
  ].join('\n\n');
}

// Попутка и «Ищу работу» (человек подал на сайте «заказ» на самого себя) — не
// заказы: тем, кто сам ищет шабашку, такое слать незачем.
const isJob = (o) => !isRide({ parsed: o }) && !isSeekerListing(o);

const freshOrdersSql = `SELECT id, title, description, category, city, budget, whatsapp_phone FROM orders
  WHERE status = 'open' AND NOT is_example`;

async function freshOrders({ limit }) {
  const { rows } = await db.query(`${freshOrdersSql} ORDER BY id DESC LIMIT $1`, [limit]);
  return rows;
}

// Один проход рассылки заказов: как digest, только раз в 15 минут и одно и то
// же сообщение всем подписанным. Попутки и соискатели — не работа (см. isJob).
// null — не время (ночь); иначе { sent, removed }.
async function ordersDigest({ now = new Date(), pause = (ms) => new Promise((r) => setTimeout(r, ms)), ...deps }) {
  const hour = bishkekHour(now);
  if (hour < HOUR_FROM || hour > HOUR_TO) return null;

  const { rows: top } = await db.query('SELECT COALESCE(MAX(id), 0)::int AS id FROM orders');
  const maxId = top[0].id;
  const cursor = await readCursor(ORDERS_CURSOR_KEY);
  if (cursor === null) {
    await writeCursor(maxId, ORDERS_CURSOR_KEY);
    return { sent: 0, removed: 0 };
  }

  const { rows: subscribers } = await db.query('SELECT chat_id FROM subscriptions WHERE category = $1', [
    ORDERS.category,
  ]);
  let orders = [];
  if (subscribers.length && maxId > cursor) {
    const { rows } = await db.query(`${freshOrdersSql} AND id > $1 AND id <= $2 ORDER BY id DESC`, [cursor, maxId]);
    orders = rows.filter(isJob);
  }

  let sent = 0;
  let removed = 0;
  if (orders.length) {
    const text = ordersText(orders, deps);
    for (const { chat_id: chatId } of subscribers) {
      try {
        await deps.send(chatId, text);
        sent += 1;
      } catch (err) {
        if (/Forbidden|chat not found|user is deactivated/i.test(err.message)) {
          await unsubscribeAll(chatId, { blocked: true });
          removed += 1;
        } else {
          console.error(`[подписка] шабашка → ${chatId}:`, err.message);
        }
      }
      await pause(PAUSE_MS);
    }
  }
  if (maxId !== cursor) await writeCursor(maxId, ORDERS_CURSOR_KEY);
  if (sent) await feedStats.bump('sub.digest', sent);
  if (sent || removed) console.log(`[подписка] шабашка: разослал ${sent}, убрал заблокировавших ${removed}`);
  return { sent, removed };
}

function taskText(task, { siteUrl, pretty }) {
  const pay = task.budget ? `💰 ${money(task.budget)} сом` : '💰 цену предлагаете вы';
  const where = task.work_format === 'online' ? 'удалённо' : task.city;
  const about = String(task.description || '').trim();
  const short = about.length > 300 ? `${about.slice(0, 300).replace(/\s+\S*$/, '')}…` : about;
  return [
    '⚡ <b>Новая задача на бирже</b>',
    '',
    `<b>${esc(task.title)}</b>`,
    `📍 ${esc(where)} · ${pay}`,
    ...(task.when_text ? [`🗓 ${esc(task.when_text)}`] : []),
    ...(short ? ['', esc(short)] : []),
    '',
    `Предложить цену и срок: ${linkTo(`${siteUrl}/tasks/${task.id}`, pretty)}`,
    '',
    'Настроить подписки — /subs',
  ].join('\n');
}

// Задача биржи — всем подписанным на задачи, сразу и в любое время: её одобрил
// админ, а он не спит по ночам за ботом. { sent, removed } — как у подборки.
async function notifyTask(task, { pause = (ms) => new Promise((r) => setTimeout(r, ms)), ...deps }) {
  const { rows } = await db.query('SELECT chat_id FROM subscriptions WHERE category = $1', [TASKS.category]);
  const text = taskText(task, deps);
  let sent = 0;
  let removed = 0;
  for (const { chat_id: chatId } of rows) {
    try {
      await deps.send(chatId, text);
      sent += 1;
    } catch (err) {
      if (/Forbidden|chat not found|user is deactivated/i.test(err.message)) {
        await unsubscribeAll(chatId, { blocked: true });
        removed += 1;
      } else {
        console.error(`[подписка] задача ${task.id} → ${chatId}:`, err.message);
      }
    }
    await pause(PAUSE_MS);
  }
  return { sent, removed };
}

async function taskSubscribers() {
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM subscriptions WHERE category = $1', [TASKS.category]);
  return rows[0].n;
}

// Для сводки (см. summary.js): сколько людей подписано и на что — по ним видно,
// работают ли кнопки на сайте и строка подписки в Threads (social/subLine.js).
async function stats() {
  const [total, byCategory] = await Promise.all([
    db.query('SELECT COUNT(DISTINCT chat_id)::int AS chats FROM subscriptions'),
    db.query('SELECT category, COUNT(*)::int AS n FROM subscriptions GROUP BY category ORDER BY n DESC, category'),
  ]);
  return { chats: total.rows[0].chats, byCategory: byCategory.rows };
}

function start(deps) {
  const run = () => digest(deps).catch((err) => console.error('[подписка]', err.message));
  setInterval(run, EVERY_MS).unref();
  const runOrders = () => ordersDigest(deps).catch((err) => console.error('[подписка] шабашка:', err.message));
  setInterval(runOrders, ORDERS_EVERY_MS).unref();
}

module.exports = {
  onMessage,
  onCallback,
  digest,
  ordersDigest,
  notifyTask,
  taskSubscribers,
  stats,
  start,
  categoriesOf,
  groupButton,
  PROFESSIONS,
  TASKS,
  ORDERS,
  STUDENTS,
};
