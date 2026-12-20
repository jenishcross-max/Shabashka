// Рубрики по расписанию (см. src/telegram/rubrics.js): утренний топ по зарплате,
// дневная подработка, подборка для студентов и воскресная сводка зарплат. Каждая —
// раз в день в своё окно, ни одной пустой и ни одной длиннее 500 знаков Threads.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at, chat, statsStub } = require('./helpers/stub');

delete process.env.RUBRICS;

const HOUR = 3600 * 1000;
const tg = chat();
// Настоящее экранирование: названия приходят из чатов, и «<» ломает весь пост Telegram.
tg.api.esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stats = statsStub();
const settings = new Map();
stats.feedStats.getSetting = async (key) => settings.get(key) || null;
stats.feedStats.setSetting = async (key, value) => settings.set(key, String(value));
// Как в базе: занять удаётся, только если там ещё не это значение.
stats.feedStats.claimSetting = async (key, value) => {
  if (settings.get(key) === String(value)) return false;
  settings.set(key, String(value));
  return true;
};
stats.feedStats.today = (now = Date.now()) => new Date(now + 6 * HOUR).toISOString().slice(0, 10);

const vacancy = (id, title, min, extra = {}) => ({
  id,
  listingType: 'vacancy',
  salary: { min, max: null },
  parsed: { title, city: 'Бишкек', budget: min, ...extra },
});
const order = (id, title, budget) => ({ id, listingType: 'order', parsed: { title, city: 'Бишкек', budget } });

const data = {
  top: [
    vacancy(1, 'Водитель-экспедитор на грузовик', 60000),
    vacancy(2, 'Сварщик', 50000),
    vacancy(3, 'Повар в кафе', 40000),
    vacancy(4, 'Бариста', 35000),
    vacancy(5, 'Продавец-консультант', 30000),
  ],
  students: [
    vacancy(6, 'Промоутер', 20000, { for_students: true }),
    vacancy(7, 'Официант, гибкий график', 25000, { for_students: true }),
    vacancy(8, 'Курьер', 30000, { for_students: true }),
    vacancy(12, 'Аниматор на праздники', null, { for_students: true }),
  ],
  orders: [order(9, 'Покрасить забор', 3000), order(10, 'Грузчик на 2 часа', null), order(11, 'Собрать шкаф', 1500)],
  ordersTwoDays: [],
  // Вечерние рубрики спроса (аудит 12 ноября 2026): склад, стройка и офис
  // открывают вдвое чаще общепита; «оплата за день» — сумма меньше 5 000 сом.
  demand: [
    vacancy(20, 'Грузчик на склад', 30000),
    vacancy(21, 'Разнорабочий на стройку', null),
    vacancy(22, 'Офис-менеджер', 45000),
  ],
  daily: [vacancy(23, 'Грузчик на день', 2000), vacancy(24, 'Официант на банкет', 1500), vacancy(25, 'Уборка офиса', 1200)],
  fresh: 104,
  stats: [
    { category: 'Общепит', n: 48, median: 30000 },
    { category: 'Строительство', n: 31, median: 45000 },
    { category: 'Торговля', n: 22, median: 28000 },
  ],
};

const shared = [];
const requireSrc = install({
  [at('rubricsRepo.js')]: {
    topSalary: async () => {
      if (!data.top) throw new Error('база не ответила');
      return data.top;
    },
    forStudents: async () => data.students,
    freshOrders: async ({ hours = 24 } = {}) => (hours > 24 ? data.ordersTwoDays : data.orders),
    salaryStats: async () => data.stats,
    byCategories: async () => data.demand,
    dailyPay: async () => data.daily,
    countFresh: async () => data.fresh,
  },
  [at('social/index.js')]: {
    shareRubric: async (post) => {
      shared.push(post);
      return { threads: { posted: true, id: 't' }, instagram: post.items.length ? { posted: true, id: 'i' } : null };
    },
  },
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('telegram/api.js')]: tg.api,
});

const rubrics = requireSrc('telegram/rubrics.js');
const { weight } = require('../src/social/video');

const channel = [];
const extras = [];
const deps = {
  siteUrl: (type) => `https://xn--80aaac0cyed.com/${type === 'order' ? 'orders' : 'vacancies'}`,
  pretty: (url) => url.replace('https://xn--80aaac0cyed.com', 'шабашка.com'),
  channel: async (html, extra) => {
    channel.push(html);
    extras.push(extra);
  },
};

// Ссылка на WhatsApp-группу: откуда зовём, то и в адресе (см. waChat в telegram/bot.js).
const waChat = async (from) => `https://xn--80aaac0cyed.com/chat${from ? `/${from}` : ''}`;

// Время по Бишкеку (UTC+6). 6 октября 2026 — вторник, 7-е — среда, 11-е — воскресенье.
const bishkek = (day, hh, mm) => Date.UTC(2026, 9, day, hh - 6, mm);

test('утренний топ выходит с 9:00 и один раз в день', async () => {
  assert.equal(await rubrics.tick(deps, bishkek(7, 8, 55)), null, 'до девяти — рано');
  assert.equal(await rubrics.tick(deps, bishkek(7, 9, 5)), 'ok');
  assert.equal(await rubrics.tick(deps, bishkek(7, 9, 15)), null, 'второй раз за день — нет');

  const [post] = shared;
  // Утро на Шабашке — одна шапка с датой во всех каналах (как утренние выпуски
  // Hire.kg и DevKG — у них это одни из самых просматриваемых постов).
  assert.match(
    post.text,
    /^☕ Утро на Шабашке · 7 октября\n💰 Топ-5 вакансий дня по зарплате\n\n1\. Водитель-экспедитор на грузовик — от 60 000 сом, Бишкек/
  );
  assert.match(post.text, /\nЗа сутки на сайте — 104 новые вакансии\.\n/);
  // Адрес набирают руками (в Threads он не нажимается), поэтому без метки: она — в карточке.
  assert.match(post.text, /Все вакансии — шабашка\.com\/vacancies\n🔔 Подпишись — топ по зарплате каждое утро$/);
  assert.ok(weight(post.text) <= 500, `вес ${weight(post.text)}`);
  assert.equal(post.items.length, 5, 'в ролик — все пять');
  assert.equal(post.collection, 'Топ-5 по зарплате');
  // Instagram (аудит 10 декабря 2026): тот же выпуск — ролик с кадром-списком
  // «Утро на Шабашке» первым (см. drawMorning в social/card.js).
  assert.deepEqual(post.morning, {
    day: '7 октября',
    head: 'Топ-5 вакансий дня по зарплате',
    rows: [
      { pay: 'от 60 000 сом', title: 'Водитель-экспедитор на грузовик' },
      { pay: 'от 50 000 сом', title: 'Сварщик' },
      { pay: 'от 40 000 сом', title: 'Повар в кафе' },
      { pay: 'от 35 000 сом', title: 'Бариста' },
      { pay: 'от 30 000 сом', title: 'Продавец-консультант' },
    ],
    note: '+104 новые вакансии за сутки',
  });
  assert.match(channel[0], /<a href="https:\/\/xn--80aaac0cyed\.com\/vacancies\?s=tg">шабашка\.com\/vacancies<\/a>$/);
  assert.doesNotMatch(channel[0], /Подпишись/, 'в Telegram строки «подпишись» нет — читают уже вступившие');
  assert.equal(stats.counters['rub.ok'], 1);
});

// Владелец, 18.12.2026: «если это Telegram — пусть даёт ссылку в WhatsApp-группу». Кнопка — под
// каждым выпуском в Telegram-группе, пока WhatsApp-группа есть.
test('в Telegram-группе под выпуском — кнопка в WhatsApp-группу', async () => {
  const before = extras.length;
  const chat = { ...deps, waChat };
  assert.equal(await rubrics.tick(chat, bishkek(25, 9, 5)), 'ok');
  assert.deepEqual(extras[before], {
    reply_markup: { inline_keyboard: [[{ text: '👥 Общаться в WhatsApp-группе', url: 'https://xn--80aaac0cyed.com/chat/telegram' }]] },
  });
  const none = { ...deps, waChat: async () => '' };
  assert.equal(await rubrics.tick(none, bishkek(26, 9, 5)), 'ok');
  assert.equal(extras[before + 1], undefined, 'группы нет — и кнопки нет');
});

// Владелец, 18.12.2026: «пусть в Threads и в Instagram знают, что у нас есть WhatsApp-группа».
test('в Threads рубрика зовёт в WhatsApp-группу, в Instagram — короткий адрес', async () => {
  shared.length = 0;
  assert.equal(await rubrics.tick({ ...deps, waChat }, bishkek(27, 13, 5)), 'ok');
  const [post] = shared;
  assert.match(post.text, /\n\nВсе заказы — [^\n]+\n👥 [^\n]*WhatsApp-групп[^\n]* шабашка\.com\/chat\/threads\n🔔 Подпишись/);
  assert.equal(post.chat, 'шабашка.com/chat');
  assert.equal(await rubrics.tick({ ...deps, waChat: async () => '' }, bishkek(28, 13, 5)), 'ok');
  assert.doesNotMatch(shared[1].text, /WhatsApp/, 'группы нет — и строки нет');
  assert.equal(shared[1].chat, '');
});

// Самый читаемый пост — утренний топ, и он у самого потолка в 500 знаков. Строку списка
// ради зова не убираем; уступает «За сутки на сайте — 104 новые вакансии».
test('не влезает — уступает число за сутки, а не вакансия из списка', async () => {
  shared.length = 0;
  const saved = data.top;
  data.top = saved.map((item) => ({ ...item, parsed: { ...item.parsed, title: 'Водитель-экспедитор на грузовик' } }));
  assert.equal(await rubrics.tick({ ...deps, waChat }, bishkek(27, 9, 5)), 'ok');
  data.top = saved;
  const { text, items } = shared[0];
  assert.ok(weight(text) <= 500, `вес ${weight(text)}`);
  assert.equal(items.length, 5);
  assert.match(text, /\n5\. /);
  assert.match(text, /шабашка\.com\/chat\/threads/);
  assert.doesNotMatch(text, /За сутки/);
});

test('проспали утро — топ выходит позже, но не к обеду', async () => {
  shared.length = 0;
  assert.equal(await rubrics.tick(deps, bishkek(8, 12, 30)), null, 'окно 9–12 прошло');
  assert.equal(await rubrics.tick(deps, bishkek(9, 11, 50)), 'ok');
  assert.match(shared[0].text, /^☕ Утро на Шабашке · 9 октября\n💰 Топ-5/);
});

test('подработка — с 13:00, студенты — по понедельникам, средам и пятницам', async () => {
  shared.length = 0;
  await rubrics.tick(deps, bishkek(6, 13, 5));
  // Не «на сегодня»: в списке заказы за сутки, и вчерашний мог быть уже занят (20.12.2026).
  assert.match(shared[0].text, /^🧰 Свежая подработка — заказы за сутки\n/);
  // Кадр-список, как у «Утра», — свой у подработки (16.12.2026): суммы видны сразу.
  assert.deepEqual(shared[0].morning, {
    look: 'orders',
    day: '6 октября',
    head: '3 свежих заказа',
    rows: [
      { pay: '3 000 сом', title: 'Покрасить забор' },
      { pay: 'По договорённости', title: 'Грузчик на 2 часа' },
      { pay: '1 500 сом', title: 'Собрать шкаф' },
    ],
    note: '',
  });
  assert.match(shared[0].text, /1\. Покрасить забор — 3 000 сом, Бишкек\n2\. Грузчик на 2 часа — Бишкек/);
  assert.match(shared[0].text, /Все заказы — шабашка\.com\/orders/);
  assert.equal(await rubrics.tick(deps, bishkek(6, 17, 5)), null, 'вторник — студентов нет');

  assert.equal(await rubrics.tick(deps, bishkek(7, 17, 5)), 'ok');
  assert.match(shared.at(-1).text, /^🎓 Работа для студентов/);
  assert.match(shared.at(-1).text, /\n4\. Аниматор на праздники — Бишкек\n/, 'без зарплаты — только город');
  assert.doesNotMatch(shared.at(-1).text, /null/);
  assert.equal(shared.at(-1).collection, 'Работа для студентов');
});

test('в воскресенье — сколько платят в Бишкеке, без ролика', async () => {
  shared.length = 0;
  assert.equal(await rubrics.tick(deps, bishkek(11, 12, 5)), 'ok');
  const [post] = shared;
  assert.match(post.text, /^📊 Сколько предлагают в Бишкеке/);
  assert.match(
    post.text,
    /Строительство — 45 000 сом\nОбщепит — 30 000 сом\nТорговля — 28 000 сом/,
    'сверху — где платят больше'
  );
  assert.match(post.text, /по 101 вакансии за месяц: половина предлагает больше, половина — меньше\./);
  assert.deepEqual(post.items, [], 'кадров для ролика нет');
});

// С 6 декабря 2026 «Ищу работу» и сетевой найм в подборку не идут: постов от этого
// меньше стать не должно.
test('заказов за сутки мало — берём за двое', async () => {
  shared.length = 0;
  const saved = data.orders;
  data.orders = saved.slice(0, 2);
  data.ordersTwoDays = saved;
  assert.equal(await rubrics.tick(deps, bishkek(7, 13, 5)), 'ok');
  assert.ok(shared[0].text.includes('3. Собрать шкаф'));
  assert.match(shared[0].text, /^🧰 Свежая подработка — заказы за двое суток\n/);
  data.orders = saved;
  data.ordersTwoDays = [];
});

test('мало данных — пропуск, а не пустой пост', async () => {
  shared.length = 0;
  const before = stats.counters['rub.skip'] || 0;
  data.orders = data.orders.slice(0, 2);
  assert.equal(await rubrics.tick(deps, bishkek(8, 13, 5)), 'skip');
  assert.equal(await rubrics.tick(deps, bishkek(8, 13, 15)), null, 'в тот же день больше не пробует');
  assert.equal(shared.length, 0);
  assert.equal(stats.counters['rub.skip'] - before, 1);
});

test('база не ответила — пробуем снова на следующем обходе', async () => {
  shared.length = 0;
  const saved = data.top;
  data.top = null;
  assert.equal(await rubrics.tick(deps, bishkek(10, 9, 5)), 'fail');
  data.top = saved;
  assert.equal(await rubrics.tick(deps, bishkek(10, 9, 15)), 'ok');
  assert.equal(shared.length, 1);
});

test('два экземпляра бота при деплое — рубрику выпускает только успевший занять', async () => {
  shared.length = 0;
  // Второй экземпляр прочитал отметку до того, как первый её записал: чтение
  // ещё пустое, а занять уже нельзя — выходить не должен.
  const { getSetting, claimSetting } = stats.feedStats;
  stats.feedStats.getSetting = async () => null;
  stats.feedStats.claimSetting = async () => false;
  try {
    assert.equal(await rubrics.tick(deps, bishkek(14, 9, 5)), null);
  } finally {
    Object.assign(stats.feedStats, { getSetting, claimSetting });
  }
  assert.equal(shared.length, 0);
});

test('площадки упали с исключением — рубрика засчитана как «не вышло», а не потеряна молча', async () => {
  shared.length = 0;
  const before = stats.counters['rub.fail'] || 0;
  const saved = deps.pretty;
  deps.pretty = () => {
    throw new Error('сборка поста упала');
  };
  try {
    assert.equal(await rubrics.tick(deps, bishkek(15, 9, 5)), 'fail');
  } finally {
    deps.pretty = saved;
  }
  assert.equal(stats.counters['rub.fail'] - before, 1);
});

test('длинные названия — пост всё равно влезает в 500 знаков', async () => {
  shared.length = 0;
  data.top = data.top.map((v) => ({
    ...v,
    parsed: { ...v.parsed, title: `${v.parsed.title} ${'с опытом работы '.repeat(10)}` },
  }));
  await rubrics.tick(deps, bishkek(12, 9, 5));
  const [post] = shared;
  assert.ok(weight(post.text) <= 500, `вес ${weight(post.text)}`);
  assert.ok(post.items.length >= 3);
  const n = post.items.length;
  assert.match(post.text, new RegExp(`\n💰 Топ-${n} ${n === 5 ? 'вакансий' : 'вакансии'} дня`), 'заголовок — по тому, что влезло');
  const top = await rubrics.RUBRICS.find((r) => r.key === 'top').make(deps);
  assert.equal(top.head(4), '💰 Топ-4 вакансии дня по зарплате', '«Топ-4 вакансий» — не по-русски');
  assert.equal(top.head(5), '💰 Топ-5 вакансий дня по зарплате');
});

test('RUBRICS: off выключает, неизвестное отбрасывается', () => {
  assert.deepEqual(rubrics.parseList('off'), []);
  assert.deepEqual(rubrics.parseList('top, x ,orders'), ['top', 'orders']);
  assert.deepEqual(rubrics.parseList(undefined), ['top', 'orders', 'students', 'salaries', 'demand', 'daily']);
});

test('не влезает — убираем строки с конца, но не меньше трёх', () => {
  const post = {
    head: (n) => `Топ-${n}`,
    lines: Array.from({ length: 5 }, (_, i) => `${i + 1}. ${'х'.repeat(120)}`),
    tail: '🔔 Подпишись',
    items: [1, 2, 3, 4, 5],
    collection: (n) => `Топ-${n} по зарплате`,
  };
  const out = rubrics.render(post);
  assert.ok(weight(out.text) <= 500, `вес ${weight(out.text)}`);
  assert.equal(out.items.length, 3);
  assert.equal(out.collection, 'Топ-3 по зарплате');
  assert.match(out.text, /^Топ-3\n/);
});

// Аудит 12 ноября 2026 (docs/research/2026-11-audit.md): склад, стройка и офис
// открывают вдвое-втрое чаще общепита, а «оплата за день» стоит у Lalafo прямо в
// заголовке — и по ней находят работу в ИИ-поиске. Обе рубрики — вечером: на
// завтрашнюю подработку смотрят с вечера.
test('вечером — склад, стройка и офис (18:00) и оплата за смену (20:00)', async () => {
  shared.length = 0;
  assert.equal(await rubrics.tick(deps, bishkek(6, 18, 5)), 'ok');
  assert.match(shared[0].text, /^🏗 Склад, стройка и офис — свежие вакансии\n\n1\. Грузчик на склад — от 30 000 сом, Бишкек\n2\. Разнорабочий на стройку — Бишкек/);
  assert.match(shared[0].text, /🔔 Подпишись — склад, стройка и офис каждый вечер$/);
  assert.equal(shared[0].collection, 'Склад, стройка, офис');

  assert.equal(await rubrics.tick(deps, bishkek(6, 20, 5)), 'ok');
  // Вечерний выпуск — со своей шапкой, как «Утро» (16.12.2026).
  assert.match(
    shared[1].text,
    /^🌙 Вечер на Шабашке · \d+ октября\n💵 Оплата за смену — свежие вакансии\n\n1\. Грузчик на день — 2 000 сом в день, Бишкек\n/
  );
  assert.equal(shared[1].morning.look, 'evening');
  assert.equal(shared[1].morning.head, '3 вакансии с оплатой за смену');
  assert.deepEqual(shared[1].morning.rows[0], { pay: 'от 2 000 сом в день', title: 'Грузчик на день' });
  assert.match(shared[1].text, /🔔 Подпишись — вакансии с оплатой за смену каждый вечер$/);
  assert.equal(shared[1].collection, 'Оплата за смену');
});

// Своих историй у Threads нет: один пост в день Meta кладёт в историю Instagram.
// Берём вечернюю «Склад, стройка и офис»: у остальных выпусков своя история
// картинкой (см. telegram/stories.js), и они бы повторились.
test('в историю Instagram просится один пост Threads в день — вечерний', async () => {
  shared.length = 0;
  settings.clear();
  for (const [hour, minute] of [[9, 5], [13, 5], [18, 5], [20, 5]]) await rubrics.tick(deps, bishkek(20, hour, minute));
  const asked = shared.filter((post) => post.onStory);
  assert.equal(asked.length, 1);
  assert.match(asked[0].text, /^🏗 Склад, стройка и офис/);

  const { onStory } = asked[0];
  for (const result of [{ shared: true, denied: false }, { shared: false, denied: false }, { shared: false, denied: true }]) onStory(result);
  assert.equal(stats.counters['story.th'], 1);
  assert.equal(stats.counters['story.th.no'], 1, 'нет разрешения — не сбой: каждый день «не вышло» было бы шумом');
});

// Владелец, 20.12.2026: «мне очень много стали писать: можете отправить номер этой вакансии».
// В выпусках номеров не было, а адрес сайта в Threads не нажимается. Теперь номер — под каждой
// строкой, а под постом — карточка на страницу ровно с этими вакансиями.
const withPhones = (items) =>
  items.map((item, i) => ({ ...item, parsed: { ...item.parsed, phone: `+99655512345${i}` } }));

test('в Threads под каждой строкой — номер, под постом — карточка с этими же вакансиями', async () => {
  shared.length = 0;
  const saved = data.daily;
  data.daily = withPhones(saved);
  assert.equal(await rubrics.tick(deps, bishkek(21, 21, 5)), 'ok');
  data.daily = saved;
  const [post] = shared;
  assert.match(post.text, /\n1\. Грузчик на день — 2 000 сом в день, Бишкек\n📞 0555 123 450\n2\. Официант на банкет — [^\n]+\n📞 0555 123 451\n3\. /);
  assert.equal(post.link, 'https://xn--80aaac0cyed.com/podborka?v=23,24,25&s=t');
  assert.ok(weight(post.text) <= 500, `вес ${weight(post.text)}`);
});

test('у заказов карточка — со своими заказами, у сводки зарплат — на все вакансии', async () => {
  shared.length = 0;
  data.orders = [order(9, 'Покрасить забор', 3000), order(10, 'Грузчик на 2 часа', null), order(11, 'Собрать шкаф', 1500)];
  assert.equal(await rubrics.tick(deps, bishkek(21, 13, 5)), 'ok');
  assert.equal(shared[0].link, 'https://xn--80aaac0cyed.com/podborka?o=9,10,11&s=t');
  assert.doesNotMatch(shared[0].text, /📞/, 'номера в объявлении нет — и строки нет');
  // 18 октября 2026 — воскресенье.
  assert.equal(await rubrics.tick(deps, bishkek(18, 12, 5)), 'ok');
  assert.equal(shared[1].link, 'https://xn--80aaac0cyed.com/vacancies?s=t');
});

// Пять вакансий с номерами важнее всего остального: сначала уступают число за сутки и адрес
// списка, потом город «Бишкек» и длина названий, и только затем — сами вакансии.
test('длинные названия с номерами — все пять вакансий на месте', async () => {
  shared.length = 0;
  const saved = data.top;
  data.top = withPhones([1, 2, 3, 4, 5].map((id) => vacancy(id, 'Продавец-консультант в магазин одежды на Ошском', 60000)));
  assert.equal(await rubrics.tick({ ...deps, waChat }, bishkek(21, 9, 5)), 'ok');
  data.top = saved;
  const { text, items, link } = shared[0];
  assert.ok(weight(text) <= 500, `вес ${weight(text)}`);
  assert.equal(items.length, 5);
  assert.equal(text.match(/📞 0555 123 45\d/g).length, 5);
  assert.match(link, /\?v=1,2,3,4,5&s=t$/);
  assert.match(text, /🔔 Подпишись/);
});

// На живых вакансиях 20.12.2026 «Требуется продавец-консультант в…» ужалось до «Требуется…».
test('в тесноте название остаётся понятным: без «требуется» и без хвоста «в…»', async () => {
  shared.length = 0;
  const saved = data.top;
  const titles = [
    'Требуется продавец-консультант в магазин бытовой техники',
    'Срочно требуются официанты и повара в кафе на Ошском',
    'Строительные работы: газоблок, кирпич, стяжка и монолит',
    'Продавец-консультант в магазин одежды на Ошском рынке',
    'Нужна уборщица в офис на полдня, центр города',
  ];
  data.top = withPhones(titles.map((title, i) => vacancy(i + 1, title, 60000)));
  assert.equal(await rubrics.tick({ ...deps, waChat }, bishkek(26, 9, 5)), 'ok');
  data.top = saved;
  const { text } = shared[0];
  assert.ok(weight(text) <= 500, `вес ${weight(text)}`);
  assert.match(text, /\n1\. Продавец-консультант/);
  assert.match(text, /\n2\. Официанты и повара/);
  assert.match(text, /\n5\. Уборщица/);
  assert.doesNotMatch(text, /[\s:,](в|на|и)?…/, 'обрыв — на слове со смыслом');
});

test('другой город в тесноте не пропадает', async () => {
  shared.length = 0;
  const saved = data.top;
  const long = [1, 2, 3, 4, 5].map((id) => vacancy(id, 'Продавец-консультант в магазин одежды на Ошском', 60000));
  long[1].parsed.city = 'Ош';
  data.top = withPhones(long);
  assert.equal(await rubrics.tick({ ...deps, waChat }, bishkek(22, 9, 5)), 'ok');
  data.top = saved;
  assert.match(shared[0].text, /\n2\. [^\n]+, Ош\n/);
});

test('в Telegram название — ссылка на саму вакансию, знаки в названии не ломают разметку', async () => {
  const before = channel.length;
  const saved = data.daily;
  data.daily = withPhones(saved).map((item, i) => (i ? item : { ...item, parsed: { ...item.parsed, title: 'Грузчик <срочно> & сегодня' } }));
  assert.equal(await rubrics.tick(deps, bishkek(22, 21, 5)), 'ok');
  data.daily = saved;
  const html = channel[before];
  assert.match(
    html,
    /\n1\. <a href="https:\/\/xn--80aaac0cyed\.com\/vacancies\/23\?s=tg">Грузчик &lt;срочно&gt; &amp; сегодня<\/a> — 2 000 сом в день, Бишкек\n2\. <a href="https:\/\/xn--80aaac0cyed\.com\/vacancies\/24\?s=tg">/
  );
});

// Человек просит убрать объявление — номер его остаётся ещё и в выпуске Threads.
test('помним, в каких выпусках Threads стоит объявление', async () => {
  settings.delete('rubric:threads');
  assert.equal(await rubrics.tick(deps, bishkek(23, 21, 5)), 'ok');
  assert.equal(await rubrics.tick(deps, bishkek(24, 21, 5)), 'ok');
  assert.deepEqual(await rubrics.postsWith('vacancy', 24), [
    { id: 't', title: '🌙 Вечер на Шабашке · 23 октября', others: 2 },
    { id: 't', title: '🌙 Вечер на Шабашке · 24 октября', others: 2 },
  ]);
  assert.deepEqual(await rubrics.postsWith('order', 24), [], 'номер карточки тот же, а объявление — другое');
  settings.set('rubric:threads', 'мусор');
  assert.deepEqual(await rubrics.postsWith('vacancy', 24), []);
});
