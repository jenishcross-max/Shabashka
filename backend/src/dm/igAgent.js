const extract = require('../telegram/extract');
const works = require('./igWorks');
const { langOf, plain } = require('./igLang');
const { render, BOTH } = require('./igTexts');

// Мозг автоответчика в директе Instagram (владелец, 27 декабря 2026): понять, чего хочет человек, и выбрать
// готовый ответ. Пишут туда в основном одно: «дайте номер», — реже про рекламу и просто «салам».
//
// Владельца зовём только ради важного (владелец, 30 декабря 2026): реклама, обман, не вышло убрать объявление или
// чужой номер, просят живого человека. С остальным бот справляется сам или молчит.
//
// Сначала — слова (quick), и только непонятное уходит модели: ключи Groq нужны объявлениям, а «номер?» и
// «актуально?» приходят десятками. Модель здесь ничего не сочиняет, кроме ответа на свободный вопрос, и тот
// проверяется: ни телефонов, ни чужих ссылок.

const INTENTS = ['number', 'seek', 'place', 'remove', 'ad', 'service', 'scam', 'wrong', 'greeting', 'thanks', 'question', 'contact', 'unsure', 'human', 'other'];
const DAY_MS = 24 * 60 * 60 * 1000;
// Длиннее — уже рассказ: пара совпавших слов в нём ничего не значит.
const QUICK_MAX = 160;

// Слова читаем без ё, ү, ө, ң и латиницы (igLang.plain): люди пишут и так, и так. \b в JavaScript кириллицу не знает.
const HELLO =
  /^(?:(?:здравствуй(?:те)?|привет(?:ик)?|добр(?:ый|ое|ой) (?:день|вечер|утро|ночи)|доброго времени суток|салам(?:атсызбы|атсызбыздарбы|атчылык)?|ассалам[а-я]*|ассалом[а-я]*|уа|ва|алейкум|алайкум|алекум|кандай(?:сыз|сыздар|сын)?|как дела|хи|хай|хелло)\s*)+$/;
const THANKS =
  /^(?:(?:спасибо|спс|благодарю|рахмат|рахмет|чон|сизге|большое|огромное|вам|ок|окей|хорошо|понятно|понял|поняла|ясно|макул|жакшы|болуптур|жарайт|супер|отлично)\s*)+$/;
const TOPICS = {
  scam: /мошен|обман|кинули|алдап (?:кет|ал|жат)|алдад|шылуун/,
  remove:
    /(?:убер|убра|удал(?!енн|енк)|сними|снять|закро|очур|алып сал|жаап кой).*(?:объявл|обьявл|номер|пост|вакан|жарыя|жарнам|мо[йюеё]|меня)|(?:объявл|обьявл|номер|пост|вакан|жарыя|мо[йюе]).*(?:убер|убра|удал(?!енн|енк)|сними|снять|закрой|закрыть|очур|алып сал|жаап кой)|^(?:убрать|убери(?:те)?|удали(?:те|ть)?|очуруу|закрыть)$/,
  ad: /реклам|жарнам|прайс|сотруднич/,
  place:
    /(?:подать|размест|выложи|опублик|постав).*(?:объявл|обьявл|вакан|жарыя|заказ)|(?:объявл|обьявл|вакан).*(?:подать|размест|выложи|опублик)|жарыя.*(?:бер|кой|жайгаш)|(?:адам|кызматкер|кызматчы|жумушчу) керек(?!пи)|(?:ищу|ищем|нуж[а-я]+) (?:работник|сотрудник|персонал)|^(?:подать|разместить|беруу)$/,
  // «Номер неправильный»: та же страница с тем же номером тут не поможет.
  wrong:
    /неправильн|неверн|чужой номер|не тот номер|не отвеча|не бер[уе]т|не (?:могу |могли |получается )?дозвон|недоступ|не существует|туура эмес|ката номер|номер[а-я]* ката|очук|албайт|албай жат|которбо/,
  number:
    /номер|телефон|байланыш|контакт|чалса|чалам|чалуу|звонить|созвон|связаться|связь|ватсап|вацап|вотсап|вхатс|актуал|бош орун|орун бар|адрес|зарплат|айлы[кг]|маяна|график|канча толо|сколько плат|кайда|кайсы жер|где (?:наход|это)|жашка|жаштамын|со скольки лет|возраст|иш убак|саат канча|дагы (?:эле )?керек|устро|вы где|где вы|^(?:азыр |ушул |ушу |бул )?барбы$/,
  // «Күнө төлөнбү?», «оплата каждый день?» — условия, они на странице объявления. Отдельно от number: «подённая
  // работа есть?» — это поиск, ему нужны вакансии.
  pay:
    /(?:^| )(?:куно|кунуно|кундук|кундо|кун сайын) (?:[а-я]+ )?(?:толо|акы|айлы[кг]|акча)|толон(?:о|у)?бу|(?:оплат|выплат|расчет)[а-я]* (?:[а-я]+ )?(?:кажд|ежедн|сразу|в конце|в тот же)|(?:ежедневн|посуточн)[а-я]* (?:оплат|выплат|расчет)/,
  seek: /жум[уы]?ш|(?:^| )иш (?:бар|керек|изде)|адам керекпи|ищу работ|нужна работ|нужен работ|есть работ|работа (?:еще )?есть|вакансии? (?:еще )?есть|есть (?:ли )?ваканс|^работа$|подработк/,
};

// Работодатель прислал своё объявление: «Требуется повар, 0700…». Слова «график» и «номер» есть и в нём.
const HIRING = /требует|требуют|ищем|нужен|нужна|нужны|керек/;
const SEEKER = /номер|жум[уы]?ш|(?:^| )иш |ищу|работ/;
const PHONE = /\d(?:[\s()-]*\d){8,}/;
// «Менин номерим 0700…», «позвоните 0700…» — только свой номер и просьба позвонить, ничего больше.
const OWN_NUMBER =
  /^(?:(?:мой|мои|мне|вот|это|на|в|и|тел|номер[а-я]*|телефон[а-я]*|прям[а-я]*|примой|менин|мага|бул|озум[а-я]*|чал[а-я]*|позвон[а-я]*|звон[а-я]*|перезвон[а-я]*|набер[а-я]*|жаз[а-я]*|пишите|напишите|пожалуйста|ватсап|вацап|вотсап|вхатсапп?|байланыш)(?:\s+|$))*$/;
// Дозвониться не вышло — это не «номер чужой»: проверять в объявлении нечего.
const NO_ANSWER = /не отвеча|не бер[уе]т|дозвон|недоступ|очук|албайт|албай жат/;
// «Кыргызча», «по-русски можно?» — просьба сменить язык, а не вопрос.
const LANGUAGES = [
  ['ky', /^(?:можно )?(?:кыргызча|по[ -]кыргызски|на кыргызском)(?: (?:можно|жаз[а-я]*|жооп|суйло[а-я]*|айт[а-я]*|пишите|напишите|пожалуйста))*$/],
  ['ru', /^(?:можно )?(?:орусча|по[ -]русски|на русском)(?: (?:можно|жаз[а-я]*|жооп|суйло[а-я]*|айт[а-я]*|пишите|напишите|пожалуйста))*$/],
];

const LETTERS = /[^\p{L}\p{N}\s-]+/gu;

const wordsOf = (text) => plain(text).replace(LETTERS, ' ').replace(/\s+/g, ' ').trim();
const languageOf = (text) => (LANGUAGES.find(([, re]) => re.test(wordsOf(text))) || [null])[0];

// null — словами не понять, нужна модель. work — профессия и город, если их назвали.
function quick(text) {
  const words = wordsOf(text);
  // Один смайлик или точка — отвечать не на что.
  if (!words) return { intent: 'thanks', work: null };
  if (words.length > QUICK_MAX) return null;
  if (HELLO.test(words)) return { intent: 'greeting', work: null };
  if (THANKS.test(words)) return { intent: 'thanks', work: null };

  const said = Object.fromEntries(Object.entries(TOPICS).map(([topic, re]) => [topic, re.test(words)]));
  const work = works.read(text);
  if (said.scam) return { intent: 'scam', work };
  if (said.remove) return { intent: 'remove', work };
  if (PHONE.test(text) && OWN_NUMBER.test(words.replace(/[\d-]+/g, ' ').trim())) return { intent: 'contact', work: null };
  if (PHONE.test(text) || (work && HIRING.test(words) && !SEEKER.test(words))) return null;
  if (said.wrong) return { intent: 'wrong', work };
  // «Увидела вашу рекламу, работа есть?» — это не про рекламу.
  if (said.ad) return said.seek || said.number ? null : { intent: 'ad', work };
  if (said.place) return { intent: 'place', work };
  if (said.number || (said.pay && !said.seek)) return { intent: 'number', work };
  if (said.seek) return { intent: 'seek', work };
  // «Повар, Ош» — ответ на наш вопрос, какая работа нужна. Длиннее — может быть и «ищем повара»: пусть решит модель.
  if (work && words.split(' ').length <= 3) return { intent: 'seek', work };
  return null;
}

const SYSTEM = [
  'Ты разбираешь сообщения людей в директ Instagram Шабашки. Шабашка публикует чужие вакансии и разовые заказы по Кыргызстану на сайте шабашка.com. Сама она не работодатель.',
  'Пишут по-русски и по-кыргызски, часто с ошибками, без букв ү, ө, ң или латиницей.',
  'Верни только JSON: {"intent":string,"lang":"ru"|"ky","work":string,"city":string,"answer":string}',
  'intent — одно из:',
  '- "number" — спрашивает номер, адрес, зарплату, график или актуальность вакансии, хочет на неё устроиться;',
  '- "seek" — ищет работу вообще: «жумуш керек», «техничкага жумуш керек», «иштейм»;',
  '- "contact" — оставил свой номер или рассказал о себе, чтобы его взяли на работу или перезвонили;',
  '- "place" — хочет сам подать вакансию или объявление, ищет работников («адам керек»), прислал текст объявления;',
  '- "remove" — просит убрать объявление или свой номер;',
  '- "ad" — платная реклама, её цена, сотрудничество;',
  '- "service" — ищет мастера или сам мастер и предлагает услуги людям;',
  '- "scam" — его обманули, взяли деньги, жалуется на мошенников;',
  '- "wrong" — номер в объявлении неправильный, чужой или не отвечает;',
  '- "greeting" — только приветствие; "thanks" — только благодарность или «понятно»;',
  '- "question" — вопрос о Шабашке, на который хватает фактов ниже;',
  '- "unsure" — непонятно, чего хочет, или фактов ниже не хватает;',
  '- "human" — только важное: прямо просит живого человека или администратора, жалуется на саму Шабашку;',
  '- "other" — спам, шутка, предлагает что-то купить у него.',
  'Факты: искать работу и подавать объявления на сайте бесплатно; за трудоустройство Шабашка денег не берёт; объявления дают сами люди и открытые группы; номер стоит на странице объявления; платная реклама — пост в Threads и ролик в Instagram.',
  'work — профессия из сообщения, одно-два слова по-русски («повар»), city — город. Нет — пустая строка.',
  'answer — только при "question": до 200 знаков, на языке человека (по-кыргызски — если он пишет по-кыргызски), только по фактам. Без номеров, ссылок, цен и обещаний.',
].join('\n');

const WHO = { them: 'Человек', bot: 'Шабашка', owner: 'Шабашка' };

function dialog(history, text) {
  const before = history.slice(-6).map((h) => `${WHO[h.from] || 'Человек'}: ${String(h.text || '').slice(0, 200)}`);
  return [...before, `Человек (последнее): ${text.slice(0, 1000)}`].join('\n');
}

// Ответ модели уходит человеку как есть. Телефон или адрес в нём может быть только выдуманным.
function safeAnswer(raw) {
  const text = String(raw || '').trim();
  if (!text || text.length > 400 || /\d[\d\s()-]{5,}\d/.test(text)) return '';
  if (/https?:|www\.|\.[a-z]{2,}\b/i.test(text.replace(/шабашка\.com/gi, ''))) return '';
  return text;
}

// Язык прошлых сообщений: на «номер» отвечаем так, как человек писал до этого.
function lastLang(history) {
  for (const { from, text } of [...history].reverse()) {
    const lang = from === 'them' && langOf(text);
    if (lang) return lang;
  }
  return null;
}

// { intent, lang, unsure, work, answer, byModel }
async function understand(text, history) {
  const lang = langOf(text) || lastLang(history) || null;
  const known = quick(text);
  if (known) return { ...known, lang: lang || 'ru', unsure: !lang, answer: '', byModel: false };
  try {
    const raw = await extract.complete(SYSTEM, dialog(history, text), { maxTokens: 300, kind: 'background' });
    return {
      intent: INTENTS.includes(raw.intent) ? raw.intent : 'unsure',
      lang: lang || (raw.lang === 'ky' ? 'ky' : 'ru'),
      work: raw.work ? works.fromWords(raw.work, raw.city) : null,
      answer: safeAnswer(raw.answer),
      byModel: true,
    };
  } catch (err) {
    // Норма выбрана или Groq молчит. Человеку — меню: одним словом из него бот обойдётся и без модели.
    console.error(`[директ Instagram] модель не ответила (${err.message})`);
    return { intent: 'greeting', lang: lang || 'ru', unsure: !lang, work: null, answer: '', byModel: false };
  }
}

// Объявления и посты, о которых речь: ссылки в тексте, пересланный пост и его подпись.
function refsOf(message) {
  const shares = (message.shares && message.shares.data) || [];
  const text = [message.message, ...shares.map((share) => JSON.stringify(share))].join('\n');
  const all = (re) => [...text.matchAll(re)];
  return {
    listings: all(/\/(vacancies|orders)\/(\d{1,9})/g).map(([, table, id]) => ({
      type: table === 'orders' ? 'order' : 'vacancy',
      id: Number(id),
    })),
    media: shares.map((share) => share.id).filter(Boolean).map(String),
    codes: [...new Set(all(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/g).map(([, code]) => code))],
  };
}

const SHARED = ['number', 'seek', 'greeting', 'unsure', 'question', 'contact', 'other'];
// Повторять ответ нет смысла: про вакансии объясняем, куда нажать, про остальное молчим.
const ABOUT_JOB = ['number', 'found', 'name'];

// Ответ: { intent, lang, replies, handoff, why, byModel }. handoff — дальше говорит владелец, бот замолкает; why — зачем
// его позвали, если это не видно из intent.
// find — поиск по сайту (igFind.js), media — прислали голосовое, фото или пост.
async function answer({ text, history = [], refs = {}, media = false, find }) {
  const now = Date.now();
  const recent = history.filter((h) => h.from === 'bot' && now - h.at < DAY_MS);

  // Просят другой язык — отвечаем на прошлый вопрос ещё раз, уже на нём. Вопроса не было — здороваемся.
  const wanted = languageOf(text);
  const asked = wanted ? history.findLastIndex((h) => h.from === 'them' && h.text && !languageOf(h.text)) : -1;
  if (wanted) text = asked >= 0 ? history[asked].text : 'салам';
  const before = wanted ? recent.filter((h) => history.indexOf(h) < asked) : recent;
  const said = (key) => before.some((h) => h.intent === key);

  const items = await find.byRefs(refs);
  const ev = text
    ? { ...(await understand(text, history)), ...(wanted && { lang: wanted, unsure: false }) }
    : { intent: items.length ? 'number' : 'media', lang: lastLang(history) || 'ru', unsure: !lastLang(history), work: null, byModel: false };
  const { lang } = ev;

  const done = (key, vars, { handoff = false, intent = key } = {}) => {
    const body = render(key, lang, vars);
    // То же самое второй раз за сутки не пишем.
    if (recent.some((h) => h.text.includes(body))) {
      if (handoff) return human(intent);
      return ABOUT_JOB.includes(intent) ? stuck() : quiet();
    }
    const intro = recent.length ? '' : `${render('intro', lang)}\n`;
    const both = ev.unsure && !recent.length ? `\n${BOTH}` : '';
    return { intent, lang, replies: [`${intro}${body}${both}`], handoff, byModel: ev.byModel };
  };
  const quiet = () => ({ intent: ev.intent, lang, replies: [], handoff: false, byModel: ev.byModel });
  const human = (why = 'human') => {
    const intro = recent.length ? '' : `${render('intro', lang)}\n`;
    return { intent: 'human', why, lang, replies: [`${intro}${render('handoff', lang)}`], handoff: true, byModel: ev.byModel };
  };
  const once = (key, vars) => (said(key) ? quiet() : done(key, vars));
  const stuck = () => once('how');

  // Прислали пост или ссылку — говорим про это объявление, а не вообще.
  if (items.length === 1 && ev.intent === 'wrong' && !said('wrong')) {
    return items[0].open ? done('wrong', { item: items[0] }) : done('closed', { item: items[0] }, { intent: 'number' });
  }
  if (items.length && SHARED.includes(ev.intent)) {
    if (items.length > 1 && items.some((item) => item.open)) {
      return done('post', { items: items.filter((item) => item.open) }, { intent: 'number' });
    }
    return done(items[0].open ? 'listing' : 'closed', { item: items[0] }, { intent: 'number' });
  }

  if (ev.work && ['number', 'seek'].includes(ev.intent)) {
    const found = await find.byWork(ev.work);
    return found.length
      ? done('found', { query: ev.work, items: found }, { intent: 'found' })
      : done('empty', { query: ev.work }, { intent: 'found' });
  }

  // Номер сразу после «как убрать» или «номер неправильный» — это то самое объявление: дальше разберётся владелец.
  const last = recent.at(-1);
  if (ev.intent === 'contact' && last && ['remove', 'wrong'].includes(last.intent)) return human(last.intent);

  switch (ev.intent) {
    case 'thanks':
    case 'other':
      return quiet();
    case 'greeting':
      return once('greeting');
    case 'number':
      if (said('name')) return stuck();
      return said('number') || said('seek') ? done('name') : done('number');
    case 'seek':
      if (said('name')) return quiet();
      return said('number') || said('seek') ? done('name') : done('seek');
    case 'question':
      return ev.answer ? done('answer', { text: ev.answer }) : once('unsure');
    case 'ad':
    case 'scam':
      return done(ev.intent, {}, { handoff: true });
    case 'remove':
      return said('remove') ? human('remove') : done('remove');
    case 'wrong':
      if (!said('wrong')) return done('wrong');
      return NO_ANSWER.test(plain(text)) ? once('callback') : human('wrong');
    case 'place':
    case 'service':
      return said(ev.intent) ? once('unsure') : done(ev.intent);
    case 'media':
      return said('media') ? once('name') : done('media');
    case 'human':
      return human();
    default:
      return once(ev.intent);
  }
}

module.exports = { quick, understand, answer, refsOf, safeAnswer, INTENTS };
