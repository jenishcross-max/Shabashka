// Истории по расписанию (см. src/telegram/stories.js). Владелец, 17.12.2026: «хочу, чтобы
// бот самостоятельно публиковал сторисы в Инстаграме, в Threads и в WhatsApp».
// Instagram — четыре в день, WhatsApp-канал и группа — три из них. Каждая — один раз в день, и
// сбой одной площадки другую не останавливает.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at, statsStub, chat } = require('./helpers/stub');

delete process.env.STORIES;
delete process.env.RUBRICS;
const HOUR = 3600 * 1000;
const stats = statsStub();
const settings = new Map();
stats.feedStats.getSetting = async (key) => settings.get(key) || null;
stats.feedStats.setSetting = async (key, value) => settings.set(key, String(value));
stats.feedStats.claimSetting = async (key, value) => {
  if (settings.get(key) === String(value)) return false;
  settings.set(key, String(value));
  return true;
};
stats.feedStats.today = (now = Date.now()) => new Date(now + 6 * HOUR).toISOString().slice(0, 10);

const vacancy = (id, title, min) => ({ id, listingType: 'vacancy', salary: { min, max: null }, parsed: { title, city: 'Бишкек', budget: min } });
const order = (id, title, budget) => ({ id, listingType: 'order', parsed: { title, city: 'Ош', budget } });
const data = {
  top: [vacancy(1, 'Водитель', 60000), vacancy(2, 'Сварщик', 50000), vacancy(3, 'Повар', 40000)],
  orders: [order(4, 'Покрасить забор', 3000), order(5, 'Собрать шкаф', 1500), order(6, 'Вынести мусор', 800)],
  daily: [vacancy(7, 'Грузчик', 2000), vacancy(8, 'Официант', 1500), vacancy(9, 'Уборка', 1200)],
  fail: false,
};
const drawn = [];
const toInstagram = [];
const toChannel = [];
const toGroup = [];
const fresh = () => ({ instagram: { posted: true, id: 's' }, channel: true, group: true, groupUrl: 'https://chat.whatsapp.com/ABC' });
const answer = fresh();
const whatsappStub = (key, list) => async (story) => {
  if (answer[key] instanceof Error) throw answer[key];
  list.push(story);
  return answer[key];
};
const picture = { image: Buffer.from('jpeg'), thumbnail: Buffer.from('mini'), width: 1080, height: 1920 };

const requireSrc = install({
  [at('rubricsRepo.js')]: {
    topSalary: async () => {
      if (data.fail) throw new Error('база не ответила');
      return data.top;
    },
    countFresh: async () => 104,
    freshOrders: async () => data.orders,
    dailyPay: async () => data.daily,
    byCategories: async () => data.top,
  },
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('telegram/api.js')]: chat().api,
  [at('social/card.js')]: {
    renderStory: async (morning) => {
      drawn.push(morning);
      return picture;
    },
    renderChannelsStory: async (opts) => {
      drawn.push(opts);
      return picture;
    },
  },
  [at('social/index.js')]: {
    shareStory: async (image) => {
      toInstagram.push(image);
      return answer.instagram;
    },
  },
  [at('whatsapp/index.js')]: {
    groupUrl: async () => answer.groupUrl,
    channelStory: whatsappStub('channel', toChannel),
    groupStory: whatsappStub('group', toGroup),
  },
});
const stories = requireSrc('telegram/stories.js');

const deps = {
  siteUrl: (type) => `https://xn--80aaac0cyed.com/${type === 'order' ? 'orders' : 'vacancies'}`,
  pretty: (url) => url.replace('https://xn--80aaac0cyed.com', 'шабашка.com'),
  telegramUrl: 'шабашка.com/g/whatsapp',
};
const bishkek = (day, hh, mm) => Date.UTC(2026, 11, day, hh - 6, mm);

test.beforeEach(() => {
  settings.clear();
  for (const list of [drawn, toInstagram, toChannel, toGroup]) list.length = 0;
  for (const key of Object.keys(stats.counters)) delete stats.counters[key];
  Object.assign(answer, fresh());
});

test('четыре истории в день, каждая — один раз', async () => {
  assert.equal(await stories.tick(deps, bishkek(18, 9, 55)), null, 'до десяти — рано');
  for (const hour of [10, 14, 17, 21]) {
    assert.equal(await stories.tick(deps, bishkek(18, hour, 5)), 'ok', `в ${hour}:00`);
    assert.equal(await stories.tick(deps, bishkek(18, hour, 15)), null, 'второй раз за день — нет');
  }
  assert.equal(toInstagram.length, 4);
  assert.deepEqual([toChannel.length, toGroup.length], [3, 3], 'в WhatsApp — утро, каналы и вечер');
  assert.deepEqual(['ig', 'wa', 'wag'].map((key) => stats.counters[`story.${key}`]), [4, 3, 3]);
});

test('на картинке — те же суммы, что в утреннем выпуске', async () => {
  await stories.tick(deps, bishkek(18, 10, 5));
  assert.deepEqual(drawn[0], {
    day: '18 декабря',
    head: 'Топ-3 вакансии дня по зарплате',
    rows: [
      { pay: 'от 60 000 сом', title: 'Водитель' },
      { pay: 'от 50 000 сом', title: 'Сварщик' },
      { pay: 'от 40 000 сом', title: 'Повар' },
    ],
    note: '+104 новые вакансии за сутки',
  });
  const [story] = toChannel;
  assert.equal(story.image, picture.image);
  assert.equal(story.thumbnail, picture.thumbnail);
  assert.match(story.caption, /шабашка\.com\/vacancies\?s=w$/, 'в WhatsApp ссылка нажимается');
  assert.deepEqual(toGroup, toChannel);
});

// Подписчиков у канала 803, а в группе двое (17.12.2026): из канала зовём и в неё.
test('история про каналы: из канала зовём в обе группы, из группы — в Telegram, заголовок меняется', async () => {
  await stories.tick(deps, bishkek(18, 17, 5));
  await stories.tick(deps, bishkek(19, 17, 5));
  assert.equal(drawn[0].group, true);
  assert.notEqual(drawn[0].turn, drawn[1].turn);
  assert.match(toChannel[0].caption, /WhatsApp.*https:\/\/chat\.whatsapp\.com\/ABC\n.*Telegram-групп.*шабашка\.com\/g\/whatsapp$/);
  assert.match(toGroup[0].caption, /^.*Telegram-групп.*шабашка\.com\/g\/whatsapp$/);
});

test('проспали час — история выходит позже, но не через полдня', async () => {
  assert.equal(await stories.tick(deps, bishkek(18, 11, 50)), 'ok');
  assert.equal(await stories.tick(deps, bishkek(18, 16, 30)), null, 'подработка с 14:00 — уже не на сегодня');
});

test('данных меньше трёх — истории нет', async () => {
  const saved = data.orders;
  data.orders = saved.slice(0, 2);
  assert.equal(await stories.tick(deps, bishkek(18, 14, 5)), 'skip');
  data.orders = saved;
  assert.equal(toInstagram.length, 0);
  assert.equal(stats.counters['story.skip'], 1);
});

test('база не ответила — следующий обход пробует снова', async () => {
  data.fail = true;
  assert.equal(await stories.tick(deps, bishkek(18, 10, 5)), 'fail');
  data.fail = false;
  assert.equal(await stories.tick(deps, bishkek(18, 10, 15)), 'ok');
});

test('одна площадка не приняла — вторая выходит, и обе видны в счётчиках', async () => {
  answer.channel = new Error('WhatsApp не принял: ошибка 479');
  assert.equal(await stories.tick(deps, bishkek(18, 10, 5)), 'ok');
  assert.deepEqual(['ig', 'wa.no', 'wag'].map((key) => stats.counters[`story.${key}`]), [1, 1, 1]);

  settings.clear();
  answer.channel = true;
  answer.instagram = { posted: false, reason: 'нет прав' };
  assert.equal(await stories.tick(deps, bishkek(18, 10, 5)), 'ok');
  assert.deepEqual([stats.counters['story.ig.no'], stats.counters['story.wa']], [1, 1]);
});

test('WhatsApp-группы нет — это не ошибка', async () => {
  answer.group = null;
  answer.groupUrl = '';
  assert.equal(await stories.tick(deps, bishkek(18, 17, 5)), 'ok');
  assert.equal(drawn[0].group, false);
  assert.equal(stats.counters['story.wag'], undefined);
  assert.equal(stats.counters['story.wag.no'], undefined);
  assert.doesNotMatch(toChannel[0].caption, /WhatsApp/, 'и звать в неё некуда');
});

// Команда /story: проверить сразу, не дожидаясь часа, — и увидеть причину отказа.
test('/story — история сейчас и ответ по каждой площадке', async () => {
  answer.group = new Error('not-acceptable <x>');
  const text = await stories.command('', deps);
  assert.match(text, /Instagram: ✅/);
  assert.match(text, /WhatsApp-канал: ✅/);
  assert.match(text, /WhatsApp-группа: ⚠️ not-acceptable/);
  assert.equal(drawn[0].group, true, 'без слова — история про каналы: ей не нужны свежие вакансии');
  assert.equal(settings.size, 0, 'расписание проверка не трогает');

  answer.group = true;
  assert.match(await stories.command('top', deps), /WhatsApp-группа: ✅/);
  assert.equal(drawn[1].head, 'Топ-3 вакансии дня по зарплате');
  assert.match(await stories.command('чепуха', deps), /\/story top/);
});
