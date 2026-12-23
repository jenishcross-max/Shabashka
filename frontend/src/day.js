// «Вакансии дня» — /day: выпуски строка в строку и всё, что вчера и сегодня ушло в Threads и
// Instagram (backend/src/dayFeed.js). Номеров в постах нет, туда зовём отсюда: человек видел пост и
// должен найти то самое объявление (владелец, 21 декабря 2026).
//
// Модуль без зависимостей: его читают и страница, и edge-функция Netlify, и тесты.
export const DAY_META = {
  kind: 'vacancies',
  title: 'Вакансии дня: номера и условия',
  h1: 'Вакансии дня',
  description: 'Вакансии и подработка из наших постов в Threads и Instagram: номера и условия. Без регистрации.',
  intro: 'Всё, что вчера и сегодня вышло в Threads и Instagram. Нажмите на карточку — там номер и условия.',
};

const BISHKEK_MS = 6 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const dayOf = (at) => Math.floor((new Date(at).getTime() + BISHKEK_MS) / DAY_MS);

const words = (text) =>
  String(text)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[^\p{L}\d]+/u)
    .filter(Boolean);
// «повару» и «повара» — одно слово: у длинных хвост в две буквы не сравниваем.
const stem = (word) => (word.length > 4 ? word.slice(0, Math.max(4, word.length - 2)) : word);

// Посты и строки выпусков одним списком: в выпуск попадает и то, что отдельным постом не выходило.
export function allPosts({ digests, posts }) {
  const seen = new Set(posts.map(({ type, item }) => `${type}:${item.id}`));
  const extra = [];
  for (const { at, rows } of digests) {
    for (const { type, id, item } of rows) {
      if (!item || seen.has(`${type}:${id}`)) continue;
      seen.add(`${type}:${id}`);
      extra.push({ type, at, item });
    }
  }
  return [...posts, ...extra].sort((a, b) => new Date(b.at) - new Date(a.at));
}

// Без запроса — только открытые. С запросом — и закрытые: человек ищет своё объявление, и «уже
// закрыта» для него ответ, а «ничего не нашли» — нет.
export function findPosts(posts, query) {
  const stems = words(query).map(stem);
  if (!stems.length) return posts.filter(({ item }) => item.status === 'open');
  return posts.filter(({ item }) => {
    const hay = words([item.title, item.category, item.city].join(' '));
    return stems.every((part) => hay.some((word) => word.startsWith(part)));
  });
}

// [{ label: 'Сегодня', posts }, { label: 'Вчера', posts }] — порядок постов не меняем.
export function groupByDay(posts, now = Date.now()) {
  const today = dayOf(now);
  return [
    { label: 'Сегодня', posts: posts.filter((post) => dayOf(post.at) >= today) },
    { label: 'Вчера', posts: posts.filter((post) => dayOf(post.at) < today) },
  ].filter((group) => group.posts.length);
}

// «☕ Утро на Шабашке · 21 декабря» — на сайте без эмодзи: на разных телефонах они разные.
export const digestTitle = (title) => String(title).replace(/^[^\p{L}\d]+/u, '');

// Выпуски кнопками: «Вечер», «Склад», «Подработка», «Утро». Человек пришёл с поста «☕ Утро на Шабашке»
// и ищет глазами это слово (владелец, 23 декабря 2026). Слово одно: четыре кнопки — в ширину телефона.
// «Вчера» — только у второго такого же выпуска; когда вышел открытый, сказано под кнопками.
export function digestTabs(digests = [], now = Date.now()) {
  const seen = new Set();
  return digests.map(({ title, at, rows }) => {
    const [name] = digestTitle(title).split(/ [·—] /);
    const short = name.replace(/ на Шабашке$/, '').replace(/^Свежая п/, 'П').replace(/^Работа для студентов/, 'Студентам').replace(/,.*/, '');
    const repeated = seen.has(short);
    seen.add(short);
    const today = dayOf(at) >= dayOf(now);
    const local = new Date(new Date(at).getTime() + BISHKEK_MS);
    return {
      key: `${at}:${name}`,
      name,
      label: repeated ? `${short} вчера` : short,
      when: `${today ? 'сегодня' : 'вчера'} в ${local.getUTCHours()}:${String(local.getUTCMinutes()).padStart(2, '0')}`,
      rows,
    };
  });
}
