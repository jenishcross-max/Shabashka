// Кыргызские номера в тексте объявления (в рекламе — ещё и +7, см.
// normalizePhone). Пишут их как придётся: «0700 123 456», «996700123456»,
// «+996 (700) 12-34-56» — поэтому один мягкий шаблон на всё и одно приведение
// к +996XXXXXXXXX. Живёт отдельно, потому что нужен и разбору
// (extract.js), и чёрному списку номеров (telegram/blocklist.js): две копии
// разошлись бы на первой же правке.

// Девять цифр подряд с любыми разделителями внутри — это уже либо номер, либо
// то, что модель разберёт в номер.
const CHUNK = /\d[\d\s()+\-.]{6,}\d/g;

// Коды, которые в Кыргызстане бывают: 2xx, 3xx (городские), 5xx, 6xx, 7xx, 88x и 99x. Остальных
// нет, и такой номер — чья-то опечатка или склеенные чужие цифры: 21 декабря 2026 на сайте нашлись
// +996 055… и +996 099… .
const NATIONAL = /^(?:[23567]\d|88|99)\d{7}$/;

// Модель просят привести номер к +996XXXXXXXXX, но иногда она переписывает его
// как есть, а кнопка WhatsApp на сайте с таким номером не откроется — поэтому
// приводим сами. Код страны вместе с нулём («+996 0700…») — обычная запись.
//
// foreign — ещё и +7, Казахстан и Россия: 7 и десять цифр, дома пишут через 8.
// Только для рекламы: её присылает админ, и номер кофейни с казахстанской
// симкой там свой. В объявлениях из чужих чатов чужой номер — примета вербовки
// на выезд, и такие без кыргызского номера по-прежнему не выходят.
function normalizePhone(value, { foreign = false } = {}) {
  const digits = String(value ?? '').replace(/\D/g, '');
  const local = digits.match(/^(?:0{0,2}996)?0?(\d{9})$/);
  if (local && NATIONAL.test(local[1])) return `+996${local[1]}`;
  if (foreign && /^[78][3-9]\d{9}$/.test(digits)) return `+7${digits.slice(1)}`;
  return null;
}

// Номер, набранный руками в форме сайта. '' — поле пустое, null — не номер.
// Форма — живой человек, поэтому чужая страна годится: «+90…», «8 705…».
function formPhone(value) {
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  const phone = normalizePhone(raw, { foreign: true });
  if (phone) return phone;
  return /^\+(?!996)/.test(raw) && /^\d{10,15}$/.test(digits) ? `+${digits}` : null;
}

const chunks = (text) => String(text ?? '').match(CHUNK) || [];

// Есть ли в тексте что-то похожее на телефон. Нужна не для разбора, а для
// отсева до него: объявление без номера бот всё равно не публикует. Порог
// мягкий: цена ошибки несимметрична — лишний разбор стоит минуты очереди,
// пропущенное объявление — самого объявления.
function hasPhone(text) {
  return chunks(text).some((chunk) => chunk.replace(/\D/g, '').length >= 9);
}

// Чем делят цифры внутри одного номера. Плюса тут нет: он начинает следующий.
const INSIDE = /^[\s().,/_\-–—]{1,4}$/;
// Номер без нуля и без кода страны («700 123 456») от суммы отличают только вид и соседи, поэтому
// к нему строже: делят его пробел, точка или дефис.
const BARE_INSIDE = /^[ ().\-]{1,3}$/;
const MONEY = /^\s*(?:сом|с\b|с[\\/]|руб|тыс|\$)/i;

// Номера в тексте с их местом. Текст режем на группы цифр и собираем из соседних номер нужной
// длины — с начала группы и до её конца. Раньше брали весь кусок из цифр и пробелов целиком: два
// номера подряд не находились вовсе, а «до 21:00 +99655501» склеивалось в «номер».
function scan(text, { foreign = false } = {}) {
  const src = String(text ?? '');
  const groups = [...src.matchAll(/\d+/g)].map((m) => ({ digits: m[0], start: m.index, end: m.index + m[0].length }));
  const gap = (i) => src.slice(groups[i - 1].end, groups[i].start);
  const found = [];
  for (let i = 0; i < groups.length; i++) {
    const last = numberFrom(i);
    if (last === null) continue;
    found.push(last.hit);
    i = last.to;
  }
  return found;

  function numberFrom(i) {
    const plus = src[groups[i].start - 1] === '+';
    let digits = '';
    for (let j = i; j < groups.length && digits.length < 14; j++) {
      if (j > i && !INSIDE.test(gap(j))) break;
      digits += groups[j].digits;
      const phone = complete(digits, { i, j, plus });
      if (phone && j > i && extraDigit(j + 1)) return null;
      if (phone) return { to: j, hit: { phone, start: groups[i].start - (plus ? 1 : 0), end: groups[j].end } };
    }
    return null;
  }

  // «+996 500 12 34 56 0» — автор набрал лишнюю цифру, и какая лишняя, не узнать. «0700 123 456 2
  // балдар» и «… 24/7» — уже про другое.
  function extraDigit(i) {
    if (i >= groups.length || groups[i].digits.length > 2 || !/^[ .\-]$/.test(gap(i))) return false;
    return !/^ *[\p{L}/:]/u.test(src.slice(groups[i].end));
  }

  function complete(digits, { i, j, plus }) {
    // С кодом страны — 996 и девять цифр, а девять вместе с «996» — ещё не номер: за ними может
    // идти остаток («996 700 123 456»).
    if (/^(?:00)?996\d{9,10}$/.test(digits)) return normalizePhone(digits);
    if (/^0\d{9}$/.test(digits)) return normalizePhone(digits);
    if (foreign && /^[78]\d{10}$/.test(digits)) return normalizePhone(digits, { foreign: true });
    if (plus || digits.length !== 9) return null;
    const whole = groups[i].digits.length === 9;
    if (!whole && groups[i].digits.length !== 3) return null;
    if (!whole && i > 0 && (BARE_INSIDE.test(gap(i)) || src[groups[i].start - 1] === '+')) return null;
    if (j + 1 < groups.length && BARE_INSIDE.test(gap(j + 1)) && !whole) return null;
    if (MONEY.test(src.slice(groups[j].end))) return null;
    return normalizePhone(digits);
  }
}

// Первый номер из текста — в том виде, в каком его ждёт сайт.
const phoneFrom = (text, opts) => (scan(text, opts)[0] || { phone: null }).phone;

// Все номера из текста, без повторов.
const phonesIn = (text, opts) => [...new Set(scan(text, opts).map((hit) => hit.phone))];

// Как в объявлениях пишут «WhatsApp»: ватсап, вотсап, воцап, вацап, ватцап, ватс ап, WA, W/a.
const WHATSAPP = /в[ао]т?[\s-]?[сцт]{1,2}[\s-]?ап?[пб]|what?s?\s?app?|wats\s?app?|wh?ats?ap|(?<![a-z])w\/?a(?![a-z])/i;
const AD_CONTACT = /реклам|админ/i;
const LANDLINE = /^\+9963/;

// На какой номер отвечать, когда их в объявлении несколько. Карточка на сайте одна, и кнопка в ней —
// WhatsApp: номер, подписанный «звонить», в WhatsApp часто не открывается, и люди пишут, что он
// неправильный. Поэтому сначала тот, что подписан WhatsApp, потом prefer (выбор модели), потом первый
// мобильный. Телефон «по рекламе» — группы, а не работодателя.
function contactPhone(text, { foreign = false, prefer = null } = {}) {
  const src = String(text ?? '');
  const hits = scan(src, { foreign }).map((hit, i, all) => {
    const from = i ? all[i - 1].end : 0;
    const to = i + 1 < all.length ? all[i + 1].start : src.length;
    // «0990… (ватсап)» — подпись к номеру слева, а не к следующему.
    const note = (src.slice(hit.end, to).match(/^\s*\([^)]*\)/) || [''])[0];
    const before = src.slice(from, hit.start).replace(/^\s*\([^)]*\)/, '');
    const lines = before.split('\n');
    const line = lines.pop();
    const label = /\p{L}/u.test(line) || !lines.length ? line : `${lines.pop()}\n`;
    return { phone: hit.phone, label: label.slice(-60), note, after: src.slice(hit.end, to).split('\n')[0].slice(0, 40) };
  });
  const own = hits.filter((hit) => !AD_CONTACT.test(hit.label));
  const list = own.length ? own : hits;
  if (!list.length) return null;
  const pick =
    list.find((hit) => WHATSAPP.test(hit.label) || WHATSAPP.test(hit.note)) ||
    list.find((hit) => WHATSAPP.test(hit.after)) ||
    list.find((hit) => hit.phone === prefer && !LANDLINE.test(hit.phone)) ||
    list.find((hit) => !LANDLINE.test(hit.phone)) ||
    list[0];
  return pick.phone;
}

// Номер для глаз: «+996 555 123 456». Telegram сам делает такую строку
// нажимаемой — позвонить можно прямо из сообщения. Чужой формат — как есть.
function displayPhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return '';
  const kg = normalizePhone(value);
  if (kg) return `+996 ${kg.slice(4, 7)} ${kg.slice(7, 10)} ${kg.slice(10)}`;
  if (digits.length === 11 && digits.startsWith('7')) {
    return `+7 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9)}`;
  }
  return `+${digits}`;
}

// «0555 123 456» — как номер набирают дома. Короче, чем +996…: в пост Threads на 500 знаков
// влезают пять таких (см. telegram/rubrics.js). Чужой — с кодом страны.
function localPhone(value) {
  const kg = normalizePhone(value);
  return kg ? `0${kg.slice(4, 7)} ${kg.slice(7, 10)} ${kg.slice(10)}` : displayPhone(value);
}

// Текст без номеров — для Threads и Instagram (владелец, 21.12.2026). По просьбе «уберите моё
// объявление» пост с номером приходилось удалять вместе с просмотрами. Теперь номер — только на
// сайте: карточку закрыли — и он пропал, а пост остаётся.
//
// Вместе с номером уходит его подпись («Тел.:», «звоните по номеру», «WhatsApp»), а фраза, в
// которой кроме неё осталось разве что имя («Байланыш: 0555… Айнура»), — целиком.
const LABEL = `(?:[📞☎📱📲✆]\\uFE0F?|(?<!\\p{L})(?:(?:(?:на)?пиш(?:ите|и)|писать|жаз\\p{L}*)\\s+(?:в|на)\\s+(?:${WHATSAPP.source})\\p{L}*|(?:${WHATSAPP.source})\\p{L}*|(?:для\\s+)?связ[ьи]|связаться|(?:по\\s+|на\\s+)?(?:тел(?:ефон\\p{L}*)?|номер\\p{L}*|моб(?:ильный)?|сот(?:овый)?|конт(?:акт\\p{L}*)?)|(?:по)?звон(?:ите|ить|ок)|чал(?:ыңыз|ыныз|гыла|ыңыздар|ып)|байланыш\\p{L}*|tel|phone)(?!\\p{L}))`;
const GAP = '[\\s:.,;/()–—-]*';
const OR = '(?:(?:и|или|же|либо)\\s+)?';
const MARK = '\u0000';
const re = (source) => new RegExp(source, 'giu');
const LABELS = re(LABEL);
const LINK = re(`(?:https?://)?(?:wa\\.me/|api\\.whatsapp\\.com/send/?\\?phone=)\\+?${MARK}\\S*`);
const IN_BRACKETS = re(`\\(\\s*(?:${LABEL}${GAP})*${MARK}[^()]*\\)`);
const SEVERAL = re(`${MARK}(?:[\\s,;/–—-]*${OR}${MARK})+`);
const LABELLED = re(`(?:${LABEL}${GAP}${OR})*${MARK}(?:[\\s,(–—-]*(?:только\\s+)?${LABEL}(?:\\s+только)?\\)?)?`);
const FILLERS = re('(?<!\\p{L})(?:обращаться|обращайтесь|подробн\\p{L}*|только|(?:на)?пиш(?:ите|и)|писать|или|и|в|на|по|не|сюда)(?!\\p{L})');
const wordsOf = (text) => text.replace(LABELS, ' ').replace(FILLERS, ' ').match(/[\p{L}\p{N}]+/gu) || [];

function withoutPhones(text) {
  let src = String(text ?? '');
  const hits = scan(src, { foreign: true });
  if (!hits.length) return src;
  for (const { start, end } of hits.reverse()) {
    // «(0771) 888-539» — скобка открылась до номера, а закрылась внутри него.
    const from = src[start - 1] === '(' && /^[^(]*\)/.test(src.slice(start, end)) ? start - 1 : start;
    src = src.slice(0, from) + MARK + src.slice(end);
  }
  const strip = (part) =>
    part
      .replace(IN_BRACKETS, MARK)
      .replace(SEVERAL, MARK)
      .replace(LABELLED, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ +([.,;:!?)])/g, '$1')
      .replace(/^[\s:.,;–—-]+|[\s:,;–—-]+$/g, '');

  const lines = [];
  for (const line of src.replace(LINK, MARK).split('\n')) {
    if (!line.includes(MARK)) {
      lines.push(line);
      continue;
    }
    const parts = [];
    for (const part of line.split(/(?<=[.!?…])\s+/)) {
      const rest = part.includes(MARK) ? strip(part) : part;
      if (rest === part || wordsOf(rest).length > 1) parts.push(rest);
      // «Тел. 0555…» — подпись осталась в соседней фразе.
      else if (parts.length && !wordsOf(parts.at(-1)).length) parts.pop();
    }
    if (parts.length) lines.push(parts.join(' '));
    // «Телефон:» строкой выше — подпись к этому номеру.
    else if (lines.length && lines.at(-1).trim() && !wordsOf(lines.at(-1)).length) lines.pop();
  }
  const clean = lines.join('\n').trim();
  // Название из одного слова и номера («Повар 0555…») — слово оставляем.
  return clean || strip(src.replace(LINK, MARK)).trim();
}

// Объявление таким, каким оно идёт в посты: без номера ни в поле, ни в тексте. hasPhone — чтобы
// пост сказал, где номер взять.
const forPost = (parsed) => ({
  ...parsed,
  title: withoutPhones(parsed.title),
  description: withoutPhones(parsed.description),
  phone: null,
  hasPhone: Boolean(parsed.phone || parsed.hasPhone),
});

module.exports = { normalizePhone, formPhone, hasPhone, phoneFrom, phonesIn, contactPhone, displayPhone, localPhone, withoutPhones, forPost };
