// «🔎 Найти» (src/telegram/findListing.js): админ присылает номер
// объявления, ссылку, телефон или слова — бот находит и даёт «🗑». Пришедшее
// через бота снимается дорогой ldel (сайт, канал, Threads, ссылка на ролик),
// поданное на сайте — только с сайта, со снимком в журнал. База — PGlite.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const blocked = [];
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('telegram/blocklist.js')]: { add: async (phones, reason) => blocked.push({ phones, reason }), DEFAULT_DAYS: 30 },
});
const find = requireSrc('telegram/findListing.js');

const sent = [];
const answers = [];
const edited = [];
const deps = {
  send: async (chatId, text, extra) => sent.push({ chatId, text, extra }),
  answer: async (id, text) => answers.push(text),
  esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  // Закрыть, не удаляя постов, — дорога closeListing.js, у неё свой тест.
  editPost: async (messageId) => edited.push(Number(messageId)),
  postLink: (messageId) => `https://t.me/shabashka/${messageId}`,
  postTexts: async ({ threadsPostId }) => ({
    threads: threadsPostId ? { text: 'Повар, 0700123456', link: 'https://www.threads.com/post/1790' } : null,
    instagram: { text: 'Повар', link: '' },
  }),
  digests: async () => [],
  cancelAd: async () => {},
  url: (type, id) => `https://шабашка.com/${{ vacancy: 'vacancies', order: 'orders', ad: 'ads' }[type]}/${id}`,
};
const message = (text, chatId = 7) => ({ chat: { id: chatId, type: 'private' }, text });
const press = (data, chatId = 7) => ({ id: 'q', data, message: { chat: { id: chatId }, message_id: 1 } });
const buttons = (m) => m.extra.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);

let userId;
const ids = {};
test.before(async () => {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Бот', 'find@test.kg', '+996700007001', 'x', true, 'customer') RETURNING id`
  );
  userId = rows[0].id;
  const vacancy = async (title, phone) =>
    (
      await db.query(
        `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, whatsapp_phone)
         VALUES ($1, $2, 'Описание', 'Общепит', 'gig', 'Бишкек', 'offline', 'no_experience', $3) RETURNING id`,
        [userId, title, phone]
      )
    ).rows[0].id;
  ids.fromBot = await vacancy('Повар в кафе', '+996 700 123-456');
  ids.fromSite = await vacancy('Официант 50% скидка', '+996555000111');
  // Заказ — с тем же номером, что у вакансии: номера у разделов свои.
  ids.order = (
    await db.query(
      `INSERT INTO orders (id, user_id, title, description, category, city, whatsapp_phone)
       VALUES ($2, $1, 'Поклеить обои', 'Описание', 'Ремонт', 'Ош', '+996700999888') RETURNING id`,
      [userId, ids.fromBot]
    )
  ).rows[0].id;
  ids.import = (
    await db.query(
      `INSERT INTO imported_listings (source, status, vacancy_id, channel_message_id, threads_post_id, instagram_media_id)
       VALUES ('channel', 'published', $1, 55, '1790', '1801') RETURNING id`,
      [ids.fromBot]
    )
  ).rows[0].id;
});

test('что прислали: ссылка, номер, телефон или слова', () => {
  assert.deepEqual(find.parseQuery('https://шабашка.com/vacancies/6683'), { type: 'vacancy', id: 6683 });
  assert.deepEqual(find.parseQuery('шабашка.com/orders/12?s=t'), { type: 'order', id: 12 });
  assert.deepEqual(find.parseQuery('6683'), { id: 6683 });
  assert.deepEqual(find.parseQuery('№ 6683'), { id: 6683 });
  assert.deepEqual(find.parseQuery('+996 (700) 123-456'), { phone: '700123456' });
  assert.deepEqual(find.parseQuery('0700 123 456'), { phone: '700123456' });
  assert.deepEqual(find.parseQuery('повар'), { text: 'повар' });
  assert.equal(find.parseQuery(' '), null);
  // Пост в Telegram — нашей группы или той, откуда взяли.
  assert.deepEqual(find.parseQuery('https://t.me/bishkek_jumush/4512'), { post: 't.me/bishkek_jumush/4512' });
  assert.deepEqual(find.parseQuery('t.me/c/1234567/88?single'), { post: 't.me/c/1234567/88' });
  // Вставили объявление целиком — ищем по номеру из него, а не нашлось — по словам.
  assert.deepEqual(find.parseQuery('Керек официант\nтел 0700 123 456 WhatsApp'), {
    phone: '700123456',
    text: 'Керек официант\nтел 0700 123 456 WhatsApp',
  });
});

test('по номеру — и где висит; пришедшее через бота снимает ldel', async () => {
  sent.length = 0;
  assert.equal(await find.onMessage(message(`/find ${ids.fromBot}`), deps), true);
  const [result] = sent;
  assert.match(result.text, /💼 <a href="https:\/\/шабашка\.com\/vacancies\/\d+">Повар в кафе<\/a>/);
  assert.match(result.text, /вакансия № \d+ · Бишкек · \+996 700 123-456 · висит: сайт, канал, Threads, Instagram/);
  assert.ok(buttons(result).includes(`cl:vacancy:${ids.fromBot}`), 'закрыть, не трогая постов, — первой кнопкой');
  assert.ok(buttons(result).includes(`ldel:${ids.import}`), 'отовсюду — той же дорогой, что в «Опубликованном»');
  assert.match(result.text, /🔒 — закрыть: [^\n]*посты и просмотры остаются/);
  // Тот же номер у заказа — тоже в списке: какой из двух снимать, видно по метке.
  assert.match(result.text, new RegExp(`заказ № ${ids.order} · Ош`));
  assert.ok(buttons(result).includes(`fd:del:order:${ids.order}`));

  sent.length = 0;
  await find.onMessage(message(`/find шабашка.com/vacancies/${ids.fromBot}`), deps);
  assert.doesNotMatch(sent[0].text, /заказ/, 'по ссылке — только тот раздел');
});

test('кнопка, потом запрос: телефон и слова; не нашёл — так и говорит', async () => {
  sent.length = 0;
  answers.length = 0;
  assert.equal(await find.onCallback(press('fd:start'), deps), true);
  assert.match(sent[0].text, /Что найти\?/);
  assert.deepEqual(buttons(sent[0]), ['fd:cancel'], 'передумал — есть кнопка');
  assert.equal(await find.onMessage(message('0700 999 888'), deps), true);
  assert.match(sent[1].text, /🧰 .*Поклеить обои.*\nзаказ № \d+ · Ош · \+996700999888 · висит: сайт/);
  assert.deepEqual(
    buttons(sent[1]),
    [`cl:order:${ids.order}`, `fd:del:order:${ids.order}`, 'fd:ban:700999888', 'fd:start', 'm:home'],
    'закрыть; удалить с сайта — своей кнопкой; «закрыть всё с номера», «искать ещё» и меню'
  );

  assert.equal(await find.onMessage(message('просто сообщение'), deps), false, 'без кнопки — не наше');

  sent.length = 0;
  await find.onMessage(message('/find 50%'), deps);
  assert.match(sent[0].text, /Официант 50% скидка/, 'знак % ищется как знак');
  await find.onMessage(message('/find сантехник'), deps);
  assert.match(sent[1].text, /По запросу «сантехник» ничего не нашёл/);

  sent.length = 0;
  await find.onCallback(press('fd:start'), deps);
  assert.equal(await find.onMessage(message('/cancel'), deps), true);
  assert.equal(sent[1].text, 'Ок, отменил.');
});

// 7 ноября 2026 админ искал «нужны 10 парней», а заказ назывался «Требуется
// грузчики срочно - 10 парней» — точная фраза не совпала, и бот ответил «ничего
// не нашёл». Теперь, если фразы целиком нет, ищем по словам: общие слова вроде
// «нужны», «требуется», «срочно» не в счёт, окончания отрезаем.
test('по словам: «нужны 10 парней» находит «Требуется грузчики срочно - 10 парней»', async () => {
  const { rows } = await db.query(
    `INSERT INTO orders (id, user_id, title, description, category, city, whatsapp_phone)
     VALUES (1273, $1, 'Требуется грузчики срочно - 10 парней', 'Описание', 'Грузчики', 'Бишкек', '+996997134078') RETURNING id`,
    [userId]
  );
  const movers = rows[0].id;
  sent.length = 0;
  await find.onMessage(message('/find нужны 10 парней'), deps);
  assert.match(sent[0].text, /Требуется грузчики срочно - 10 парней/);
  assert.equal(buttons(sent[0])[0], `cl:order:${movers}`);

  sent.length = 0;
  await find.onMessage(message('/find грузчик парни'), deps);
  assert.match(sent[0].text, /Требуется грузчики срочно - 10 парней/, 'окончания не мешают');

  sent.length = 0;
  await find.onMessage(message('/find нужны срочно'), deps);
  assert.match(sent[0].text, /ничего не нашёл/, 'одни общие слова — не запрос');

  sent.length = 0;
  await find.onMessage(message('/find повар грузчики'), deps);
  assert.match(sent[0].text, /ничего не нашёл/, 'слова из разных объявлений не складываются');
});

test('поданное на сайте снимается с сайта, со снимком в журнал', async () => {
  sent.length = 0;
  answers.length = 0;
  assert.equal(await find.onCallback(press(`fd:del:vacancy:${ids.fromSite}`), deps), true);
  assert.equal(answers.at(-1), 'Снял с сайта');
  assert.match(sent[0].text, new RegExp(`Вакансия № ${ids.fromSite} снята с сайта\\. В канал и соцсети не уходило`));
  assert.equal((await db.query('SELECT 1 FROM vacancies WHERE id = $1', [ids.fromSite])).rowCount, 0);
  const log = await db.query("SELECT * FROM moderation_log WHERE listing_type = 'vacancy' AND listing_id = $1", [ids.fromSite]);
  assert.equal(log.rows[0].action, 'removed');
  assert.equal(log.rows[0].snapshot.title, 'Официант 50% скидка');

  await find.onCallback(press(`fd:del:vacancy:${ids.fromSite}`), deps);
  assert.equal(answers.at(-1), 'Уже снято');
  assert.equal(await find.onCallback(press('gp:start'), deps), false, 'чужие кнопки не трогаем');
});

// В ролике Instagram обычно три объявления, и id ролика у всех трёх один:
// снимая одно, админ должен знать, что удалить ролик — убрать и соседей.
test('othersInReel: сколько ещё опубликованных в том же ролике', async () => {
  const imports = requireSrc('telegram/imports.js');
  for (const status of ['published', 'published', 'rejected']) {
    await db.query(`INSERT INTO imported_listings (source, status, instagram_media_id) VALUES ('channel', $1, '1801')`, [
      status,
    ]);
  }
  assert.equal(await imports.othersInReel('1801', ids.import), 2, 'снятые не считаем, себя — тоже');
  assert.equal(await imports.othersInReel(null, ids.import), 0);
});

// Владелец 20 декабря 2026: «нажимал Find и вбивал номер и всю информацию, потом
// всё находилось». 19 декабря он набрал номер с опечаткой, и после «ничего не
// нашёл» пришлось снова писать /find.
test('не нашёл — ждёт следующий запрос; объявление целиком при этом не глотает', async () => {
  sent.length = 0;
  await find.onCallback(press('fd:start'), deps);
  assert.equal(await find.onMessage(message('0700 111 222'), deps), true);
  assert.match(sent[1].text, /По запросу номер …111222 ничего не нашёл/);
  assert.deepEqual(buttons(sent[1]), ['fd:start', 'm:home']);
  assert.equal(await find.onMessage(message('0700 999 888'), deps), true, 'второй раз нажимать не надо');
  assert.match(sent[2].text, /Поклеить обои/);

  await find.onMessage(message('/find ничегопохожего'), deps);
  const long = 'Требуется официант в кафе на Моссовете, график два через два, оплата каждый день, звоните';
  assert.equal(await find.onMessage(message(long), deps), false, 'это уже новое объявление, а не запрос');

  answers.length = 0;
  await find.onCallback(press('fd:start'), deps);
  await find.onCallback(press('fd:cancel'), deps);
  assert.equal(answers.at(-1), 'Отменил');
  assert.equal(await find.onMessage(message('повар'), deps), false);
});

test('видно, когда вышло и откуда взято; ищет и в описании, и по посту в Telegram', async () => {
  await db.query("UPDATE imported_listings SET source_link = 'https://t.me/bishkek_jumush/4512' WHERE id = $1", [ids.import]);
  await db.query("UPDATE vacancies SET description = 'Чебуречная возле Ошского рынка' WHERE id = $1", [ids.fromBot]);
  sent.length = 0;
  await find.onMessage(message('/find t.me/bishkek_jumush/4512'), deps);
  assert.match(sent[0].text, /Повар в кафе/);
  assert.match(sent[0].text, /только что · взято из <a href="https:\/\/t\.me\/bishkek_jumush\/4512">@bishkek_jumush<\/a>/);

  // Пост нашей группы — по номеру сообщения; у чужой группы с тем же номером — нет.
  const own = { ...deps, ownPost: (post) => (post.startsWith('t.me/shabashka/') ? Number(post.split('/').pop()) : null) };
  sent.length = 0;
  await find.onMessage(message('/find https://t.me/shabashka/55'), own);
  assert.match(sent[0].text, /Повар в кафе/);
  await find.onMessage(message('/find https://t.me/drugaya_gruppa/55'), own);
  assert.match(sent[1].text, /ничего не нашёл/);

  sent.length = 0;
  await find.onMessage(message('/find чебуречная'), deps);
  assert.match(sent[0].text, /Повар в кафе/, 'в заголовке слова нет, в описании есть');
});

test('узнаёт запрос без кнопки: номер, телефон, ссылка — но не объявление', () => {
  for (const text of ['6683', '№ 6683', '0700 123 456', '+996 (700) 12-34-56', 'https://шабашка.com/vacancies/6683', 't.me/bishkek_jumush/4512']) {
    assert.equal(find.looksLikeQuery(text), true, text);
  }
  for (const text of ['повар', 'Нужен повар, 0700 123 456', 'Вакансия: https://шабашка.com/vacancies/6683 звоните', '', '12']) {
    assert.equal(find.looksLikeQuery(text), false, text);
  }
});

// Люди пишут «я не выкладывал это объявление»: снять одно мало — завтра бот
// возьмёт из группы такое же с тем же номером. С 21 декабря 2026 — закрывает, а не удаляет:
// владелец терял просмотры, удаляя посты.
test('«Закрыть всё с номера»: спрашивает, закрывает открытое и больше не берёт', async () => {
  const add = (title, status) =>
    db.query(
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, whatsapp_phone, status)
       VALUES ($1, $2, 'Описание', 'Общепит', 'gig', 'Бишкек', 'offline', 'no_experience', '+996700123456', $3) RETURNING id`,
      [userId, title, status]
    );
  const open = (await add('Посудомойка', 'open')).rows[0].id;
  const closed = (await add('Бармен', 'closed')).rows[0].id;

  sent.length = 0;
  answers.length = 0;
  edited.length = 0;
  blocked.length = 0;
  await find.onCallback(press('fd:ban:700123456'), deps);
  assert.match(sent[0].text, /Закрыть 2 объявления с номером \+996 700 123 456/);
  assert.deepEqual(buttons(sent[0]), ['fd:banok:700123456', 'fd:cancel']);
  assert.equal(edited.length, 0, 'пока только спросили');

  await find.onCallback(press('fd:banok:700123456'), deps);
  assert.deepEqual(edited, [55], 'пост в группе — «Набор закрыт»');
  const { rows: after } = await db.query('SELECT id, status FROM vacancies WHERE id = ANY($1::int[])', [[ids.fromBot, open, closed]]);
  assert.deepEqual(after.map((row) => row.status), ['closed', 'closed', 'closed'], 'строки на месте: посты ведут на них');
  assert.deepEqual(blocked[0].phones, ['+996700123456']);
  const report = sent.at(-1).text;
  assert.match(report, /Закрыл 2 объявления/);
  assert.match(report, /Повар в кафе[^]*⚠️ В <a href="[^"]*1790">посте Threads<\/a> стоит номер/, 'что осталось руками — сказано');
  assert.doesNotMatch(report, /просмотры не пропадут/, 'удачное не перечисляем');
  assert.deepEqual(buttons(sent.at(-1)), [`cl:th:${ids.import}`]);
  assert.match(report, /30 дней/);
});

test('«Закрыть всё»: платную рекламу называет, а номеру не из Кыргызстана не предлагает', async () => {
  const add = async (title, phone) =>
    (
      await db.query(
        `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, whatsapp_phone)
         VALUES ($1, $2, 'Описание', 'Общепит', 'gig', 'Бишкек', 'offline', 'no_experience', $3) RETURNING id`,
        [userId, title, phone]
      )
    ).rows[0].id;
  const paid = await add('Бариста в кофейню', '+996555777888');
  await db.query("INSERT INTO imported_listings (source, status, vacancy_id, is_ad) VALUES ('telegram', 'published', $1, true)", [paid]);
  await add('Повар в Алматы', '+77011234567');

  sent.length = 0;
  await find.onCallback(press('fd:ban:555777888'), deps);
  assert.match(sent[0].text, /• Бариста в кофейню — 📣 реклама/);

  sent.length = 0;
  await find.onMessage(message('+7 701 123 45 67'), deps);
  await find.onMessage(message('/find +7 701 123 45 67'), deps);
  assert.match(sent.at(-1).text, /Повар в Алматы/);
  assert.ok(!buttons(sent.at(-1)).some((b) => b.startsWith('fd:ban')), 'номер записали бы как +996');
});
