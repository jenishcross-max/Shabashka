const db = require('../db');
const { phonesIn } = require('../phone');

// Номера, с которых в группы шлют мусор.
//
// Сетевой найм в группах пишут одни и те же люди, каждый день новыми словами:
// сегодня «помощник администратора», завтра «оператор в офис», послезавтра
// «работа для студентов». Слова фильтр (см. spam.js) ловит не все, а номер у
// вербовщика один. Поэтому номер, на котором фильтр поймал мусор, бот
// запоминает, и посты с ним из групп дальше не разбирает вовсе — ни слов, ни
// модели. Кнопка «🚫 Спам» под объявлением делает то же руками.
//
// Не навсегда: номер мог достаться другому человеку, а фильтр — ошибиться.
// Касается только постов из групп; присланное админом проходит всегда.

const DEFAULT_DAYS = 30;
// Фильтр без админа блокирует мягче (аудит 10.12, п.6): раньше любое
// срабатывание spam.check закрывало номер на 30 дней, и вместе с вербовщиком
// мог замолчать живой работодатель. Теперь сам бот блокирует только за
// оформление на чужие документы (дроп-схемы) и на неделю. Кнопка «🚫 Спам» у
// админа — по-прежнему на DEFAULT_DAYS: это решение человека.
const AUTO_DAYS = 7;
const AUTO_KINDS = new Set(['drop']);
// Список целиком держим в памяти: постов из групп под сотню в час, и ходить за
// каждым в базу незачем. Перечитываем раз в несколько минут — кнопка у одного
// админа должна сработать и у второго.
const REFRESH_MS = 5 * 60 * 1000;

let cache = new Set();
let loadedAt = 0;

async function load() {
  const { rows } = await db.query('SELECT phone FROM blocked_phones WHERE expires_at > NOW()');
  cache = new Set(rows.map((row) => row.phone));
  loadedAt = Date.now();
}

// Есть ли в тексте номер из списка. Возвращает сам номер — для лога.
async function blockedIn(text) {
  if (Date.now() - loadedAt > REFRESH_MS) {
    await load().catch((err) => console.error('[чёрный список] не прочитать:', err.message));
  }
  return phonesIn(text).find((phone) => cache.has(phone)) || null;
}

// Запомнить номера. Срок продлевается, если номер уже был в списке.
async function add(phones, reason, days = DEFAULT_DAYS) {
  const list = [...new Set((phones || []).filter(Boolean))];
  for (const phone of list) {
    await db.query(
      `INSERT INTO blocked_phones (phone, reason, expires_at)
       VALUES ($1, $2, NOW() + ($3 || ' days')::interval)
       ON CONFLICT (phone) DO UPDATE SET reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at`,
      [phone, String(reason || '').slice(0, 300), String(days)]
    );
    cache.add(phone);
  }
  return list.length;
}

// Убрать номера из списка — кнопка «✅ Не спам» в /spam.
async function remove(phones) {
  const list = [...new Set((phones || []).filter(Boolean))];
  if (!list.length) return 0;
  await db.query('DELETE FROM blocked_phones WHERE phone = ANY($1)', [list]);
  for (const phone of list) cache.delete(phone);
  return list.length;
}

// Номера, у которых сейчас на сайте открытая вакансия или заказ. Такой номер
// бот сам не блокирует: человек уже работает с Шабашкой, и одна неудачная
// формулировка не должна снимать его из групп. Сравниваем по последним
// девяти цифрам — в старых записях номер бывает записан по-разному.
async function withListings(phones) {
  const tails = [...new Set((phones || []).map((phone) => String(phone).replace(/\D/g, '').slice(-9)))].filter(
    (tail) => tail.length === 9
  );
  if (!tails.length) return new Set();
  const { rows } = await db.query(
    `SELECT whatsapp_phone AS phone FROM vacancies
      WHERE status = 'open' AND RIGHT(regexp_replace(COALESCE(whatsapp_phone, ''), '\\D', '', 'g'), 9) = ANY($1)
     UNION
     SELECT whatsapp_phone AS phone FROM orders
      WHERE status = 'open' AND RIGHT(regexp_replace(COALESCE(whatsapp_phone, ''), '\\D', '', 'g'), 9) = ANY($1)`,
    [tails]
  );
  const found = new Set(rows.map((row) => String(row.phone || '').replace(/\D/g, '').slice(-9)));
  return new Set((phones || []).filter((phone) => found.has(String(phone).replace(/\D/g, '').slice(-9))));
}

// Блокировка без админа: только за дроп-схемы, на AUTO_DAYS и не трогая
// номера с открытыми объявлениями. Возвращает, сколько номеров записано.
async function addAuto(phones, reason, kind) {
  if (!AUTO_KINDS.has(kind)) return 0;
  const list = [...new Set((phones || []).filter(Boolean))];
  if (!list.length) return 0;
  const keep = await withListings(list).catch((err) => {
    console.error('[чёрный список] не проверить объявления номера:', err.message);
    // Не смогли проверить — не блокируем: ошибка на стороне вербовщика дешевле.
    return new Set(list);
  });
  const fresh = list.filter((phone) => !keep.has(phone));
  for (const phone of keep) console.log(`[чёрный список] ${phone} не блокирую: у номера открытое объявление`);
  return fresh.length ? add(fresh, reason, AUTO_DAYS) : 0;
}

// Экран «🚫 Чёрный список» (/blocklist): последние записи с причиной и сроком.
async function list(limit = 15) {
  const { rows } = await db.query(
    `SELECT phone, reason, created_at, expires_at FROM blocked_phones
      WHERE expires_at > NOW() ORDER BY created_at DESC LIMIT $1`,
    [limit]
  );
  return rows;
}

async function size() {
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM blocked_phones WHERE expires_at > NOW()');
  return rows[0].n;
}

module.exports = { phonesIn, blockedIn, add, addAuto, withListings, remove, list, size, DEFAULT_DAYS, AUTO_DAYS };
