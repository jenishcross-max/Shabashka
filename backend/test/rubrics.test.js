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
let threadsFails = false;
// Ответ площадок на выпуск, когда нужен особый, и ответы на повторы по очереди (см. social.retry).
let answer = null;
const retried = [];
let retryAnswers = [];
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
      if (answer) return answer;
      return { threads: threadsFails ? { posted: false, reason: 'нет' } : { posted: true, id: 't' }, instagram: post.items.length ? { posted: true, id: 'i' } : null };
    },
  },
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('telegram/api.js')]: tg.api,
});
requireSrc('social/index.js').retry = async (id) => {
  retried.push(id);
  return retryAnswers.shift();
};

const rubrics = requireSrc('telegram/rubrics.js');
const { weight } = require('../src/social/video');
const { phonesIn } = require('../src/phone');

const channel = [];
const extras = [];
const deps = {
  siteUrl: (type) => `https://xn--80aaac0cyed.com/${type === 'order' ? 'orders' : 'vacancies'}`,
  pretty: (url) => url.replace('https://xn--80aaac0cyed.com', 'шабашка.com').replace('https://', ''),
  channel: async (html, extra) => {
    channel.push(html);
    extras.push(extra);
  },
};

// Ссылка на WhatsApp-группу: в Threads — прямая, остальным — через сайт (см. src/waChat.js).
const { chatUrl } = require('../src/waChat');
const WA_GROUP = 'https://chat.whatsapp.com/ABCdef1234567890GHIjkl';
const waChat = async (from) => chatUrl('https://xn--80aaac0cyed.com', WA_GROUP, from);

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
  assert.match(post.text, /📞 Номера и условия — шабашка\.com\/day\n🔔 Подпишись — топ по зарплате каждое утро$/);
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
  assert.match(post.text, /\n\n📞 Номера и условия — [^\n]+\n👥 [^\n]*WhatsApp-групп[^\n]* chat\.whatsapp\.com\/ABCdef1234567890GHIjkl\n🔔 Подпишись/);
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
  assert.match(text, /chat\.whatsapp\.com\/ABCdef/);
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
  assert.match(shared[0].text, /📞 Номера и условия — шабашка\.com\/day/);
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
  assert.match(shared[1].text, /\n🔔 Подпишись — вакансии с оплатой за смену каждый вечер\n🎁 /);
  assert.equal(shared[1].collection, 'Оплата за смену');
});

// Набор тестировщиков игры (владелец, 30.12.2026): одна строка внизу одного выпуска в день — вечернего.
// Адрес в Threads кириллицей, простым текстом: латинский нажимается, и Threads ставит под пост карточку игры
// вместо вакансий (так вышло 30.12.2026).
const IGRA = '🎁 10 дней рекламы бесплатно за тест игры: шабашка.com/igra';
test('акция за тест игры — последней строкой «Вечера», в других выпусках её нет', async () => {
  shared.length = 0;
  channel.length = 0;
  settings.clear();
  for (const [hour, minute] of [[9, 5], [13, 5], [18, 5], [20, 5]]) await rubrics.tick(deps, bishkek(22, hour, minute));
  const evening = shared.at(-1);
  assert.match(evening.text, /^🌙 Вечер на Шабашке/);
  assert.equal(evening.text.split('\n').at(-1), IGRA);
  assert.match(evening.link, /\/podborka\?v=/, 'карточка под постом — на вакансии');
  for (const { text } of shared) assert.doesNotMatch(text, /xn--80aaac0cyed/, 'нажимаемый адрес сайта в тексте отобрал бы карточку');
  assert.ok(channel.at(-1).endsWith('\n<a href="https://xn--80aaac0cyed.com/igra?s=tg">🎁 10 дней рекламы бесплатно за тест игры</a>'));
  for (const other of [...shared.slice(0, -1).map((post) => post.text), ...channel.slice(0, -1)]) assert.doesNotMatch(other, /igra/);
});

test('ради акции вакансий в посте меньше не становится', async () => {
  const saved = data.daily;
  const evening = async (title, extra) => {
    data.daily = Array.from({ length: 5 }, (_, i) => vacancy(40 + i, `${title} ${i}`, 1500, extra));
    settings.clear();
    for (const hour of [18, 20]) assert.equal(await rubrics.tick({ ...deps, waChat }, bishkek(22, hour, 5)), 'ok');
    const { text } = shared.at(-1);
    assert.ok(weight(text) <= 500, `вес ${weight(text)}`);
    assert.match(text, /\n5\. /, 'все пять вакансий на месте');
    return text;
  };
  const usual = await evening('Требуется техничка');
  assert.equal(usual.split('\n').at(-1), IGRA);
  assert.doesNotMatch(usual, /Подпишись/, 'первым место уступает «Подпишись»');
  assert.doesNotMatch(await evening('Официанты в новый ресторан сети', { city: 'Балыкчы' }), /igra/, 'места нет совсем — уходит сама акция');
  data.daily = saved;
  settings.clear();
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

// Владелец, 21.12.2026: «писать номер в рекламах не нужно… можно делать ссылки на вакансии». День
// номера стояли под каждой строкой — и по просьбе «уберите объявление» удалять пришлось бы весь пост.
// Теперь номер — на сайте: под постом карточка на страницу ровно с этими вакансиями.
const withPhones = (items) =>
  items.map((item, i) => ({ ...item, parsed: { ...item.parsed, phone: `+99655512345${i}` } }));

test('в выпуске номеров нет, под ним — карточка с этими же вакансиями', async () => {
  shared.length = 0;
  const before = channel.length;
  const saved = data.daily;
  data.daily = withPhones(saved);
  data.daily[1].parsed.title = 'Официант 0555 123 451';
  assert.equal(await rubrics.tick(deps, bishkek(21, 21, 5)), 'ok');
  data.daily = saved;
  const [post] = shared;
  assert.match(post.text, /\n1\. Грузчик на день — 2 000 сом в день, Бишкек\n2\. Официант — [^\n]+\n3\. /);
  assert.deepEqual(phonesIn(post.text), []);
  assert.deepEqual(phonesIn(JSON.stringify(post.morning)), [], 'и на кадре ролика');
  assert.deepEqual(phonesIn(channel[before]), []);
  assert.equal(post.link, 'https://xn--80aaac0cyed.com/podborka?v=23,24,25&s=t');
});

test('у заказов карточка — со своими заказами, у сводки зарплат — на все вакансии', async () => {
  shared.length = 0;
  data.orders = [order(9, 'Покрасить забор', 3000), order(10, 'Грузчик на 2 часа', null), order(11, 'Собрать шкаф', 1500)];
  assert.equal(await rubrics.tick(deps, bishkek(21, 13, 5)), 'ok');
  assert.equal(shared[0].link, 'https://xn--80aaac0cyed.com/podborka?o=9,10,11&s=t');
  // 18 октября 2026 — воскресенье.
  assert.equal(await rubrics.tick(deps, bishkek(18, 12, 5)), 'ok');
  assert.equal(shared[1].link, 'https://xn--80aaac0cyed.com/vacancies?s=t');
});

test('длинное название обрывается на слове со смыслом', async () => {
  shared.length = 0;
  const saved = data.top;
  data.top = saved.map((item) => ({ ...item, parsed: { ...item.parsed, title: 'Продавец-консультант одежды в магазин на Ошском' } }));
  assert.equal(await rubrics.tick({ ...deps, waChat }, bishkek(26, 9, 5)), 'ok');
  data.top = saved;
  const { text, items } = shared[0];
  assert.ok(weight(text) <= 500, `вес ${weight(text)}`);
  assert.equal(items.length, 5);
  assert.match(text, /\n1\. Продавец-консультант[^\n]*…/);
  assert.doesNotMatch(text, /[\s:,](в|на|и)?…/);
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

// Страница «Вакансии дня» на сайте показывает выпуски за сутки в том же порядке, что в посте.
test('помним выпуски: что в них было и когда вышли', async () => {
  settings.delete('rubric:threads');
  assert.equal(await rubrics.tick(deps, bishkek(23, 13, 5)), 'ok');
  assert.equal(await rubrics.tick(deps, bishkek(23, 21, 5)), 'ok');
  assert.deepEqual(JSON.parse(settings.get('rubric:threads')), [
    { key: 'orders', id: 't', title: '🧰 Свежая подработка — заказы за сутки', at: bishkek(23, 13, 5), items: ['order:9', 'order:10', 'order:11'] },
    { key: 'daily', id: 't', title: '🌙 Вечер на Шабашке · 23 октября', at: bishkek(23, 21, 5), items: ['vacancy:23', 'vacancy:24', 'vacancy:25'] },
  ]);
});

// Не вышел в Threads — вышел роликом или в Telegram-группе, и на сайте его тоже ищут.
test('выпуск без Threads на сайте всё равно виден', async () => {
  settings.set('rubric:threads', 'мусор');
  threadsFails = true;
  assert.equal(await rubrics.tick(deps, bishkek(24, 21, 5)), 'ok');
  threadsFails = false;
  assert.deepEqual(JSON.parse(settings.get('rubric:threads')).map((post) => [post.key, post.id]), [['daily', '']]);
});

// 21 декабря 2026 «Свежая подработка» не вышла в Threads, и об этом никто не узнал: повторов у
// выпусков не было, а сводка считала их вышедшими — в Telegram-группу-то ушло.
const realSetTimeout = global.setTimeout;
const MINUTE = 60 * 1000;
async function withRetries(run) {
  const waits = [];
  retried.length = 0;
  global.setTimeout = (fn, ms, ...rest) => {
    if (ms >= MINUTE) waits.push(ms / MINUTE);
    return realSetTimeout(fn, ms >= MINUTE ? 0 : ms, ...rest);
  };
  try {
    await run();
    // Пока не разобраны все ответы, а не «шестьдесят миллисекунд»: в полном прогоне их не хватало.
    for (let i = 0; i < 500 && retryAnswers.length; i += 1) await new Promise((resolve) => realSetTimeout(resolve, 10));
    await new Promise((resolve) => realSetTimeout(resolve, 60));
  } finally {
    global.setTimeout = realSetTimeout;
    answer = null;
    retryAnswers = [];
  }
  return waits;
}
const reports = [];
const withReport = { ...deps, report: async (text) => reports.push(text) };
const no = (name, extra = {}) => ({ [name]: { posted: false, reason: 'fetch failed' }, retryId: name, ...extra });

test('выпуск не вышел в Threads — повторяем сами, и на сайте он привязан к вышедшему посту', async () => {
  settings.delete('rubric:threads');
  reports.length = 0;
  answer = { threads: { posted: false, reason: 'fetch failed', retryId: 'threads' }, instagram: { posted: true, id: 'i' } };
  retryAnswers = [no('threads'), { threads: { posted: true, id: 't9' }, retryId: null }];
  const ok = stats.counters['rub.ok'];
  const waits = await withRetries(async () => assert.equal(await rubrics.tick(withReport, bishkek(25, 21, 5)), 'ok'));
  assert.deepEqual(retried, ['threads', 'threads']);
  assert.deepEqual(waits, [5, 20]);
  assert.deepEqual(JSON.parse(settings.get('rubric:threads')).map((post) => [post.key, post.id]), [['daily', 't9']], 'одна запись, а не две');
  assert.equal(stats.counters['rub.ok'], ok + 1);
  assert.deepEqual(reports, [], 'вышло само — писать не о чем');
});

test('не вышло нигде, а повтор помог — в сводке это «вышло»', async () => {
  settings.delete('rubric:threads');
  answer = { threads: { posted: false, reason: 'fetch failed', retryId: 'threads' }, instagram: { posted: false, reason: 'нет', retryId: 'instagram' } };
  retryAnswers = [{ threads: { posted: true, id: 't8' } }, { instagram: { posted: true, id: 'i8' } }];
  const [ok, fail] = [stats.counters['rub.ok'], stats.counters['rub.fail']];
  await withRetries(async () => assert.equal(await rubrics.tick({ ...withReport, channel: null }, bishkek(26, 21, 5)), 'fail'));
  assert.deepEqual([stats.counters['rub.ok'], stats.counters['rub.fail']], [ok + 1, fail], 'и посчитан один раз');
  assert.deepEqual(JSON.parse(settings.get('rubric:threads')).map((post) => [post.key, post.id]), [['daily', 't8']]);
});

test('повторы не помогли — одно сообщение владельцу: какой выпуск, где и почему', async () => {
  reports.length = 0;
  answer = { threads: { posted: true, id: 't' }, instagram: { posted: false, reason: 'ролик <не> собрался', retryId: 'instagram' } };
  retryAnswers = [1, 2, 3].map(() => ({ instagram: { posted: false, reason: 'ролик <не> собрался' }, retryId: 'instagram' }));
  const waits = await withRetries(() => rubrics.tick(withReport, bishkek(27, 21, 5)));
  assert.deepEqual(waits, [5, 20, 60]);
  assert.equal(reports.length, 1);
  assert.match(reports[0], /Вечер на Шабашке · 27 октября/);
  assert.match(reports[0], /Instagram/);
  assert.match(reports[0], /ролик &lt;не&gt; собрался/);
});

test('норма площадки или задания нет в памяти — не повторяем, а сразу говорим', async () => {
  reports.length = 0;
  answer = { threads: { posted: false, reason: 'антиспам', hardLimit: true, retryId: 'threads' }, instagram: { posted: false, quota: true, reason: 'норма выбрана', retryId: 'instagram' } };
  const waits = await withRetries(() => rubrics.tick(withReport, bishkek(28, 21, 5)));
  assert.deepEqual(waits, []);
  assert.deepEqual(retried, []);
  assert.equal(reports.length, 2);

  reports.length = 0;
  answer = { threads: { posted: false, reason: 'fetch failed', retryId: 'threads' }, instagram: null };
  retryAnswers = [null];
  await withRetries(() => rubrics.tick(withReport, bishkek(29, 21, 5)));
  assert.equal(reports.length, 1);
});
