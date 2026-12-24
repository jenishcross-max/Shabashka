// Услуги из чатов: за что цена и какая рубрика. По словам, а не моделью: лишнее поле в разборе — это
// лишние слова в каждом запросе к Groq, а «за м2» и «сантехник» видно и так.
// Здесь же — услуга, которую мастер пишет боту одним сообщением (parseWorks, telegram/serviceForm.js).
const { withoutPhones } = require('./phone');
const { NAME_MAX, UNIT_LABELS } = require('./serviceRules');
const { groupOf } = require('./serviceWorks');

// Порядок важен: «кв метр» — не «метр». \b с кириллицей не работает, поэтому после слова — не буква.
const END = '(?![а-яёөүңa-z0-9])';
const UNITS = [
  ['m2', `(?:кв\\.?\\s*м(?:етр[а-я]*)?|квадрат[а-я]*|м2|м²|m2)${END}`],
  ['meter', `(?:пог[а-я]*\\.?\\s*м(?:етр[а-я]*)?|метр[а-я]*|м)${END}`],
  ['piece', `(?:штук[а-я]*|шт\\.?|единиц[а-я]*)${END}`],
  ['point', `точк[а-я]*${END}`],
  ['trip', `рейс[а-я]*${END}`],
  ['hour', `(?:час(?:а|ов|ы)?|саат[а-яүө]*)${END}`],
  ['day', `(?:день|сутки|смен[а-я]*|күн[а-яүө]*|кун(?:у|уно|го|дук)?)${END}`],
  ['month', `(?:месяц[а-я]*|ай(?:ы|ына|лык[а-я]*)?)${END}`],
];
// «370 сом кв метр», «100 сом за м2», «1 200 сом/м²», «400 сом в час», «1200с квадрат».
const LINK = '\\s*(?:сом[а-я]*|c|с|kgs)?\\.?\\s*(?:за|в|/|-|—)?\\s*(?:1|один|одну)?\\s*';

// null — цены нет; 'total' — не сказано, за что.
function unitOf(text, price) {
  if (!price) return null;
  const body = String(text || '');
  const digits = String(price).replace(/\B(?=(\d{3})+$)/g, '\\s?');
  const has = (re) => new RegExp(re, 'iu').test(body);
  const found = UNITS.find(([, word]) => has(`(?<!\\d)${digits}${LINK}${word}`));
  if (found) return found[0];
  // По-кыргызски — наоборот: «саатына 400 сом».
  const before = UNITS.find(([, word]) => has(`(?<![а-яёөүң0-9])${word}\\s*[-—:]?\\s*${digits}(?!\\d)`));
  return before ? before[0] : 'total';
}

// ---------- Услуга одним сообщением ----------

const NUM = '(\\d{1,3}(?:[ \\u00a0]\\d{3})+|\\d+)';
const SOM = '\\s*(?:сом\\p{L}*|kgs|[сc](?!\\p{L}))';
const UNIT = `(?:${UNITS.map(([, word]) => word).join('|')})`;
const re = (source) => new RegExp(source, 'iu');

const WITH_SOM = re(NUM + SOM);
// Без слова «сом» число — цена, только если стоит в конце после тире («Смеситель - 800») или перед «за…»
// («250 за точку»): «кузов 3 метра» и «работаю 10 лет» — не цены.
const BARE = [re(`(?<=[-–—:=]\\s*)${NUM}(?=\\s*(?:(?:за|в|/)?\\s*${UNIT})?\\s*[.,]?$)`), re(`${NUM}(?=\\s*(?:за|/)\\s*${UNIT})`)];
const BARE_MIN = 10;
const RANGE = re(`\\d\\s*(?:[-–—]|до)\\s*${NUM}(?:${SOM}|\\s*(?:за|/)\\s*${UNIT}|\\s*$)`);
const UNIT_AT_END = re(`(?:\\s|^)(?:за\\s+)?${UNIT}\\s*[-–—:]?\\s*$`);
const UNIT_AT_START = re(`^\\s*(?:за|в|/|-)?\\s*(?:${UNIT})?`);

const upper = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const tidy = (text) =>
  text
    .replace(/^\s*\d+[.)]\s+/, '')
    .replace(/^[^\p{L}\d«"]+/u, '')
    .replace(UNIT_AT_END, '')
    .replace(/[\s\-–—:=,.(/]+$/u, '')
    .replace(/(?:^|[\s\-–—:,]+)(?:от|цена|стоимость|баасы)$/iu, '');

function priceIn(line) {
  const amount = (hit) => Number(hit[1].replace(/\D/g, ''));
  const hit = line.match(WITH_SOM) || BARE.map((one) => line.match(one)).find((m) => m && amount(m) >= BARE_MIN);
  if (!hit) return null;
  const price = amount(hit);
  const after = line.slice(hit.index + hit[0].length).replace(UNIT_AT_START, '');
  const name = [line.slice(0, hit.index), after].map(tidy).find((part) => /\p{L}{2}/u.test(part));
  return price && name ? { name: upper(name).slice(0, NAME_MAX), price, unit: unitOf(line, price) } : null;
}

// «Шпаклёвка — 100 сом за м²» — строка прайса, остальное — рассказ о себе. ranges — строки «от и до»:
// цена должна быть одна, а разные случаи пишут разными строками. Номер из текста убираем: он на кнопке.
// Готовый список работ, который бот присылает мастеру (templateOf): цену вписывают вместо «?», а строки, где её
// не вписали, ничего не значат.
const EMPTY = /[-–—:]\s*\?*\s*сом(?!\p{L})/iu;
const templateOf = (works) => works.map(({ label, unit }) => `${label} — ? сом ${UNIT_LABELS[unit]}`).join('\n');

function parseWorks(text) {
  const found = { prices: [], about: '', ranges: [] };
  const about = [];
  for (const raw of withoutPhones(text).split(/\n|;/).map((part) => part.trim()).filter(Boolean)) {
    if (EMPTY.test(raw)) continue;
    const line = raw.replace(/(?<=\d)\s*\?+(?=\s*сом)/iu, '');
    const row = priceIn(line);
    if (row && RANGE.test(line)) found.ranges.push(line);
    else if (row) found.prices.push(row);
    else about.push(line);
  }
  found.about = about.join('\n');
  return found;
}

// Заголовок услуги — первые работы: «Шпаклёвка стен, покраска».
const TITLE_WORKS = 3;
const TITLE_MAX = 100;
function titleOf(prices) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const names = prices.map((row) => row.name).filter((name, i, all) => all.findIndex((other) => same(other, name)) === i);
  // «SMM» и «ОРТ» маленькими буквами не пишут.
  const lower = (name) => (/^\p{Lu}{2}/u.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));
  let title = names[0].slice(0, TITLE_MAX);
  for (const name of names.slice(1, TITLE_WORKS)) {
    if (title.length + name.length + 2 > TITLE_MAX) break;
    title += `, ${lower(name)}`;
  }
  return title;
}

module.exports = { unitOf, categoryOf: groupOf, parseWorks, templateOf, titleOf };
