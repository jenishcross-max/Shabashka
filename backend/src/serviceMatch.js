// Подбор мастера по словам заказчика (findMaster.js). Без модели: услуг десятки, а работу узнаём по словам
// (serviceWorks.js): «шпатлёвка» и «шпаклевать» — одно и то же. Чего в списке работ нет, сходится по началу слова.
const { worksOf, groupOf } = require('./serviceWorks');
const CITIES = require('./cities');

// «в Оше», «Бишкекте», «Ошто» — город; «ошол» (по-кыргызски «тот») — нет.
const CITY_RE = CITIES.map((city) => [city, new RegExp(`(?<!\\p{L})${city}(?:е|а|у|ом|те|та|то|до|дан|тен)?(?!\\p{L})`, 'iu')]);

function read(text) {
  const category = groupOf(text);
  return {
    category: category === 'other' ? null : category,
    city: CITY_RE.find(([, re]) => re.test(text))?.[0] || null,
  };
}

// Слова, которые есть почти в каждой просьбе и о работе ничего не говорят.
const COMMON = /^(?:нуж|над[оа]$|ищ|хоч|хот|мастер|сдела|срочн|недорог|дешев|кто$|може|помо|человек|люд|кварт|комнат|дома?$|доме$|метр|сом|цен|работ|услуг|завтра|сегодня|пожалуйста|здравствуй|керек|жумуш|уста|все|для$|под$|это|мне$|наш|есть$)/;
const plain = (text) => String(text || '').toLowerCase().replace(/ё/g, 'е');
// Начало слова вместо падежей: «обои» и «обоев», «плитку» и «плитка», «поклеить» и «поклейка».
const stemOf = (word) => word.slice(0, word.length <= 4 ? 3 : word.length <= 6 ? 4 : 5);

function stems(text) {
  const cities = CITIES.map(plain);
  const words = plain(text).match(/\p{L}{3,}/gu) || [];
  return [...new Set(words.filter((w) => !COMMON.test(w) && !cities.some((city) => city.length > 3 && w.startsWith(city))).map(stemOf))];
}
const hits = (text, list) => {
  const words = plain(text).match(/\p{L}+/gu) || [];
  return list.filter((stem) => words.some((word) => word.startsWith(stem))).length;
};

// Кого показать и в каком порядке. fits — эта работа у мастера названа, work — строка прайса о ней: её цену и
// показываем; rows — все такие строки. Не fits — просто мастер той же рубрики.
function rank(ads, { text = '', category = null, city = null }) {
  const wanted = stems(text);
  const works = worksOf(text).map(({ code }) => code);
  const common = (words) => worksOf(words).filter(({ code }) => works.includes(code)).length;
  const rated = ads
    .filter((ad) => !city || plain(ad.city).includes(plain(city)))
    .map((ad) => {
      const names = [ad.title, ...(ad.prices || []).map((row) => row.name)].join('\n');
      // Объявление из чата без прайса — что делает человек, сказано в тексте.
      const said = ad.prices?.length ? names : `${names}\n${ad.description || ''}`;
      const known = common(said);
      // Работу в просьбе узнали — подходит тот, у кого она есть, а не тот, у кого совпало слово «стена».
      const words = works.length ? known : hits(names, wanted);
      const rows = (ad.prices || []).map((row) => ({ row, n: common(row.name) * 10 + (works.length && !common(row.name) ? 0 : hits(row.name, wanted)) }));
      const best = rows.reduce((top, one) => (one.n > (top?.n || 0) ? one : top), null);
      const extra = (ad.is_imported ? 0 : 4) + (ad.master?.reviews ? ad.master.rating / 2 : 0);
      const fits = !wanted.length || words > 0;
      const score = words * 10 + (works.length ? hits(names, wanted) : 0) + hits(ad.description, wanted) * 3 + extra;
      const work = best?.row || (fits && !works.length && ad.prices?.[0]) || null;
      // Просили и шпаклёвку, и обои — цены нужны обе.
      const named = rows.filter(({ row }) => common(row.name)).map(({ row }) => row).slice(0, 4);
      return { ad: { ...ad, fits, work, rows: named.length ? named : [work].filter(Boolean) }, words, mine: ad.category === category || worksOf(said).some(({ group }) => group === category), score };
    });
  const same = category ? rated.filter(({ mine, words }) => mine || (works.length && words)) : [];
  const found = (same.length ? same : rated.filter(({ words }) => words)).sort((a, b) => b.score - a.score);
  return { ads: found.map(({ ad }) => ad) };
}

module.exports = { read, rank, stems };
