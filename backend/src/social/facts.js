// Из описания объявления — две-три короткие строки для кадра ролика (см. poster.js).
//
// До 24 декабря 2026 описание стояло на кадре абзацем мелким кеглем и обрывалось многоточием:
// в ленте его не читали. Теперь берём то, что решает: адрес, время, оплату, жильё, возраст.
const { withoutPhones } = require('../phone');

const LONGEST = 84;

// Шрифта с эмодзи на Render нет — на кадре вышел бы пустой квадрат.
const plain = (text) =>
  String(text || '')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200d\ufe0f]/gu, ' ')
    .replace(/[^\S\n]+/g, ' ')
    .trim();

const GREETING =
  /(^|[.!\n]\s*)(?:ас+ал[а-яё]*(?:\s+[а-яё]*ейкум)?|салам[а-яё]*(?:\s+[а-яё]*ейкум)?|здравствуйте|добр(?:ый|ое|ого)\s+[а-я]+|всем привет|привет)(?![а-яё])[,!.\s]*/giu;

// Конец предложения — точка с большой буквы или цифры после неё. «ул. Раззакова» — не конец.
const SENTENCE = /(?<=[.!?…])(?<!(?:^|[\s:,(])(?:ул|пр|просп|мкр|мкрн|пер|г|р|д|кв|тел|с|ст|им|т|руб|тыс)\.)\s+(?=[«"А-ЯЁҮӨҢA-Z\d])|[\n•;]+/giu;

const USEFUL = /\d|адрес|район|график|время|смен|оплат|зарплат|обед|питани|жиль|прожив|развоз|жатакана|тамак|айлыг|дарег|убакыт|опыт|возраст|тажрый|курак/iu;
// Связь — на сайте, на кадре она ни к чему.
const CONTACT = /what'?s?\s?app|ватсап|вотсап|телеграм|telegram|резюме|звон|пиш(?:ите|и)|писать|чалы|чалгыла|жазгыла|(?:наш|мой|по) номер|номер телефона/iu;

const same = (a, b) => a.toLowerCase().replace(/[^\p{L}\d]/gu, '') === b.toLowerCase().replace(/[^\p{L}\d]/gu, '');

// Длинную фразу рвём по запятой, а если запятая слишком рано — по слову.
function shorten(text) {
  if (text.length <= LONGEST) return text;
  const head = text.slice(0, LONGEST);
  const comma = head.lastIndexOf(',');
  const cut = comma > LONGEST * 0.5 ? comma : head.lastIndexOf(' ');
  return `${head.slice(0, cut).replace(/[\s,.:;(–-]+$/, '')}…`;
}

function facts(description, title, max) {
  const all = plain(withoutPhones(description))
    .replace(GREETING, '$1')
    .split(SENTENCE)
    .map((part) => part.trim())
    .filter((part) => part.length > 6 && !/[?:]$/.test(part) && !CONTACT.test(part) && !same(part, plain(title)))
    .map((part) => part.replace(/[.!]+$/, ''))
    .map((part) => shorten(part[0].toUpperCase() + part.slice(1)));
  return all
    .map((text, index) => ({ text, index, rank: USEFUL.test(text) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, max)
    .sort((a, b) => a.index - b.index)
    .map((fact) => fact.text);
}

module.exports = { facts, plain };
