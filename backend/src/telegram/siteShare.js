// Вакансия, поданная на сайте, — в Telegram-группу, Threads и Instagram, так же
// как объявление из чата.
//
// До 12 ноября 2026 она оставалась только на сайте: в соцсети уходили одни
// объявления из чатов, и 99% вакансий Шабашки были чужими (аудит, см.
// docs/research/2026-11-audit.md). Работодателю незачем подавать туда, где его
// никто не увидит, — теперь его вакансию видят все подписчики.
//
// Админ не одобряет каждую, как задачу биржи (см. taskShare.js): ручного времени у
// владельца на это нет. Объявление из чата от незнакомца уходит в соцсети после
// фильтра — вакансия с сайта проходит здесь тот же. До 13 ноября 2026 ещё ждали подтверждённую почту, но подтверждение
// убрали (см. register в routes/auth.js). Ворота:
// - не пример (is_example);
// - фильтр: сетевой найм, номер из чёрного списка, «Ищу работу» (см. held). Форма
//   на сайте отбивает только запрещённое (spam.forbidden): на сайте такая вакансия
//   остаётся, её решает админ, а подписчикам её не рассылаем;
// - не больше DAILY_LIMIT в сутки от одного автора — иначе это уже поток, а не
//   работодатель.
// Ушедшая вакансия получает строку в imported_listings — как объявление из чата.
// По ней «🔎 Найти» в боте снимет её с сайта и из соцсетей.
//
// С 12 декабря 2026 вакансия уходит сама не всегда. Фильтр ловит знакомый спам,
// но новый аккаунт с «заработком в телеграме» и ссылкой проходил его и выходил
// в Threads и Instagram от имени Шабашки. Остаётся только на сайте, если:
// - в тексте ссылка, ник или почта — так уводят людей с сайта;
// - автор новый: его вакансии ещё не уходили в соцсети больше суток назад.
// Постоянные работодатели по-прежнему идут сами — ручного времени на каждую
// вакансию у владельца нет.
//
// До 27 декабря 2026 о каждой такой приходил вопрос «Раздать?»: из 22 вопросов
// владелец на 15 ответил «Не раздавать», на остальные не ответил и попросил
// меньше сообщений. Теперь бот не спрашивает; раздать можно из меню —
// «⋯ Ещё → 💼 Вакансии с сайта» (show).
const db = require('../db');
const spam = require('../spam');
const { isSeekerListing } = require('../seekers');
const blocklist = require('./blocklist');
const feedStats = require('./feedStats');
const { esc } = require('./api');
const { money } = require('../money');

const DAILY_LIMIT = 3;

// Поля в том виде, в каком их ждёт публикация объявления из чата (см.
// publicText в bot.js и shareListing в social/index.js).
const parsedOf = (v) => ({
  listing_type: 'vacancy',
  title: v.title,
  description: v.description,
  category: v.category,
  city: v.city,
  address: v.address || null,
  employment_type: v.employment_type,
  experience: v.experience,
  work_format: v.work_format,
  budget: v.salary_min || null,
  phone: v.whatsapp_phone || null,
  for_students: Boolean(v.for_students),
});

async function sharedToday(userId) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM imported_listings il JOIN vacancies v ON v.id = il.vacancy_id
      WHERE il.source = 'site' AND v.user_id = $1 AND il.created_at > NOW() - INTERVAL '1 day'`,
    [userId]
  );
  return rows[0].n;
}

// Почему не раздаём, или пустая строка.
async function held(v) {
  const text = [v.title, v.description, v.requirements, v.conditions, v.schedule].filter(Boolean).join('\n');
  const found = spam.check(text);
  if (found) return spam.describe(found);
  if (isSeekerListing(v)) return 'ищет работу сам';
  const blocked = await blocklist.blockedIn([text, v.whatsapp_phone].filter(Boolean).join('\n'));
  return blocked ? 'номер в чёрном списке' : '';
}

// Ссылка, ник или почта в тексте: «пишите @…», «t.me/…», «site.com», «a@b.kg».
const LINK =
  /(https?:\/\/|www\.|t\.me\/|wa\.me\/|[\w.-]+@[\w-]+\.[a-z]{2,}|(^|[\s(])@[a-z0-9_]{4,}|\b[a-z0-9-]+\.(com|ru|kg|kz|uz|org|net|io|me|site|online|xyz|info|biz|pro|shop|top|club|link)\b)/i;

const textOf = (v) => [v.title, v.description, v.requirements, v.conditions, v.schedule].filter(Boolean).join('\n');

// Его вакансия уже уходила в соцсети больше суток назад и с тех пор не снята.
async function trusted(userId) {
  const { rows } = await db.query(
    `SELECT 1 FROM imported_listings il JOIN vacancies v ON v.id = il.vacancy_id
      WHERE il.source = 'site' AND il.status = 'published' AND v.user_id = $1
        AND il.created_at < NOW() - INTERVAL '1 day'
      LIMIT 1`,
    [userId]
  );
  return rows.length > 0;
}

// Почему вакансию сперва смотрит админ, или пустая строка.
async function reviewReason(v) {
  if (LINK.test(textOf(v))) return 'в тексте ссылка, ник или почта';
  if (!(await trusted(v.user_id))) return 'новый работодатель';
  return '';
}

// Строка импорта и раздача. Одна вакансия — одна раздача: двойное нажатие или
// два админа не выложат её дважды.
const inFlight = new Set();
async function publish(vacancy, deps) {
  if (inFlight.has(vacancy.id)) return false;
  inFlight.add(vacancy.id);
  try {
    const parsed = parsedOf(vacancy);
    const { rows } = await db.query(
      `INSERT INTO imported_listings (source, parsed, status, published_at, vacancy_id)
       SELECT 'site', $1, 'published', NOW(), $2
        WHERE NOT EXISTS (SELECT 1 FROM imported_listings WHERE vacancy_id = $2)
       RETURNING id`,
      [JSON.stringify(parsed), vacancy.id]
    );
    if (!rows.length) return false;
    await deps.spread(rows[0].id, parsed, vacancy);
    await feedStats.bump('site.shared');
    return true;
  } finally {
    inFlight.delete(vacancy.id);
  }
}

function cardText(v, why, deps) {
  const pay = v.salary_min ? `${money(v.salary_min)} сом` : 'зарплата не указана';
  const description = String(v.description || '').trim();
  return [
    `💼 <b>Вакансия с сайта</b> · #${v.id}`,
    '',
    `<b>${esc(v.title)}</b>`,
    `${esc(v.category || '—')} · ${esc(v.city || '—')} · 💰 ${esc(pay)}`,
    '',
    esc(description.length > 700 ? `${description.slice(0, 700)}…` : description),
    '',
    ...(why ? [`Почему не ушла сама: ${esc(why)}`] : []),
    ...(deps.link ? [esc(deps.pretty ? deps.pretty(deps.link(v.id)) : deps.link(v.id))] : []),
    '',
    'Раздать в Telegram-группу, Threads и Instagram? На сайте она уже есть.',
  ].join('\n');
}

const keyboard = (id) => ({
  reply_markup: {
    inline_keyboard: [
      [{ text: '📣 Раздать', callback_data: `sv:share:${id}` }],
    ],
  },
});

// Открытые вакансии с сайта, которые в соцсети не уходили, — карточками тому, кто
// открыл их в меню. Сколько показали.
const SHOW_MAX = 5;
const SHOW_DAYS = 14;
async function show(chatId, deps) {
  const { rows } = await db.query(
    `SELECT v.* FROM vacancies v
      WHERE v.status = 'open' AND NOT v.is_example AND v.created_at > NOW() - make_interval(days => $1)
        AND NOT EXISTS (SELECT 1 FROM imported_listings il WHERE il.vacancy_id = v.id)
      ORDER BY v.id DESC LIMIT $2`,
    [SHOW_DAYS, SHOW_MAX]
  );
  for (const vacancy of rows) {
    const why = (await held(vacancy)) || (await reviewReason(vacancy));
    await deps.send(chatId, cardText(vacancy, why, deps), keyboard(vacancy.id));
  }
  return rows.length;
}

// true — раздали. Ошибку не бросаем: вакансия уже на сайте, и сбой Telegram или
// Meta не должен превращаться в ошибку размещения у работодателя.
// deps.review — новых и со ссылками не раздаём (см. reviewReason); без него
// (старые вызовы) раздаём, как раньше.
async function share(vacancy, deps) {
  try {
    if (vacancy.is_example) return false;
    const why = await held(vacancy);
    if (why) {
      console.log(`[вакансии с сайта] ${vacancy.id} не раздаю: ${why}`);
      await feedStats.bump('site.held');
      return false;
    }
    if ((await sharedToday(vacancy.user_id)) >= DAILY_LIMIT) return false;
    if (deps.review) {
      if (await reviewReason(vacancy)) {
        await feedStats.bump('site.review');
        return false;
      }
    }
    return await publish(vacancy, deps);
  } catch (err) {
    console.error(`[вакансии с сайта] ${vacancy.id} не раздал:`, err.message);
    return false;
  }
}

// Кнопки под карточкой. true — наша. «Не раздавать» — у карточек, присланных
// раньше.
async function onCallback(query, deps) {
  const [scope, action, rawId] = String(query.data || '').split(':');
  if (scope !== 'sv') return false;
  const id = Number(rawId);
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;
  const base = query.message.text ? esc(query.message.text) : '';
  const finish = (note) => deps.edit(chatId, messageId, `${base}\n\n${note}`);

  if (action === 'skip') {
    await deps.answer(query.id, 'Не раздаю — вакансия остаётся на сайте');
    await finish('🙈 Не раздавали — вакансия только на сайте.');
    return true;
  }
  if (action !== 'share') return false;

  const { rows } = await db.query('SELECT * FROM vacancies WHERE id = $1', [id]);
  const vacancy = rows[0];
  if (!vacancy || vacancy.status !== 'open') {
    await deps.answer(query.id, 'Вакансия уже закрыта или снята');
    await finish('ℹ️ Раздавать не стал: вакансия уже закрыта или снята.');
    return true;
  }
  try {
    const done = await publish(vacancy, deps);
    await deps.answer(query.id, done ? 'Раздаю' : 'Уже раздана');
    await finish(done ? '📣 Раздал в группу, Threads и Instagram.' : 'ℹ️ Её уже раздали.');
  } catch (err) {
    await deps.answer(query.id, 'Не вышло');
    await finish(`⚠️ Не раздал: ${esc(err.message)}`);
  }
  return true;
}

module.exports = { share, show, onCallback, reviewReason, DAILY_LIMIT };
