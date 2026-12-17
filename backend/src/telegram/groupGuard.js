// Модератор нашей группы @Shabashkacom: убирает мусор, ищущих работу и
// работодателей не трогает.
//
// Декабрь 2026, владелец: «очень много флуда, рекламы наркотиков и всякой
// фигни». За 2–7 декабря из 414 сообщений группы 45 уже удалили руками, а
// висели «Рега биржы через Намба… онлайн (18+), писать в лс» и «Под процент
// акча бере ала тургандар барбы»; каждое четвёртое сообщение — служебное
// «вступил в группу». Новый бот для этого не нужен: наш уже сидит в группе и
// отвечает ищущим (см. groupSeekers.js). ИИ тоже не нужен — лимит Groq общий с
// разбором вакансий, а мусор этот узнаётся по словам.
//
// Что делает:
//  • наркотики, казино и ставки, интим, оформление на чужие документы,
//    мошенники, что берут деньги с ищущих («за вступление в группу»),
//    «тёмная работа» («смелые мужчины… есть дельце, пишите @…») —
//    удаляет сообщение и запрещает автору писать в группе (не банит: он
//    остаётся в группе и читает её); админу — сообщение с кнопкой
//    «↩️ Разрешить писать», если фильтр ошибся;
//  • тот же @контакт, что у запрещённого спамера, — тоже запрет писать;
//  • займы, сетевой найм, ссылки на чужие группы и каналы, пересылку из чужих
//    каналов, флуд, один текст или один @контакт с разных аккаунтов — только
//    удаляет; это видно в сводке, админа не дёргаем;
//  • служебные «вступил» и «вышел» — убирает молча.
// Админов, ботов, анонимных админов и посты привязанного канала не трогает.
//
// 11.12.2026, владелец: «не удалять и банить, а просто запрещать им писать».
//
// Ошибиться здесь дороже, чем пропустить: запрет писать отрезает человека от
// работы.
// Поэтому двусмысленные слова («соль», «шишки», «наркотики») сами по себе
// ничего не решают — нужен признак продажи рядом. Перед правкой гоняйте
// test/group-guard.test.js: там и мусор, и настоящие сообщения из группы.
//
// Боту нужны права администратора группы: «Удаление сообщений» и «Блокировка
// пользователей» (в Telegram это одно право и на бан, и на запрет писать).
// Нет прав — один раз скажет об этом админу.
const feedStats = require('./feedStats');
const spam = require('../spam');
const { ours } = require('./groupSeekers');

const MIN_MS = 60 * 1000;
// Тот же текст от того же человека — повтор, если не прошло полчаса.
const REPEAT_MS = 30 * MIN_MS;
// Больше пяти сообщений в минуту от одного человека — флуд.
const RATE_LIMIT = 5;
const RATE_MS = MIN_MS;

// Похожие латинские буквы спамеры ставят вместо русских: «Mефедрон».
const LOOKALIKE = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };

// Две формы текста: plain — как в spam.js (нижний регистр, ү→у, без эмодзи),
// для латинских слов вроде «1xbet» и «p2p»; cyr — ещё и с русскими буквами
// вместо похожих латинских и со склеенными «м е ф», «з.а.к.л.а.д.к.и».
function forms(text) {
  const plain = spam.flat(text);
  const cyr = plain
    .replace(/[a-z]/g, (ch) => LOOKALIKE[ch] || ch)
    .replace(/(?:(?<!\p{L})\p{L}[\s.*_-]){2,}\p{L}(?!\p{L})/gu, (m) => m.replace(/[\s.*_-]/g, ''));
  return { plain, cyr };
}

// Признак продажи: без него «соль», «шишки» и «наркотики» — обычные слова.
const SELLING =
  /в\s+наличии|доставк|оптом|розниц|(?<![\p{L}\d])\d+\s*(г|гр|грамм)(?!\p{L})|качеств|без\s+палев|24\s*\/\s*7|(?<!\p{L})(шоп|shop)(?!\p{L})|закладк|(?<!\p{L})клад(ы|ом)?(?!\p{L})|продаю|продам|купить|пиши\s+в\s+лс|в\s+лс/u;

// «Кладчик» — каменщик (мастер кладки), «складчик» — работник склада: этих
// слов здесь нет, только «закладчик» (заказ «кладчик керек», 10.12.2026).
const DRUGS_SURE =
  /закладк|закладчик|кладмен|(?<!\p{L})меф|мефедрон|амфетамин|гашиш|марихуан|кан+абис|кокаин|героин|экстази|(?<![\p{L}\d])(мдма|mdma|лсд|lsd|спайс\S*|альфа-?пвп|a-?pvp|пвп)(?![\p{L}\d])/u;
const DRUGS_MAYBE = /(?<!\p{L})(сол[ьи]|шишк\S*|бошк\S*|кристалл\S*|гаш|амф|кокс|травк\S*|наркот\S*)(?!\p{L})/u;

const CASINO = [
  /(?<![\p{L}\d])(казино|casino|1xbet|1хбет|мостбет|mostbet|melbet|мелбет|pin-?up|пин-?ап|pokerdom|покердом|олимпбет|olimpbet|бетсити|betcity|букмекер\S*|слоты|слотов)(?![\p{L}\d])/u,
  /ставк\S*\s+на\s+спорт|бонус\S*[^.!?\n]{0,30}депозит|депозит[^.!?\n]{0,30}бонус|промокод[^.!?\n]{0,30}(бонус|депозит|ставк)/u,
  // «Рега биржи» и «регистрация на бирже на ваш паспорт» — аккаунты на чужие
  // документы для обнала и ставок; P2P-«арбитраж» — то же самое.
  /(рега|регистрац\S*)\s+(на\s+)?бирж|(?<![\p{L}\d])(p2p|п2п|р2р|обнал\S*)(?![\p{L}\d])|(?<!\p{L})дроп(ы|ов|ам)?(?!\p{L})/u,
];

const INTIM =
  /(?<!\p{L})(интим\S*|эскорт\S*|проститут\S*|индивидуалк\S*|вебкам\S*|webcam|onlyfans|онлифанс|эротич\S*)(?!\p{L})|досуг\s+для\s+мужчин|массаж\s+(с\s+продолжени|для\s+мужчин)/u;

// Поддельные документы: «сделаем диплом», «купить права».
const DOCS = /(купить|куплю|продаю|продам|сделаем|сделаю|изготов\S*|оформим)\s+(диплом|права|справк|паспорт|аттестат|медкнижк)/u;

const LOANS =
  /(?<!\p{L})(займ\S*|заем|микрозайм\S*|микрокредит\S*)(?!\p{L})|кредит\S*\s+без\s+(справ|залог|отказ)|деньги\s+в\s+долг|в\s+долг\s+под|под\s+процент|процент\S*[^.!?\n]{0,30}акча|акча[^.!?\n]{0,30}процент/u;

// Мошенники с «работой» (12.12.2026, владелец: «бот должен удалять
// мошеннические сообщения»). 10 декабря в группе висел пост, под которым люди
// писали «Бул алдамчы экен» и «Группага кошобуз деп акча сурайт, жумуш жок» —
// деньги просят с самого ищущего: за то, чтобы добавить в «рабочую» группу, за
// место, форму, обучение или «оформление». У настоящего работодателя платит
// он, а не ему. Поэтому правило — деньги С работника за доступ к работе; слова
// «оплата», «предоплата» и «обучение» сами по себе ничего не решают: «оплата
// каждый день», «обучение бесплатно» и «предоплата 50%» у продавца — обычные.
const SCAM = [
  // «Вступительный взнос», «регистрационный взнос», «взнос за место».
  /(вступительн\S*|регистрационн\S*)\s+взнос|взнос\S*\s+за\s+(мест|вступлен|добавлен|доступ|работ|трудоустройств)/u,
  // «Оплатить/заплатить/предоплата за вступление (добавление, доступ) в группу»,
  // «за место», «за трудоустройство», «за форму», «за обучение» — с ищущего.
  /(оплат\S*|заплат\S*|предоплат\S*|скинуть|скиньте|перевест\S*|переведите|плат(ить|ите|ишь))\s+(\d+\s*(сом\S*|с)?\s+)?за\s+(вступлен|добавлен|доступ\s+(в|к)|мест[оау]\s+(в|на)|трудоустрой|устройств\S*\s+на\s+работ|форм[уы]|спецодежд|обучени|оформлени\S*\s+на\s+работ)/u,
  // По-кыргызски: «группага кошуу учун акча», «акча толоп кошулуу», «иштеш
  // учун алдын ала толом».
  /(групп?а\S*|топко|каналга)\s+(кош\S*|кирг\S*)[^.!?\n]{0,30}(акча|толо\S*|сом)|(акча|сом)\S*\s+толо\S*[^.!?\n]{0,20}(кош\S*|кирг\S*)|алдын\s+ала\s+(толо\S*|акча)/u,
  // «Работа для смелых», «работа с риском» — так зовут закладчиков и курьеров
  // «с особыми поручениями». У честной работы так не пишут.
  /(работ\S*|подработк\S*|вакансия)\s+для\s+(смелых|решительных|рисков\S*)|(?<!\p{L})для\s+смелых(?!\p{L})[^.!?\n]{0,60}(в\s+лс|в\s+личк|пиши|напиши)/u,
  // «Лёгкие деньги», «лёгкий заработок» с зовом в личку — без работы и места.
  /(легк\S*\s+(деньг|заработ|доход))[^\n]{0,120}(в\s+лс|в\s+личк|пиши|напиши|жазгыла)/u,
];
// «Оплата за обучение не взимается», «никаких взносов», «бесплатно» — честный
// работодатель как раз так и пишет. С такими словами правило молчит.
const NO_FEE =
  /не\s+(берем|берется|взима\S*|требу\S*|нужн\S*|надо|платите)|бесплатн|без\s+(оплат|взнос|вложени)|никаких\s+(оплат|взнос|вложени|предоплат)|акысыз|алынбайт|толобойсуз|толонбойт/u;

// «Тёмная работа» (14.12.2026, владелец: «100% наркотики или мошеннические»).
// В группе с двух разных аккаунтов за полчаса: «Есть тут смелые мужчины которые
// не бояться испачкать руки? Есть к вам дельце 🫁💵 пишите мне @…». Ни работы,
// ни места, ни оплаты — только намёк и зов в личку; так вербуют закладчиков и
// курьеров. Каждое слово по отдельности бывает и у честных («смелые парни на
// демонтаж», «не боишься испачкать руки — работа на стройке»), поэтому нужно два
// признака, а «дельце» — с зовом написать.
const SHADY_HINTS = [
  /испачка\S*\s+рук|пачкать\s+рук|грязн\S*\s+дел/u,
  /(?<!\p{L})дельц[еаоу]?(?!\p{L})/u,
  /смел\S*\s+(мужчин|мужик|парн|парен|ребят|пацан|джигит|девуш|девчон|люд)|для\s+смелых/u,
  /без\s+лишних\s+вопрос|особ\S*\s+поручени|(?<!\p{L})(движ|тем[уа])\s+(есть|для)/u,
];
const CALL_DM = /(?<!\p{L})(лс|личк\S*|пиши|пишите|напиши|напишите|жазгыла|жазыныз)(?!\p{L})|@[a-z0-9_]{4,}/u;
function shady(plain, cyr) {
  const hits = SHADY_HINTS.filter((re) => re.test(cyr)).length;
  if (hits >= 2) return true;
  return SHADY_HINTS[1].test(cyr) && CALL_DM.test(plain);
}

const LABELS = {
  drugs: 'наркотики',
  casino: 'казино и ставки',
  intim: 'интим',
  drop: 'чужие документы',
  docs: 'поддельные документы',
  scam: 'мошенничество с работой',
  shady: '«тёмная работа»',
  loans: 'займы',
  mlm: 'сетевой найм',
  link: 'ссылки на чужие группы',
  forward: 'пересылка из чужих каналов',
  flood: 'флуд',
  copies: 'один текст или контакт с разных аккаунтов',
};
// Запрет писать: все права участника выключены, без срока (до кнопки
// «Разрешить писать»). use_independent_chat_permissions — чтобы Telegram не
// включал ничего сам из-за зависимых прав.
const MUTED = {
  can_send_messages: false,
  can_send_audios: false,
  can_send_documents: false,
  can_send_photos: false,
  can_send_videos: false,
  can_send_video_notes: false,
  can_send_voice_notes: false,
  can_send_polls: false,
  can_send_other_messages: false,
  can_add_web_page_previews: false,
  can_change_info: false,
  can_invite_users: false,
  can_pin_messages: false,
  can_manage_topics: false,
};
// Снять запрет: по документации Telegram — все права true, тогда участнику
// снова действуют обычные права группы.
const UNMUTED = Object.fromEntries(Object.keys(MUTED).map((key) => [key, true]));

// Что не так с текстом: { kind, mute } или null. mute — запретить автору писать.
function judge(text) {
  const raw = String(text || '');
  if (!raw.trim()) return null;
  const { plain, cyr } = forms(raw);
  if (DRUGS_SURE.test(cyr)) return { kind: 'drugs', mute: true };
  if (DRUGS_MAYBE.test(cyr)) {
    if (SELLING.test(cyr)) return { kind: 'drugs', mute: true };
    // «Наркотики*)» одной строкой — шум без продажи: убрать, но писать не запрещать.
    if (/наркот/u.test(cyr) && cyr.trim().length < 40) return { kind: 'drugs', mute: false };
  }
  if (CASINO.some((re) => re.test(plain) || re.test(cyr))) return { kind: 'casino', mute: true };
  if (INTIM.test(plain) || INTIM.test(cyr)) return { kind: 'intim', mute: true };
  if (DOCS.test(cyr)) return { kind: 'docs', mute: true };
  if (SCAM.some((re) => re.test(plain) || re.test(cyr)) && !NO_FEE.test(cyr)) return { kind: 'scam', mute: true };
  if (shady(plain, cyr)) return { kind: 'shady', mute: true };
  const found = spam.check(raw);
  if (found && found.kind === 'drop') return { kind: 'drop', mute: true };
  if (LOANS.test(cyr)) return { kind: 'loans', mute: false };
  if (found && found.kind === 'mlm') return { kind: 'mlm', mute: false };
  return null;
}

// Ссылки на чужие Telegram-чаты и группы WhatsApp — в тексте и под словами.
// Свои (группа, бот) и личный WhatsApp (wa.me/номер) — можно: так работодатель
// зовёт написать ему.
function foreignLink(message, allow) {
  const own = new Set((allow || []).map((name) => String(name).toLowerCase()));
  const urls = [String(message.text || message.caption || '')];
  for (const e of [...(message.entities || []), ...(message.caption_entities || [])]) {
    if (e.url) urls.push(e.url);
  }
  for (const row of (message.reply_markup && message.reply_markup.inline_keyboard) || []) {
    for (const button of row) if (button.url) urls.push(button.url);
  }
  for (const text of urls) {
    if (/chat\.whatsapp\.com\//i.test(text)) return true;
    for (const m of text.matchAll(/(?:t\.me|telegram\.me|telegram\.dog)\/(\+|joinchat\/)?([\w]+)/gi)) {
      if (m[1] || !own.has(m[2].toLowerCase())) return true;
    }
  }
  return false;
}

function fromForeignChannel(message, allow) {
  const origin = message.forward_origin;
  const chat = (origin && origin.type === 'channel' && origin.chat) || message.forward_from_chat;
  if (!chat || chat.type !== 'channel') return false;
  const own = new Set((allow || []).map((name) => String(name).toLowerCase()));
  return !own.has(String(chat.username || '').toLowerCase());
}

// Флуд — в памяти: перезапуск Render обнулит, и худшее, что будет, — один
// пропущенный повтор.
let repeats = new Map();
let rates = new Map();
let rightsWarned = false;
function reset() {
  repeats = new Map();
  rates = new Map();
  rightsWarned = false;
  chatAdmins = new Map();
  linkedChats = new Map();
  badContacts = new Map();
  seen = new Map();
  gone = new Set();
}

// Админы группы, назначенные в самом Telegram, — не только TELEGRAM_ADMIN_IDS:
// их ссылки на партнёров и пересылки не трогаем. Спрашиваем список, только когда
// есть что удалять, и держим полчаса. Не ответил Telegram — считаем, что админов
// нет, и пробуем снова через пять минут: мусор важнее редкой ссылки админа.
const ADMINS_TTL_MS = 30 * 60 * 1000;
const ADMINS_RETRY_MS = 5 * 60 * 1000;
let chatAdmins = new Map();
async function isChatAdmin(chatId, userId, deps, now) {
  if (typeof deps.admins !== 'function') return false;
  const key = String(chatId);
  let entry = chatAdmins.get(key);
  if (!entry || now >= entry.until) {
    try {
      const list = await deps.admins(chatId);
      const ids = new Set((Array.isArray(list) ? list : []).map((m) => m && m.user && String(m.user.id)));
      entry = { ids, until: now + ADMINS_TTL_MS };
    } catch (err) {
      console.error('[модератор] getChatAdministrators:', err.message);
      entry = { ids: new Set(), until: now + ADMINS_RETRY_MS };
    }
    chatAdmins.set(key, entry);
  }
  return entry.ids.has(String(userId));
}

function flood(authorId, text, now) {
  const user = String(authorId);
  const recent = (rates.get(user) || []).filter((at) => now - at < RATE_MS);
  recent.push(now);
  rates.set(user, recent);
  if (recent.length > RATE_LIMIT) return true;

  const norm = spam.flat(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (norm.length < 5) return false;
  const key = `${user}:${norm}`;
  const last = repeats.get(key);
  repeats.set(key, now);
  if (repeats.size > 2000) {
    for (const [k, at] of repeats) if (now - at >= REPEAT_MS) repeats.delete(k);
    for (const [k, list] of rates) if (!list.length || now - list[list.length - 1] >= RATE_MS) rates.delete(k);
  }
  return last !== undefined && now - last < REPEAT_MS;
}

// Один спамер — много аккаунтов (14.12.2026: «Brian Garcia» и «Gary Jackson»
// за полчаса, текст слегка разный, а контакт один — @…). Поэтому помним:
//  • контакты (@имя, t.me/имя) из сообщений, за которые запретили писать, —
//    неделю: похожий текст с тем же контактом — тот же спамер, тот же запрет;
//    непохожий («осторожно, @… мошенник») — только удаляем, контакт спамера в
//    группе ни к чему;
//  • кто какой текст и какой контакт писал — полсуток: тот же текст или тот же
//    контакт с похожим текстом с другого аккаунта — рассылка, удаляем оба
//    сообщения (без запрета: честный работодатель с двух телефонов не должен
//    терять право писать).
// Всё в памяти, как флуд: перезапуск Render обнулит.
const BAD_CONTACT_MS = 7 * 24 * 60 * MIN_MS;
const COPY_MS = 12 * 60 * MIN_MS;
let badContacts = new Map();
let seen = new Map();
// Уже убранные сообщения — второй раз их не удаляем.
let gone = new Set();

function contactsOf(message, allow) {
  const own = new Set((allow || []).map((name) => String(name).toLowerCase()));
  const texts = [String(message.text || message.caption || '')];
  for (const e of [...(message.entities || []), ...(message.caption_entities || [])]) if (e.url) texts.push(e.url);
  const found = new Set();
  for (const text of texts) {
    for (const m of text.matchAll(/(?:@|(?:t\.me|telegram\.me|telegram\.dog)\/)([a-z][\w]{3,31})/gi)) {
      const name = m[1].toLowerCase();
      if (!own.has(name) && name !== 'joinchat') found.add(`@${name}`);
    }
  }
  return [...found];
}

const normOf = (text) => spam.flat(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function rememberBad(contacts, kind, text, now) {
  const words = wordsOf(normOf(text));
  for (const c of contacts) badContacts.set(c, { kind, words, until: now + BAD_CONTACT_MS });
}

// { kind, mute } для сообщения с контактом запрещённого спамера, иначе null.
function badContact(contacts, text, now) {
  const words = wordsOf(normOf(text));
  for (const c of contacts) {
    const entry = badContacts.get(c);
    if (!entry || now >= entry.until) continue;
    return alike(words, entry.words) ? { kind: entry.kind, mute: true } : { kind: 'copies', mute: false };
  }
  return null;
}

// Тот же текст (не короче 30 букв) или тот же контакт с похожим текстом (хотя
// бы половина слов общие) уже был у другого автора за полсуток — вернёт его
// сообщения { authorId, messageId }, иначе []. Контакт сам по себе не считаем:
// ищущий отвечает работодателю «@hr_… вы ещё ищете?» — это не рассылка.
function wordsOf(norm) {
  return new Set(norm.split(' ').filter((w) => w.length > 1));
}
// Хотя бы половина слов общие (и слов не меньше четырёх).
function alike(a, b) {
  if (!a.size || !b.size) return false;
  let common = 0;
  for (const w of a) if (b.has(w)) common += 1;
  return common / Math.min(a.size, b.size) >= 0.5 && Math.min(a.size, b.size) >= 4;
}
function copiesOf(authorId, text, contacts, messageId, now) {
  const author = String(authorId);
  const norm = normOf(text);
  const words = wordsOf(norm);
  const keys = [...contacts.map((c) => `c:${c}`), ...(norm.length >= 30 ? [`t:${norm}`] : [])];
  const earlier = [];
  for (const key of keys) {
    const list = (seen.get(key) || []).filter((e) => now - e.at < COPY_MS);
    for (const e of list) {
      if (e.authorId === author || gone.has(e.messageId) || earlier.some((x) => x.messageId === e.messageId)) continue;
      if (key.startsWith('t:') || alike(words, e.words)) earlier.push(e);
    }
    list.push({ authorId: author, messageId, at: now, words });
    seen.set(key, list.slice(-10));
  }
  if (seen.size > 2000) {
    for (const [k, list] of seen) if (!list.length || now - list[list.length - 1].at >= COPY_MS) seen.delete(k);
    for (const [k, entry] of badContacts) if (now >= entry.until) badContacts.delete(k);
  }
  if (gone.size > 2000) gone = new Set();
  return earlier;
}

// Свой канал — привязанный к группе: его админ может писать в обсуждении от
// имени канала руками, это не автопересылка. Узнаём у Telegram (getChat →
// linked_chat_id) только когда есть что удалять, и держим полчаса, как админов.
let linkedChats = new Map();
async function isOwnChannel(chatId, channel, deps, now) {
  const own = new Set((deps.allowUsernames || []).map((name) => String(name).toLowerCase()));
  if (channel.username && own.has(String(channel.username).toLowerCase())) return true;
  if (typeof deps.chat !== 'function') return false;
  const key = String(chatId);
  let entry = linkedChats.get(key);
  if (!entry || now >= entry.until) {
    try {
      const info = await deps.chat(chatId);
      entry = { id: info && info.linked_chat_id ? String(info.linked_chat_id) : '', until: now + ADMINS_TTL_MS };
    } catch (err) {
      console.error('[модератор] getChat:', err.message);
      entry = { id: '', until: now + ADMINS_RETRY_MS };
    }
    linkedChats.set(key, entry);
  }
  return entry.id !== '' && entry.id === String(channel.id);
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nameOf = (user) =>
  [user.first_name, user.last_name].filter(Boolean).join(' ') + (user.username ? ` (@${user.username})` : '');
const chatName = (chat) => String(chat.title || '') + (chat.username ? ` (@${chat.username})` : '');

const NO_RIGHTS = /not enough rights|can't be deleted|CHAT_ADMIN_REQUIRED|have no rights|need administrator|not an administrator|can't remove chat owner/i;

// Сбой сети между Render и Telegram — не отказ Telegram: «fetch failed» в логах
// 11 и 12 декабря, и два «вступил в группу» так и остались висеть. Такой вызов
// стоит повторить. Отказ по существу (нет прав, сообщение уже удалено) —
// не повторяем.
const TRANSIENT = /fetch failed|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket|network|aborted|timeout|Too Many Requests|Internal Server Error|Bad Gateway|Gateway Timeout|Service Unavailable/i;
const RETRY_DELAYS_MS = [2000, 5000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function apiCall(deps, method, payload) {
  const wait = deps.sleep || sleep;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await deps.call(method, payload);
      return true;
    } catch (err) {
      const message = String((err && err.message) || err);
      if (TRANSIENT.test(message) && attempt < RETRY_DELAYS_MS.length) {
        // «Too Many Requests: retry after 7» — ждём, сколько просит Telegram (до 30 с).
        const after = /retry after (\d+)/i.exec(message);
        await wait(after ? Math.min(Number(after[1]), 30) * 1000 : RETRY_DELAYS_MS[attempt]);
        continue;
      }
      console.error(`[модератор] ${method}:`, message);
      if (NO_RIGHTS.test(message) && !rightsWarned) {
        rightsWarned = true;
        await deps
          .report(
            [
              '🛡 Не могу убирать мусор в группе: у бота нет прав.',
              'Сделайте бота администратором группы и включите «Удаление сообщений» и «Блокировка пользователей» — она нужна, чтобы запрещать писать.',
            ].join('\n')
          )
          .catch(() => {});
      }
      return false;
    }
  }
}

// Сообщение в группе (или его правка). true — сообщение убрано, дальше его не
// разбирать: отвечать спамеру свежими заказами незачем.
// deps: groupId, allowUsernames, isAdmin(id), call(method, payload), report(text, extra), enabled,
// admins(chatId) — список админов группы от Telegram (getChatAdministrators).
async function onMessage(message, deps, now = Date.now(), { edited = false } = {}) {
  if (deps.enabled === false) return false;
  if (!message || !message.chat || !['group', 'supergroup'].includes(message.chat.type)) return false;
  if (!ours(message.chat, deps.groupId)) return false;
  // Пост привязанного канала, который Telegram сам переслал в группу, — свой.
  if (message.is_automatic_forward) return false;
  // Анонимный админ пишет от имени самой группы — тоже свой.
  const channel = message.sender_chat;
  if (channel && String(channel.id) === String(message.chat.id)) return false;
  // От имени чужого канала пишут и спамеры: в from тогда служебный бот
  // Telegram (Channel_Bot), а автор — канал. До 11.12.2026 модератор таких
  // пропускал целиком, и реклама наркотиков от имени каналов висела в группе.
  const from = message.from;
  if (!channel && (!from || from.is_bot || deps.isAdmin(from.id))) return false;
  const author = channel ? { id: channel.id, name: chatName(channel) } : { id: from.id, name: nameOf(from) };

  const chatId = message.chat.id;
  const remove = () => apiCall(deps, 'deleteMessage', { chat_id: chatId, message_id: message.message_id });

  if (message.new_chat_members || message.left_chat_member) {
    await remove();
    await feedStats.bump('guard.service').catch(() => {});
    return true;
  }

  const text = message.text || message.caption || '';
  let verdict = judge(text);
  // Имя тоже реклама: «ЗАКЛАДКИ БИШКЕК 24/7» пишет «всем привет».
  if (!verdict) {
    const byName = judge(author.name);
    if (byName && byName.mute) verdict = byName;
  }
  const contacts = contactsOf(message, deps.allowUsernames);
  // Зовёт к контакту запрещённого спамера — тот же спамер с нового аккаунта.
  if (!verdict) verdict = badContact(contacts, text, now);
  let earlier = [];
  if (!edited) {
    earlier = copiesOf(author.id, text, contacts, message.message_id, now);
    if (!verdict && earlier.length) verdict = { kind: 'copies', mute: false };
  }
  if (!verdict && foreignLink(message, deps.allowUsernames)) verdict = { kind: 'link', mute: false };
  if (!verdict && fromForeignChannel(message, deps.allowUsernames)) verdict = { kind: 'forward', mute: false };
  if (!verdict && !edited && flood(author.id, text, now)) verdict = { kind: 'flood', mute: false };
  if (!verdict) return false;
  if (channel ? await isOwnChannel(chatId, channel, deps, now) : await isChatAdmin(chatId, from.id, deps, now)) return false;

  // Строка в логах Render — видно, что модератор работает, без сводки.
  console.log(`[модератор] ${LABELS[verdict.kind]}${channel ? ' (от имени канала)' : ''}: убираю сообщение ${message.message_id}`);
  await remove();
  gone.add(message.message_id);
  await feedStats.bump(`guard.${verdict.kind}`).catch(() => {});
  // Та же рассылка раньше с других аккаунтов — убрать и её (кроме админов).
  for (const e of earlier) {
    if (await isChatAdmin(chatId, e.authorId, deps, now)) continue;
    if (deps.isAdmin(e.authorId)) continue;
    gone.add(e.messageId);
    if (await apiCall(deps, 'deleteMessage', { chat_id: chatId, message_id: e.messageId })) {
      await feedStats.bump(`guard.${verdict.kind}`).catch(() => {});
    }
  }
  if (verdict.mute) {
    rememberBad(contacts, verdict.kind, text, now);
    // Человеку — запрет писать (restrict). Каналу запретить писать можно только
    // так: banChatSenderChat — от имени этого канала в группу больше не пишут,
    // а сам человек остаётся участником.
    const muted = channel
      ? await apiCall(deps, 'banChatSenderChat', { chat_id: chatId, sender_chat_id: channel.id })
      : await apiCall(deps, 'restrictChatMember', {
          chat_id: chatId,
          user_id: from.id,
          permissions: MUTED,
          use_independent_chat_permissions: true,
        });
    if (muted) {
      await feedStats.bump('guard.mute').catch(() => {});
      const clip = text.length > 300 ? `${text.slice(0, 300)}…` : text;
      const who = esc(author.name) || author.id;
      await deps
        .report(
          [
            channel
              ? `🛡 Запретил писать в группе от имени канала: ${who} — ${LABELS[verdict.kind]}. Сообщение удалил.`
              : `🛡 Запретил писать в группе: ${who} — ${LABELS[verdict.kind]}. Сообщение удалил.`,
            ...(clip ? [`Текст: «${esc(clip)}»`] : []),
            'Ошибка — нажмите кнопку, и он снова сможет писать.',
          ].join('\n'),
          {
            reply_markup: {
              inline_keyboard: [[{ text: '↩️ Разрешить писать', callback_data: `${channel ? 'gc' : 'gr'}:${author.id}` }]],
            },
          }
        )
        .catch(() => {});
    }
  }
  return true;
}

// Кнопка «↩️ Разрешить писать» под отчётом о запрете (gr: человеку, gc:
// каналу) и старая
// «↩️ Разблокировать» (gu:) под отчётами до 11.12.2026, когда модератор ещё
// банил. Только для админов — это проверяет bot.js до вызова.
async function onCallback(query, deps) {
  const m = /^(gr|gu|gc):(-?\d+)$/.exec(String(query.data || ''));
  if (!m) return false;
  const id = Number(m[2]);
  let ok;
  if (m[1] === 'gr') ok = await apiCall(deps, 'restrictChatMember', { chat_id: deps.groupId, user_id: id, permissions: UNMUTED });
  else if (m[1] === 'gc') ok = await apiCall(deps, 'unbanChatSenderChat', { chat_id: deps.groupId, sender_chat_id: id });
  else ok = await apiCall(deps, 'unbanChatMember', { chat_id: deps.groupId, user_id: id, only_if_banned: true });
  const done = m[1] === 'gu' ? 'Разблокировал — он снова может писать в группу' : 'Разрешил — он снова может писать в группу';
  await deps.answer(query.id, ok ? done : 'Не вышло — проверьте права бота в группе');
  if (ok && query.message) {
    await deps
      .edit(query.message.chat.id, query.message.message_id, { reply_markup: { inline_keyboard: [] } })
      .catch(() => {});
  }
  return true;
}

// Строка сводки: что убрал за день. n(key) — счётчик дня.
function summaryLines(n) {
  const kinds = Object.keys(LABELS).filter((kind) => n(`guard.${kind}`));
  const deleted = kinds.reduce((sum, kind) => sum + n(`guard.${kind}`), 0);
  const parts = [];
  if (deleted) parts.push(`удалил ${deleted} (${kinds.map((kind) => `${LABELS[kind]} ${n(`guard.${kind}`)}`).join(' · ')})`);
  if (n('guard.mute')) parts.push(`запретил писать ${n('guard.mute')}`);
  // Счётчик дней, когда модератор ещё банил (до 11.12.2026).
  if (n('guard.ban')) parts.push(`заблокировал ${n('guard.ban')}`);
  if (n('guard.service')) parts.push(`служебных ${n('guard.service')}`);
  return parts.length ? [`🛡 Группа: ${parts.join(' · ')}`] : [];
}

module.exports = { onMessage, onCallback, summaryLines, judge, foreignLink, flood, reset, LABELS };
