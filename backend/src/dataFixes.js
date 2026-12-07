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

async function run(query) {
  await closeExamples(query);
  await markImported(query);
  await fixPhones(query);
}

module.exports = { run };
