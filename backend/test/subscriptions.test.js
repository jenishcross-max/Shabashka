// Подписка на новые вакансии по профессии в Telegram-боте (исследование
// 18 октября 2026, см. docs/research): человек нашёл работу и ушёл — повода
// вернуться на сайт у него не было. Теперь бот раз в час присылает свежие
// вакансии по выбранным профессиям (src/telegram/subscriptions.js). База — PGlite.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const subs = requireSrc('telegram/subscriptions.js');

const sent = [];
const answers = [];
const edits = [];
const blocked = new Set();
const deps = {
  send: async (chatId, text, extra) => {
    if (blocked.has(chatId)) throw new Error('Telegram sendMessage: Forbidden: bot was blocked by the user');
    sent.push({ chatId, text, extra });
  },
  answer: async (id, text) => answers.push(text),
  edit: async (chatId, messageId, extra) => edits.push(extra),
  siteUrl: 'https://xn--80aaac0cyed.com',
  pretty: (link) => link.replace('https://xn--80aaac0cyed.com', 'шабашка.com'),
  pause: async () => {},
};

const message = (text, chatId = 501) => ({ chat: { id: chatId, type: 'private' }, from: { id: chatId }, text });
const callback = (data, chatId = 501) => ({ id: 'q', data, from: { id: chatId }, message: { chat: { id: chatId }, message_id: 9 } });
const buttons = (extra) => extra.reply_markup.inline_keyboard.flat();
// 10:00 и 23:00 по Бишкеку (UTC+6).
const AT_10 = new Date('2026-10-19T04:00:00Z');
const AT_23 = new Date('2026-10-19T17:00:00Z');

let userId;
test.before(async () => {
  // Пометку «для студентов» добавляет не schema.sql, а db/index.js при старте.
  await db.query('ALTER TABLE vacancies ADD COLUMN IF NOT EXISTS for_students BOOLEAN NOT NULL DEFAULT false');
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Бот', 'subs@test.kg', '+996700006001', 'x', true, 'customer') RETURNING id`
  );
  userId = rows[0].id;
});

const vacancy = async (title, category, status = 'open', salary = null) =>
  (
    await db.query(
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, status, salary_min)
       VALUES ($1, $2, 'Описание', $3, 'gig', 'Бишкек', 'offline', 'no_experience', $4, $5) RETURNING id`,
      [userId, title, category, status, salary]
    )
  ).rows[0].id;

test('ссылка с сайта подписывает сразу, кнопки показывают выбранное', async () => {
  sent.length = 0;
  assert.equal(await subs.onMessage(message('/start sub_obshchepit'), deps), true);
  assert.deepEqual(await subs.categoriesOf(501), ['Общепит']);
  assert.match(sent[0].text, /✅ Подписал: Общепит/);
  assert.match(sent[0].text, /раз в час, с 9:00 до 21:00/);
  assert.equal(buttons(sent[0].extra)[0].text, '🧰 Шабашка на сегодня — каждые 15 мин', 'первая кнопка — шабашка');
  assert.ok(!buttons(sent[0].extra).some((b) => b.callback_data === 'sub:birzha'), 'биржи в меню больше нет');
  assert.doesNotMatch(sent[0].text, /Задачи биржи/);
  const marked = buttons(sent[0].extra).find((b) => b.callback_data === 'sub:obshchepit');
  assert.equal(marked.text, '✅ Общепит');
  assert.ok(buttons(sent[0].extra).some((b) => b.callback_data === 'sub:off'), 'есть «отписаться от всех»');

  sent.length = 0;
  assert.equal(await subs.onMessage(message('/start'), deps), true);
  assert.match(sent[0].text, /Сейчас: Общепит/);
});

test('кнопка включает и выключает профессию, «от всех» — всё', async () => {
  edits.length = 0;
  answers.length = 0;
  assert.equal(await subs.onCallback(callback('sub:prodazhi'), deps), true);
  assert.deepEqual((await subs.categoriesOf(501)).sort(), ['Общепит', 'Продажи']);
  assert.match(answers.at(-1), /Подписал: Продажи/);
  assert.ok(buttons(edits.at(-1)).some((b) => b.text === '✅ Продажи'), 'кнопки обновились');

  await subs.onCallback(callback('sub:prodazhi'), deps);
  assert.deepEqual(await subs.categoriesOf(501), ['Общепит']);
  assert.match(answers.at(-1), /Отписал: Продажи/);

  await subs.onCallback(callback('sub:off'), deps);
  assert.deepEqual(await subs.categoriesOf(501), []);
  assert.equal(await subs.onCallback(callback('ad:5'), deps), false, 'чужие кнопки не трогаем');
});

// Мастера сидят среди подписчиков: зовём их выложить свои услуги (serviceInvite.js) — один раз, после первой
// рабочей профессии, а не после каждой.
test('отметил рабочую профессию — приглашаем выложить услуги, официанта не зовём', async () => {
  const invites = () => sent.filter((m) => buttons(m.extra || { reply_markup: { inline_keyboard: [] } }).some((b) => b.callback_data === 'sf:new') && /на себя/i.test(m.text));
  sent.length = 0;
  await subs.onMessage(message('/start sub_obshchepit', 511), deps);
  assert.equal(invites().length, 0);
  assert.ok(buttons(sent[0].extra).some((b) => b.callback_data === 'sf:new'), 'но кнопка в меню есть у всех');
  await subs.onCallback(callback('sub:stroyka', 511), deps);
  assert.equal(invites().length, 1, sent.map((m) => m.text).join('\n---\n'));
  await subs.onCallback(callback('sub:uborka', 511), deps);
  assert.equal(invites().length, 1);
  await subs.onMessage(message('/stop', 511), deps);
});

test('/stop отписывает от всего, остальное — не наше', async () => {
  await subs.onMessage(message('/start sub_ohrana'), deps);
  sent.length = 0;
  assert.equal(await subs.onMessage(message('/stop'), deps), true);
  assert.deepEqual(await subs.categoriesOf(501), []);
  assert.match(sent[0].text, /Отписал/);
  assert.equal(await subs.onMessage(message('Требуется официант, 0700123456'), deps), false);
  assert.equal(await subs.onMessage(message('/start sub_net-takoy'), deps), true, 'неизвестная — просто меню');
  assert.deepEqual(await subs.categoriesOf(501), []);
});

test('рассылка: раз в час днём, по пять на профессию, без закрытых и повторов', async () => {
  // Первый запуск только запоминает, докуда дошли: старые вакансии не шлём.
  await vacancy('Старая', 'Общепит');
  assert.deepEqual(await subs.digest({ ...deps, now: AT_10 }), { sent: 0, removed: 0 });

  for (const [chatId, slug] of [
    [601, 'obshchepit'],
    [601, 'prodazhi'],
    [602, 'ohrana'],
    [603, 'ofis'],
  ]) {
    await subs.onMessage(message(`/start sub_${slug}`, chatId), deps);
  }
  blocked.add(602);
  sent.length = 0;

  for (let i = 1; i <= 7; i += 1) await vacancy(`Официант ${i}`, 'Общепит', 'open', 30000);
  await vacancy('Закрытая', 'Общепит', 'closed');
  await vacancy('Кассир', 'Продажи');
  await vacancy('Охранник', 'Охрана');

  assert.equal(await subs.digest({ ...deps, now: AT_23 }), null, 'ночью не шлём');
  assert.equal(sent.length, 0);

  const result = await subs.digest({ ...deps, now: AT_10 });
  assert.deepEqual(result, { sent: 1, removed: 1 });
  assert.equal(sent.length, 1, 'у офиса нового нет — ему ничего');
  const { chatId, text } = sent[0];
  assert.equal(chatId, 601);
  assert.match(text, /<b>Общепит<\/b>/);
  assert.equal((text.match(/Официант \d/g) || []).length, 5, 'пять на профессию');
  // Ссылки — тегом с меткой бота (см. src/sourceTag.js), в тексте — чистый адрес.
  assert.match(
    text,
    /Официант 7 — Бишкек, от 30 000 сом\n<a href="https:\/\/xn--80aaac0cyed\.com\/vacancies\/\d+\?s=b">шабашка\.com\/vacancies\/\d+<\/a>/,
    'свежие — первыми'
  );
  assert.match(text, /Ещё 2 — <a href="https:\/\/xn--80aaac0cyed\.com\/rabota\/obshchepit\?s=b">шабашка\.com\/rabota\/obshchepit<\/a>/);
  assert.match(text, /<b>Продажи<\/b>\n• Кассир — Бишкек/);
  assert.doesNotMatch(text, /Закрытая|Старая/);
  assert.deepEqual(await subs.categoriesOf(602), [], 'заблокировал бота — подписку убрали');

  sent.length = 0;
  assert.deepEqual(await subs.digest({ ...deps, now: AT_10 }), { sent: 0, removed: 0 }, 'второй раз то же не шлём');
});

// Задачи биржи: исполнитель подписывается кнопкой со страницы биржи
// (/start sub_birzha) и получает задачу сразу, как админ её раздал (см.
// src/telegram/taskShare.js), — в любое время, без часовой подборки.
test('подписка на задачи биржи: кнопкой с сайта, задача приходит сразу', async () => {
  sent.length = 0;
  await subs.onMessage(message('/start sub_birzha', 701), deps);
  assert.deepEqual(await subs.categoriesOf(701), ['Задачи биржи']);
  assert.match(sent[0].text, /✅ Подписал: Задачи биржи/);
  assert.match(sent[0].text, /Задачи биржи — пришлю сразу/);
  assert.ok(
    buttons(sent[0].extra).some((b) => b.text === '✅ ⚡ Задачи биржи — сразу'),
    'подписанный видит кнопку биржи и может её снять'
  );

  await subs.onMessage(message('/start sub_obshchepit', 702), deps);
  await subs.onMessage(message('/start sub_birzha', 703), deps);
  blocked.add(703);
  assert.equal(await subs.taskSubscribers(), 2);

  sent.length = 0;
  const task = { id: 15, title: 'Собрать шкаф', description: 'Шкаф-купе, 2 метра.', city: 'Бишкек', budget: 2500, when_text: 'завтра' };
  assert.deepEqual(await subs.notifyTask(task, deps), { sent: 1, removed: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chatId, 701, 'подписанным только на вакансии задачу не шлём');
  assert.match(sent[0].text, /<b>Собрать шкаф<\/b>\n📍 Бишкек · 💰 2 500 сом\n🗓 завтра/);
  assert.match(
    sent[0].text,
    /Предложить цену и срок: <a href="https:\/\/xn--80aaac0cyed\.com\/tasks\/15\?s=b">шабашка\.com\/tasks\/15<\/a>/
  );
  assert.deepEqual(await subs.categoriesOf(703), [], 'заблокировал бота — подписку убрали');

  // В часовую подборку вакансий подписка на задачи не попадает.
  sent.length = 0;
  await vacancy('Ещё официант', 'Общепит');
  await subs.digest({ ...deps, now: AT_10 });
  assert.ok(sent.every((m) => m.chatId !== 701));
});

// Для сводки бота (см. summary.js): сколько человек подписано и на что.
test('stats: люди — без повторов, профессии — по убыванию', async () => {
  await db.query('DELETE FROM subscriptions');
  await subs.onMessage(message('/start sub_obshchepit', 801), deps);
  await subs.onMessage(message('/start sub_prodazhi', 801), deps);
  await subs.onMessage(message('/start sub_obshchepit', 802), deps);
  await subs.onMessage(message('/start sub_birzha', 803), deps);
  assert.deepEqual(await subs.stats(), {
    chats: 3,
    byCategory: [
      { category: 'Общепит', n: 2 },
      { category: 'Задачи биржи', n: 1 },
      { category: 'Продажи', n: 1 },
    ],
  });
});

// «Студентам» — не профессия, а пометка «можно совмещать с учёбой»: в подборку
// идут такие вакансии из любой категории. И сразу после подписки бот
// показывает последние вакансии — чтобы было видно, что придёт.
test('«Студентам»: подписка со страницы, сразу последние, в подборке без повторов', async () => {
  await db.query('DELETE FROM subscriptions');
  const student = async (title, category) => {
    const id = await vacancy(title, category);
    await db.query('UPDATE vacancies SET for_students = true WHERE id = $1', [id]);
    return id;
  };
  await student('Бариста на вечер', 'Общепит');

  sent.length = 0;
  await subs.onMessage(message('/start sub_studentam', 901), deps);
  assert.deepEqual(await subs.categoriesOf(901), ['Студентам']);
  assert.match(sent[0].text, /✅ Подписал: Студентам/);
  assert.equal(buttons(sent[0].extra)[1].text, '✅ 🎓 Студентам');
  assert.match(sent[1].text, /Последние вакансии — <b>Студентам<\/b>:\n\n• Бариста на вечер — Бишкек/);

  // Кнопкой — так же: подписал, и следом последние по профессии.
  sent.length = 0;
  await subs.onCallback(callback('sub:obshchepit', 902), deps);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Последние вакансии — <b>Общепит<\/b>/);
  assert.equal((sent[0].text.match(/^• /gm) || []).length, 3, 'три, не больше');
  await subs.onCallback(callback('sub:studentam', 902), deps);
  sent.length = 0;
  await subs.onCallback(callback('sub:studentam', 902), deps);
  assert.equal(sent.length, 0, 'отписка — без вакансий');
  await subs.onCallback(callback('sub:studentam', 902), deps);

  await subs.digest({ ...deps, now: AT_10 });
  sent.length = 0;
  await student('Курьер после пар', 'Водители и курьеры');
  await student('Официант-студент', 'Общепит');
  await vacancy('Повар', 'Общепит');
  await subs.digest({ ...deps, now: AT_10 });

  const onlyStudents = sent.find((m) => m.chatId === 901).text;
  assert.match(onlyStudents, /<b>Студентам<\/b>\n• Официант-студент — Бишкек/);
  assert.match(onlyStudents, /Курьер после пар/);
  assert.doesNotMatch(onlyStudents, /Повар/);

  const both = sent.find((m) => m.chatId === 902).text;
  assert.match(both, /<b>Общепит<\/b>\n• Повар[^]*Официант-студент/);
  assert.equal((both.match(/Официант-студент/g) || []).length, 1, 'одна вакансия — один раз');
  assert.match(both, /<b>Студентам<\/b>\n• Курьер после пар/, 'студенческое — последним, без повторов');
});

// Группа @Shabashkacom (5 ноября 2026): люди нажимали /subs@бот прямо в группе,
// а бот молчал — подписка работает только в личке. Теперь в группе бот
// объясняет, как подписаться, а под каждым постом — кнопка.
const SITE = 'https://xn--80aaac0cyed.com';
const groupDeps = { ...deps, botName: async () => 'shabashka_telegram_bot' };
const inGroup = (text) => ({ chat: { id: -1001, type: 'supergroup' }, from: { id: 777 }, message_id: 55, text });

test('кнопка под постом-вакансией в группе: профессия — сразу в подписку на неё, без неё — в меню', () => {
  assert.deepEqual(buttons(subs.groupButton('vacancy', { category: 'Общепит' }, SITE)), [
    { text: '🔔 Получать вакансии «Общепит»', url: `${SITE}/s/obshchepit/telegram` },
  ]);
  // Аудит 10.12, п.4: заказы бот теперь тоже присылает — «🧰 Шабашка на сегодня».
  assert.deepEqual(buttons(subs.groupButton('order', { category: 'Общепит' }, SITE)), [
    { text: '🔔 Получать шабашку на сегодня', url: `${SITE}/s/shabashka/telegram` },
  ]);
  assert.equal(
    subs.groupButton('order', { title: 'Попутка в Ош', category: 'Перевозки' }, SITE),
    undefined,
    'под попуткой — нет: это не работа'
  );
  assert.deepEqual(buttons(subs.groupButton('vacancy', { category: 'Другое' }, SITE)), [
    { text: '🔔 Получать новые вакансии', url: `${SITE}/s/menu/telegram` },
  ]);
  assert.equal(subs.groupButton('vacancy', { category: 'Общепит' }, ''), undefined, 'без адреса сайта кнопки нет');
});

// Аудит 10 декабря 2026, п.1: через сайт до бота шли «Открыть ссылку?» → сайт →
// Render (ночью до минуты) → t.me. Теперь кнопка ведёт прямо в Telegram, а
// «откуда» — в хвосте: -p под постом, -r ответ в группе, -d пост дня.
test('кнопка в группе ведёт прямо в бота, когда имя бота известно', () => {
  const bot = 'shabashka_telegram_bot';
  assert.deepEqual(buttons(subs.groupButton('vacancy', { category: 'Общепит' }, SITE, { bot })), [
    { text: '🔔 Получать вакансии «Общепит»', url: `https://t.me/${bot}?start=sub_obshchepit-p` },
  ]);
  assert.deepEqual(buttons(subs.groupButton('vacancy', { category: 'Другое' }, SITE, { bot })), [
    { text: '🔔 Получать новые вакансии', url: `https://t.me/${bot}?start=sub_menu-p` },
  ]);
});

// Аудит 10 декабря 2026, п.3: работодатели просят «жазбай чалгыла», а под постом в
// группе кнопки отклика не было. Теперь — «💬 Написать в WhatsApp» через счётчик
// отклика: /c/<id> у вакансии, /co/<id> у заказа. Номера нет — кнопки нет.
test('под постом в группе с номером — кнопка WhatsApp через счётчик, у вакансии и у заказа', () => {
  const bot = 'shabashka_telegram_bot';
  const wa = (url) => ({ text: '💬 Написать в WhatsApp', url });
  assert.deepEqual(
    buttons(subs.groupButton('vacancy', { category: 'Общепит', phone: '+996555123456' }, SITE, { bot, id: 12 })),
    [wa(`${SITE}/c/12/telegram`), { text: '🔔 Получать вакансии «Общепит»', url: `https://t.me/${bot}?start=sub_obshchepit-p` }]
  );
  const shabashka = { text: '🔔 Получать шабашку на сегодня', url: `${SITE}/s/shabashka/telegram` };
  assert.deepEqual(buttons(subs.groupButton('order', { category: 'Ремонт', phone: '0700 123 456' }, SITE, { id: 34 })), [
    wa(`${SITE}/co/34/telegram`),
    shabashka,
  ]);
  assert.deepEqual(
    buttons(subs.groupButton('order', { category: 'Ремонт', phone: '' }, SITE, { id: 34 })),
    [shabashka],
    'заказ без номера — без WhatsApp'
  );
  assert.equal(subs.groupButton('board', { phone: '+996555123456' }, SITE, { id: 5 }), undefined, 'доска — без кнопок');
});

// Переход из группы бот теперь видит сам: сайт по прямой ссылке его не считает.
test('/start sub_<профессия>-p: подписка, переход «из группы» и по какой кнопке', async () => {
  const feedStats = requireSrc('telegram/feedStats.js');
  const before = await feedStats.day();
  const was = (key) => before[key] || 0;
  sent.length = 0;
  assert.equal(await subs.onMessage(message('/start sub_obshchepit-p', 811), deps), true);
  assert.deepEqual(await subs.categoriesOf(811), ['Общепит']);
  assert.match(sent[0].text, /Подписал: Общепит/);
  assert.equal(await subs.onMessage(message('/start sub_menu-r', 812), deps), true);
  assert.deepEqual(await subs.categoriesOf(812), [], 'меню — без подписки');
  await subs.onMessage(message('/start sub_menu-d', 813), deps);
  await subs.onMessage(message('/start sub_obshchepit', 814), deps);
  const after = await feedStats.day();
  const grew = (key) => (after[key] || 0) - was(key);
  assert.equal(grew('sub.click.telegram'), 3, 'с сайта (без хвоста) переход уже посчитан там');
  assert.equal(grew('sub.group.p'), 1);
  assert.equal(grew('sub.group.r'), 1);
  assert.equal(grew('sub.group.d'), 1);
  assert.equal(grew('sub.start'), 4);
});

test('/subs и /start в группе: три простых шага и кнопка в личку бота', async () => {
  sent.length = 0;
  assert.equal(await subs.onMessage(inGroup('/subs@shabashka_telegram_bot'), groupDeps), true);
  assert.equal(await subs.onMessage(inGroup('/start'), groupDeps), true);
  assert.equal(sent.length, 2);
  const [reply] = sent;
  assert.equal(reply.chatId, -1001);
  assert.match(reply.text, /1\. Нажмите кнопку «📲 Открыть бота»/);
  assert.match(reply.text, /2\. Нажмите «Запустить»/);
  assert.doesNotMatch(reply.text, /рассылк/i, 'без непонятных слов');
  assert.equal(reply.extra.reply_to_message_id, 55);
  assert.deepEqual(buttons(reply.extra), [
    { text: '📲 Открыть бота', url: 'https://t.me/shabashka_telegram_bot?start=sub_menu-r' },
  ]);
  assert.deepEqual(await subs.categoriesOf(-1001), [], 'группу саму не подписываем');
});

test('/stop в группе — как отписаться; чужому боту и обычным сообщениям — молчим', async () => {
  sent.length = 0;
  assert.equal(await subs.onMessage(inGroup('/stop@shabashka_telegram_bot'), groupDeps), true);
  assert.match(sent[0].text, /\/stop/);
  assert.equal(await subs.onMessage(inGroup('/subs@other_bot'), groupDeps), false);
  assert.equal(await subs.onMessage(inGroup('Ищу работу, 0700123456'), groupDeps), false);
  assert.equal(await subs.onMessage(inGroup('/post'), groupDeps), false, 'админские команды — не здесь');
  assert.equal(sent.length, 1);
});

// Аудит 12 ноября 2026 (docs/research/2026-11-audit.md): в подборке не было номера —
// чтобы написать работодателю, человек шёл на сайт и искал кнопку там. Тогда у
// вакансии с номером появилась кнопка через счётчик отклика сразу в WhatsApp. Аудит
// 10 декабря 2026, п.3: работодатели просят звонить — номер теперь прямо в строке.
test('подборка: у вакансии с номером — номер и «💬 WhatsApp» через счётчик отклика', async () => {
  await subs.onMessage(message('/start sub_gruzchik', 701), deps);
  const withPhone = (
    await db.query(
      `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, whatsapp_phone)
       VALUES ($1, 'Грузчик', 'Описание', 'Склад и грузчики', 'gig', 'Бишкек', 'offline', 'no_experience', '+996 555 12 34 56') RETURNING id`,
      [userId]
    )
  ).rows[0].id;
  const noPhone = await vacancy('Кладовщик', 'Склад и грузчики');
  sent.length = 0;
  await subs.digest({ ...deps, now: AT_10 });
  const text = sent.find((m) => m.chatId === 701).text;
  assert.match(
    text,
    new RegExp(
      `• Грузчик — Бишкек\n📞 \\+996 555 123 456 · <a href="https://xn--80aaac0cyed\\.com/c/${withPhone}/digest">💬 WhatsApp</a>\n<a href="[^"]+/vacancies/${withPhone}\\?s=b">[^<]+</a>`
    )
  );
  assert.match(text, new RegExp(`• Кладовщик — Бишкек\\n<a href="[^"]+/vacancies/${noPhone}\\?s=b">`), 'без номера — ни номера, ни кнопки');
});

// Воронка подписки в сводке (см. summary.js): сколько пришли по ссылке,
// подписались, отписались, заблокировали бота и сколько подборок ушло.
// «Подписались» и «отписались» — люди, а не нажатия на профессии: 21 ноября 2026
// сводка писала «подписались 27 · отписались 13», будто ушла половина, хотя
// подписчиков бота за день стало на 14 больше — 13 «отписок» были снятые галочки
// у людей, которые остались в боте.
test('счётчики воронки подписки — по людям, а не по профессиям', async () => {
  const feedStats = requireSrc('telegram/feedStats.js');
  const before = await feedStats.day();
  const delta = async (key) => ((await feedStats.day())[key] || 0) - (before[key] || 0);

  await subs.onMessage(message('/start sub_uborka', 801), deps);
  await subs.onMessage(message('/start sub_uborka', 801), deps); // повтор — не новая подписка
  await subs.onCallback(callback('sub:krasota', 801), deps); // вторая профессия — не новый человек
  await subs.onCallback(callback('sub:krasota', 801), deps); // снял галочку, но остался
  assert.equal(await delta('sub.start'), 2);
  assert.equal(await delta('sub.new'), 1);
  assert.equal(await delta('sub.off'), 0);

  await subs.onMessage(message('/stop', 801), deps);
  assert.equal(await delta('sub.off'), 1, '/stop — ушёл совсем');

  // Снял последнюю галочку — тоже ушёл.
  await subs.onCallback(callback('sub:krasota', 804), deps);
  await subs.onCallback(callback('sub:krasota', 804), deps);
  assert.equal(await delta('sub.new'), 2);
  assert.equal(await delta('sub.off'), 2);

  await subs.onMessage(message('/start sub_uborka', 802), deps);
  await subs.onMessage(message('/start sub_uborka', 803), deps);
  blocked.add(803);
  await vacancy('Уборщица', 'Уборка');
  await subs.digest({ ...deps, now: AT_10 });
  assert.equal(await delta('sub.digest'), 1);
  assert.equal(await delta('sub.blocked'), 1);
});

// Аудит 10 декабря 2026, п.4: «🧰 Шабашка на сегодня» вместо «⚡ Задачи биржи» —
// новые заказы раз в 15 минут, днём, без попуток.
test('«Шабашка на сегодня»: заказы каждые 15 минут, без закрытых, попуток и повторов', async () => {
  await db.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false');
  const order = async (title, { status = 'open', budget = null, phone = null } = {}) =>
    (
      await db.query(
        `INSERT INTO orders (user_id, title, description, category, city, budget, whatsapp_phone, status)
         VALUES ($1, $2, 'Описание', 'Ремонт', 'Бишкек', $3, $4, $5) RETURNING id`,
        [userId, title, budget, phone, status]
      )
    ).rows[0].id;

  // Первый проход только запоминает, докуда дошли.
  await order('Старый заказ');
  sent.length = 0;
  await subs.onMessage(message('/start sub_shabashka', 951), deps);
  assert.deepEqual(await subs.categoriesOf(951), ['Шабашка на сегодня']);
  assert.deepEqual(await subs.ordersDigest({ ...deps, now: AT_10 }), { sent: 0, removed: 0 });

  const fresh = await order('Разгрузить фуру', { budget: 3000, phone: '+996700123456' });
  await order('Закрытый заказ', { status: 'closed' });
  await order('Попутка в Ош');
  // Соискатель, подавший «заказ» на самого себя: 16.12.2026 таких было 10 из 67.
  await order('Ищу работу швеёй');
  sent.length = 0;
  assert.equal(await subs.ordersDigest({ ...deps, now: AT_23 }), null, 'ночью не шлём');
  assert.deepEqual(await subs.ordersDigest({ ...deps, now: AT_10 }), { sent: 1, removed: 0 });
  assert.equal(sent[0].chatId, 951);
  assert.match(sent[0].text, /🧰 <b>Шабашка на сегодня<\/b>/);
  assert.match(sent[0].text, /• Разгрузить фуру — Бишкек, 3 000 сом/);
  assert.ok(sent[0].text.includes(`${deps.siteUrl}/co/${fresh}/digest`), 'WhatsApp — через счётчик отклика');
  assert.doesNotMatch(sent[0].text, /Закрытый|Попутка|Старый|Ищу работу/);

  sent.length = 0;
  assert.deepEqual(await subs.ordersDigest({ ...deps, now: AT_10 }), { sent: 0, removed: 0 }, 'второй раз то же не шлём');
  assert.equal(sent.length, 0);

  // Последние заказы сразу после подписки — тоже без соискателей.
  await subs.onMessage(message('/start sub_shabashka', 952), deps);
  assert.match(sent.at(-1).text, /Разгрузить фуру/);
  assert.doesNotMatch(sent.at(-1).text, /Ищу работу/);
});
