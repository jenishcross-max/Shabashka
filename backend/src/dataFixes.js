const { isSeekerListing } = require('./seekers');
const { phonesIn } = require('./phone');
const { settlePhones } = require('./telegram/listingPhones');
const { CATEGORIES: SERVICE_CATEGORIES } = require('./serviceRules');
const { unitOf, categoryOf } = require('./serviceText');

// Правки данных при каждом старте (зовёт init в db/index.js). Все запросы можно
// повторять сколько угодно раз: второй проход ничего не меняет.
//
// База передаётся параметром, а не через require('./db') — тест гоняет запросы
// на PGlite в памяти, до боевой базы ему не дотянуться.

// Витринные примеры (is_example, см. demoContent.js) были нужны, пока сайт был
// пустой. К декабрю 2026 настоящих вакансий сотни, а 66 июльских примеров всё
// ещё висели: занимали страницы «Онлайн и на дому», Канта и Таласа и уходили в
// Google разметкой настоящей вакансии. Закрываем: лента, sitemap и посадочные
// показывают только открытое, а у закрытой страницы нет ни разметки, ни индекса.
async function closeExamples(query) {
  let closed = 0;
  for (const table of ['orders', 'vacancies']) {
    const { rows } = await query(`UPDATE ${table} SET status = 'closed' WHERE is_example AND status = 'open' RETURNING id`);
    closed += rows.length;
  }
  if (closed) console.log(`[db] закрыл объявления-примеры: ${closed}`);
}

// Задним числом помечаем то, что опубликовал бот: связи в imported_listings для
// этого есть, а без разметки старые объявления выглядели бы как поданные вручную.
//
// Строка source = 'site' — вакансия, поданная на сайте и розданная в соцсети
// (см. telegram/siteShare.js), а не взятая из чата. До 6 декабря 2026 её тоже
// помечали, и бот закрывал вакансию живого работодателя через 21 день. Снимаем
// пометку, если владелец не админ: объявления из чатов всегда принадлежат ему.
async function markImported(query) {
  await query(
    `UPDATE orders SET is_imported = true WHERE NOT is_imported AND id IN
       (SELECT order_id FROM imported_listings WHERE order_id IS NOT NULL)`
  );
  await query(
    `UPDATE vacancies SET is_imported = true WHERE NOT is_imported AND id IN
       (SELECT vacancy_id FROM imported_listings WHERE vacancy_id IS NOT NULL AND source <> 'site')`
  );
  await query(
    `UPDATE board_posts SET is_imported = true WHERE NOT is_imported AND id IN
       (SELECT board_post_id FROM imported_listings WHERE board_post_id IS NOT NULL)`
  );
  const { rows } = await query(
    `UPDATE vacancies v SET is_imported = false
       FROM users u
      WHERE v.is_imported AND u.id = v.user_id AND u.role <> 'admin'
        AND EXISTS (SELECT 1 FROM imported_listings il WHERE il.vacancy_id = v.id AND il.source = 'site')
      RETURNING v.id`
  );
  if (rows.length) console.log(`[db] вакансии с сайта больше не «из чата»: ${rows.map((r) => r.id).join(', ')}`);
}

// Номера, поданные на сайте без +996 («0500 98-26-35»): кнопка WhatsApp с ними
// не открывалась. Правило то же, что у normalizePhone в phone.js; иностранные
// номера не трогаем.
async function fixPhones(query) {
  const digits = "regexp_replace(whatsapp_phone, '[^0-9]', '', 'g')";
  for (const table of ['orders', 'vacancies']) {
    const { rows } = await query(
      `UPDATE ${table} SET whatsapp_phone = '+996' || right(${digits}, 9)
        WHERE ${digits} ~ '^(996|0)?[0-9]{9}$'
          AND whatsapp_phone <> '+996' || right(${digits}, 9)
        RETURNING id`
    );
    if (rows.length) console.log(`[db] ${table}: номера приведены к +996 — ${rows.length}`);
  }
}

// Карточки из чата, где модель ошиблась (20 декабря 2026): «бала» — парень, а вышло «ребенка» и
// «мальчик». Дальше это держит workerWords.js, а уже вышедшее правим здесь — только пока заголовок
// прежний.
const TITLES = [
  ['vacancies', 9528, 'Нужны 1-2 ребенка для приготовления еды', 'Нужны 1–2 парня разгрузить товар'],
  ['vacancies', 9524, 'Автомойка – нужен 1 мальчик', 'Автомойка – нужен 1 парень'],
  ['orders', 1563, 'Срочно нужен мальчик (старый толчок)', 'Срочно нужен парень (старый толчок)'],
];
// «Ищу работу» среди вакансий и заказов: два из чата, остальные люди подали на сайте (владелец:
// «убери «Ищу работу» из заказов»). Новые не пускает форма (routes/orders.js). Переписал автор
// карточку в настоящий заказ — не трогаем.
const SEEKERS = {
  vacancies: [9527],
  orders: [1567, 1506, 1481, 1457, 1453, 1446, 1433, 1408, 1398, 1101, 857, 355],
};
// Серия «продавец бытовой техники» под двумя десятками номеров (владелец, 20 декабря 2026: «да,
// убери их»). Новые отсеивает spam.js. Оплаченную рекламу не трогаем.
const APPLIANCES = [
  8632, 8634, 8914, 9179, 9220, 9241, 9279, 9336, 9349, 9441, 9443, 9491, 9494, 9505, 9511, 9519, 9526, 9548, 9563,
];

async function fixChatCards(query) {
  for (const [table, id, was, now] of TITLES) {
    await query(
      `UPDATE ${table} SET title = $3, description = replace(description, 'нужен мальчик', 'нужен парень')
        WHERE id = $1 AND title = $2 AND is_imported`,
      [id, was, now]
    );
  }
  for (const [table, ids] of Object.entries(SEEKERS)) {
    const { rows } = await query(
      `SELECT id, title, description FROM ${table} WHERE id = ANY($1::int[]) AND status = 'open'`,
      [ids]
    );
    const closing = rows.filter(isSeekerListing).map((row) => row.id);
    if (!closing.length) continue;
    await query(`UPDATE ${table} SET status = 'closed' WHERE id = ANY($1::int[])`, [closing]);
    console.log(`[db] ${table}: закрыл «Ищу работу» — ${closing.length}`);
  }
  await query(
    `UPDATE vacancies v SET status = 'closed'
      WHERE v.id = ANY($1::int[]) AND v.status = 'open' AND v.is_imported
        AND NOT EXISTS (SELECT 1 FROM imported_listings il WHERE il.vacancy_id = v.id AND il.is_ad)`,
    [APPLIANCES]
  );
}

// Номера карточек из чата, вышедших до 21 декабря 2026, когда бот начал сверять номер с самим
// постом (telegram/listingPhones.js): берём тот, что в посте. Нет его и там (+996 099…) —
// закрываем: звонить некуда. Трогаем только номер, который поставил сам бот: поправленный админом
// с разбором уже не совпадает. Рекламу не трогаем.
const CHECKED_FROM = '2026-12-24';

async function fixChatPhones(query) {
  for (const [table, link] of [
    ['vacancies', 'vacancy_id'],
    ['orders', 'order_id'],
  ]) {
    const { rows } = await query(
      `SELECT c.id, c.whatsapp_phone AS phone, c.description, il.raw_text
         FROM ${table} c
         JOIN LATERAL (
           SELECT raw_text, parsed->>'phone' AS phone FROM imported_listings
            WHERE ${link} = c.id AND source = 'channel' AND raw_text IS NOT NULL ORDER BY id DESC LIMIT 1
         ) il ON il.phone = c.whatsapp_phone
        WHERE c.status = 'open' AND c.is_imported AND c.created_at < $1
          AND NOT EXISTS (SELECT 1 FROM imported_listings ad WHERE ad.${link} = c.id AND ad.is_ad)`,
      [CHECKED_FROM]
    );
    let fixed = 0;
    let closed = 0;
    for (const row of rows) {
      // Из поста с несколькими номерами могло выйти несколько карточек — тогда какой номер чей,
      // знает только разбор.
      const several =
        phonesIn(row.raw_text).length > 1 &&
        (
          await query(
            `SELECT COUNT(DISTINCT parsed->>'title')::int AS n FROM imported_listings WHERE source = 'channel' AND raw_text = $1`,
            [row.raw_text]
          )
        ).rows[0].n > 1;
      const card = { is_listing: true, phone: row.phone, description: row.description };
      const [now] = settlePhones(several ? [card, card] : [card], row.raw_text);
      if (now.phone === row.phone) continue;
      if (now.phone) {
        await query(`UPDATE ${table} SET whatsapp_phone = $2, description = $3 WHERE id = $1`, [row.id, now.phone, now.description]);
        fixed += 1;
      } else {
        await query(`UPDATE ${table} SET status = 'closed' WHERE id = $1`, [row.id]);
        closed += 1;
      }
    }
    if (fixed || closed) console.log(`[db] ${table}: номера сверены с постами — исправил ${fixed}, закрыл без номера ${closed}`);
  }
}

// Услугам, вышедшим до своих рубрик и единиц (23 декабря 2026), — то же, что новым (serviceText.js).
// Узнаём их по рубрике для вещей: после прохода её у услуг не остаётся.
async function sortServices(query) {
  const { rows } = await query(
    // «Другое» есть и у вещей, и у услуг — объявления из чатов в нём перечитываем: список работ растёт.
    "SELECT id, title, description, category, price, price_unit FROM ads WHERE kind = 'service' AND (category <> ALL($1::text[]) OR (is_imported AND category = 'other'))",
    [SERVICE_CATEGORIES]
  );
  let sorted = 0;
  for (const row of rows) {
    const words = `${row.title}\n${row.description}`;
    const category = categoryOf(words);
    const unit = row.price_unit === 'total' ? unitOf(words, row.price) : row.price_unit;
    if (category === row.category && unit === row.price_unit) continue;
    await query('UPDATE ads SET category = $2, price_unit = $3 WHERE id = $1', [row.id, category, unit]);
    sorted += 1;
  }
  if (sorted) console.log(`[db] услуги разложены по своим рубрикам: ${sorted}`);
}

// Услуги из чатов на сайте не нужны (владелец, 24 декабря 2026): их подают сами мастера, с прайсом и проверкой, а
// новые из групп не берёт sourceWatcher.js. Рекламу не трогаем. Открыли карточку снова — updated_at уже новее даты,
// и второй раз мы её не закроем.
const CHAT_SERVICES_BEFORE = '2026-12-25';

async function closeChatServices(query) {
  const { rows } = await query(
    `UPDATE ads SET status = 'closed', updated_at = NOW()
      WHERE kind = 'service' AND is_imported AND status = 'open' AND updated_at < $1
        AND NOT EXISTS (SELECT 1 FROM imported_listings il WHERE il.ad_id = ads.id AND il.is_ad)
      RETURNING id`,
    [CHAT_SERVICES_BEFORE]
  );
  if (rows.length) console.log(`[db] услуги из чатов закрыты: ${rows.map((r) => r.id).join(', ')}`);
}

async function run(query) {
  await closeExamples(query);
  await markImported(query);
  await fixPhones(query);
  await fixChatCards(query);
  await fixChatPhones(query);
  await sortServices(query);
  await closeChatServices(query);
}

module.exports = { run };
