// Бот открыт всем ради подписки на вакансии (см. src/telegram/subscriptions.js),
// поэтому: в синей кнопке «Меню» подписчик видит только команды подписки, а
// админские — только админ в своей личке (src/telegram/commands.js); посторонний
// не может завалить бота сообщениями (src/telegram/throttle.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const commands = require('../src/telegram/commands');
const throttle = require('../src/telegram/throttle');

function fakeTg({ description = '', short = '' } = {}) {
  const calls = [];
  return {
    calls,
    call: async (method, payload) => {
      calls.push({ method, payload });
      if (method === 'getMyDescription') return { description };
      if (method === 'getMyShortDescription') return { short_description: short };
      return true;
    },
  };
}

test('подписчику — подписка и свои услуги, админу — его список в своей личке', async () => {
  const tg = fakeTg();
  await commands.setCommands(tg, ['111', '222']);
  const sets = tg.calls.filter((c) => c.method === 'setMyCommands');
  assert.equal(sets.length, 3);

  const everyone = sets.find((c) => !c.payload.scope);
  assert.deepEqual(
    everyone.payload.commands.map((c) => c.command),
    ['start', 'subs', 'usluga', 'stop'],
    'никаких /ad, /products и /spam у всех'
  );

  for (const id of [111, 222]) {
    const admin = sets.find((c) => c.payload.scope && c.payload.scope.chat_id === id);
    assert.equal(admin.payload.scope.type, 'chat');
    const names = admin.payload.commands.map((c) => c.command);
    for (const name of ['menu', 'ad', 'products', 'stats', 'subs']) assert.ok(names.includes(name), name);
  }
});

// Владелец, 24.12.2026: «кому написать… нужно убрать, я никому из них не пишу. Просто остановить, в будущем
// можно использовать». Включается переменной OUTREACH=on.
test('«Кому написать» остановлено: нет ни в меню, ни в командах; OUTREACH=on возвращает', () => {
  const load = (value) => {
    if (value) process.env.OUTREACH = value;
    else delete process.env.OUTREACH;
    for (const name of ['menu', 'commands']) delete require.cache[require.resolve(`../src/telegram/${name}`)];
    const menu = require('../src/telegram/menu');
    return {
      on: menu.OUTREACH_ON,
      buttons: menu.homeView().extra.reply_markup.inline_keyboard.flat().map((b) => b.callback_data),
      commands: require('../src/telegram/commands').ADMIN_COMMANDS.map((c) => c.command),
    };
  };
  const off = load();
  assert.equal(off.on, false);
  assert.ok(!off.buttons.includes('or:more'));
  assert.ok(off.buttons.includes('m:stats'), 'сводка на месте');
  assert.ok(!off.commands.includes('outreach'));

  const on = load('on');
  assert.equal(on.on, true);
  assert.ok(on.buttons.includes('or:more'));
  assert.ok(on.commands.includes('outreach'));
  load();
});

test('админ, с которым бот ещё не говорил, не ломает меню остальным', async () => {
  const tg = fakeTg();
  const call = tg.call;
  tg.call = async (method, payload) => {
    if (payload && payload.scope && payload.scope.chat_id === 111) throw new Error('Telegram setMyCommands: Bad Request: chat not found');
    return call(method, payload);
  };
  await commands.setCommands(tg, ['111', '222']);
  assert.ok(tg.calls.some((c) => c.payload.scope && c.payload.scope.chat_id === 222));
});

test('описание бота ставим, только если его нет: заданное в BotFather не трогаем', async () => {
  const empty = fakeTg();
  await commands.describeBot(empty);
  assert.match(empty.calls.find((c) => c.method === 'setMyDescription').payload.description, /вакансии/);
  assert.ok(empty.calls.find((c) => c.method === 'setMyShortDescription').payload.short_description.length <= 120);

  const filled = fakeTg({ description: 'Своё описание', short: 'Своё' });
  await commands.describeBot(filled);
  assert.ok(!filled.calls.some((c) => c.method.startsWith('set')), 'своё описание админа не перезаписываем');
});

// В русском Telegram кнопка в пустом чате с ботом — «Запустить», а не «Старт»:
// пожилому человеку слово с экрана должно совпадать со словом в подсказке.
// Наше прежнее описание («Нажмите «Старт»…») бот меняет сам, чужое — не трогает.
test('описание бота: «Запустить», а наше старое со «Старт» обновляется само', async () => {
  const empty = fakeTg();
  await commands.describeBot(empty);
  const text = empty.calls.find((c) => c.method === 'setMyDescription').payload.description;
  assert.match(text, /Нажмите «Запустить»/);
  assert.doesNotMatch(text, /«Старт»/);

  const old = fakeTg({
    description:
      'Шабашка — вакансии и подработка в Бишкеке. Нажмите «Старт» и отметьте профессии: раз в час, с 9:00 до 21:00, пришлю свежие вакансии по ним. Без спама — только когда есть новое. Все объявления — на шабашка.com',
    short: 'Своё',
  });
  await commands.describeBot(old);
  const updated = old.calls.find((c) => c.method === 'setMyDescription');
  assert.ok(updated, 'наше прежнее описание заменено');
  assert.match(updated.payload.description, /Нажмите «Запустить»/);
});

// Анкета мастера — это до шести фото подряд и пять ответов: прежние десять обрывали её на середине.
test('постороннему — норма действий в минуту, но анкета мастера с фото в неё помещается', () => {
  assert.ok(throttle.LIMIT >= 20);
  throttle.reset();
  const t0 = 1_000_000;
  const got = Array.from({ length: throttle.LIMIT + 5 }, (_, i) => throttle.allow(42, t0 + i));
  assert.equal(got.filter(Boolean).length, throttle.LIMIT);
  assert.equal(throttle.allow(43, t0 + 40), true, 'у другого свой счёт');
  assert.equal(throttle.allow(42, t0 + throttle.WINDOW_MS + 40), true, 'через минуту — снова можно');
});
