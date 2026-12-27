// Что уходит в Threads (см. publishToThreads, shareListing и shareMedia в
// src/social/index.js). Рекламу у Шабашки заказывают именно в Threads, поэтому
// здесь проверяется то, за что платят: реклама выходит с пометкой и картинкой,
// файл рекламодателя — файлом, длинная подпись не отбивается лимитом в 500
// знаков, а сбой картинки не оставляет рекламу без поста вовсе. Обычные
// объявления при этом уходят, как и раньше, текстом.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { phonesIn } = require('../src/phone');

process.env.RENDER_EXTERNAL_URL = 'https://shabashka.test';
process.env.INSTAGRAM_DAILY_LIMIT = '100';
delete process.env.THREADS_CARDS;
// Пометка рекламы по умолчанию выключена; здесь её включаем, чтобы проверить,
// что она встаёт первой строкой, когда её просят.
process.env.AD_LABEL = 'Реклама';
delete process.env.THREADS_TOPIC_TAG;
// Строка подписки здесь — только в бота: тест «группа против бота» — в sub-line.test.js.
process.env.SUB_GROUP = 'off';

// Между постами в Threads десять минут — в тесте сжимаем.
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms >= 1000 ? 2 : ms, ...rest);
const settle = () => new Promise((r) => realSetTimeout(r, 40));

const posted = [];
// Подписи роликов Instagram — отдельно: число постов в Threads тесты считают.
const reels = [];
let imageFails = false;
let textFails = false;
let reelFails = false;
const stories = [];
let storyFails = false;

const requireSrc = install({
  [at('social/tokens.js')]: { get: () => 'токен', start: async () => {}, load: async () => {} },
  [at('social/adTracker.js')]: { start: () => {} },
  [at('social/leads.js')]: { start: () => {} },
  [at('social/threads.js')]: {
    isConfigured: () => true,
    isPermissionError: () => false,
    publishText: async (text, opts) => {
      if (textFails) throw new Error('fetch failed');
      posted.push({ kind: 'text', text, opts });
      return `t${posted.length}`;
    },
    publishImage: async (url, text, opts) => {
      if (imageFails) throw new Error('создание поста: изображение не скачалось');
      posted.push({ kind: 'image', url, text, opts });
      return `i${posted.length}`;
    },
    publishVideo: async (url, text, opts) => {
      posted.push({ kind: 'video', url, text, opts });
      return `v${posted.length}`;
    },
    publishCarousel: async (urls, text) => {
      posted.push({ kind: 'carousel', urls, text });
      return `c${posted.length}`;
    },
    publishingLimit: async () => ({ used: 0, total: 250 }),
  },
  [at('social/instagram.js')]: {
    isConfigured: () => true,
    publishReel: async (url, caption) => {
      if (reelFails) throw new Error('fetch failed');
      reels.push(caption);
      return 'reel';
    },
    // Пробные ролики (см. social/trial.js): Meta пометку приняла.
    trialRejected: () => false,
    publishImage: async (url, caption) => {
      if (reelFails) throw new Error('fetch failed');
      posted.push({ kind: 'ig-image', url, text: caption });
      return 'ig-image';
    },
    publishCarousel: async (urls, caption) => {
      if (reelFails) throw new Error('fetch failed');
      posted.push({ kind: 'ig-carousel', urls, text: caption });
      return 'ig-carousel';
    },
    publishStory: async (url) => {
      if (storyFails) throw new Error('создание истории: аккаунт не профессиональный');
      stories.push(url);
      return 'story';
    },
    // Счётчик один на весь файл: при настоящих ста тестам в конце файла мест не хватало.
    publishingLimit: async () => ({ used: 0, total: 1000 }),
    permalink: async () => '',
  },
  [at('social/card.js')]: {
    renderStill: async () => Buffer.from('jpeg'),
    stillName: () => 'card.jpg',
    collectionTitle: () => 'Вакансия дня',
    dayLabel: () => '25 сентября',
    isStudentBatch: () => false,
    COVER_AT: 3.6,
  },
  [at('social/video.js')]: {
    ...require('../src/social/video'),
    build: async () => ({ buffer: Buffer.from('mp4'), credit: null }),
  },
});

const social = requireSrc('social/index.js');
const video = requireSrc('social/video.js');

const handled = [];
social.onThreads(async (result) => handled.push(result));

const parsed = {
  title: 'Требуются бариста',
  description: 'Кофейня в центре, смена 12 часов',
  category: 'Другое',
  city: 'Бишкек',
  budget: 1500,
  phone: '+996500000633',
};

test('обычное объявление уходит в Threads текстом, с тегом «шабашка» и без решёток', async () => {
  posted.length = 0;
  await social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/1', { chatId: 1 }, {});
  await settle();
  const [post] = posted;
  assert.equal(post.kind, 'text');
  assert.equal(post.opts.topicTag, 'шабашка');
  assert.ok(!post.text.includes('#'), post.text);
  assert.ok(!post.text.includes('Реклама'));
  // Метка источника (см. src/sourceTag.js): по ней Метрика отличит Threads.
  assert.match(post.text, /\nшабашка\.com\/vacancies\/1\?s=t$/);
});

test('реклама — картинкой-карточкой, с пометкой, а в отчёт уходит всё для повтора', async () => {
  posted.length = 0;
  handled.length = 0;
  await social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/2', { chatId: 1, importId: 5 }, { priority: true });
  await settle();
  const post = posted.find((p) => p.kind === 'image');
  assert.ok(post, 'реклама ушла картинкой');
  assert.match(post.url, /^https:\/\/shabashka\.test\/api\/social\/image\//);
  assert.match(post.text.split('\n')[0], /📣 Реклама/);
  const report = handled.at(-1);
  assert.equal(report.ctx.ad, true, 'отчёт знает, что это реклама');
  assert.equal(report.ctx.importId, 5);
  assert.deepEqual(report.ctx.card.parsed, parsed, 'по карточке повтор выйдет таким же постом');
  assert.equal(report.text, post.text);
});

test('не прошла картинка — реклама всё равно выходит, текстом', async () => {
  posted.length = 0;
  imageFails = true;
  await social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/3', { chatId: 1 }, { priority: true });
  await settle();
  imageFails = false;
  assert.equal(posted.length, 1);
  assert.equal(posted[0].kind, 'text');
  assert.match(posted[0].text, /📣 Реклама/);
});

test('реклама с файлом уходит в Threads самим файлом, а подпись ужата до 500 знаков', async () => {
  posted.length = 0;
  const longText = 'Открылся новый салон красоты в центре города. '.repeat(40);
  const result = social.shareMedia(
    { kind: 'video', buffer: Buffer.from('mp4'), text: longText, siteLink: 'шабашка.com/board#p9', title: 'Салон' },
    { chatId: 1, adMedia: { kind: 'video', fileId: 'f-9' } },
    { priority: true }
  );
  await settle();
  const post = posted.find((p) => p.kind === 'video');
  assert.ok(post, 'в Threads ушёл ролик рекламодателя');
  assert.ok(social.adLine() && post.text.startsWith(social.adLine()));
  assert.match(post.text, /шабашка\.com\/board\?s=t#p9$/, 'ссылка на карточку сохранена целой, с меткой Threads');
  let weight = 0;
  for (const ch of post.text) weight += ch.codePointAt(0) > 0xffff ? Buffer.byteLength(ch) : 1;
  assert.ok(weight <= 500, `вес подписи ${weight}`);
  // В Instagram подпись длинная — там она влезает целиком.
  assert.ok(result.caption.includes(longText.trim()), 'в Instagram — вся подпись');
  assert.ok(result.caption.startsWith(social.adLine()));
  assert.deepEqual(handled.at(-1).ctx.adMedia, { kind: 'video', fileId: 'f-9' });
});

test('повтор рекламы кнопкой идёт только в Threads и с тем же постом', async () => {
  posted.length = 0;
  const waiting = social.postToThreads(
    { text: '📣 Реклама\nтекст', media: null, card: { parsed, listingType: 'vacancy' } },
    'Бариста',
    { chatId: 1, campaignId: 3, ad: true }
  );
  assert.ok(waiting >= 1);
  await settle();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].kind, 'image');
  assert.equal(handled.at(-1).ctx.campaignId, 3);
});

// Свои продукты (см. telegram/products.js): одно фото — картинкой, несколько —
// каруселью, без фото — в Threads текстом, а Instagram честно отказывает.
test('продукт: карусель на обе площадки, без фото — только Threads', async () => {
  posted.length = 0;
  const jpeg = (n) => Buffer.from(`jpeg${n}`);
  const both = await social.shareProduct({
    text: 'Свадебные пригласительные',
    threadsImages: [jpeg(1), jpeg(2)],
    instagramImages: [jpeg(1), jpeg(2)],
  });
  assert.equal(both.threads.posted, true);
  assert.equal(both.instagram.posted, true);
  const carousel = posted.find((p) => p.kind === 'carousel');
  assert.equal(carousel.text, 'Свадебные пригласительные');
  assert.equal(carousel.urls.length, 2);
  assert.match(carousel.urls[0], /^https:\/\/shabashka\.test\/api\/social\/image\//, 'фото выложены наружу для Meta');
  assert.ok(posted.some((p) => p.kind === 'ig-carousel'));

  posted.length = 0;
  const one = await social.shareProduct({ text: 'Scroll Book', threadsImages: [jpeg(1)], instagramImages: [jpeg(1)] });
  assert.deepEqual(posted.map((p) => p.kind).sort(), ['ig-image', 'image']);
  assert.equal(one.instagram.posted, true);

  posted.length = 0;
  const bare = await social.shareProduct({ text: 'Только текст' });
  assert.deepEqual(posted.map((p) => p.kind), ['text']);
  assert.equal(bare.instagram.posted, false);
  assert.match(bare.instagram.reason, /без фото/);
});

test('продукт с видео: ролик в Threads и Reels в Instagram, фото не нужны', async () => {
  posted.length = 0;
  reels.length = 0;
  const result = await social.shareProduct({ text: 'Биржа на шабашка.com', video: Buffer.from('mp4') });
  assert.equal(result.threads.posted, true);
  assert.equal(result.instagram.posted, true, result.instagram.reason);
  const clip = posted.find((p) => p.kind === 'video');
  assert.equal(clip.text, 'Биржа на шабашка.com');
  assert.match(clip.url, /^https:\/\/shabashka\.test\/api\/social\/video\/.+\.mp4$/);
  assert.deepEqual(reels, ['Биржа на шабашка.com']);
});

// Поднятие рекламы по расписанию (см. telegram/adRaises.js): тот же пост ещё
// раз. Файл рекламодателя — файлом, без файла — карточкой, и Instagram тоже
// получает картинку, а не отказ «нечего показать».
test('поднятие рекламы: файл — файлом, без файла — карточкой на обе площадки', async () => {
  posted.length = 0;
  const withFile = await social.raiseAd({
    text: 'Требуются бариста',
    threadsText: 'Требуются бариста — шабашка.com/vacancies/7',
    media: { kind: 'image', buffer: Buffer.from('макет') },
  });
  assert.equal(withFile.threads.posted, true);
  assert.equal(withFile.instagram.posted, true);
  assert.equal(posted.find((p) => p.kind === 'image').text, 'Требуются бариста — шабашка.com/vacancies/7');
  assert.ok(posted.some((p) => p.kind === 'ig-image'));

  posted.length = 0;
  const byCard = await social.raiseAd({ text: 'Нужен сантехник', card: { parsed, listingType: 'order' }, siteLink: 'шабашка.com/orders/3' });
  assert.equal(byCard.threads.posted, true);
  assert.equal(byCard.instagram.posted, true);
  assert.match(posted.find((p) => p.kind === 'image').text, /Нужен сантехник/, 'текст для Threads собран из рекламы');
  assert.match(posted.find((p) => p.kind === 'image').text, /шабашка\.com\/orders\/3\?s=t$/, 'в Threads — с меткой');
  assert.equal(byCard.threads.text, posted.find((p) => p.kind === 'image').text, 'текст поста — наверх, для кампании');
  assert.match(posted.find((p) => p.kind === 'ig-image').text, /шабашка\.com\/orders\/3/);

  const onlyThreads = await social.raiseAd({ text: 'Текст', instagram: false });
  assert.equal(onlyThreads.instagram, null, 'в Instagram не поднимали');
  const bare = await social.raiseAd({ text: 'Текст', threads: false });
  assert.equal(bare.threads, null);
  assert.match(bare.instagram.reason, /нечего показать/);
});

// Повторяет выпуск telegram/rubrics.js: здесь — чтобы было что повторять, у каждой площадки своё.
test('выпуск не вышел — остаётся задание на повтор, тем же постом', async () => {
  posted.length = 0;
  reels.length = 0;
  textFails = true;
  reelFails = true;
  const item = { id: 7, listingType: 'vacancy', parsed, siteLink: 'шабашка.com/vacancies/7' };
  const first = await social.shareRubric({ text: 'Топ', link: 'https://x.test/podborka?v=7', items: [item, item, item], collection: 'Топ-3' });
  textFails = false;
  reelFails = false;
  assert.deepEqual([first.threads.posted, first.instagram.posted], [false, false]);
  assert.notEqual(first.threads.retryId, first.instagram.retryId);

  const threads = await social.retry(first.threads.retryId);
  assert.equal(threads.threads.posted, true);
  assert.equal(threads.instagram, null, 'Instagram повторяется отдельно');
  assert.deepEqual([posted[0].text, posted[0].opts.link], ['Топ', 'https://x.test/podborka?v=7']);
  const instagram = await social.retry(first.instagram.retryId);
  assert.equal(instagram.instagram.posted, true, instagram.instagram.reason);
  assert.match(reels[0], /Топ-3/);

  const fine = await social.shareRubric({ text: 'Всё вышло' });
  assert.equal(fine.threads.retryId, undefined);
});

// Новая услуга мастера (см. telegram/serviceShare.js): в Threads — текст с карточкой-ссылкой, в Instagram —
// карточка со своей подписью.
test('услуга: Threads — текстом с карточкой, Instagram — картинкой с подписью, повтор — только куда просят', async () => {
  posted.length = 0;
  const link = 'https://xn--80aaac0cyed.com/ads/12?s=t';
  const job = { text: 'Новый мастер', caption: 'Новый мастер #шабашка', link, instagramImages: [Buffer.from('jpeg')] };
  await social.shareProduct({ ...job, targets: ['threads', 'instagram'] });
  const inThreads = posted.find((p) => p.kind === 'text');
  assert.equal(inThreads.text, 'Новый мастер');
  assert.equal(inThreads.opts.link, link);
  assert.equal(posted.find((p) => p.kind === 'ig-image').text, 'Новый мастер #шабашка');

  posted.length = 0;
  const again = await social.shareProduct({ ...job, targets: ['instagram'] });
  assert.deepEqual(posted.map((p) => p.kind), ['ig-image']);
  assert.equal(again.threads, undefined);

  posted.length = 0;
  social.setOpenCheck(async (section, id) => !(section === 'ads' && id === 12));
  const closed = await social.shareProduct({ ...job, targets: ['threads', 'instagram'] });
  social.setOpenCheck(null);
  assert.deepEqual([closed.threads.closed, closed.instagram.closed, posted.length], [true, true, 0], 'услугу сняли, пока пост ждал');
});

// Продукт — как платная реклама: в Threads встаёт перед обычными объявлениями
// (но за рекламой, вставшей раньше), а в Instagram идёт под потолком площадки,
// когда своя суточная норма уже выбрана роликами.
test('продукт идёт в очередях как реклама: перед объявлениями и сверх своей нормы', async () => {
  posted.length = 0;
  for (const n of [11, 12, 13]) social.shareListing(parsed, 'vacancy', `шабашка.com/vacancies/${n}`, { chatId: 1 }, {});
  social.postToThreads({ text: 'Повтор рекламы' }, 'Реклама', { chatId: 1, ad: true });
  const { quota } = social;
  while (quota.left()) quota.take();
  assert.equal(quota.take(), false, 'обычная норма Instagram выбрана');

  const done = social.shareProduct({ text: 'Scroll Book', instagramImages: [Buffer.from('jpeg')] });
  assert.equal(social.threadsQueued({ priority: true }), 2, 'впереди продукта только реклама');
  assert.equal(social.threadsQueued(), 5);
  const result = await done;
  await settle();

  assert.deepEqual(
    posted.filter((p) => p.kind === 'text' || p.kind === 'image').map((p) => p.text.split('\n')[0]).slice(0, 2),
    ['Повтор рекламы', 'Scroll Book'],
    'реклама, вставшая раньше, — первой, продукт — сразу за ней, объявления — потом'
  );
  assert.equal(result.instagram.posted, true, result.instagram.reason);
  assert.ok(posted.some((p) => p.kind === 'ig-image' && p.text === 'Scroll Book'));
});

// Зов подписаться (см. src/social/follow.js): у каждого четвёртого обычного
// поста, прямо перед ссылкой, и никогда — у рекламы.
test('каждый четвёртый пост-объявление зовёт подписаться, реклама — никогда', async () => {
  posted.length = 0;
  for (const n of [21, 22, 23, 24]) social.shareListing(parsed, 'vacancy', `шабашка.com/vacancies/${n}`, { chatId: 1 }, {});
  social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/25', { chatId: 1 }, { priority: true });
  // Пять постов через очередь: ждём по условию, а не по часам — таймеры Windows грубые.
  // Считаем только свои: под нагрузкой полного прогона сюда доезжал хвост
  // очереди предыдущего теста, и «четыре обычных» превращались в пять.
  const mine = () => posted.filter((p) => /vacancies\/2[1-5]\b/.test(p.text));
  for (let i = 0; i < 50 && mine().length < 5; i += 1) await settle();
  const ad = mine().find((p) => /vacancies\/25/.test(p.text));
  const ordinary = mine().filter((p) => p !== ad);
  assert.equal(ordinary.length, 4);
  const withFollow = ordinary.filter((p) => p.text.includes('🔔 Подпишись'));
  assert.equal(withFollow.length, 1, 'ровно один из четырёх');
  assert.match(withFollow[0].text, /🔔 Подпишись[^\n]*\nшабашка\.com\/vacancies\/\d+\?s=t$/, 'строка — прямо перед ссылкой');
  assert.ok(!ad.text.includes('🔔'), 'у рекламы строки нет');

  const long = video.threadsText(
    { ...parsed, description: 'Очень длинное описание. '.repeat(60) },
    'vacancy',
    'шабашка.com/vacancies/9',
    { follow: '🔔 Подпишись — каждый день 60+ новых вакансий и подработок' }
  );
  assert.ok(video.weight(long) <= 500, `вес ${video.weight(long)}`);
  assert.match(long, /…\n\n🔔 Подпишись — каждый день 60\+[^\n]*\nшабашка\.com\/vacancies\/9$/);
});

// Зов в WhatsApp-канал и Telegram-группу (см. src/social/channels.js): у части
// постов, где нет ни «подпишись», ни подписки в бота, — вместо «Все N за сутки»;
// у рекламы — никогда.
test('часть постов-объявлений зовёт в Telegram-группу, но не рядом с «подпишись»', async () => {
  posted.length = 0;
  const ids = Array.from({ length: 12 }, (_, i) => 61 + i);
  for (const n of ids) social.shareListing(parsed, 'order', `шабашка.com/orders/${n}`, { chatId: 1 }, {});
  social.shareListing(parsed, 'order', 'шабашка.com/orders/73', { chatId: 1 }, { priority: true });
  const mine = () => posted.filter((p) => /orders\/(6[1-9]|7[0-3])\b/.test(p.text));
  for (let i = 0; i < 120 && mine().length < 13; i += 1) await settle();
  assert.equal(mine().length, 13);
  const withChannel = mine().filter((p) => p.text.includes('✈️'));
  assert.ok(withChannel.length >= 1, 'хотя бы один из двенадцати');
  for (const p of withChannel) {
    assert.match(p.text, /\nшабашка\.com\/orders\/\d+\?s=t\n✈️ Вакансии каждый день — в нашей Telegram-группе: t\.me\/Shabashkacom$/);
    assert.ok(!p.text.includes('🔔'), 'не рядом с «подпишись»');
    assert.ok(!p.text.includes('👉'), 'вместо «Все N за сутки», а не вдобавок');
  }
  assert.ok(!mine().find((p) => /orders\/73/.test(p.text)).text.includes('✈️'), 'у рекламы строки нет');
});

// Люди писали, что не могут зайти в WhatsApp-группу (22.12.2026): адрес в посте не нажимался.
// Прямую ссылку знает бот и передаёт с каждым объявлением.
test('зов в WhatsApp-группу — с прямой ссылкой, которую дал бот', async () => {
  posted.length = 0;
  const chat = 'chat.whatsapp.com/ABCdef1234567890GHIjkl';
  // Повторы — чтобы не занимать суточную норму Instagram у тестов ниже.
  const ids = Array.from({ length: 24 }, (_, i) => 101 + i);
  for (const n of ids) social.shareListing(parsed, 'order', `шабашка.com/orders/${n}`, { chatId: 1 }, { chat, repeat: '🔁 Снова ищут' });
  const mine = () => posted.filter((p) => /orders\/1(0[1-9]|1\d|2[0-4])\b/.test(p.text));
  for (let i = 0; i < 240 && mine().length < 24; i += 1) await settle();
  assert.equal(mine().length, 24);
  const calls = mine().filter((p) => p.text.includes('👥'));
  assert.ok(calls.length >= 1, 'хотя бы один из двадцати четырёх');
  for (const p of calls) assert.ok(p.text.endsWith(`в нашей WhatsApp-группе: ${chat}`), p.text);
});

// Повод зайти на сайт (исследование 18 октября 2026, см. docs/research): пост
// с номером самодостаточен, и из сотен просмотров на сайт переходили единицы.
// Последняя строка зовёт не на одну карточку, а ко всем вакансиям за сутки.
test('пост-объявление зовёт ко всем объявлениям за сутки, реклама — нет', async () => {
  const more = requireSrc('social/more.js');
  more.setCounts({ vacancy: 63, order: 18 });
  try {
    posted.length = 0;
    social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/41', { chatId: 1 }, {});
    social.shareListing(parsed, 'order', 'шабашка.com/orders/42', { chatId: 1 }, {});
    social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/43', { chatId: 1 }, { priority: true });
    for (let i = 0; i < 50 && posted.length < 3; i += 1) await settle();
    const textOf = (n) => posted.find((p) => p.text.includes(`/${n}`)).text;
    assert.match(textOf(41), /\nшабашка\.com\/vacancies\/41\?s=t\n👉 Все 63 вакансии за сутки — шабашка\.com\/vacancies\?s=t$/);
    assert.match(textOf(42), /\n👉 Все 18 подработок за сутки — шабашка\.com\/orders\?s=t$/);
    assert.ok(!textOf(43).includes('👉'), 'реклама зовёт только к себе');

    const long = video.threadsText(
      { ...parsed, description: 'Очень длинное описание. '.repeat(60) },
      'vacancy',
      'шабашка.com/vacancies/9',
      { follow: '🔔 Подпишись — каждый день 60+ новых вакансий и подработок', more: more.line('vacancy', 'шабашка.com/vacancies/9') }
    );
    assert.ok(video.weight(long) <= 500, `вес ${video.weight(long)}`);
    assert.match(long, /…\n\n🔔 Подпишись[^\n]*\nшабашка\.com\/vacancies\/9\n👉 Все 63 вакансии за сутки/);

    more.setCounts({ vacancy: 7, order: 0 });
    assert.equal(more.line('vacancy', 'шабашка.com/vacancies/9'), '', 'меньше десяти — не хвалимся');
    more.setCounts({ vacancy: 63 });
    assert.equal(more.line('board', 'шабашка.com/ads#p5'), '', 'у объявлений «сдам/продам» своего счёта нет');
    assert.equal(more.line('vacancy', ''), '', 'без ссылки звать некуда');
  } finally {
    more.setCounts({});
  }
});

// Подписка в бота (см. src/social/subLine.js): у части постов-вакансий с
// профессией — вместо «Все N за сутки», но не у рекламы и не рядом с «подпишись».
test('часть постов-вакансий зовёт подписаться на профессию в боте', async () => {
  const more = requireSrc('social/more.js');
  more.setCounts({ vacancy: 63 });
  try {
    posted.length = 0;
    const cafe = { ...parsed, category: 'Общепит' };
    for (const n of [51, 52, 53, 54, 55, 56]) social.shareListing(cafe, 'vacancy', `шабашка.com/vacancies/${n}`, { chatId: 1 }, {});
    social.shareListing(cafe, 'vacancy', 'шабашка.com/vacancies/57', { chatId: 1 }, { priority: true });
    const mine = () => posted.filter((p) => /vacancies\/5[1-7]\b/.test(p.text));
    for (let i = 0; i < 80 && mine().length < 7; i += 1) await settle();
    const ad = mine().find((p) => /vacancies\/57/.test(p.text));
    const ordinary = mine().filter((p) => p !== ad);
    assert.equal(ordinary.length, 6);

    const withSub = ordinary.filter((p) => p.text.includes('📲'));
    assert.ok(withSub.length >= 2, `строка подписки у ${withSub.length} из 6`);
    for (const p of withSub) {
      assert.match(p.text, /\nшабашка\.com\/vacancies\/5\d\?s=t\n📲 Новые вакансии «Общепит» — в Telegram: шабашка\.com\/s\/obshchepit$/);
      assert.ok(!p.text.includes('👉'), 'вместо «Все N за сутки», а не вдобавок');
      assert.ok(!p.text.includes('🔔'), 'не рядом с «подпишись»: два зова в одном посте спорят');
    }
    assert.ok(
      ordinary.filter((p) => !withSub.includes(p)).every((p) => p.text.includes('👉 Все 63 вакансии') || p.text.includes('✈️')),
      'у остальных — «Все N за сутки» или зов в Telegram-группу (см. channels.js)'
    );
    assert.ok(!ad.text.includes('📲'), 'у рекламы строки нет');
  } finally {
    more.setCounts({});
  }
});

// Рубрика (см. telegram/rubrics.js): в Threads — как реклама, перед объявлениями;
// в Instagram — ролик без пометки рекламы, со строкой «подпишись».
test('рубрика встаёт перед объявлениями, а ролик уходит без пометки рекламы', async () => {
  posted.length = 0;
  reels.length = 0;
  for (const n of [31, 32]) social.shareListing(parsed, 'vacancy', `шабашка.com/vacancies/${n}`, { chatId: 1 }, {});
  const item = { id: 7, listingType: 'vacancy', parsed, siteLink: 'шабашка.com/vacancies/7' };
  const result = await social.shareRubric({
    text: '💰 Топ-3 вакансий дня по зарплате',
    items: [item, item, item],
    collection: 'Топ-3 по зарплате',
    cta: 'все вакансии — на сайте',
    chat: 'шабашка.com/chat',
  });
  for (let i = 0; i < 50 && posted.length < 3; i += 1) await settle();

  assert.equal(result.threads.posted, true);
  assert.equal(posted[0].text, '💰 Топ-3 вакансий дня по зарплате', 'рубрика — первой, как реклама');
  assert.equal(result.instagram.posted, true, result.instagram.reason);
  const [caption] = reels;
  assert.match(caption, /^📋 Топ-3 по зарплате/);
  assert.doesNotMatch(caption, /Реклама/, 'это наша подборка, не реклама');
  assert.match(caption, /🔔 Подпишись/);
  assert.match(caption, /\n👥 [^\n]*WhatsApp-групп[^\n]* шабашка\.com\/chat\n🧵 [^\n]*Threads: @shabashka\.com_\n/, 'из Instagram зовём в WhatsApp-группу и в Threads');

  const bare = await social.shareRubric({ text: '📊 Сколько платят в Бишкеке' });
  assert.equal(bare.instagram, null, 'без объявлений ролика нет');
  assert.equal(bare.threads.posted, true);
});

// Истории (см. telegram/stories.js): картинка живёт у нас двадцать минут, Instagram
// забирает её сам. Не вышло — ответ с причиной, а не исключение: остальные площадки
// истории ждать не должны.
test('история уходит в Instagram картинкой по нашей ссылке', async () => {
  const result = await social.shareStory(Buffer.from('jpeg'));
  assert.deepEqual([result.posted, result.id], [true, 'story']);
  assert.equal(stories.length, 1);
  assert.match(stories[0], /^https:\/\/shabashka\.test\/api\/social\/image\/card\.jpg$/);

  storyFails = true;
  const failed = await social.shareStory(Buffer.from('jpeg'));
  storyFails = false;
  assert.equal(failed.posted, false);
  assert.match(failed.reason, /не профессиональный/);
});

// Своих историй у Threads нет — пост рубрики может лечь в историю Instagram.
test('рубрика просит положить пост Threads в историю только когда её об этом попросили', async () => {
  posted.length = 0;
  const onStory = () => {};
  await social.shareRubric({ text: 'с историей', onStory });
  await social.shareRubric({ text: 'без истории' });
  assert.equal(posted[0].opts.onStory, onStory);
  assert.equal(posted[1].opts.onStory, undefined);
});

test('рубрика отдаёт Threads ссылку для карточки, остальные посты — нет', async () => {
  posted.length = 0;
  await social.shareRubric({ text: 'список', link: 'https://x.test/podborka?v=1' });
  await social.shareRubric({ text: 'без ссылки' });
  assert.equal(posted[0].opts.link, 'https://x.test/podborka?v=1');
  assert.equal('link' in posted[1].opts, false);
});

// Владелец, 21.12.2026: номеров в Threads и Instagram нет, вместо них — ссылка на вакансию.
// Адрес шабашка.com в тексте Threads не нажимается (кириллица), нажимается карточка под постом.
test('в посте нет номера — ни отдельной строкой, ни из описания, а под ним карточка на вакансию', async () => {
  posted.length = 0;
  const withPhone = { ...parsed, title: 'Бариста 0500000633', description: 'Смена 12 часов. Звоните: +996 500 000 633' };
  await social.shareListing(withPhone, 'vacancy', 'шабашка.com/vacancies/81', { chatId: 1 }, {});
  await settle();
  const [post] = posted;
  assert.deepEqual(phonesIn(post.text), [], post.text);
  assert.match(post.text, /Вакансия: Бариста\n[^]*📞 Номер — по ссылке ниже\n\nСмена 12 часов\.\n/);
  assert.equal(post.opts.link, 'https://xn--80aaac0cyed.com/vacancies/81?s=t');

  posted.length = 0;
  await social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/82', { chatId: 1 }, { priority: true });
  await settle();
  assert.match(posted.find((p) => p.kind === 'image').text, /📞 \+996500000633/, 'в платной рекламе номер остаётся');
});

test('в подписи ролика рубрики номеров нет', async () => {
  reels.length = 0;
  const item = { id: 7, listingType: 'vacancy', parsed: { ...parsed, description: 'WhatsApp 0500000633' }, siteLink: 'шабашка.com/vacancies/7' };
  await social.shareRubric({ text: 'Топ', items: [item, item, item], collection: 'Топ-3', cta: 'все вакансии на сайте' });
  assert.equal(reels.length, 1);
  assert.deepEqual(phonesIn(reels[0]), [], reels[0]);
  assert.match(reels[0], /📞 Номер — на сайте: шабашка\.com\/vacancies\/7\n/);
});

// Между постами десять минут, в очереди бывает и по часу: за это время объявление успевают закрыть
// на сайте, а пост о нём всё равно выходил.
test('закрытое, пока ждало очереди, в Threads не уходит и места не занимает', async () => {
  posted.length = 0;
  handled.length = 0;
  const asked = [];
  social.setOpenCheck(async (section, id) => {
    asked.push(`${section}/${id}`);
    if (id === 93) throw new Error('база не ответила');
    return id !== 91;
  });
  try {
    social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/91', { chatId: 1 }, {});
    social.shareListing(parsed, 'order', 'шабашка.com/orders/92', { chatId: 1 }, {});
    social.shareListing(parsed, 'board', 'шабашка.com/ads/93', { chatId: 1 }, {});
    social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/91', { chatId: 1 }, { priority: true });
    for (let i = 0; i < 50 && handled.length < 4; i += 1) await settle();
  } finally {
    social.setOpenCheck(null);
  }
  const texts = posted.filter((p) => p.kind === 'text').map((p) => p.opts.link);
  assert.deepEqual(texts, ['https://xn--80aaac0cyed.com/orders/92?s=t', 'https://xn--80aaac0cyed.com/ads/93?s=t'], 'не узнали — публикуем');
  assert.equal(posted.filter((p) => p.kind === 'image').length, 1, 'за рекламу заплатили — её не проверяем');
  const closed = handled.find((r) => r.closed);
  assert.deepEqual([closed.posted, closed.retryId], [false, null], 'повторять нечего');
  assert.deepEqual(asked.sort(), ['ads/93', 'orders/92', 'vacancies/91']);
});

test('закрыли между попытками — повтора нет', async () => {
  posted.length = 0;
  handled.length = 0;
  textFails = true;
  social.shareListing(parsed, 'vacancy', 'шабашка.com/vacancies/94', { chatId: 1 }, {});
  for (let i = 0; i < 50 && !handled.length; i += 1) await settle();
  textFails = false;
  const { retryId } = handled[0];
  assert.ok(retryId);
  social.setOpenCheck(async () => false);
  try {
    assert.equal(await social.retry(retryId), null);
  } finally {
    social.setOpenCheck(null);
  }
  assert.equal(await social.retry(retryId), null, 'и задание забыто');
  assert.equal(posted.length, 0);
});
