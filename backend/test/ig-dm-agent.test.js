// Автоответчик директа Instagram: что понял и что ответил (src/dm/igAgent.js).
// Большинство сообщений — «номер?», «актуально?», «салам». Их бот понимает по словам, без модели: ключи Groq
// нужны объявлениям (владелец, 27 декабря 2026: «снизить нагрузку на ключи»).
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

process.env.PUBLIC_URL = 'https://xn--80aaac0cyed.com';
delete process.env.AD_PRICE;

let model = () => ({ intent: 'human' });
let modelCalls = 0;
let kind = null;
const requireSrc = install({
  [at('telegram/extract.js')]: {
    complete: async (system, content, opts) => {
      modelCalls += 1;
      kind = opts.kind;
      return model(content);
    },
  },
});
const agent = requireSrc('dm/igAgent.js');
const SITE = 'https://xn--80aaac0cyed.com';

// Поиск по сайту — заглушка: что есть, решает тест.
let base = {};
const find = {
  byRefs: async () => base.refs || [],
  byWork: async (query) => {
    base.asked = query;
    return base.work || [];
  },
};
const card = (id, title, extra = {}) => ({ type: 'vacancy', id, title, city: 'Бишкек', open: true, ...extra });

async function ask(text, { history = [], refs = {}, media = false } = {}) {
  return agent.answer({ text, history, refs, media, find });
}
const reset = () => {
  base = {};
  modelCalls = 0;
  model = () => ({ intent: 'human' });
};

test('частые вопросы бот понимает по словам, без ключей', async () => {
  const cases = {
    'Здравствуйте': 'greeting',
    'Саламатсызбы!!': 'greeting',
    'Ассалому алейкум': 'greeting',
    'номер?': 'number',
    'Можно номер пожалуйста': 'number',
    'Номерин берип коёсузбу': 'number',
    'Ещё актуально?': 'number',
    'как связаться с работодателем': 'number',
    'Айлыгы канча': 'number',
    'Жумуш барбы': 'seek',
    'Мага иш керек': 'seek',
    'Ашпозчу болуп иштесем, жумуш барбы': 'seek',
    'Уберите объявление с номером 0700123456': 'remove',
    'ищу работу': 'seek',
    'Удалённая работа есть?': 'seek',
    'Уберите мой номер': 'remove',
    'удалите объявление пожалуйста': 'remove',
    'Менин номеримди өчүрүп койгулачы': 'remove',
    'Сколько стоит реклама?': 'ad',
    'Жарнама канча турат': 'ad',
    'Как разместить объявление?': 'place',
    'как подать вакансию': 'place',
    'Жарыя кантип берсе болот': 'place',
    'Как к вам устроиться?': 'number',
    'Где вы находитесь?': 'number',
    'Номер неправильный': 'wrong',
    'почему номер не отвечает': 'wrong',
    'не могу дозвониться': 'wrong',
    'номер туура эмес': 'wrong',
    'телефону очук экен': 'wrong',
    'трубканы албайт': 'wrong',
    'Меня обманули, перевела деньги': 'scam',
    'Спасибо большое': 'thanks',
    'рахмат': 'thanks',
    'ок 👍': 'thanks',
  };
  reset();
  for (const [text, intent] of Object.entries(cases)) {
    assert.equal(agent.quick(text)?.intent, intent, text);
  }
  assert.equal(modelCalls, 0);
});

test('непонятное и длинное решает модель, а не слова', () => {
  for (const text of [
    'Увидела вашу рекламу, работа ещё есть?',
    'Мы открываем кафе и хотели бы понять, как с вами работать, есть ли у вас договор и какие документы нужны от нас',
    'А вы кто?',
    // Это работодатель прислал своё объявление, а не человек ищет номер.
    'Требуется повар в кафе, график 2/2, зарплата 35000',
    'Ашпозчу керек, байланыш 0700 12 34 56',
    'Мой номер 0700123456, позвоните',
  ]) {
    assert.equal(agent.quick(text), null, text);
  }
});

test('первый ответ честно говорит, что это автоответчик, второй — уже нет', async () => {
  reset();
  const first = await ask('Здравствуйте, номер можно?');
  assert.match(first.replies[0], /^Здравствуйте! Это автоответчик Шабашки\./);
  const history = [
    { from: 'them', text: 'Здравствуйте, номер можно?', at: Date.now() },
    { from: 'bot', text: first.replies[0], intent: 'number', at: Date.now() },
  ];
  const next = await ask('Как подать вакансию?', { history });
  assert.doesNotMatch(next.replies[0], /автоответчик/);
});

test('«номер?» без уточнения — страница вакансий дня и просьба назвать работу', async () => {
  reset();
  const out = await ask('номер?');
  assert.match(out.replies[0], new RegExp(`${SITE}/day\\?s=i`));
  assert.match(out.replies[0], /какая работа/);
  assert.equal(out.handoff, false);
  assert.equal(modelCalls, 0);
});

test('назвали работу — бот даёт ссылки на открытые объявления, а не номер', async () => {
  reset();
  base.work = [card(12, 'Повар в кафе'), card(15, 'Повар-универсал', { city: 'Ош' })];
  const out = await ask('Можно номер повара?');
  assert.equal(base.asked.label, 'повар');
  assert.match(out.replies[0], new RegExp(`Повар в кафе, Бишкек\\n${SITE}/vacancies/12\\?s=i`));
  assert.match(out.replies[0], new RegExp(`${SITE}/vacancies/15\\?s=i`));
  assert.doesNotMatch(out.replies.join(), /0\d{9}|\+996/);
  assert.equal(modelCalls, 0, 'профессия узнаётся по словам');
});

test('одно слово «повар» после вопроса бота — тоже поиск', async () => {
  reset();
  base.work = [card(12, 'Повар в кафе')];
  const out = await ask('Повар, Ош');
  assert.equal(base.asked.city, 'Ош');
  assert.match(out.replies[0], /vacancies\/12/);
  assert.equal(modelCalls, 0);
});

test('по работе ничего не открыто — так и говорим', async () => {
  reset();
  const out = await ask('номер сварщика');
  assert.match(out.replies[0], /открытых объявлений сейчас нет/);
  assert.match(out.replies[0], new RegExp(`${SITE}/vacancies\\?s=i`));
});

test('прислали наш пост — ссылка именно на это объявление', async () => {
  reset();
  base.refs = [card(77, 'Посудомойщица')];
  const out = await ask('номер', { refs: { media: ['1789'] } });
  assert.match(out.replies[0], /«Посудомойщица»/);
  assert.match(out.replies[0], new RegExp(`${SITE}/vacancies/77\\?s=i`));
  assert.match(out.replies[0], /не работодатель/);
});

test('пост без единого слова — тоже вопрос про это объявление', async () => {
  reset();
  base.refs = [card(77, 'Посудомойщица')];
  const out = await ask('', { refs: { media: ['1789'] }, media: true });
  assert.match(out.replies[0], /vacancies\/77/);
});

test('объявление закрыто — говорим, а не шлём на пустую страницу', async () => {
  reset();
  base.refs = [card(77, 'Посудомойщица', { open: false })];
  const out = await ask('ещё актуально?', { refs: { media: ['1789'] } });
  assert.match(out.replies[0], /уже закрыто/);
  assert.match(out.replies[0], /\/day\?s=i/);
  assert.doesNotMatch(out.replies[0], /vacancies\/77/);
});

test('голосовое или фото — просим написать словами', async () => {
  reset();
  const out = await ask('', { media: true });
  assert.match(out.replies[0], /словами/);
  assert.equal(modelCalls, 0);
});

test('пишут по-кыргызски — отвечаем по-кыргызски', async () => {
  reset();
  const out = await ask('Саламатсызбы, номерин берип коёсузбу');
  assert.match(out.replies[0], /^Саламатсызбы!/);
  assert.match(out.replies[0], /Кайсы жумуш/);
  assert.equal(out.lang, 'ky');
});

test('реклама: условия человеку, разговор — владельцу; цену без AD_PRICE не выдумываем', async () => {
  reset();
  const out = await ask('Сколько стоит реклама?');
  assert.match(out.replies[0], /Threads и ролик в Instagram/);
  assert.match(out.replies[0], /назовёт цену/);
  assert.doesNotMatch(out.replies[0], /\d+ сом/);
  assert.equal(out.handoff, true);
});

test('убрать объявление — сам на /ubrat; не вышло — владельцу', async () => {
  reset();
  const out = await ask('Уберите мой номер');
  assert.match(out.replies[0], new RegExp(`${SITE}/ubrat\\?s=i`));
  assert.equal(out.handoff, false);
  const history = [{ from: 'bot', text: out.replies[0], intent: 'remove', at: Date.now() }];
  const again = await ask('удалите мой номер!!', { history });
  assert.equal(again.handoff, true);
});

test('номер неправильный — не посылаем снова на ту же страницу, а говорим, что сделать', async () => {
  reset();
  const out = await ask('Номер неправильный');
  assert.match(out.replies[0], /Пожаловаться/);
  assert.equal(out.handoff, false);
  const history = [{ from: 'bot', text: out.replies[0], intent: 'wrong', at: Date.now() }];
  assert.equal((await ask('номер же неправильный', { history })).handoff, true);
});

test('«номер» по кругу: второй раз просим название, третий — владельцу', async () => {
  reset();
  const history = [];
  const step = async () => {
    const out = await ask('номер', { history });
    out.replies.forEach((text) => history.push({ from: 'bot', text, intent: out.intent, at: Date.now() }));
    return out;
  };
  await step();
  const second = await step();
  assert.match(second.replies[0], /название работы/);
  assert.equal(second.handoff, false);
  assert.equal((await step()).handoff, true);
});

test('«спасибо» и смайлик ответа не требуют', async () => {
  reset();
  assert.deepEqual((await ask('Спасибо большое')).replies, []);
  assert.deepEqual((await ask('👍👍')).replies, []);
  assert.equal(modelCalls, 0);
});

test('модель отвечает на вопрос, но номер или чужая ссылка из её ответа не уходят', async () => {
  reset();
  model = () => ({ intent: 'question', lang: 'ru', answer: 'Нет, для соискателей всё бесплатно.' });
  assert.match((await ask('А за это надо что-то платить вам?')).replies[0], /бесплатно/);
  assert.equal(kind, 'background', 'резерв под рекламу переписка не трогает');
  for (const answer of ['Звоните 0700 123 456', 'Смотрите на https://chuzhoy.com/a', '']) {
    model = () => ({ intent: 'question', lang: 'ru', answer });
    const out = await ask('А вы кто такие вообще?');
    assert.equal(out.handoff, true, answer);
    assert.doesNotMatch(out.replies.join(), /0700|chuzhoy/);
  }
});

test('модель назвала профессию, которой нет в списке, — ищем по её словам', async () => {
  reset();
  model = () => ({ intent: 'number', lang: 'ru', work: 'монтажник окон', city: '' });
  base.work = [card(31, 'Монтажник пластиковых окон')];
  const out = await ask('Я по поводу окна ставить, вы писали вчера');
  assert.equal(base.asked.label, 'монтажник окон');
  assert.ok(base.asked.patterns.length === 2);
  assert.match(out.replies[0], /vacancies\/31/);
});

test('модель недоступна — меню, а не молчание и не звонок владельцу', async () => {
  reset();
  model = () => {
    throw new Error('лимиты');
  };
  const out = await ask('А вы кто такие вообще?');
  assert.match(out.replies[0], /«номер»/);
  assert.equal(out.handoff, false);
});

test('все слова из меню бот потом понимает', async () => {
  reset();
  for (const hello of ['Здравствуйте', 'Саламатсызбы']) {
    const menu = (await ask(hello)).replies[0];
    const words = [...menu.matchAll(/«([^»]+)»/g)].map((m) => m[1]);
    assert.equal(words.length, 5, hello);
    for (const word of words) assert.ok(agent.quick(word), word);
  }
});

test('ни один ответ не длиннее 1000 байт — больше Instagram не принимает', async () => {
  reset();
  const long = 'Очень длинное название вакансии, в которое автор вписал всё подряд '.repeat(3);
  base.work = [card(1, long), card(2, long), card(3, long)];
  for (const text of ['номер повара', 'ашпозчу керек номерин бериңиз', 'номер', 'реклама', 'жарнама', 'подать', 'убрать', 'обманули', 'номер туура эмес', 'не могу дозвониться', 'Саламатсызбы', 'жумуш барбы']) {
    for (const reply of (await ask(text)).replies) assert.ok(Buffer.byteLength(reply) <= 1000, `${text}: ${Buffer.byteLength(reply)}`);
  }
});

test('ссылки и посты достаются из сообщения', () => {
  const refs = agent.refsOf({
    message: 'вот шабашка.com/vacancies/321 и https://www.instagram.com/reel/DAbc_1-x/?igsh=1',
    shares: { data: [{ id: '1789', description: 'Номер — на сайте: шабашка.com/orders/55', url: 'https://www.instagram.com/p/XYZ/' }] },
  });
  assert.deepEqual(refs.listings, [{ type: 'vacancy', id: 321 }, { type: 'order', id: 55 }]);
  assert.deepEqual(refs.media, ['1789']);
  assert.deepEqual(refs.codes.sort(), ['DAbc_1-x', 'XYZ']);
});
