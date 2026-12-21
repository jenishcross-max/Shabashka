// «Вакансии дня» — /day (см. src/day.js). На неё ведут посты в Threads и Instagram: номера в них
// нет, и человек должен быстро найти объявление, которое видел (владелец, 21 декабря 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { DAY_META, allPosts, digestTitle, findPosts, groupByDay } from '../src/day.js';
import { landingHtml } from '../netlify/lib/landingHtml.js';

const post = (type, title, at, extra = {}) => ({
  type,
  at,
  item: { id: 1, title, category: 'Общепит', city: 'Бишкек', status: 'open', ...extra },
});
const titles = (posts) => posts.map((p) => p.item.title);

const POSTS = [
  post('order', 'Разгрузить фуру', '2026-12-21T08:00:00Z', { category: 'Грузчики' }),
  post('vacancy', 'Повара на мангал', '2026-12-21T03:00:00Z'),
  post('vacancy', 'Официант', '2026-12-20T19:00:00Z', { status: 'closed' }),
  post('vacancy', 'Швея-надомница', '2026-12-20T10:00:00Z', { category: 'Швейный цех', city: 'Ош' }),
];

test('без запроса закрытые не мешают, по запросу — видно, что закрыта', () => {
  assert.deepEqual(titles(findPosts(POSTS, '')), ['Разгрузить фуру', 'Повара на мангал', 'Швея-надомница']);
  assert.deepEqual(titles(findPosts(POSTS, 'официант')), ['Официант']);
});

test('слова из поста — в любой форме, по названию, рубрике и городу', () => {
  assert.deepEqual(titles(findPosts(POSTS, 'Повар')), ['Повара на мангал']);
  assert.deepEqual(titles(findPosts(POSTS, 'повару  мангале')), ['Повара на мангал']);
  assert.deepEqual(titles(findPosts(POSTS, 'грузчик')), ['Разгрузить фуру']);
  assert.deepEqual(titles(findPosts(POSTS, 'швея ош')), ['Швея-надомница']);
  assert.deepEqual(titles(findPosts(POSTS, 'сантехник')), []);
});

test('объявление, которое было только в выпуске, тоже находится — и один раз', () => {
  const [loader, cook] = POSTS;
  const seller = { type: 'vacancy', id: 7, item: { id: 7, title: 'Продавец', category: 'Продажи', city: 'Бишкек', status: 'open' } };
  const digest = {
    title: 'Утро',
    at: '2026-12-21T05:00:00Z',
    rows: [{ type: 'vacancy', id: 1, item: cook.item }, seller, { type: 'vacancy', id: 8, item: null }],
  };
  const all = allPosts({ digests: [digest, digest], posts: [loader, cook] });
  assert.deepEqual(titles(all), ['Разгрузить фуру', 'Продавец', 'Повара на мангал'], 'сначала новые');
});

test('по дням — по Бишкеку, а не по часам сервера', () => {
  const now = Date.parse('2026-12-21T09:00:00Z');
  // 19:00 UTC двадцатого — это уже час ночи двадцать первого.
  assert.deepEqual(
    groupByDay(POSTS, now).map(({ label, posts }) => [label, posts.length]),
    [['Сегодня', 3], ['Вчера', 1]]
  );
});

test('заголовок выпуска — как в посте, но без эмодзи', () => {
  assert.equal(digestTitle('☕ Утро на Шабашке · 21 декабря'), 'Утро на Шабашке · 21 декабря');
  assert.equal(digestTitle('5 вакансий с оплатой за смену'), '5 вакансий с оплатой за смену');
});

test('карточка ссылки в Threads и WhatsApp — со своим заголовком', () => {
  const html = landingHtml(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), {
    landing: DAY_META,
    url: 'https://xn--80aaac0cyed.com/day',
    noindex: true,
  });
  assert.match(html, /<title>Вакансии дня[^<]*— Шабашка<\/title>/);
  assert.match(html, /<h1>Вакансии дня<\/h1>/);
  const edge = readFileSync(new URL('../netlify/edge-functions/podborka-meta.js', import.meta.url), 'utf8');
  assert.match(edge, /path: \['\/podborka', '\/day'\]/);
});
