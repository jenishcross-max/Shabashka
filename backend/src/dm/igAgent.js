const extract = require('../telegram/extract');
const works = require('./igWorks');
const { langOf, plain } = require('./igLang');
const { render, BOTH } = require('./igTexts');

// Мозг автоответчика в директе Instagram (владелец, 27 декабря 2026): понять, чего хочет человек, и выбрать
// готовый ответ. Пишут туда в основном одно: «дайте номер», — реже про рекламу и просто «салам».
//
// Сначала — слова (quick), и только непонятное уходит модели: ключи Groq нужны объявлениям, а «номер?» и
// «актуально?» приходят десятками. Модель здесь ничего не сочиняет, кроме ответа на свободный вопрос, и тот
// проверяется: ни телефонов, ни чужих ссылок.

const INTENTS = ['number', 'seek', 'place', 'remove', 'ad', 'service', 'scam', 'wrong', 'greeting', 'thanks', 'question', 'human', 'other'];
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
    /номер|телефон|байланыш|контакт|чалса|чалам|чалуу|звонить|созвон|связаться|связь|ватсап|вацап|вотсап|вхатс|актуал|бош орун|орун бар|адрес|зарплат|айлы[кг]|маяна|график|канча толо|сколько плат|кайда|кайсы жер|где (?:наход|это)|жашка|жаштамын|со скольки лет|возраст|иш убак|саат канча|дагы (?:эле )?керек|устро|вы где|где вы|^(?:азыр )?барбы$/,
  // «Күнө төлөнбү?», «оплата каждый день?» — условия, они на странице объявления. Отдельно от number: «подённая
  // работа есть?» — это поиск, ему нужны вакансии.
  pay:
    /(?:^| )(?:куно|кунуно|кундук|кундо|кун сайын) (?:[а-я]+ )?(?:толо|акы|айлы[кг]|акча)|толон(?:о|у)?бу|(?:оплат|выплат|расчет)[а-я]* (?:[а-я]+ )?(?:кажд|ежедн|сразу|в конце|в тот же)|(?:ежедневн|посуточн)[а-я]* (?:оплат|выплат|расчет)/,
  seek: /жумуш|(?:^| )иш (?:бар|керек|изде)|адам керекпи|ищу работ|нужна работ|нужен работ|есть работ|работа (?:еще )?есть|вакансии? (?:еще )?есть|есть (?:ли )?ваканс|^работа$|подработк/,
};

// Работодатель прислал своё объявление: «Требуется повар, 0700…». Слова «график» и «номер» есть и в нём.
const HIRING = /требует|требуют|ищем|нужен|нужна|нужны|керек/;
const SEEKER = /номер|жумуш|(?:^| )иш |ищу|работ/;
const PHONE = /\d(?:[\s()-]*\d){8,}/;

const LETTERS = /[^\p{L}\p{N}\s-]+/gu;

// null — словами не понять, нужна модель. work — профессия и город, если их назвали.
function quick(text) {
  const words = plain(text).replace(LETTERS, ' ').replace(/\s+/g, ' ').trim();
  // Один смайлик или точка — отвечать не на что.
  if (!words) return { intent: 'thanks', work: null };
  if (words.length > QUICK_MAX) return null;
  if (HELLO.test(words)) return { intent: 'greeting', work: null };
  if (THANKS.test(words)) return { intent: 'thanks', work: null };

  const said = Object.fromEntries(Object.entries(TOPICS).map(([topic, re]) => [topic, re.test(words)]));
  const work = works.read(text);
  if (said.scam) return { intent: 'scam', work };
  if (said.remove) return { intent: 'remove', work };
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
  '- "seek" — ищет работу вообще;',
  '- "place" — хочет сам подать вакансию или объявление, прислал его текст;',
  '- "remove" — просит убрать объявление или свой номер;',
  '- "ad" — платная реклама, её цена, сотрудничество;',
  '- "service" — ищет мастера или сам мастер и предлагает услуги людям;',
  '- "scam" — его обманули, взяли деньги, жалуется на мошенников;',
  '- "wrong" — номер в объявлении неправильный, чужой или не отвечает;',
  '- "greeting" — только приветствие; "thanks" — только благодарность или «понятно»;',
  '- "question" — вопрос о Шабашке, на который хватает фактов ниже;',
  '- "human" — жалоба, просьба позвать человека или вопрос, на который фактов ниже не хватает;',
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
      intent: INTENTS.includes(raw.intent) ? raw.intent : 'human',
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

const SHARED = ['number', 'seek', 'greeting', 'human', 'question', 'other'];

// Ответ: { intent, lang, replies, handoff, byModel }. handoff — дальше говорит владелец, бот замолкает.
// find — поиск по сайту (igFind.js), media — прислали голосовое, фото или пост.
async function answer({ text, history = [], refs = {}, media = false, find }) {
  const now = Date.now();
  const recent = history.filter((h) => h.from === 'bot' && now - h.at < DAY_MS);
  const said = (key) => recent.filter((h) => h.intent === key).length;

  const items = await find.byRefs(refs);
  const ev = text
    ? await understand(text, history)
    : { intent: items.length ? 'number' : 'media', lang: lastLang(history) || 'ru', unsure: !lastLang(history), work: null, byModel: false };
  const { lang } = ev;

  const done = (key, vars, { handoff = false, intent = key } = {}) => {
    const body = render(key, lang, vars);
    // То же самое второй раз за сутки не пишем: не помогло — значит, нужен человек.
    if (recent.some((h) => h.text.includes(body))) {
      return ['seek', 'greeting', 'media'].includes(intent) ? quiet() : human();
    }
    const intro = recent.length ? '' : `${render('intro', lang)}\n`;
    const both = ev.unsure && !recent.length ? `\n${BOTH}` : '';
    return { intent, lang, replies: [`${intro}${body}${both}`], handoff, byModel: ev.byModel };
  };
  const quiet = () => ({ intent: ev.intent, lang, replies: [], handoff: false, byModel: ev.byModel });
  const human = () => {
    const intro = recent.length ? '' : `${render('intro', lang)}\n`;
    return { intent: 'human', lang, replies: [`${intro}${render('handoff', lang)}`], handoff: true, byModel: ev.byModel };
  };

  // Прислали пост или ссылку — говорим про это объявление, а не вообще.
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

  switch (ev.intent) {
    case 'thanks':
    case 'other':
      return quiet();
    case 'greeting':
      return said('greeting') ? quiet() : done('greeting');
    case 'number':
      if (said('name')) return human();
      return said('number') || said('seek') ? done('name') : done('number');
    case 'seek':
      if (said('name')) return quiet();
      return said('number') || said('seek') ? done('name') : done('seek');
    case 'question':
      return ev.answer ? done('answer', { text: ev.answer }) : human();
    case 'ad':
    case 'scam':
      return done(ev.intent, {}, { handoff: true });
    case 'place':
    case 'remove':
    case 'wrong':
    case 'service':
      return said(ev.intent) ? human() : done(ev.intent);
    case 'media':
      return said('media') ? quiet() : done('media');
    default:
      return human();
  }
}

module.exports = { quick, understand, answer, refsOf, safeAnswer, INTENTS };
