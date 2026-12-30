// Кыргызский в директе Instagram (владелец, 27 декабря 2026: «самое главное сделать его на кыргызском языке»).
// Пишут по-разному: с ү, ө, ң, без них и латиницей.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

process.env.PUBLIC_URL = 'https://xn--80aaac0cyed.com';
let modelCalls = 0;
let model = () => ({ intent: 'human', lang: 'ru' });
const requireSrc = install({
  [at('telegram/extract.js')]: {
    complete: async () => {
      modelCalls += 1;
      return model();
    },
  },
});
const agent = requireSrc('dm/igAgent.js');
const { langOf } = requireSrc('dm/igLang.js');

let work = [];
const find = { byRefs: async () => [], byWork: async () => work };
const ask = (text, history = []) => agent.answer({ text, history, find });

test('кыргызский узнаётся и без ү, ө, ң, и латиницей', () => {
  for (const text of [
    'Саламатсызбы',
    'салам',
    'номер барбы',
    'номерин бериниз',
    'Номерин жазып коёсузбу',
    'номерин жазып коесузбу',
    'Номер жибергиле',
    'эже номер берчи',
    'кайда жайгашкан',
    'адрес кайсы жерде',
    'мен 17 жаштамын',
    'озум швея',
    'актуалдуубу',
    'Работа жок',
    'канча толойт',
    'Здравствуйте, жумуш барбы',
    'jumush barby',
    'nomerin berinizchi',
  ]) {
    assert.equal(langOf(text), 'ky', text);
  }
});

test('русский кыргызским не становится', () => {
  for (const text of [
    'Здравствуйте, номер можно',
    'Салам, можно номер пожалуйста',
    'нужна работа',
    'какой график и зарплата',
    'чтобы устроиться, что нужно',
    'могила работы',
    'есть подработка на сегодня',
    'nomer mojno',
  ]) {
    assert.equal(langOf(text), 'ru', text);
  }
  assert.equal(langOf('установка окон'), null, '«уста» — мастер, а «установка» — нет');
});

test('по одному слову «номер» язык не понять: берём из переписки, а в первый раз говорим, что умеем и по-кыргызски', async () => {
  assert.equal(langOf('номер'), null);
  const first = await ask('номер');
  assert.equal(first.lang, 'ru');
  assert.match(first.replies[0], /Кыргызча жазсаңыз, кыргызча жооп берем/);
  const next = await ask('номер', [
    { from: 'them', text: 'жумуш барбы', at: Date.now() },
    { from: 'bot', text: 'ответ', intent: 'greeting', at: Date.now() },
  ]);
  assert.equal(next.lang, 'ky');
  assert.doesNotMatch(next.replies[0], /[ыэ]т[оа]т|Напишите/);
});

test('частые кыргызские вопросы бот понимает без ключей', () => {
  const cases = {
    'номерин бериниз': 'number',
    'nomerin berinizchi': 'number',
    'Кайда жайгашкан': 'number',
    'адрес кайсы жерде': 'number',
    'Айлыгы канча болот': 'number',
    'канча төлөйсүз': 'number',
    '17 жашка болобу': 'number',
    'Иш убактысы кандай': 'number',
    'актуалдуубу': 'number',
    'дагы эле керекпи': 'number',
    'jumush barby': 'seek',
    'Мага жумуш керек эле': 'seek',
    'Кыздарга иш барбы': 'seek',
    'Адам керекпи': 'seek',
    'Жарыя бергим келет': 'place',
    'Бизге кызматкер керек': 'place',
    'Жарыяны өчүрүп коюңузчу': 'remove',
    'Алдап кетишти, акча салдым': 'scam',
    'Жарнаманын баасы канча': 'ad',
    'чоң рахмат': 'thanks',
    'rahmat': 'thanks',
  };
  for (const [text, intent] of Object.entries(cases)) assert.equal(agent.quick(text)?.intent, intent, text);
});

test('профессию в кыргызском ответе называем по-кыргызски', async () => {
  work = [];
  assert.match((await ask('ашпозчу керекпи, жумуш барбы')).replies[0], /^.*\nАшпозчу: азыр ачык жарыя жок/);
  work = [{ type: 'vacancy', id: 5, title: 'Айдоочу керек', city: 'Ош', open: true }];
  assert.match((await ask('айдоочу жумуш барбы Ошто')).replies[0], /Азыр ачык — айдоочу, Ош:/);
  assert.equal(modelCalls, 0);
});

test('в кыргызских ответах нет русских фраз', async () => {
  work = [];
  const russian = /(?<!\p{L})(?:номера|сайте|напишите|пожалуйста|вакансии|объявлени[ея]|администратор ответит|работу|если|или)(?!\p{L})/iu;
  for (const text of [
    'Саламатсызбы', 'номерин бериниз', 'жумуш барбы', 'ашпозчу жумуш барбы', 'жарыя бергим келет',
    'номер туура эмес', 'жарыяны өчүрүп коюңузчу', 'жарнама канча турат', 'алдап кетишти',
  ]) {
    const out = await ask(text);
    assert.equal(out.lang, 'ky', text);
    // В кавычках — кнопки сайта: они на русском.
    assert.doesNotMatch(out.replies.join('\n').replace(/«[^»]*»/g, ''), russian, text);
  }
});

test('модель спутала язык — верим словам человека', async () => {
  model = () => ({ intent: 'question', lang: 'ru', answer: 'Ооба, бекер.' });
  const out = await ask('сиздер менен иштешүү үчүн эмне кылыш керек деп сурайын дегем');
  assert.equal(out.lang, 'ky');
  assert.match(out.replies[0], /^Саламатсызбы!/);
});

// Первый же вопрос после включения (29 декабря 2026) — «Куно толонбу»: бот не понял и прислал меню.
test('«платят каждый день?» — это об условиях вакансии, а не непонятное', async () => {
  for (const text of [
    'Куно толонбу',
    'Күнө төлөнбү?',
    'күнүнө төлөнөбү',
    'кун сайын толойбу',
    'күндүк акы барбы',
    'kuno tolonobu',
    'оплата каждый день?',
    'расчёт ежедневный?',
    'выплаты сразу?',
    'ежедневная оплата?',
    'барбы',
  ]) {
    assert.equal(agent.quick(text)?.intent, 'number', text);
  }
  // Ищут подённую работу — нужны вакансии, а не «где номер».
  for (const text of ['күндүк жумуш барбы', 'есть работа с ежедневной оплатой?', 'күнүнө төлөй турган жумуш керек']) {
    assert.equal(agent.quick(text)?.intent, 'seek', text);
  }
  // Спрашивают о деньгах вперёд — это не график выплат.
  assert.notEqual(agent.quick('алдын ала төлөйбүзбү')?.intent, 'number');

  const before = modelCalls;
  const { lang, replies } = await ask('Куно толонбу');
  assert.equal(modelCalls, before, 'без ИИ');
  assert.equal(lang, 'ky');
  assert.match(replies[0], /шарттар/i, 'условия — на странице объявления');
});

// Опечатка в «жумуш»: бот понимал это как «ищу техничку» и рассказывал, как подать вакансию.
test('«техничага жумш керек» — человек ищет работу, хоть и с опечаткой', async () => {
  for (const text of ['Техничага жумш керек.', 'техничкага жумуш керек', 'жумш барбы']) {
    assert.equal(agent.quick(text)?.intent, 'seek', text);
  }
  work = [{ type: 'vacancy', id: 9, title: 'Уборщица', city: 'Бишкек', open: true }];
  const out = await ask('Техничага жумш керек.');
  assert.match(out.replies[0], /Азыр ачык — тазалоочу:/);
  assert.equal(out.handoff, false);
  work = [];
});

test('«Кыргызча» — повторяем прошлый ответ по-кыргызски, и дальше так же', async () => {
  work = [{ type: 'vacancy', id: 9, title: 'Горничная', city: 'Бишкек', open: true }];
  const before = modelCalls;
  const first = await ask('Горничные в гостиницу');
  assert.equal(first.lang, 'ru');
  const history = [
    { from: 'them', text: 'Горничные в гостиницу', at: Date.now() },
    { from: 'bot', text: first.replies[0], intent: first.intent, at: Date.now() },
  ];
  for (const text of ['Кыргызча', 'кыргызча жазыңыз', 'по-кыргызски можно?']) {
    const out = await ask(text, history);
    assert.equal(out.lang, 'ky', text);
    assert.match(out.replies[0], /Азыр ачык — тазалоочу:/, text);
  }
  const next = await ask('номер', [...history, { from: 'them', text: 'Кыргызча', at: Date.now() }]);
  assert.equal(next.lang, 'ky');
  assert.match((await ask('Кыргызча')).replies[0], /Бир сөз жазыңыз/, 'первое же сообщение — меню по-кыргызски');
  assert.equal(modelCalls, before, 'без ИИ');
  work = [];
});

test('«ушул барбы» — вопрос про вакансию из поста', () => {
  for (const text of ['Ушул барбы', 'бул барбы?']) assert.equal(agent.quick(text)?.intent, 'number', text);
});

test('новые ответы по-кыргызски — без русских фраз вне кавычек', async () => {
  const russian = /(?<!\p{L})(?:номера|сайте|напишите|нажмите|пожалуйста|вакансии|объявлени[ея]|работу|если|или)(?!\p{L})/iu;
  const said = (intent) => [{ from: 'bot', text: '—', intent, at: Date.now() }];
  model = () => ({ intent: 'unsure', lang: 'ky' });
  const cases = [
    ['Менин номерим 0700123456', [], 'contact'],
    ['номерин бериниз', said('name'), 'how'],
    ['телефонду албайт', said('wrong'), 'callback'],
    ['Тигил эмне болду экен', [], 'unsure'],
  ];
  for (const [text, history, intent] of cases) {
    const out = await ask(text, history);
    assert.equal(out.intent, intent, text);
    assert.equal(out.lang, 'ky', text);
    assert.doesNotMatch(out.replies[0].replace(/«[^»]*»/g, ''), russian, text);
    assert.ok(Buffer.byteLength(out.replies[0]) <= 1000, text);
  }
});
