// Команда /whatsapp в боте (см. src/whatsapp/index.js): состояние канала, код
// привязки второго номера и подборка вне расписания. Подключение и подборки
// подменены — у них свои тесты (whatsapp-channel, whatsapp-digest).
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

process.env.WA_CHANNEL = 'https://whatsapp.com/channel/0029VbDkFgd90x2sGL6f6m0p';
process.env.WA_PHONE = '996700123456';

const fake = {
  info: { status: 'open', name: 'Жумуш | Работа | Шабашка', lastError: '', phone: '996700123456' },
  code: 'ABCD1234',
  posted: [],
  options: null,
  followers: async () => 58,
  groupLink: '',
};
fake.group = {
  started: 0,
  calls: [],
  start: () => {
    fake.group.started += 1;
  },
  link: async () => fake.groupLink,
  onMessages: async (...args) => fake.group.calls.push(['messages', ...args]),
  create: async () => {
    if (fake.groupError) throw new Error(fake.groupError);
    const created = !fake.groupLink;
    fake.groupLink = 'https://chat.whatsapp.com/ABC';
    return { link: fake.groupLink, created };
  },
  attach: async (url) => {
    fake.group.calls.push(['attach', url]);
    return { link: url, name: 'Своя <группа>' };
  },
  off: async () => {
    fake.groupLink = '';
  },
  allowAgain: async (id) => id === '666@lid',
  summaryLines: async () => ['💬 WhatsApp-группа: 3 участника'],
};
const published = [];
const requireSrc = install({
  [at('whatsapp/channel.js')]: {
    channelLink: (url) => url,
    createChannel: (options) => {
      fake.options = options;
      return {
        enabled: true,
        start: () => {},
        link: async () => fake.code,
        post: async (text) => fake.posted.push(text),
        info: () => fake.info,
        followers: () => fake.followers(),
        use: async (fn) => fn({}),
      };
    },
  },
  [at('whatsapp/digest.js')]: {
    HOURS: [9, 12, 15, 18, 21],
    ORDERS_HOUR: 15,
    start: () => {},
    groupOrders: async (deps, options) => ({ text: typeof deps.siteUrl, ids: options.shown }),
    publish: async (deps) => {
      published.push(deps);
      await deps.post('подборка');
      return published.length === 1 ? 'ok' : 'skip';
    },
  },
  // Группа для общения — у неё свой тест (whatsapp-group).
  [at('whatsapp/group.js')]: {
    createGroup: (options) => {
      fake.groupOptions = options;
      return fake.group;
    },
  },
  [at('telegram/notify.js')]: { notifyAdmins: async () => {} },
  [at('telegram/api.js')]: { esc: (s) => String(s ?? '').replace(/</g, '&lt;') },
});
const whatsapp = requireSrc('whatsapp/index.js');

test('канал и номер — из WA_CHANNEL и WA_PHONE', () => {
  assert.equal(fake.options.invite, process.env.WA_CHANNEL);
  assert.equal(fake.options.phone, '996700123456');
});

test('/whatsapp — состояние, канал, расписание и что можно сделать', async () => {
  const text = await whatsapp.command('');
  assert.match(text, /✅ подключён/);
  assert.match(text, /Жумуш \| Работа \| Шабашка/);
  assert.match(text, /9:00, 12:00, 15:00, 18:00, 21:00 \(в 15:00 — подработка\)/);
  assert.match(text, /\/whatsapp link/);
  assert.match(text, /\/whatsapp now/);
});

test('/whatsapp link — код по четыре знака и где его ввести', async () => {
  fake.info = { ...fake.info, status: 'unlinked' };
  const text = await whatsapp.command('link');
  assert.match(text, /<b>ABCD-1234<\/b>/);
  assert.match(text, /\+996700123456/);
  assert.match(text, /Привязать по номеру телефона/);

  fake.code = null;
  assert.match(await whatsapp.command('link'), /уже привязан/);
});

test('/whatsapp now — подборка уходит в канал сразу; мало вакансий — так и сказано', async () => {
  whatsapp.start({ siteUrl: () => 'https://xn--80aaac0cyed.com/vacancies', pretty: (url) => url });
  assert.match(await whatsapp.command('now'), /✅ Подборка ушла в канал/);
  assert.deepEqual(fake.posted, ['подборка'], 'подборка — через подключение к каналу');
  assert.match(await whatsapp.command('now'), /меньше трёх/);
});

test('ошибка показана, но без HTML-разметки из неё', async () => {
  fake.info = { ...fake.info, status: 'connecting', lastError: 'Connection <Failure>' };
  assert.match(await whatsapp.command(''), /Последняя ошибка: Connection &lt;Failure>/);
});

// Подписчики канала — для сводки (см. telegram/summary.js). Сводка не должна ждать
// WhatsApp: не подключён — сразу null, завис — null через waitMs.
test('подписчики канала для сводки — без долгого ожидания', async () => {
  fake.info = { ...fake.info, status: 'open' };
  assert.equal(await whatsapp.followers(), 58);

  fake.info = { ...fake.info, status: 'connecting' };
  let asked = 0;
  fake.followers = async () => {
    asked += 1;
    return 58;
  };
  assert.equal(await whatsapp.followers(), null, 'не подключён — не будим ради сводки');
  assert.equal(asked, 0);

  fake.info = { ...fake.info, status: 'open' };
  fake.followers = () => new Promise(() => {});
  assert.equal(await whatsapp.followers({ waitMs: 20 }), null, 'завис — сводка идёт без WhatsApp');

  fake.followers = async () => {
    throw new Error('rate-overlimit');
  };
  assert.equal(await whatsapp.followers(), null, 'ошибка — тоже просто без числа');
});

// Группа для общения (владелец, 16.12.2026). Создаётся только по команде владельца.
test('/whatsapp group — создаёт группу, повторно отдаёт ту же ссылку', async () => {
  fake.info = { ...fake.info, status: 'open', lastError: '' };
  assert.match(await whatsapp.command(''), /Группа: нет[^\n]*\/whatsapp group/);
  const made = await whatsapp.command('group');
  assert.match(made, /✅ Группа создана/);
  assert.match(made, /https:\/\/chat\.whatsapp\.com\/ABC/);
  assert.match(made, /сделайте .*админом/, 'номер заблокируют — группа должна остаться у владельца');
  assert.match(await whatsapp.command('group'), /Группа уже есть/);
  assert.match(await whatsapp.command(''), /Группа: https:\/\/chat\.whatsapp\.com\/ABC/);
  assert.match(await whatsapp.command('group', 'off'), /отключ/);
  assert.equal(fake.groupLink, '');

  assert.match(await whatsapp.command('group', 'https://chat.whatsapp.com/XYZ'), /✅ Группа подключена: Своя &lt;группа>/);
  assert.deepEqual(fake.group.calls.at(-1), ['attach', 'https://chat.whatsapp.com/XYZ']);

  fake.groupError = 'not-authorized <1>';
  assert.match(await whatsapp.command('group'), /Группа не создалась: not-authorized &lt;1>[\s\S]*\/whatsapp group https/);
  fake.groupError = '';
});

test('группа работает на подключении канала, ссылка на неё — в подборках', async () => {
  assert.equal(fake.group.started, 1, 'тема дня — вместе с подборками');
  assert.equal(typeof fake.groupOptions.use, 'function');
  await fake.options.onMessages('сокет', { messages: [] });
  assert.deepEqual(fake.group.calls.at(-1), ['messages', 'сокет', { messages: [] }]);
  fake.groupLink = 'https://chat.whatsapp.com/ABC';
  assert.equal(await published[0].groupUrl(), 'https://chat.whatsapp.com/ABC');
  fake.group.link = async () => {
    throw new Error('база не ответила');
  };
  assert.equal(await published[0].groupUrl(), '', 'база не ответила — подборка выходит без строки про группу');
});

test('свежие заказы для группы собирает та же подборка, что и для канала', async () => {
  assert.deepEqual(await fake.groupOptions.orders({ shown: [1] }), { text: 'function', ids: [1] });
});

test('кнопка «Разрешить писать» под отчётом модератора', async () => {
  const answers = [];
  const edits = [];
  const deps = { answer: async (id, text) => answers.push(text), edit: async (...args) => edits.push(args) };
  const query = (data) => ({ id: 'q', data, message: { chat: { id: 1 }, message_id: 5 } });
  assert.equal(await whatsapp.onCallback(query('gr:12'), deps), false, 'чужая кнопка');
  assert.equal(await whatsapp.onCallback(query('wg:666@lid'), deps), true);
  assert.match(answers[0], /снова может писать/);
  assert.equal(edits.length, 1, 'кнопка убрана');
  assert.equal(await whatsapp.onCallback(query('wg:1@lid'), deps), true);
  assert.match(answers[1], /уже/);
});

test('строка группы в сводке — и без неё, если WhatsApp молчит', async () => {
  assert.deepEqual(await whatsapp.groupLines(() => 0), ['💬 WhatsApp-группа: 3 участника']);
  fake.group.summaryLines = () => new Promise(() => {});
  assert.deepEqual(await whatsapp.groupLines(() => 0, { waitMs: 20 }), []);
});
