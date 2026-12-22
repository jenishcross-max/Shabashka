// Очередь роликов: пачка по три, выпуск по расписанию и срок жизни очереди
// (см. src/social/index.js).
//
// Почему это вообще проверяется тестом: у пачки есть цена — объявление ждёт
// компанию, — и именно из-за неё пачки однажды отключили совсем. Теперь их
// держит расписание, а не наполнение, и сломаться это может ровно двумя
// способами: неполная пачка не выедет никогда либо выедет чужая.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

process.env.RENDER_EXTERNAL_URL = 'https://shabashka.test';
// Суточную норму здесь не проверяем — под неё есть quota.test.js. Поднимаем её,
// чтобы ролики этого файла не упёрлись в потолок и не ушли картинками.
process.env.INSTAGRAM_DAILY_LIMIT = '100';

// Между публикациями в Instagram полторы минуты — они держат часовой лимит
// Graph API (см. MIN_INTERVAL_MS в social/index.js). Ждать их по-настоящему
// тест не может, поэтому все долгие паузы в этом файле сжаты. Подменять надо
// до загрузки модуля: очередь берёт setTimeout в момент паузы, а сама пауза
// начинается сразу после первой же публикации.
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms >= 1000 ? 5 : ms, ...rest);

const published = [];
const collections = [];

const requireSrc = install({
  // Токены, слежка за рекламой и заявки ходят в базу — здесь они не нужны.
  [at('social/tokens.js')]: { get: () => 'токен', start: async () => {}, load: async () => {} },
  [at('social/adTracker.js')]: { start: () => {} },
  [at('social/leads.js')]: { start: () => {} },
  [at('social/instagram.js')]: {
    isConfigured: () => true,
    publishReel: async () => 'media-1',
    // Пробные ролики (см. social/trial.js): Meta пометку приняла.
    trialRejected: () => false,
    publishImage: async () => 'media-2',
    publishingLimit: async () => ({ used: 0, total: 100 }),
    permalink: async () => '',
  },
  [at('social/threads.js')]: {
    isConfigured: () => false,
    publishText: async () => 'th-1',
    publishingLimit: async () => ({ used: 0, total: 250 }),
    remove: async () => {},
  },
  [at('social/video.js')]: {
    build: async (items, job) => {
      published.push(items.map((i) => i.parsed.title));
      collections.push(job && job.collection);
      return { buffer: Buffer.from('mp4'), credit: null };
    },
    caption: () => 'подпись',
    threadsText: () => 'пост',
    fileName: () => 'reel.mp4',
    optional: (name, fallback) => fallback,
    COVER_MS: 3600,
  },
});

const social = requireSrc('social/index.js');

const listing = (title) => ({ title, description: title, city: 'Бишкек', phone: '+996700111222' });
const share = (title, listingType, priority = false) =>
  social.shareListing(listing(title), listingType, 'шабашка.com/x', { chatId: 1 }, { priority });

const byType = () => Object.fromEntries(social.queuedByType().map((q) => [q.listingType, q.count]));

// Из очереди пачку забирают сразу, а вот собирают ролик уже своим ходом: между
// публикациями стоит пауза, и заглушка сборки срабатывает позже. Поэтому
// «что уехало» спрашиваем не сразу, а дав очереди провернуться.
const settle = () => new Promise((r) => realSetTimeout(r, 60));
const lastReel = async () => {
  await settle();
  return published.at(-1);
};

// Темп ленты по умолчанию — 40 роликов в сутки (README, «Сколько роликов в
// сутки»): раз в полчаса за двадцать часов, что сервис не спит.
test('по умолчанию ролик выезжает раз в полчаса', () => {
  assert.equal(social.RELEASE_INTERVAL_MIN, 30);
});

test('объявление больше не уезжает в ту же секунду — оно встаёт в очередь', async () => {
  const result = await share('Заказ 1', 'order');
  assert.equal(result.queued, true);
  assert.equal(result.waiting, 1, 'в очереди своего типа оно первое');
  assert.deepEqual(byType(), { order: 1 });
});

test('выпуск берёт не больше пачки и только у одного типа', async () => {
  assert.equal(social.release(), 1, '«Заказ 1» из прошлого теста');
  for (const n of [1, 2, 3, 4]) await share(`Объявление ${n}`, 'board');
  await share('Вакансия 1', 'vacancy');
  assert.deepEqual(byType(), { board: 4, vacancy: 1 });

  const sent = social.release();
  assert.equal(sent, 3, 'в ролик едут три объявления, а не все четыре');
  assert.deepEqual(byType(), { board: 1, vacancy: 1 });
  assert.deepEqual(await lastReel(), ['Объявление 1', 'Объявление 2', 'Объявление 3'], 'в порядке поступления');
});

test('неполная пачка выезжает так же — иначе редкий тип не доедет никогда', async () => {
  // В очереди по одному объявлению и одной вакансии. Объявление ждёт дольше — оно
  // и едет, хотя до тройки ему далеко.
  assert.equal(social.release(), 1);
  assert.deepEqual(await lastReel(), ['Объявление 4']);
  assert.equal(social.release(), 1, 'следующим выпуском уезжает вакансия');
  assert.deepEqual(await lastReel(), ['Вакансия 1']);
  assert.equal(social.release(), 0, 'пустая очередь — выпускать нечего');
});

// 219 роликов профиля за 25.11–16.12.2026 (docs/plans/2026-12-16-instagram-whatsapp.md):
// разовый заказ один на ролик — медиана 492 просмотра, две-три вакансии — 283.
test('шабашка едет первой и одна в ролике, остальные — пачкой, по очереди', async () => {
  const job = (title, extra) =>
    social.shareListing({ ...listing(title), ...extra }, 'vacancy', 'шабашка.com/x', { chatId: 1 });
  await job('Кассир', { category: 'Продажи', budget: 35000 });
  await job('Менеджер', { category: 'Продажи', budget: 40000 });
  const order = await share('Выгрузить машину', 'order');
  assert.equal(order.collection, 'Заказ дня', 'едет один — в ответе так и сказано');
  await job('Посудомойка на день', { category: 'Общепит', budget: 1500 });
  await job('Разнорабочий', { category: 'Стройка и разнорабочие', budget: 45000 });
  await job('Консультант', { category: 'Продажи', budget: 10 });

  const reels = [];
  for (let i = 0; i < 4; i += 1) {
    social.release();
    reels.push(await lastReel());
  }
  assert.deepEqual(reels, [
    ['Выгрузить машину'],
    ['Кассир', 'Менеджер', 'Консультант'],
    ['Посудомойка на день'],
    ['Разнорабочий'],
  ]);
  assert.equal(social.release(), 0);
});

// Одиночных мест на шесть часов ожидания — около шести. Набралось больше —
// собираем по три: лучше в подборке, чем выброшенным по сроку.
test('шабашек больше, чем успеет выйти по одной, — едут по три', async () => {
  for (let n = 1; n <= 9; n += 1) await share(`Шабашка ${n}`, 'order');
  assert.equal(social.release(), 3);
  assert.deepEqual(await lastReel(), ['Шабашка 1', 'Шабашка 2', 'Шабашка 3']);
  assert.equal(social.release(), 1, 'осталось шесть — снова по одной');
  while (social.release()) await settle();
});

test('платная реклама не ждёт расписания и едет своим роликом, без попутчиков', async () => {
  // Расписание держит поток объявлений, а не то, за что заплатили: ждать до
  // двух с половиной часов реклама не должна. И ролик у неё свой —
  // рекламодатель платит за свой пост, а не за место в чужом выпуске.
  await share('Обычный заказ', 'order');
  const result = await share('Платная реклама', 'order', true);
  assert.equal(result.releaseInMin, 0, 'ждать нечего — так и сказано в ответе');
  assert.deepEqual(await lastReel(), ['Платная реклама']);
  assert.deepEqual(byType(), { order: 1 }, 'обычный заказ ждёт своего выпуска');
  assert.equal(social.release(), 1);
  assert.deepEqual(await lastReel(), ['Обычный заказ']);
});

test('объявление, прождавшее полдня, в ролик уже не попадает', async () => {
  await share('Вчерашний заказ', 'order');
  const realNow = Date.now;
  Date.now = () => realNow() + 7 * 60 * 60 * 1000;
  try {
    assert.equal(social.release(), 0, 'просроченное выбрасываем, а не выкладываем');
    assert.deepEqual(byType(), {}, 'и очередь за ним не растёт');
  } finally {
    Date.now = realNow;
  }
});

test('/now выпускает названный тип, не дожидаясь расписания', async () => {
  await share('Срочный заказ', 'order');
  await share('Срочная вакансия', 'vacancy');
  assert.equal(social.flushNow('vacancy'), 1, 'берём именно вакансию');
  assert.deepEqual(await lastReel(), ['Срочная вакансия']);
  assert.equal(social.flushNow('board'), 0, 'пустой тип — нечего выпускать');
});

test('студенческие вакансии ждут ролика отдельно — их выпуск синий, с первым экраном «для студентов»', async () => {
  // После прошлого теста в очереди остался «Срочный заказ» — выпускаем его.
  social.flushNow('order');
  await settle();
  const student = (title) => ({ ...listing(title), for_students: true });
  const result = await social.shareListing(student('Официант, можно студентам'), 'vacancy', 'шабашка.com/x', { chatId: 1 });
  await share('Повар', 'vacancy');
  assert.equal(result.collection, 'Вакансии для студентов', 'в ответе выпуск назван своим именем');
  assert.deepEqual(byType(), { vacancy_students: 1, vacancy: 1 });

  assert.equal(social.flushNow('vacancy_students'), 1, '/now умеет и студенческую очередь');
  assert.deepEqual(await lastReel(), ['Официант, можно студентам'], 'без обычной вакансии в том же ролике');
  assert.deepEqual(byType(), { vacancy: 1 });
});

// Аудит 12 ноября 2026 (docs/research/2026-11-audit.md): у всех сорока роликов в
// день была одна шапка «Вакансии дня», а лучшие ролики — тематические. Теперь
// вакансии одной профессии собираются в один ролик, и шапка называет профессию.
test('вакансии одной профессии едут одним роликом, и шапка называет профессию', async () => {
  while (social.release()) await settle();
  const job = (title, category) =>
    social.shareListing({ ...listing(title), category }, 'vacancy', 'шабашка.com/x', { chatId: 1 });
  await job('Повар', 'Общепит');
  await job('Продавец 1', 'Продажи');
  await job('Официант', 'Общепит');
  await job('Продавец 2', 'Продажи');
  await job('Бариста', 'Общепит');
  await job('Мойщик', 'Автомойка, СТО и АЗС');

  assert.equal(social.release(), 3);
  assert.deepEqual(await lastReel(), ['Повар', 'Официант', 'Бариста'], 'профессия головы очереди');
  assert.equal(collections.at(-1), 'Общепит');

  // Своих на тройку не набралось — добираем следующими по очереди: ролик не
  // должен ждать, пока наберётся профессия, иначе очередь не успеет за потоком.
  assert.equal(social.release(), 3);
  assert.deepEqual(await lastReel(), ['Продавец 1', 'Продавец 2', 'Мойщик']);
  assert.equal(collections.at(-1), 'Вакансии дня', 'смешанный ролик — общая шапка');

  await job('Охранник', 'Охрана');
  assert.equal(social.release(), 1);
  assert.deepEqual(await lastReel(), ['Охранник']);
  assert.equal(collections.at(-1), 'Охрана', 'одна вакансия — тоже по профессии');
});

// Ролик ждёт в очереди до шести часов, и объявление за это время успевают закрыть.
test('закрытое в ролик не попадает, а пачка из одних закрытых уступает место следующей', async () => {
  while (social.release()) await settle();
  const closed = new Set();
  social.setOpenCheck(async (section, id) => !closed.has(id));
  const job = (title, id, category = 'Общепит', priority = false) =>
    social.shareListing({ ...listing(title), category }, 'vacancy', `шабашка.com/vacancies/${id}`, { chatId: 1 }, { priority });
  try {
    await job('Повар', 1);
    await job('Официант', 2);
    await job('Бариста', 3);
    closed.add(2);
    social.release();
    assert.deepEqual(await lastReel(), ['Повар', 'Бариста']);

    await job('Кассир', 4, 'Продажи');
    await job('Продавец', 5, 'Продажи');
    await job('Консультант', 6, 'Продажи');
    await job('Охранник', 7, 'Охрана');
    for (const id of [4, 5, 6]) closed.add(id);
    social.release();
    assert.deepEqual(await lastReel(), ['Охранник'], 'следующая пачка — в тот же выпуск');

    const before = published.length;
    await job('Мойщик', 8);
    closed.add(8);
    social.release();
    await settle();
    assert.equal(published.length, before, 'больше никого — ролика нет');

    closed.add(9);
    await job('Реклама', 9, 'Общепит', true);
    assert.deepEqual(await lastReel(), ['Реклама'], 'оплаченное не проверяем');
  } finally {
    social.setOpenCheck(null);
  }
});
