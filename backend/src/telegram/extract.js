const categoriesRepo = require('../categoriesRepo');
const KNOWN_CITIES = require('../cities');
const { abroadWork } = require('../abroad');
const spam = require('../spam');
const { isSeekerListing, offersSelf } = require('../seekers');
const { fixWorkers } = require('./workerWords');
const { forStudents, refused, invites } = require('../students');
const { normalizePhone, hasPhone, phoneFrom } = require('../phone');
const { settlePhones } = require('./listingPhones');
const EMPLOYMENT_TYPES = require('../employmentTypes');
const EXPERIENCE_LEVELS = require('../experienceLevels');
const adsRules = require('../adsRules');
const tg = require('./api');
const { notifyAdmins } = require('./notify');

const EMPLOYMENT_VALUES = EMPLOYMENT_TYPES.map((t) => t.value);
const EXPERIENCE_VALUES = EXPERIENCE_LEVELS.map((t) => t.value);

// Куда объявление уйдёт: заказ и вакансия — карточки на сайте, board — записка
// на доске (продажа, аренда, свои услуги), other — мусор, который не публикуется.
const LISTING_TYPES = ['order', 'vacancy', 'board', 'other'];

// Разбор пересланного текста объявления в поля заказа, вакансии или записки.
//
// Регулярками это не берётся: «нужен сантехник срочно ор чуй 8й мкр 2000с» —
// обычная форма записи в чатах, где нет ни знаков препинания, ни порядка полей,
// а половина сообщений вообще не объявления. Поэтому здесь модель, а не
// парсер: она же отсеивает болтовню флагом is_listing.
//
// В одном сообщении может быть несколько объявлений подряд (автор рассылает
// пачкой) — модель возвращает массив, а не одно объявление.
//
// Картинки мы больше не читаем. Раньше сюда приходили скриншоты из WhatsApp, и
// зрение стоило дорого: сама картинка — ровно 2048 токенов независимо от
// размера, плюс правила про ленту чата и интерфейс мессенджера в промпте, плюс
// ужатие через canvas и ступени на «Request too large». Отказались осознанно:
// объявления в этих чатах пишут текстом, а суточная норма токенов — то, во что
// мы упираемся, — от одной картинки худела вдвое. Модели без зрения при этом
// открыты все, а не только Qwen.
//
// Groq — бесплатный тариф без карты и без региональных ограничений
// (в отличие от Gemini, который в Кыргызстане выдаёт квоту 0).
// Ключ берётся на https://console.groq.com/keys.
//
// Лимитов у него два, и мешать их нельзя: 8000 токенов в минуту и 200 000 в
// сутки, оба на организацию. Минутный виден в заголовках ответа, по ним и
// держим темп; суточный не виден нигде, его считаем сами (см. spend ниже).
// Можно подключить второй шлюз (FALLBACK_API_URL — любой сервис с форматом
// OpenAI: OmniRoute, OpenRouter, Gemini через OpenAI-совместимый адрес). Он не
// заменяет Groq, а подхватывает перелив: когда у всех ключей Groq минутный
// лимит выбран, разбор уходит туда. См. выбор дорожки в pickLane.
//
// Модели — лесенкой, а не одна. Суточная норма у Groq считается отдельно на
// каждую модель: в отказе так и написано — «Rate limit reached for model
// `qwen/…` … on tokens per day (TPD)». Раньше бот знал одну модель и, выбрав её
// двести тысяч токенов, стоял до следующих суток, а вместе с ним и реклама: к
// вечеру 25 сентября оба ключа показывали «Used 199145 из 200000», а нормы
// gpt-oss и llama на тех же ключах лежали нетронутыми. Теперь, упёршись в
// суточную норму одной модели, разбор уходит на следующую, а к первой бот
// возвращается, когда Groq скажет, что она освободилась.
//
// Порядок — по качеству разбора: первой идёт та, на которой отлажен промпт.
// Последняя — резерв под рекламу: посты из чужих групп её не трогают, и
// платное объявление, пришедшее вечером, разбирается даже тогда, когда поток
// из групп выбрал всё остальное (см. modelsFor).
//
// Отсюда же и защита от пропажи модели. Qwen у Groq в разделе preview, а такие
// он снимает без предупреждения: так в сентябре 2026 пропала qwen/qwen3.6-27b,
// и за шесть часов из групп не вышло ни одного объявления. Пропавшую модель бот
// вычёркивает из лесенки сам и пишет об этом админу (см. markGone).
//
// GROQ_MODELS задаёт лесенку целиком, через запятую. Без неё — основная из
// GROQ_MODEL (старое имя — GROQ_TEXT_MODEL, со времён отдельной зрячей модели),
// дальше две production-модели со своими нормами и в конце резерв из
// GROQ_BACKUP_MODEL. Минутный лимит сменой модели не поднять: у обычных
// моделей он одинаковый, 8000; исключение — groq/compound с 70000 в минуту
// (зато 250 запросов в сутки и собственный веб-поиск внутри).
function modelLadder() {
  const explicit = String(process.env.GROQ_MODELS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const list = explicit.length
    ? explicit
    : [
        process.env.GROQ_TEXT_MODEL || process.env.GROQ_MODEL || 'qwen/qwen3.8-27b',
        'openai/gpt-oss-20b',
        'llama-3.3-70b-versatile',
        process.env.GROQ_BACKUP_MODEL || 'openai/gpt-oss-120b',
      ];
  return [...new Set(list)];
}

const GROQ = {
  name: 'Groq',
  url: 'https://api.groq.com/openai/v1/chat/completions',
  models: modelLadder(),
  reasoning: process.env.GROQ_REASONING || 'none',
  tokensField: 'max_completion_tokens',
  // Groq присылает остаток минутного лимита в заголовках — по ним и держим темп.
  paced: true,
};

// Groq не даёт текстовым моделям строгий response_format: json_schema на всех
// моделях подряд — структуру описываем прямо в системном промпте.
//
// Промпт короткий не для красоты: Groq считает его в минутный лимит целиком, и
// каждая лишняя тысяча знаков отнимает место у самого объявления. Правила
// оставлены все, вырезаны повторы и объяснения, которые модели ничего не
// добавляли.
// Вакансия раскладывается по профессии (см. professions.js). Без подсказки
// модель клала официантов и грузчиков в «Другое»: список категорий писался под
// услуги. Строка — только когда эти категории есть в списке.
const PROFESSION_HINT =
  '- У вакансии и заказа на работника категория — по профессии: официант, повар, посудомойщица → «Общепит»; продавец, кассир, торговый агент → «Продажи»; швея → «Швейный цех»; мойщик, вулканизация, заправка → «Автомойка, СТО и АЗС»; водитель, курьер → «Водители и курьеры»; грузчик, упаковщица → «Склад и грузчики»; разнорабочий, подсобник, сварщик → «Стройка и разнорабочие»; охранник → «Охрана»; бухгалтер, секретарь, оператор колл-центра → «Офис».';

function buildSystem(categories) {
  return [
    'Ты разбираешь объявления из чатов Кыргызстана (WhatsApp, Telegram) в структуру для доски объявлений «Шабашка».',
    '',
    'Всё, что ты вернёшь с is_listing = true, публикуется на сайте сразу, без человека. Поэтому по каждому сообщению сначала ответь: это объявление — кто-то что-то предлагает или ищет, и названо, что именно? Нет или непонятно — is_listing = false. Пропустить сомнительное правильнее, чем опубликовать лишнее.',
    'В сообщении может быть несколько объявлений подряд — верни каждое отдельным элементом массива и не объединяй разные сообщения в одно.',
    '',
    'Верни только JSON, без markdown и пояснений:',
    '{"listings":[{"is_listing":boolean,"listing_type":"order"|"vacancy"|"board"|"other","title":string,"description":string,"category":string,"city":string,"address":string,"budget":string,"phone":string,"work_format":"online"|"offline","employment_type":string,"experience":string,"ad_kind":string,"ad_category":string,"note":string}]}',
    '',
    'Отбор:',
    '- Язык не меняй: кыргызский текст — кыргызские title и description, русский — русские. Правь только опечатки и пунктуацию.',
    '- «Бала», «балдар» в объявлении о работе — парень, парни, а не ребёнок и не мальчик: «2 бала керек» — «Нужны 2 парня». «Жумуш керек» — человек сам ищет работу, а не зовёт на неё.',
    '- is_listing = false для переписки: приветствия («ассалам алейкум», «salam», «+», «кто свободен?»), благодарности, споры, новости, опросы.',
    '- is_listing = false для запрещённого, даже оформленного объявлением: наркотики и «закладки», мошенничество и лёгкие деньги без объяснения работы, ставки и казино, займы под проценты, обмен валют, сбор денег, документы и дипломы, интим-услуги, оружие, продажа аккаунтов и сим-карт.',
    '- is_listing = false для сетевого маркетинга и «работы в офисе» без профессии — самый частый мусор в этих чатах, и по форме он выглядит как образцовая вакансия: график 5/2 или 6/1, «10:00-17:00», «от 17 до 28 лет», «опыт не важен, всему научим», «өзүбүз үйрөтөбүз», «карьерный рост», «мест ограничено», «требования: ответственность, активдуу». Решающий признак один: НЕ НАЗВАНО, КЕМ РАБОТАТЬ («требуются женщины и мужчины», «жаштар керек», «биз сизди күтөбүз»). Настоящая вакансия называет профессию: повар, сварщик, продавец, водитель, официант, кассир — и тогда график с обучением ей не мешают. Не названа — is_listing = false, в note «не указана должность».',
    '- Должность без работы — та же сеть: «помощник администратора», «помощник руководителя», «администратор/менеджер/сотрудник в офис», «менеджер по персоналу» рядом с «в центре города», «карьерный рост», «всему научим», «от 16 до 40 лет», «девушки и парни», «знание кыргызского», «ответственность, пунктуальность». Чем занят такой помощник и в какой компании, не сказано — is_listing = false, note «сетевой маркетинг».',
    '- Сюда же прямая вербовка в сеть: «сетевой бизнес», «ищу партнёров в команду», «международная компания», Атоми, Орифлейм, Эйвон, Гринвей, «финансовая свобода», «пассивный доход». Там платят за приведённых людей, а не за работу. Продажа товара из каталога («продаю крем Орифлейм, 500с») — обычное объявление, board.',
    '- is_listing = false для оформления на чужие документы за деньги: доверенность у нотариуса на машину («машина из Китая», «Китайдан келген машинага доверенность»), «оформить на себя» машину, карту, ИП, сим-карту или кредит. Приметы — требования «не в браке, без ИП и ОСОО, без кредитов и штрафов, с пропиской» («загс барлар жарабайт»), «никакого вреда», «деньги сразу». Это схема с подставными лицами: отвечать за машины и долги потом тому, кто подписал. note «оформление на чужие документы».',
    '- is_listing = false для вербовки девушек под видом уборки или помощи по дому: так пишут сутенёры. Признак — НЕ НАЗВАНО, ГДЕ И ЧТО ДЕЛАТЬ: у настоящей уборки есть объект (квартира после ремонта, дом, офис, кафе, подъезд) и обычно район. Объекта нет — смотри остальное: зовут только девушек («кыздар», «келиндер»); деньги сразу и наличными («акчасы налчи сразу берем», «жакшы толонот»); вместо адреса встреча или ориентир («Ош базар жактан»); зовут писать в личку («жазгыла лчка»); названы возраст и внешность; за простую работу платят заметно больше обычного. Нет объекта плюс хоть один признак — is_listing = false, note «похоже на вербовку». «Нужна уборщица в кафе на Чуй» — объект назван, объявление обычное.',
    '- is_listing = false для работы за границей: заказ или вакансия, где работать не в Кыргызстане (Россия, Казахстан, Корея, Турция, ОАЭ, Европа, США), и набор людей на выезд — «работа в Корее», «вахта в Якутске», «чет өлкөдө жумуш», «визовая поддержка». note «работа за границей». Товар оттуда («одежда из Турции», «машина из Кореи»), туры и грузоперевозки — обычные объявления.',
    '- Сомневаешься между true и false — ставь false и коротко объясни в note.',
    '',
    'Тип:',
    '- "order" — заказчику нужен исполнитель на разовую работу, в том числе стройка и шабашка.',
    '- "vacancy" — постоянная или сменная работа с работодателем, графиком или окладом. Сомневаешься между order и vacancy — ставь order: в этих чатах в основном разовые заказы.',
    '- "board" — всё остальное, что всё-таки объявление: продажа (дом, машина, вещи, стройматериалы), сдача и поиск жилья, свои услуги («сантехник, все виды работ», «бригада делает ремонт под ключ»), поиск работы для себя, грузоперевозки и такси, находки и пропажи, реклама школы, курсов, салона, магазина. Разница с order простая: заказчику нужен человек — order; человек предлагает себя, свой товар, жильё или свои услуги — board.',
    '- "other" — только мусор и запрещённое, там же is_listing = false.',
    '',
    'Поля:',
    `- category — строго из списка: ${categories.join(', ')}. Ничего не подходит — «Другое».`,
    ...(categories.includes('Общепит') ? [PROFESSION_HINT] : []),
    `- city — если город не назван, но упомянут район Бишкека (Аламедин, Восток-5, Джал, мкр, Тунгуч, Асанбай), ставь «Бишкек». Известные города: ${KNOWN_CITIES.join(', ')}.`,
    '- address — только район или микрорайон, без номера дома, подъезда и квартиры.',
    '- budget — число в сомах: у заказа цена работы, у вакансии нижняя граница зарплаты, у board цена предмета. «2000с», «2 000 сом», «2к» → 2000. Вилка — нижняя граница. «Договорная» — пусто.',
    '- phone — в формате +996XXXXXXXXX: «0700 123 456» → «+996700123456».',
    '- work_format — "online" только для удалённой работы (дизайн, тексты, программирование), всё физическое — "offline".',
    `- employment_type (${EMPLOYMENT_VALUES.join(', ')}) и experience (${EXPERIENCE_VALUES.join(', ')}) — только для вакансий и только если сказано явно, иначе пусто.`,
    '- ad_kind и ad_category — только для board, у остальных пусто. ad_kind: rent_out (сдаю), rent (сниму), sell (продаю), buy (куплю), free (отдам даром), service (свои услуги, ремонт, такси, грузоперевозки, курсы, салон), job_search (ищу работу для себя). ad_category: housing (квартиры, комнаты, дома), rest (пансионаты, гостевые дома, юрты), transport (машины, запчасти, такси, перевозки), tech (телефоны, компьютеры, бытовая техника), home (мебель, стройматериалы, ремонт), things (одежда, обувь, вещи), animals (животные), other (всё остальное).',
    '- Ничего не выдумывай: нет поля в тексте — пустая строка. Описание бери из сообщения, а не сочиняй по заголовку.',
    '',
    'Перед ответом по каждому элементу с is_listing = true проверь: понятно, что предлагают или ищут? если заказ или вакансия — названа профессия, а не только график и возраст? если зовут девушек на уборку — назван объект? нет ли здесь запрещённого, сетевого найма или оформления на чужие документы? работать предлагают в Кыргызстане? Хоть один ответ «нет» — ставь is_listing = false.',
  ].join('\n');
}

// Номера телефонов — в phone.js: те же правила нужны и чёрному списку номеров.

// foreign — реклама: номер +7 в ней тоже номер (см. normalizePhone).
function normalize(raw, { foreign = false } = {}) {
  const clean = (v) => String(v ?? '').trim();
  // Первое число с разрядами через пробел, точку или запятую («25.000»): у вилки
  // «300 000 - 400 000» — нижняя граница. Все цифры подряд дали бы 300000400000
  // — не влезает в INTEGER базы.
  const budgetDigits = (clean(raw.budget).match(/\d+(?:[\s.,]\d{3})*/) || [''])[0].replace(/\D/g, '');
  const employmentType = clean(raw.employment_type);
  const experience = clean(raw.experience);
  const listingType = clean(raw.listing_type);

  const listing = {
    // Слабая модель лесенки пишет и строкой — «false».
    is_listing: raw.is_listing === true || /^true$/i.test(clean(raw.is_listing)),
    listing_type: LISTING_TYPES.includes(listingType) ? listingType : 'order',
    title: clean(raw.title).slice(0, 120),
    description: clean(raw.description),
    category: clean(raw.category),
    city: clean(raw.city),
    address: clean(raw.address).slice(0, 200) || null,
    budget: budgetDigits ? Number(budgetDigits) : null,
    phone: normalizePhone(raw.phone, { foreign }),
    work_format: raw.work_format === 'online' ? 'online' : 'offline',
    employment_type: EMPLOYMENT_VALUES.includes(employmentType) ? employmentType : 'gig',
    experience: EXPERIENCE_VALUES.includes(experience) ? experience : 'no_experience',
    // Вид и рубрика раздела «Объявления» (см. adsRules.js) — для board. Не
    // угадала модель — «Услуги» и «Другое»: объявление публикуем, а не теряем.
    ad_kind: adsRules.KINDS.includes(clean(raw.ad_kind)) ? clean(raw.ad_kind) : 'service',
    ad_category: adsRules.CATEGORIES.includes(clean(raw.ad_category)) ? clean(raw.ad_category) : 'other',
    note: clean(raw.note),
  };

  // Работу за границей не публикуем, даже когда модель её пропустила (см.
  // abroad.js). Заказу и вакансии хватает названной страны или города: работать
  // там, где назвали. Записке на доске нужны ещё и слова про работу — «одежда
  // из Турции» и «туры в Дубай» остаются обычной продажей.
  const job = listing.listing_type === 'order' || listing.listing_type === 'vacancy';
  const found = listing.is_listing
    ? abroadWork([listing.title, listing.description, listing.city].join('\n'), { job })
    : '';
  if (found) {
    listing.is_listing = false;
    listing.note = `работа за границей («${found}»)`;
  }
  // Пометка нужна и тогда, когда заграницу опознала сама модель: после отказа по
  // рекламе бот выкладывает текст как есть (см. adJob в bot.js), а здесь так нельзя.
  listing.abroad = !listing.is_listing && /работа за границей/i.test(listing.note);
  // «Можно студентам» — только по словам самого объявления (см. students.js):
  // пометку на сайте и в ролике должен давать работодатель, а не модель.
  listing.for_students =
    listing.is_listing && listing.listing_type !== 'board' && forStudents([listing.title, listing.description].join('\n'));
  return listing;
}

// Жадный regex /\{[\s\S]*\}/ иногда захватывает лишний текст после самого
// JSON (модель добавляет пояснение после закрывающей скобки) — вместо этого
// ищем первый сбалансированный объект, считая скобки и не сбиваясь на них
// внутри строк.
function extractJson(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

// Модель переписывает объявление слово в слово, а в кыргызстанских объявлениях
// обратный слэш стоит через раз: «2300-2600 с\смена», «график 2\2, 3\1, 5\2».
// В JSON одиночный слэш перед буквой — недопустимая escape-последовательность,
// и JSON.parse валит весь ответ целиком: разобранное объявление теряется, а
// оплаченная реклама уходит на доску запасным путём вместо своего раздела.
// Просить модель экранировать бесполезно — она копирует текст как видит.
// Поэтому чиним ответ сами: одиночные слэши удваиваем, живые переводы строк
// внутри строки экранируем.
const VALID_ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't']);
const CONTROL_ESCAPES = { '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' };

function repairJson(json) {
  let out = '';
  let inString = false;

  for (let i = 0; i < json.length; i++) {
    const ch = json[i];
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }
    if (ch === '\\') {
      const next = json[i + 1];
      // \uXXXX без четырёх шестнадцатеричных — такой же мусор из текста.
      const hex = next === 'u' && /^[0-9a-fA-F]{4}$/.test(json.slice(i + 2, i + 6));
      if (hex || VALID_ESCAPES.has(next)) {
        out += ch + next;
        i++;
      } else {
        out += '\\\\';
      }
      continue;
    }
    out += CONTROL_ESCAPES[ch] || (ch < ' ' ? ' ' : ch);
  }
  return out;
}

const RETRIES = 2;
const MAX_WAIT_MS = 40000;

// Сколько ждём ответа модели, прежде чем считать запрос зависшим. Срок нужен
// не для скорости: разбор идёт из очереди по одной дорожке, и запрос, который
// не отвечает и не обрывается, останавливает весь поток объявлений молча —
// снаружи это выглядит как «бот перестал отвечать». Минуты Groq хватает с
// запасом: с выключенными размышлениями ответ приходит за секунды.
const CALL_TIMEOUT_MS = 60 * 1000;
// Граница между «минутный лимит» и «суточный»: до неё ждём на месте, дальше
// считаем дорожку выбывшей до названного часа и берём другую.
const MINUTE_LIMIT_MAX_MS = 5 * 60 * 1000;

// Потолок ответа по умолчанию. Groq считает его в минутный лимит целиком, ещё
// до того как модель что-то ответила, — то есть это не «сколько разрешим», а
// «сколько заранее заняли» (см. TEXT_STEPS).
const DEFAULT_MAX_TOKENS = 2000;

// Один разбор весит около 4500 токенов при лимите 8000 в минуту: промпт (~2200),
// сам текст объявления и зарезервированный ответ (2000) — Groq считает всё это
// заранее, ещё до самого ответа. Пока читали и картинки, выходило вдвое дороже:
// одна картинка стоила ровно 2048 токенов независимо от размера, плюс правила
// про скриншот в промпте. Отсюда и шаг очереди PACE_MS — по нему бот считает,
// когда доберётся до пачки. Точное ожидание всё равно берётся из заголовков с
// остатком лимита.
const PACE_MS = 35000;
const COST_ESTIMATE = 4500;
const MAX_CAPACITY_WAIT_MS = 70000;

// Сколько потрачено за сутки — только для /stats. Решений по этому числу бот
// больше не принимает: счётчик живёт в памяти процесса и после каждого
// перезапуска Render начинается с нуля. Запас под рекламу раньше считался
// именно по нему — и не срабатывал: сервис перезапускался, счётчик показывал
// «почти ничего не потрачено», а Groq в это время отвечал «Used 199145 из
// 200000». Теперь запас держится не числом, а целой моделью (см. modelsFor), а
// выбранность нормы бот узнаёт из отказов самого Groq.
const spent = { day: null, tokens: 0, calls: 0 };

const utcDay = () => new Date().toISOString().slice(0, 10);

function spend(data) {
  if (spent.day !== utcDay()) {
    spent.day = utcDay();
    spent.tokens = 0;
    spent.calls = 0;
  }
  spent.calls += 1;
  // Точное число Groq присылает в самом ответе. Нет его (чужой шлюз может и не
  // прислать) — кладём свою прикидку: лучше приблизительно, чем ноль.
  const used = Number(data && data.usage && data.usage.total_tokens);
  spent.tokens += Number.isFinite(used) && used > 0 ? used : COST_ESTIMATE;
}

// Модели, которые Groq снял совсем («does not exist»). Живёт в памяти: после
// перезапуска бот попробует такую модель ещё раз — одним лишним запросом,
// который Groq отбивает на входе и в лимит не считает.
const goneModels = new Set();

// Резерв — последняя модель лесенки. Постам из чужих групп она не достаётся:
// они идут потоком весь день и выбрали бы её так же, как все остальные, а
// платное объявление пришло бы к пустой норме. Пересланное админом и реклама
// берут всю лесенку. Если модель в лесенке одна, резерва нет — делить нечего.
function modelsFor(provider, kind) {
  const { models } = provider;
  const reserve = models.length > 1 ? models[models.length - 1] : null;
  return models.filter((model) => !(kind === 'background' && model === reserve));
}

// Для /stats: что сейчас с каждой моделью. Выбранной модель считается, только
// если норма кончилась на всех ключах — пока хоть один ключ её тянет, разбор на
// ней идёт.
function modelStatus() {
  const now = Date.now();
  return GROQ.models.map((model, i) => {
    const until = groqLanes.length
      ? Math.min(...groqLanes.map((lane) => (lane.out.get(model) || 0)))
      : 0;
    return {
      model,
      reserve: GROQ.models.length > 1 && i === GROQ.models.length - 1,
      gone: goneModels.has(model),
      until: until > now ? until : null,
    };
  });
}

function usage() {
  const fresh = spent.day === utcDay();
  return {
    tokens: fresh ? spent.tokens : 0,
    calls: fresh ? spent.calls : 0,
    keys: groqLanes.length,
    models: modelStatus(),
  };
}

// Несколько бесплатных ключей — несколько независимых минутных лимитов:
// GROQ_API_KEY может содержать один ключ или несколько через запятую, и тогда
// они работают по очереди (round robin), каждый по своему графику. У каждого
// ключа свой остаток лимита и своё время последнего звонка — их нельзя мешать
// в одну переменную, иначе пауза считалась бы так, будто ключ один.
const splitKeys = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

// Адрес запасного шлюза можно вписать как угодно: «http://host:20128»,
// «.../v1» или сразу «.../v1/chat/completions» — дописываем недостающее сами,
// чтобы опечатка в переменной окружения не выглядела как «шлюз не работает».
function completionsUrl(raw) {
  const url = String(raw || '').trim().replace(/\/+$/, '');
  if (!url) return '';
  if (url.endsWith('/chat/completions')) return url;
  if (/\/v\d+$/.test(url)) return `${url}/chat/completions`;
  return `${url}/v1/chat/completions`;
}

const FALLBACK_URL = completionsUrl(process.env.FALLBACK_API_URL);
// Без названия модели шлюз не поднимаем: у OmniRoute их сотни, «по умолчанию»
// там ничего нет, и запрос отбился бы на каждом объявлении. Лучше честно
// сказать об этом один раз в лог при старте и продолжить на одном Groq.
if (FALLBACK_URL && !process.env.FALLBACK_MODEL) {
  console.error('[extract] FALLBACK_API_URL задан, а FALLBACK_MODEL — нет: запасной шлюз выключен');
}
const FALLBACK = FALLBACK_URL && process.env.FALLBACK_MODEL
  ? {
      name: process.env.FALLBACK_NAME || 'запасной шлюз',
      url: FALLBACK_URL,
      models: [process.env.FALLBACK_MODEL],
      // reasoning_effort понимают не все — по умолчанию не отправляем вовсе.
      reasoning: process.env.FALLBACK_REASONING || '',
      // max_tokens понимают все, max_completion_tokens — только новые. У шлюза
      // на той стороне может стоять что угодно, поэтому берём совместимое имя.
      tokensField: 'max_tokens',
      // Заголовков с остатком минутного лимита у чужого шлюза может не быть,
      // да и лимит там обычно по запросам, а не по токенам — темп не держим,
      // на 429 просто ждём столько, сколько скажут в ответе.
      paced: false,
    }
  : null;

// Дорожка — это «провайдер + ключ»: у каждого ключа свой независимый лимит и
// своё время последнего звонка, мешать их в одну переменную нельзя, иначе
// пауза считалась бы так, будто ключ один. GROQ_API_KEY и FALLBACK_API_KEY
// могут содержать несколько ключей через запятую — тогда дорожек столько же.
// out — модель → до какого момента её суточная норма на этом ключе выбрана.
// Норма считается на организацию и на модель, поэтому и помнить её надо парой
// «ключ + модель»: у второго ключа та же модель может быть ещё свободна.
const groqLanes = splitKeys(process.env.GROQ_API_KEY).map((key) => ({
  provider: GROQ,
  key,
  budget: null,
  lastCallAt: 0,
  out: new Map(),
}));

// Ключ у запасного шлюза может быть и не нужен: OmniRoute, поднятый локально,
// пускает без авторизации. Поэтому при заданном адресе дорожка появляется даже
// с пустым ключом — тогда просто не шлём заголовок Authorization.
const fallbackLanes = FALLBACK
  ? (splitKeys(process.env.FALLBACK_API_KEY).length
      ? splitKeys(process.env.FALLBACK_API_KEY)
      : ['']
    ).map((key) => ({ provider: FALLBACK, key, budget: null, lastCallAt: 0, out: new Map() }))
  : [];

// Сколько разборов можно вести одновременно (см. queue.js): по одному на дорожку.
const KEY_COUNT = groqLanes.length + fallbackLanes.length;

// Пишем расклад при старте: иначе опечатку в GROQ_API_KEY (лишний пробел,
// потерянная запятая) никак не увидеть — бот молча работал бы на одном ключе,
// вдвое медленнее, и выглядело бы это просто как «что-то тормозит».
console.log(
  `[extract] дорожек разбора: ${KEY_COUNT} — Groq ${groqLanes.length} ключ(а/ей), модели ${GROQ.models.join(' → ')}` +
    (fallbackLanes.length ? `, ${FALLBACK.name} (${FALLBACK.models[0]})` : ', запасного шлюза нет')
);

let groqTurn = 0;
let fallbackTurn = 0;
const nextGroq = () => groqLanes[groqTurn++ % groqLanes.length];
const nextFallback = () => fallbackLanes[fallbackTurn++ % fallbackLanes.length];

// Какую дорожку взять под этот разбор. Groq — первый: он проверен на кыргызском
// и русском тексте с фотографий. Уходим на запасной шлюз только тогда, когда
// ждать Groq пришлось бы по-настоящему: ни у одного его ключа не осталось
// минутного лимита.
function pickLane() {
  if (!groqLanes.length) return fallbackLanes.length ? nextFallback() : null;
  // По кругу, а не find по списку: иначе при двух свободных ключах оба
  // одновременных разбора ушли бы в первый.
  for (let i = 0; i < groqLanes.length; i += 1) {
    const lane = nextGroq();
    if (waitMs(lane) === 0) return lane;
  }
  if (fallbackLanes.length) return nextFallback();
  return nextGroq();
}

// Порядок попыток для одного разбора — пары «ключ + модель». Сначала лучшая
// модель на всех ключах, и только потом следующая: пока у второго ключа
// основная модель свободна, спускаться по лесенке незачем — разбор на ней
// точнее. Ключи внутри модели — начиная с выбранного по кругу, дальше те, у
// кого минутный лимит свободен прямо сейчас.
//
// Запасной шлюз — в конце, а если все ключи Groq заняты по минутному лимиту
// (pickLane вернул шлюз) — в начале: так было и до лесенки.
function attempts(first, kind) {
  const groqOrder = [
    ...groqLanes.filter((lane) => lane === first),
    ...groqLanes.filter((lane) => lane !== first).sort((a, b) => waitMs(a) - waitMs(b)),
  ];
  const fallback = fallbackLanes.map((lane) => ({ lane, model: lane.provider.models[0] }));
  const groq = [];
  for (const model of modelsFor(GROQ, kind)) {
    for (const lane of groqOrder) groq.push({ lane, model });
  }
  return first && first.provider !== GROQ ? [...fallback, ...groq] : [...groq, ...fallback];
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// «7.66s», «2m59.56s», «500ms» — формат заголовков x-ratelimit-reset-*.
// Часы нужны для суточного лимита: он отпускает через «1h23m45.6s», и без
// разбора часов такой ответ выглядел бы как «срок неизвестен».
function parseDuration(value) {
  if (!value) return null;
  const text = String(value).trim();

  const ms = /^(\d+(?:\.\d+)?)ms$/.exec(text);
  if (ms) return Number(ms[1]);

  const parts = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(text);
  if (!parts || !parts.slice(1).some((v) => v !== undefined)) return null;
  const [, h = 0, m = 0, sec = 0] = parts;
  return ((Number(h) * 60 + Number(m)) * 60 + Number(sec)) * 1000;
}

function readBudget(state, res) {
  state.lastCallAt = Date.now();
  const remaining = Number(res.headers.get('x-ratelimit-remaining-tokens'));
  const reset = parseDuration(res.headers.get('x-ratelimit-reset-tokens'));
  state.budget = Number.isFinite(remaining) && reset !== null
    ? { remaining, resetAt: Date.now() + reset }
    : null;
}

// Сколько миллисекунд пришлось бы ждать перед запросом по этой дорожке. Groq
// присылает остаток минутного лимита в заголовках — по ним пауза выходит ровно
// такой, какая нужна, и при свободном лимите её нет совсем. Если заголовков в
// ответе не оказалось, держим фиксированный шаг: лучше подождать лишнее, чем
// ловить 429 на каждом втором скриншоте.
//
// Отдельной функцией, а не сразу сном: по этому же числу pickLane решает, не
// пора ли отдать разбор запасному шлюзу вместо ожидания.
function waitMs(state) {
  if (!state.provider.paced) return 0;
  if (!state.lastCallAt) return 0;

  if (state.budget) {
    const left = state.budget.resetAt - Date.now();
    if (left <= 0) return 0;
    if (state.budget.remaining >= COST_ESTIMATE) return 0;
    return Math.min(left + 1000, MAX_CAPACITY_WAIT_MS);
  }

  const since = Date.now() - state.lastCallAt;
  return since < PACE_MS ? PACE_MS - since : 0;
}

async function waitForCapacity(state) {
  // Суточный лимит пережидать бессмысленно: 70 секунд сна его не приблизят, а
  // админ всё это время смотрит в пустой чат. Идём сразу — либо Groq передумал,
  // либо получим внятный отказ без минуты молчания. Пометку о том, что дорожка
  // выбыла, при этом не стираем: по ней выбирается порядок обхода в ask.
  const hopeless = state.budget && state.budget.resetAt - Date.now() > MINUTE_LIMIT_MAX_MS;
  const ms = hopeless ? 0 : waitMs(state);
  if (ms) await sleep(ms);
  // Окно лимита к этому моменту либо пересчитано на той стороне, либо истекло —
  // старый остаток больше ничего не значит.
  if (state.budget && (ms || state.budget.resetAt <= Date.now())) state.budget = null;
}

// Через сколько дорожка снова заработает, по ответу 429. Заголовок retry-after
// Groq присылает не всегда, зато точное время почти всегда есть в тексте
// ошибки («try again in 9.66s», у суточного лимита — «try again in 1h23m45.6s»).
// null — срок неизвестен.
function retryResetMs(res, data) {
  const header = Number(res.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;

  const message = (data && data.error && data.error.message) || '';
  const match = /try again in ([0-9hms.]+)/i.exec(message);
  return match ? parseDuration(match[1].replace(/\.+$/, '')) : null;
}

// Сколько спать на месте перед повтором по той же дорожке. Минутный лимит
// дешевле переждать здесь, чем занимать второй ключ. А вот суточный отпускает
// через часы — спать столько нельзя, возвращаем 0, и разбор уходит на другую
// дорожку (см. перебор в ask).
function retryDelayMs(res, data) {
  const reset = retryResetMs(res, data);
  if (reset === null || reset > MINUTE_LIMIT_MAX_MS) return 0;

  // Секунда сверху: лимит считается по скользящему окну на стороне Groq,
  // и повтор ровно в названный момент иногда прилетает в тот же отказ.
  return Math.min(reset + 1000, MAX_WAIT_MS);
}

// Размышления у моделей Groq выключаются по-разному: Qwen понимает
// reasoning_effort «none», а gpt-oss выключить их не даёт вовсе — принимает
// только low/medium/high и на «none» отвечает 400. Поэтому для gpt-oss
// «выключено» значит «как можно меньше».
//
// У остальных моделей Groq (llama и прочие без размышлений) поля нет вовсе, и
// на reasoning_effort они отвечают 400 — поэтому не шлём его совсем.
function reasoningFor(provider, model) {
  if (/gpt-oss/i.test(model)) {
    return ['low', 'medium', 'high'].includes(provider.reasoning) ? provider.reasoning : 'low';
  }
  if (provider === GROQ && !/qwen/i.test(model)) return '';
  return provider.reasoning;
}

// Суточная это норма или минутная. Groq называет её прямо в тексте отказа —
// «on tokens per day (TPD)», «requests per day (RPD)», — и этому верим в
// первую очередь; срок в часы без названия тоже значит сутки.
//
// Отличать надо не только у 429. Когда до конца суточной нормы остаётся меньше,
// чем просит разбор, Groq отвечает 413 «Request too large», и бот принимал это
// за слишком длинное объявление: урезал потолок ответа, пробовал снова и в
// конце концов терял объявление с ошибкой про «минутный лимит». В логах Render
// за один вечер набралось полсотни таких «не влез» — на сообщениях в две
// строки.
function isDaily(message, reset) {
  if (/\((?:TPD|RPD)\)|per day/i.test(message)) return true;
  if (/\((?:TPM|RPM)\)|per minute/i.test(message)) return false;
  return reset !== null && reset > MINUTE_LIMIT_MAX_MS;
}

// Модели больше нет: Groq её снял («does not exist», код model_not_found) или
// объявил выведенной (model_decommissioned). Ждать тут нечего — само не пройдёт.
function modelGone(data) {
  const error = (data && data.error) || {};
  return (
    error.code === 'model_not_found' ||
    error.code === 'model_decommissioned' ||
    /does not exist|decommissioned/i.test(String(error.message || ''))
  );
}

// Модель пропала — вычёркиваем её из лесенки. Админу пишем сразу: смену модели
// видно по качеству разбора, и знать, откуда она взялась, надо не из логов
// Render.
function markGone(provider, model, detail) {
  if (goneModels.has(model)) return;
  goneModels.add(model);
  const next = provider.models.find((m) => !goneModels.has(m));
  console.error(`[extract] ${provider.name}: модели ${model} больше нет (${detail})${next ? ` — дальше ${next}` : ''}`);
  notifyAdmins(
    [
      `🧠 ${provider.name} убрал модель разбора ${tg.esc(model)}:`,
      tg.esc(detail),
      '',
      next
        ? `Разбираю дальше на ${tg.esc(next)}. Свою лесенку моделей можно задать переменной GROQ_MODELS в Render.`
        : 'Других моделей в лесенке не осталось — задайте GROQ_MODELS в Render.',
    ].join('\n')
  ).catch(() => {});
}

// Один поход к модели по конкретной дорожке. Формат тела — OpenAI chat
// completions, он одинаков и у Groq, и у любого шлюза, который мы можем
// подключить запасным; различия провайдеров собраны в объекте provider.
async function callModel(lane, model, system, content, { maxTokens = DEFAULT_MAX_TOKENS } = {}) {
  const provider = lane.provider;
  const reasoning = reasoningFor(provider, model);

  const body = JSON.stringify({
    model,
    temperature: 0,
    // Groq считает запрос в минутный лимит вместе с max_completion_tokens, а не
    // по фактическому ответу: при 4000 один разбор весил 8200 при лимите 8000 и
    // отбивался целиком, сколько ни жди. 2000 хватает примерно на шесть
    // объявлений из одного сообщения; ступени ниже — в TEXT_STEPS.
    [provider.tokensField]: maxTokens,
    // Qwen — reasoning-модель, и по умолчанию размышления выключены: иначе
    // она пишет длинный блок рассуждений и может не добраться до JSON в пределах
    // max_completion_tokens, а сами рассуждения ещё и съедают минутный лимит.
    // Но отличить заказчика от исполнителя — как раз та задача, где размышления
    // помогают, поэтому GROQ_REASONING=low включает их без правки кода. Если
    // после этого JSON начнёт обрываться — поднимать надо и max_completion_tokens.
    // Пустое значение — поле не отправляем совсем: чужой шлюз может его не знать.
    ...(reasoning ? { reasoning_effort: reasoning } : {}),
    messages: [
      { role: 'system', content: system },
      { role: 'user', content },
    ],
  });

  const headers = { 'Content-Type': 'application/json' };
  // Локальный OmniRoute пускает без ключа — пустой заголовок ему не нужен.
  if (lane.key) headers.Authorization = `Bearer ${lane.key}`;

  for (let attempt = 0; ; attempt += 1) {
    // Только перед первой попыткой: для повторов паузу диктует сам ответ 429,
    // и ждать вдобавок ещё и по остатку лимита значило бы ждать дважды.
    if (attempt === 0) await waitForCapacity(lane);
    // Отметки темпа до звонка: если запрос отобьют по размеру, их надо будет
    // вернуть на место (см. ниже).
    const pacedAt = lane.lastCallAt;
    const budgetBefore = lane.budget;
    let res;
    try {
      res = await fetch(provider.url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch (err) {
      // Превышенный срок Node называет TimeoutError с текстом «The operation was
      // aborted» — в чате такая строка не говорит ни о чём. Переписываем её:
      // наверху по ней видно, что дело не в лимитах и не в модели, а в том, что
      // дорожка не ответила, — и объявление уйдёт на следующую (см. ask).
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new Error(`${provider.name}: не ответил за ${Math.round(CALL_TIMEOUT_MS / 1000)} с`);
      }
      throw err;
    }
    const data = await res.json().catch(() => null);
    readBudget(lane, res);
    if (res.ok) {
      spend(data);
      return data;
    }

    const detail = String((data && data.error && data.error.message) || res.status);

    // Модель сняли. Такой запрос Groq отбивает на входе, ничего не считая, —
    // отметки темпа возвращаем, иначе следующая модель лесенки просидела бы
    // паузу, которой не нужно. Что делать дальше, решает ask.
    if (modelGone(data)) {
      lane.lastCallAt = pacedAt;
      lane.budget = budgetBefore;
      const err = new Error(`${provider.name}: модели ${model} больше нет`);
      err.modelGone = true;
      err.detail = detail;
      throw err;
    }

    // Суточная норма этой модели выбрана — по этому ключу до названного срока
    // она не заработает, сколько ни жди. Отказ ничего не стоил, поэтому и темп
    // возвращаем на место: следующая модель лесенки пойдёт без паузы. Срок
    // Groq называет сам («try again in 11m15s»): норма у него скользящая, а не
    // до полуночи. Не назвал — возвращаемся через час.
    if (res.status === 429 || res.status === 413) {
      const reset = retryResetMs(res, data);
      if (isDaily(detail, reset)) {
        lane.lastCallAt = pacedAt;
        lane.budget = budgetBefore;
        const err = new Error(`${provider.name}: ${detail}`);
        err.daily = true;
        err.rateLimited = true;
        err.retryAt = Date.now() + (reset === null ? 60 * 60 * 1000 : reset + 1000);
        throw err;
      }
    }

    // Лимит токенов в минуту выбирается двумя скриншотами подряд: один разбор
    // весит около 5к токенов при лимите 8000. Groq в ответе говорит, через
    // сколько станет можно, — проще подождать и повторить, чем отдавать админу
    // ошибку на объявление, которое разобралось бы само через десять секунд.
    // Запомнить, до какого момента дорожка выбыла: иначе следующий разбор
    // выбрал бы её снова и снова упёрся бы в тот же суточный лимит.
    if (res.status === 429) {
      const reset = retryResetMs(res, data);
      if (reset !== null) lane.budget = { remaining: 0, resetAt: Date.now() + reset };
    }

    const wait = res.status === 429 && attempt < RETRIES ? retryDelayMs(res, data) : 0;
    if (!wait) {
      // «Request too large» — не про скорость, а про размер: ждать бесполезно,
      // столько же попросим и в следующий раз. Говорим, что с этим делать.
      if (/request too large/i.test(detail)) {
        // Такой запрос до модели не дошёл: Groq отбивает его на входе, ничего не
        // считая, — минутный лимит остался нетронутым. Возвращаем отметку темпа
        // назад, иначе повтор с меньшим потолком ответа (см. TEXT_STEPS)
        // просидел бы минуту в waitForCapacity ради паузы, которой не нужно.
        lane.lastCallAt = pacedAt;
        lane.budget = budgetBefore;
        // Сам отказ — в лог целиком: по нему видно, какой лимит имелся в виду.
        // Раньше его не было нигде, и полсотни «не влез» за вечер не с чем было
        // сопоставить.
        console.error(`[extract] ${provider.name} ${model}: ${detail}`);
        // Числа Groq называет сам («Limit 8000, Requested 9163») — переносим их
        // в ошибку. Без них «слишком большой» на трёхстрочном объявлении звучит
        // как выдумка, а по ним сразу видно, насколько не хватило и стоит ли
        // менять модель.
        const size = /limit (\d+), requested (\d+)/i.exec(detail);
        throw new Error(
          `Запрос слишком большой для минутного лимита модели${
            size ? ` — лимит ${size[1]}, запрошено ${size[2]}` : ''
          }.`
        );
      }
      const err = new Error(`${provider.name}: ${detail}`);
      // Лимит — единственный отказ, который проходит сам собой. Помечаем его и
      // называем срок: по ним бот откладывает объявление до восстановления
      // лимита, вместо того чтобы отдать админу ошибку и забыть (см. park в
      // bot.js). Все остальные отказы — ключ отозвали, модель убрали — ждать
      // бессмысленно, они помечены не будут.
      if (res.status === 429) {
        err.rateLimited = true;
        const reset = retryResetMs(res, data);
        if (reset !== null) err.retryAt = Date.now() + reset;
      }
      throw err;
    }
    await sleep(wait);
  }
}

// Зрение у Groq есть не у всех моделей лесенки, а у одной: в сентябре 2026 это
// qwen3.8 (см. console.groq.com/docs/vision). Нужно оно одному ИИ-продавцу в
// директе — прочитать чек об оплате рекламы (см. src/dm/receipt.js). Разбор
// объявлений картинки по-прежнему не читает.
const VISION_MODEL = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';

// Единственное место, где мы ходим к модели: обход пар «ключ + модель» с
// лесенкой, резервом и суточными нормами. Возвращает текст ответа модели.
// only — ограничить модели списком (картинку поймёт только зрячая); запасной
// шлюз тогда не берём: что у него за модель и видит ли она, мы не знаем.
async function run(system, content, { maxTokens = DEFAULT_MAX_TOKENS, kind = 'admin', only = null } = {}) {
  const first = pickLane();
  if (!first) throw new Error('Не задан GROQ_API_KEY (или FALLBACK_API_URL)');

  let data = null;
  let lastErr = null;
  // Самый ранний момент, когда хоть одна подходящая пара «ключ + модель» снова
  // заработает. Нужен не здесь, а наверху: разбор, упёршийся в лимит, не
  // теряется, а откладывается до этого времени (см. park в bot.js).
  let retryAt = null;
  const earliest = (at) => {
    retryAt = retryAt === null ? at : Math.min(retryAt, at);
  };

  // Отказ одной пары — не повод терять объявление: обходим все. Выбранные по
  // суточной норме пропускаем без запроса — их срок мы уже знаем.
  const order = only
    ? only.flatMap((model) => groqLanes.map((lane) => ({ lane, model })))
    : attempts(first, kind);
  for (const { lane, model } of order) {
    if (goneModels.has(model)) continue;
    const until = lane.out.get(model) || 0;
    if (until > Date.now()) {
      earliest(until);
      continue;
    }
    if (lane !== first || model !== lane.provider.models[0]) {
      console.log(`[extract] разбираю через ${lane.provider.name} (${model})`);
    }
    try {
      data = await callModel(lane, model, system, content, { maxTokens });
      lastErr = null;
      break;
    } catch (err) {
      // Слишком большой запрос на другой паре будет ровно таким же —
      // перебирать их значило бы держать админа лишние минуты ради того же
      // отказа. Эту ошибку отдаём сразу.
      if (/слишком большой/i.test(err.message)) throw err;
      lastErr = err;
      if (err.modelGone) {
        markGone(lane.provider, model, err.detail);
        continue;
      }
      if (err.daily) {
        lane.out.set(model, err.retryAt);
        const at = new Date(err.retryAt).toLocaleTimeString('ru-RU', {
          timeZone: 'Asia/Bishkek',
          hour: '2-digit',
          minute: '2-digit',
        });
        console.log(`[extract] ${lane.provider.name} ${model}: суточная норма выбрана до ${at} — беру следующую`);
      }
      if (err.retryAt) earliest(err.retryAt);
      if (!err.daily) console.error(`[extract] ${lane.provider.name} (${model}) не ответил (${err.message})`);
    }
  }

  if (!data) {
    // Все подходящие пары выбраны — и, может быть, ещё до этого разбора, так
    // что своей ошибки у него нет. Объясняем словами: для постов из групп
    // последняя модель отложена под рекламу, и «лимит выбран» без этого
    // выглядело бы враньём, когда реклама в ту же минуту разбирается.
    const err =
      lastErr && !lastErr.daily
        ? lastErr
        : new Error(
            kind === 'background'
              ? 'суточная норма разбора выбрана на всех моделях, кроме резервной — её держу под платную рекламу'
              : 'суточная норма разбора выбрана на всех моделях'
          );
    if (retryAt !== null) {
      err.rateLimited = true;
      err.retryAt = retryAt;
    }
    throw err;
  }

  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error('Пустой ответ модели');
  return text;
}

// Один объект: сначала как есть — правильный ответ трогать незачем, — потом с
// починкой неэкранированных слэшей (см. repairJson).
function parseObject(json) {
  try {
    return JSON.parse(json);
  } catch (err) {
    const fixed = JSON.parse(repairJson(json));
    console.log(`[extract] в ответе были неэкранированные слэши — починил (${err.message})`);
    return fixed;
  }
}

// Ответ без закрывающей скобки: модель оборвалась на потолке ответа или просто
// забыла закрыть внешний объект. Целого JSON тогда нет, и раньше терялось всё —
// хотя готовые объявления внутри "listings" лежат целиком. Их и берём; то, на
// котором ответ оборвался, — нет: половину объявления публиковать нельзя.
function salvageListings(text) {
  const at = text.search(/"listings"\s*:\s*\[/);
  if (at === -1) return null;
  const items = [];
  let from = text.indexOf('[', at) + 1;
  for (;;) {
    const start = text.indexOf('{', from);
    if (start === -1) break;
    const json = extractJson(text.slice(start));
    if (!json) break;
    items.push(json);
    from = start + json.length;
  }
  return items.length ? items : null;
}

// JSON из ответа модели: сам объект без пояснений вокруг.
function parseJson(text) {
  // Без response_format модель иногда добавляет пояснение до/после JSON или
  // оборачивает его в markdown — вырезаем сам объект и уже его парсим.
  const json = extractJson(text);
  if (json) return parseObject(json);

  // Пустой список без закрывающей скобки — ответ «объявлений нет», а не поломка.
  if (/"listings"\s*:\s*\[\s*\]/.test(text)) return { listings: [] };

  const items = salvageListings(text);
  if (!items) throw new Error(`Модель вернула не JSON: ${text.slice(0, 200)}`);
  console.log(`[extract] ответ модели оборван — взял целые объявления: ${items.length}`);
  return { listings: items.map(parseObject) };
}

// Разбор объявлений. content — текст user-сообщения. Возвращает массив
// разобранных объявлений (обычно один элемент).
async function ask(content, systemSuffix, { foreign = false, ...opts } = {}) {
  const categories = await categoriesRepo.listNames();
  const base = buildSystem(categories);
  const system = systemSuffix ? `${base}\n\n${systemSuffix}` : base;

  const parsed = parseJson(await run(system, content, opts));
  const list = Array.isArray(parsed.listings) ? parsed.listings : [parsed];
  // Сколько объявлений модель разглядела на картинке — по одной этой строке
  // видно, разбор ли потерял объявления или их и правда было столько.
  console.log(`[extract] модель вернула объявлений: ${list.length}`);
  return list.map((raw) => normalize(raw, { foreign }));
}

// Оплаченная реклама (см. /ad в bot.js) проходит мимо отсева: фильтр писался
// против мусора из чужих чатов, а это объявление прислал сам админ и за него
// заплачено. Убирать весь фильтр нельзя — запрещённое остаётся запрещённым, а
// разбор по полям нужен ровно тот же, — поэтому не отдельный промпт, а приписка
// к общему.
const AD_SUFFIX = [
  'Это объявление прислал администратор доски: оно оплачено и публикуется в любом случае.',
  'Ставь is_listing = true, а listing_type выбирай как обычно: "order" для разового заказа, "vacancy" для вакансии, иначе "board".',
  'Правила про сетевой маркетинг, «работу без названной профессии» и прочий отсев к нему не применяй — по ним его отбраковывать нельзя.',
  'Исключение одно: запрещённое (наркотики, мошенничество, ставки, займы, документы, оформление машин, карт, ИП и кредитов на чужие документы за деньги, оружие, интим-услуги, вербовка девушек под видом уборки или помощи по дому, работа за границей) остаётся запрещённым — для него is_listing = false, как и раньше. За такое объявление могли заплатить точно так же, и это ничего не меняет.',
  'Поля разбирай так же, как в обычном объявлении, и ничего не выдумывай.',
  'Номер с кодом +7 (Казахстан, Россия) оставь с этим кодом: «+7 701 123 45 67» → «+77011234567».',
].join('\n');


// Ступени потолка ответа на случай «Request too large»: 2000 — это примерно
// шесть разобранных объявлений, 1200 — три-четыре, 800 — одно-два, и до
// последней доходит только очень длинное сообщение. Ужимать больше нечего:
// картинок мы не шлём, а промпт от объявления к объявлению не меняется.
const TEXT_STEPS = [2000, 1200, 800];

// Проверка по словам после модели (см. spam.js): запасные модели лесенки
// пропускают сетевой найм и «доверенность на машину за деньги», хотя промпт про
// них говорит прямо. Смотрим каждое объявление отдельно, а не всё сообщение:
// в пачке из пяти один сетевой не должен утянуть за собой четыре настоящих.
// forbidden — запрещено и за деньги: такую рекламу «как есть» тоже не выкладываем.
//
// Соискателя («Жумуш керек») модель нередко называет вакансией — такому место в
// «Объявлениях», в виде «Ищу работу» (см. seekers.js). seekers: false — реклама: за
// неё заплачено, и тип остаётся какой есть.
function screen(listing, { ad = false, seekers = true } = {}) {
  if (!listing.is_listing) return listing;
  const found = spam.check([listing.title, listing.description].join('\n'), { ad });
  if (!found) {
    if (!seekers || listing.listing_type === 'board' || !isSeekerListing(listing)) return listing;
    return { ...listing, listing_type: 'board', ad_kind: 'job_search', ad_category: 'other', for_students: false };
  }
  console.log(`[extract] отсеял по словам: ${spam.describe(found)}`);
  return { ...listing, is_listing: false, note: spam.describe(found), spam: found.kind, forbidden: found.kind === 'drop' };
}

// Пометку «для студентов» normalize ставит по описанию — а его пересказала
// модель. Слабая модель лесенки может «Студенты не рассматриваются» выбросить,
// а «гибкий график, подойдёт студентам» дописать. Поэтому решает и само
// сообщение: студентов в нём должны звать прямо (12 ноября 2026 в разделе
// «Для студентов» владелец нашёл лишнее), а отказ важнее пересказа — для всех
// объявлений из него.
function studentsAsSaid(listings, text) {
  if (invites(text) && !refused(text)) return listings;
  return listings.map((l) => (l.for_students ? { ...l, for_students: false } : l));
}

// Кто кого ищет, решает само сообщение, а не пересказ: 1 января 2027 «эртенкиге жумуш керек 3
// балабыз» (нужна работа, нас трое) модель вернула заказом «Нужны 3 парня на завтра», и человеку
// стали звонить. Работника в сообщении не зовут, а человек говорит о себе — заказа или вакансии из
// него не выйдет: пост из группы не берём, присланное админом — «Ищу работу» словами автора.
function seekersAsSaid(listings, text, background) {
  if (!offersSelf(text)) return listings;
  return listings.map((l) => {
    if (!l.is_listing || l.listing_type === 'board') return l;
    console.log(`[extract] «${l.title}» — а человек сам ищет работу`);
    if (background) return { ...l, is_listing: false, note: 'человек сам ищет работу' };
    const said = text.replace(/\+?\d[\d\s()-]{7,}\d/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      ...l,
      listing_type: 'board',
      ad_kind: 'job_search',
      ad_category: 'other',
      for_students: false,
      title: 'Ищу работу',
      description: said,
    };
  });
}

// trusted — админ сам сказал «это не спам» (кнопка в /spam): проверку по
// словам на сетевое тогда не повторяем, иначе она отсеяла бы пост второй раз.
// Оформление на чужие документы проверяется всё равно — оно запрещено и за
// деньги.
async function fromText(text, { ad = false, background = false, trusted = false } = {}) {
  // Посты из групп не берут резервную модель лесенки (см. modelsFor).
  const kind = ad ? 'ad' : background ? 'background' : 'admin';
  const task = `Разбери объявления из этого сообщения чата:\n\n${text}`;

  let lastErr = null;
  for (const maxTokens of TEXT_STEPS) {
    try {
      const listings = await ask(task, ad ? AD_SUFFIX : undefined, { maxTokens, kind, foreign: ad });
      const settled = studentsAsSaid(settlePhones(listings, text, { foreign: ad }), text).map((l) => ({
        ...l,
        title: fixWorkers(l.title, text),
        description: fixWorkers(l.description, text),
      }));
      return (ad ? settled : seekersAsSaid(settled, text, background))
        .map((l) => screen(l, { ad: ad || trusted, seekers: !ad }));
    } catch (err) {
      // Подвинуться можно только местом, зарезервированным под ответ.
      // Остальные отказы на второй попытке повторятся один в один.
      if (!/слишком большой/i.test(err.message)) throw err;
      lastErr = err;
      console.error(`[extract] текст не влез с потолком ответа ${maxTokens} — снижаю`);
    }
  }
  console.error('[extract] текст не влезает в минутный лимит даже с урезанным ответом');
  throw new Error(
    // Про «взять модель побольше» тут не советуем: минутный лимит у обычных
    // моделей Groq одинаковый и считается на организацию. Помогает либо другой
    // аккаунт (свой лимит), либо groq/compound с его 70000 в минуту.
    `Объявление не влезает в бесплатный минутный лимит модели (${lastErr.message}). Помогут ключ на другом аккаунте Groq или GROQ_MODELS=groq/compound.`
  );
}

// Свободный вызов модели со своим промптом — для ИИ-продавца в директе (см.
// src/dm). Лесенка, ключи и нормы те же, что у разбора. kind решает, можно ли
// взять резервную модель: 'background' — нельзя (обычная переписка), 'ad' —
// можно (разговор уже про оплату). content — строка или массив частей в
// формате OpenAI, где может быть картинка: тогда отвечает только зрячая модель.
// Возвращает объект из JSON-ответа модели.
async function complete(system, content, { maxTokens = 700, vision = false, kind = 'ad' } = {}) {
  const text = await run(system, content, {
    maxTokens,
    kind,
    only: vision ? [VISION_MODEL] : null,
  });
  return parseJson(text);
}

module.exports = { fromText, complete, hasPhone, phoneFrom, usage, PACE_MS, KEY_COUNT, VISION_MODEL };
