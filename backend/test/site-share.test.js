// Вакансия, поданная на сайте, раньше оставалась только на сайте: в группу,
// Threads и Instagram уходили одни объявления из чатов (аудит 12 ноября 2026, см.
// docs/research/2026-11-audit.md). Своих вакансий поэтому почти не было —
// работодателю незачем подавать туда, где его никто не увидит. Теперь бот
// раздаёт её так же, как объявление из чата (src/telegram/siteShare.js). База — PGlite.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const siteShare = requireSrc('telegram/siteShare.js');
const feedStats = requireSrc('telegram/feedStats.js');

const spread = [];
const deps = { spread: async (importId, parsed, vacancy) => spread.push({ importId, parsed, vacancy }) };

let userId;
let otherId;
test.before(async () => {
  // Эти колонки добавляет не schema.sql, а db/index.js при старте.
  await db.query('ALTER TABLE vacancies ADD COLUMN IF NOT EXISTS for_students BOOLEAN NOT NULL DEFAULT false');
  await db.query('ALTER TABLE vacancies ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false');
  const user = (email, phone) =>
    db.query(
      `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
       VALUES ('Работодатель', $1, $2, 'x', true, 'customer') RETURNING id`,
      [email, phone]
    );
  userId = (await user('boss@test.kg', '+996700007001')).rows[0].id;
  otherId = (await user('boss2@test.kg', '+996700007002')).rows[0].id;
});

const vacancy = async (title, owner = userId, extra = {}) =>
  (
    await db.query(
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience,
                              salary_min, whatsapp_phone, is_example)
       VALUES ($1, $2, 'Работа в кафе', 'Общепит', 'full_time', 'Бишкек', 'offline', 'no_experience', 40000,
               '+996 555 11 22 33', $3) RETURNING *`,
      [owner, title, Boolean(extra.is_example)]
    )
  ).rows[0];

test('вакансия с сайта уходит в группу и соцсети, её можно снять через бота', async () => {
  const v = await vacancy('Повар');
  const before = (await feedStats.day())['site.shared'] || 0;
  assert.equal(await siteShare.share(v, deps), true);
  assert.equal(spread.length, 1);
  const { importId, parsed, vacancy: shared } = spread[0];
  assert.equal(shared.id, v.id);
  assert.deepEqual(
    { title: parsed.title, category: parsed.category, city: parsed.city, budget: parsed.budget, phone: parsed.phone },
    { title: 'Повар', category: 'Общепит', city: 'Бишкек', budget: 40000, phone: '+996 555 11 22 33' }
  );
  assert.equal(parsed.listing_type, 'vacancy');
  // Строка импорта — та же, что у объявлений из чатов: по ней «🔎 Найти»
  // в боте найдёт и снимет вакансию с сайта и из соцсетей.
  const { rows } = await db.query('SELECT source, status, vacancy_id FROM imported_listings WHERE id = $1', [importId]);
  assert.deepEqual(rows[0], { source: 'site', status: 'published', vacancy_id: v.id });
  assert.equal(((await feedStats.day())['site.shared'] || 0) - before, 1);
});

test('пример не раздаём', async () => {
  spread.length = 0;
  assert.equal(await siteShare.share(await vacancy('Пример', userId, { is_example: true }), deps), false);
  assert.equal(spread.length, 0);
});

test('не больше трёх в сутки от одного автора — иначе это уже поток', async () => {
  spread.length = 0;
  // Одна уже ушла в первом тесте.
  assert.equal(await siteShare.share(await vacancy('Бариста'), deps), true);
  assert.equal(await siteShare.share(await vacancy('Кассир'), deps), true);
  assert.equal(await siteShare.share(await vacancy('Мойщик'), deps), false);
  assert.equal(spread.length, 2);
  // У другого автора своя норма.
  assert.equal(await siteShare.share(await vacancy('Грузчик', otherId), deps), true);
});

test('сбой раздачи не роняет размещение', async () => {
  const failing = { spread: async () => { throw new Error('Telegram недоступен'); } };
  assert.equal(await siteShare.share(await vacancy('Курьер', otherId), failing), false);
});

// Ревью 3 декабря 2026: сетевой найм и «Ищу работу», поданные на сайте, уходили в
// Threads и группу — форма отбивает только запрещённое (spam.forbidden), остальное
// решает админ. На сайте они и остаются, а раздавать их подписчикам незачем.
test('сетевой найм, номер из чёрного списка и соискателя не раздаём', async () => {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Третий', 'boss3@test.kg', '+996700007003', 'x', true, 'customer') RETURNING id`
  );
  const owner = rows[0].id;
  spread.length = 0;
  const before = await feedStats.day();

  const mlm = { ...(await vacancy('Партнёр', owner)), conditions: 'MLM проект, финансовая независимость за полгода, пиши в лс' };
  assert.equal(await siteShare.share(mlm, deps), false);
  assert.equal(await siteShare.share(await vacancy('Ищу работу швеёй', owner), deps), false);

  const blocklist = requireSrc('telegram/blocklist.js');
  await blocklist.add(['+996555990011'], 'спам');
  assert.equal(await siteShare.share({ ...(await vacancy('Повар', owner)), whatsapp_phone: '+996 555 99 00 11' }, deps), false);

  assert.equal(spread.length, 0);
  const after = await feedStats.day();
  assert.equal((after['site.held'] || 0) - (before['site.held'] || 0), 3);
  // Норму автора придержанное не тратит.
  assert.equal(await siteShare.share(await vacancy('Пекарь', owner), deps), true);
});

// 12 декабря 2026: новый аккаунт со ссылкой в тексте проходил фильтр и выходил в
// Threads и Instagram от имени Шабашки. Теперь новых работодателей и вакансии со
// ссылками сперва видит админ — карточкой с кнопками.
//
// 27 декабря 2026: вопрос «раздать?» приходил на каждую, владелец ни разу не нажал «Раздать» и попросил меньше
// сообщений. Теперь такая вакансия молча остаётся на сайте, а карточки открываются из меню.
test('новый автор и ссылка — без вопроса, раздача только из меню', async () => {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Новый', 'boss4@test.kg', '+996700007004', 'x', true, 'customer') RETURNING id`
  );
  const owner = rows[0].id;
  const cards = [];
  const answers = [];
  const edits = [];
  spread.length = 0;
  const reviewDeps = {
    ...deps,
    review: true,
    adminIds: [1, 2],
    send: async (chatId, text, extra) => cards.push({ chatId, text, extra }),
    answer: async (_id, text) => answers.push(text),
    edit: async (_c, _m, text) => edits.push(text),
    link: (id) => `https://site.test/vacancies/${id}`,
  };

  const first = await vacancy('Официант', owner);
  assert.equal(await siteShare.share(first, reviewDeps), false, 'новый автор сам не уходит');
  assert.equal(spread.length, 0);
  assert.equal(cards.length, 0, 'сам бот не спрашивает');

  await db.query('UPDATE vacancies SET created_at = created_at - INTERVAL \'30 days\' WHERE id <> $1', [first.id]);
  assert.equal(await siteShare.show(1, reviewDeps), 1);
  assert.deepEqual(cards.map((c) => c.chatId), [1], 'только тому, кто открыл');
  assert.match(cards[0].text, /Официант/);
  assert.match(cards[0].text, /новый работодатель/);
  assert.deepEqual(cards[0].extra.reply_markup.inline_keyboard, [[{ text: '📣 Раздать', callback_data: `sv:share:${first.id}` }]]);

  const press = (action, id) =>
    siteShare.onCallback(
      { id: 'q', data: `sv:${action}:${id}`, message: { chat: { id: 1 }, message_id: 5, text: 'Вакансия с сайта' } },
      reviewDeps
    );
  assert.equal(await press('share', first.id), true);
  assert.equal(spread.length, 1, 'админ нажал — раздали');
  assert.equal(await press('share', first.id), true);
  assert.equal(spread.length, 1, 'второе нажатие не раздаёт дважды');
  assert.match(edits.at(-1), /уже раздали/);

  // Через сутки после первой раздачи автор считается постоянным.
  await db.query(
    `UPDATE imported_listings SET created_at = NOW() - INTERVAL '2 days' WHERE vacancy_id = $1`,
    [first.id]
  );
  assert.equal(await siteShare.share(await vacancy('Бармен', owner), reviewDeps), true, 'постоянный — сам');
  assert.equal(spread.length, 2);

  // Ссылка в тексте — на проверку даже у постоянного.
  cards.length = 0;
  const linked = { ...(await vacancy('Оператор', owner)), conditions: 'Подробнее пишите @hr_manager_kg' };
  assert.equal(await siteShare.share(linked, reviewDeps), false);
  assert.equal(cards.length, 0);
  assert.equal(await siteShare.show(1, reviewDeps), 1, 'розданные в списке не показываем');
  assert.match(cards[0].text, /Оператор/);
  assert.equal(await press('skip', linked.id), true);
  assert.match(edits.at(-1), /Не раздавали/);
  assert.equal(spread.length, 2);

  // Закрытую раздавать уже не стоит.
  await db.query(`UPDATE vacancies SET status = 'closed' WHERE id = $1`, [linked.id]);
  assert.equal(await press('share', linked.id), true);
  assert.match(edits.at(-1), /закрыта или снята/);
  assert.equal(await siteShare.show(1, reviewDeps), 0, 'закрытых в списке нет');
  assert.equal(spread.length, 2);
});

test('что считается ссылкой', async () => {
  const check = (conditions) => siteShare.reviewReason({ title: 'Повар', description: 'Кафе', conditions, user_id: userId });
  for (const text of ['https://x.kg', 'пишите в t.me/job', 'сайт rabota.kg', 'почта hr@firma.kg', 'ник @rabota_bishkek']) {
    assert.equal(await check(text), 'в тексте ссылка, ник или почта', text);
  }
  // userId уже раздавал больше суток назад? Нет — значит «новый», но не «ссылка».
  assert.notEqual(await check('График 5/2, обед за счёт кафе, т.д. 2.5 ставки'), 'в тексте ссылка, ник или почта');
});
