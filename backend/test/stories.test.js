// Истории по расписанию (см. src/telegram/stories.js). Владелец, 17.12.2026: «хочу, чтобы
// бот самостоятельно публиковал сторисы в Инстаграме, в Threads и в WhatsApp».
// Владелец, 18.12.2026: «в сторисы пусть попадают именно вакансии дня — утро на Шабашке, вечер
// на Шабашке и так далее». Четыре в день, каждая — в Instagram, WhatsApp-канал и группу, один раз
// в день, и сбой одной площадки другую не останавливает.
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
  fresh: [vacancy(10, 'Электрик', 45000), vacancy(11, 'Курьер', null), vacancy(12, 'Кассир', 35000), vacancy(13, 'Охранник', 30000)],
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
    freshVacancies: async () => data.fresh,
    byCategories: async () => data.top,
  },
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('telegram/api.js')]: chat().api,
  [at('social/card.js')]: {
    renderStory: async (morning) => {
      drawn.push(morning);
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

test('четыре истории с вакансиями в день, каждая — один раз и во все три места', async () => {
  assert.equal(await stories.tick(deps, bishkek(18, 9, 55)), null, 'до десяти — рано');
  for (const hour of [10, 14, 17, 21]) {
    assert.equal(await stories.tick(deps, bishkek(18, hour, 5)), 'ok', `в ${hour}:00`);
    assert.equal(await stories.tick(deps, bishkek(18, hour, 15)), null, 'второй раз за день — нет');
  }
  assert.deepEqual([toInstagram.length, toChannel.length, toGroup.length], [4, 4, 4]);
  assert.deepEqual(['ig', 'wa', 'wag'].map((key) => stats.counters[`story.${key}`]), [4, 4, 4]);
  assert.deepEqual(
    drawn.map((m) => m.look || 'morning'),
    ['morning', 'orders', 'day', 'evening'],
    'утро, подработка, день и вечер на Шабашке'
  );
});

test('17:00 — «День на Шабашке»: свежие вакансии с зарплатой', async () => {
  await stories.tick(deps, bishkek(18, 17, 5));
  assert.deepEqual(drawn[0], {
    look: 'day',
    day: '18 декабря',
    head: '3 свежие вакансии',
    rows: [
      { pay: 'от 45 000 сом', title: 'Электрик' },
      { pay: 'от 35 000 сом', title: 'Кассир' },
      { pay: 'от 30 000 сом', title: 'Охранник' },
    ],
    note: '',
  });
  const saved = data.fresh;
  data.fresh = saved.slice(0, 3);
  settings.clear();
  assert.equal(await stories.tick(deps, bishkek(18, 17, 5)), 'skip', 'с зарплатой меньше трёх — истории нет');
  data.fresh = saved;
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
  assert.match(story.caption, /^📞 .*шабашка\.com\/vacancies\?s=w\n/, 'в WhatsApp ссылка нажимается');
  assert.equal(toGroup[0].image, picture.image);
});

// Владелец, 18.12.2026: «если это группа в WhatsApp — пусть даёт ссылку в Telegram». Из канала
// (803 подписчика) — в WhatsApp-группу для общения, из неё — в Telegram-группу.
test('подпись: из канала зовём в WhatsApp-группу, из группы — в Telegram-группу', async () => {
  await stories.tick(deps, bishkek(18, 14, 5));
  assert.match(toChannel[0].caption, /^📞 .*шабашка\.com\/orders\?s=w\n💬 .*WhatsApp-групп.*: https:\/\/chat\.whatsapp\.com\/ABC$/);
  assert.match(toGroup[0].caption, /^📞 .*шабашка\.com\/orders\?s=w\n✈️ .*Telegram-групп.*: шабашка\.com\/g\/whatsapp$/);
});

// Владелец, 18.12.2026: «пусть в Instagram знают, что у нас есть WhatsApp-группа». Подписи у
// истории Instagram нет — адрес стоит на картинке, вместо строки «+104 новые вакансии».
test('на картинке — адрес WhatsApp-группы', async () => {
  const withChat = { ...deps, waChat: async (from) => `https://xn--80aaac0cyed.com/chat${from}` };
  await stories.tick(withChat, bishkek(18, 10, 5));
  await stories.tick(withChat, bishkek(18, 17, 5));
  assert.deepEqual(drawn.map((m) => m.note), Array(2).fill('WhatsApp-группа: шабашка.com/chat'));
  assert.equal(drawn[0].head, 'Топ-3 вакансии дня по зарплате');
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
  assert.equal(stats.counters['story.wag'], undefined);
  assert.equal(stats.counters['story.wag.no'], undefined);
  assert.doesNotMatch(toChannel[0].caption, /WhatsApp|chat\.whatsapp/, 'и звать в неё некуда');
});

// Команда /story: проверить сразу, не дожидаясь часа, — и увидеть причину отказа.
test('/story — история сейчас и ответ по каждой площадке', async () => {
  answer.group = new Error('not-acceptable <x>');
  const text = await stories.command('', deps);
  assert.match(text, /Instagram: ✅/);
  assert.match(text, /WhatsApp-канал: ✅/);
  assert.match(text, /WhatsApp-группа: ⚠️ not-acceptable/);
  assert.equal(drawn[0].head, 'Топ-3 вакансии дня по зарплате', 'без слова — утро на Шабашке');
  assert.equal(settings.size, 0, 'расписание проверка не трогает');

  answer.group = true;
  assert.match(await stories.command('day', deps), /WhatsApp-группа: ✅/);
  assert.equal(drawn[1].look, 'day');
  assert.match(await stories.command('чепуха', deps), /\/story top/);
});

// Владелец, 20.12.2026: «пишут: можете дать номер этой вакансии». В истории Instagram ссылок и
// подписи нет, поэтому номер — прямо на картинке.
test('на картинке у каждой вакансии — номер', async () => {
  const saved = { ...data };
  const call = (items) => items.map((item, i) => ({ ...item, parsed: { ...item.parsed, phone: `+99670011122${i}` } }));
  Object.assign(data, { top: call(data.top), fresh: call(data.fresh) });
  await stories.tick(deps, bishkek(18, 10, 5));
  await stories.tick(deps, bishkek(18, 17, 5));
  Object.assign(data, saved);
  assert.deepEqual(drawn[0].rows[0], { pay: 'от 60 000 сом', title: 'Водитель', phone: '0700 111 220' });
  // Вакансия без зарплаты пропущена — номера не съезжают на соседа.
  assert.deepEqual(drawn[1].rows.map((row) => [row.title, row.phone]), [
    ['Электрик', '0700 111 220'],
    ['Кассир', '0700 111 222'],
    ['Охранник', '0700 111 223'],
  ]);
});
