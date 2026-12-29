// Сайт на Cloudflare Pages (cloudflare/handle.js). У Netlify 23 декабря 2026 кончился месячный лимит
// бесплатного тарифа, и сайт отключили. Здесь адреса должны отвечать так же, как по netlify.toml.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handle } from '../cloudflare/handle.js';
import { RULES, SECURITY_HEADERS } from '../cloudflare/rules.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const TOML = read('../../netlify.toml');
const INDEX = read('../index.html');
const HOST = 'https://xn--80aaac0cyed.com';

// Раздача файлов Cloudflare: чего нет на диске, на то отвечает index.html с кодом 200.
const assets = async () =>
  new Response(INDEX, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', etag: '"a"' } });
const open = (path, { ua = 'Mozilla/5.0', host = HOST, next = assets, method = 'GET' } = {}) =>
  handle(new Request(host + path, { method, headers: { 'user-agent': ua } }), next);

// Подмена сети: ни один тест не должен дойти до боевого сервера.
async function withFetch(reply, run) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return reply(String(url));
  };
  try {
    await run(calls);
  } finally {
    globalThis.fetch = real;
  }
}

test('правила те же, что в netlify.toml, и в том же порядке', () => {
  const toml = TOML.split('[[redirects]]').slice(1).map((block) => ({
    from: /from = "([^"]+)"/.exec(block)[1],
    to: /to = "([^"]+)"/.exec(block)[1],
    status: Number(/status = (\d+)/.exec(block)[1]),
  }));
  assert.deepEqual(RULES, toml);
});

test('страницы сайта — 200, мусорный адрес — 404 с той же страницей', async () => {
  for (const path of ['/', '/vacancies', '/orders', '/ads/12', '/messages', '/admin/users', '/day']) {
    assert.equal((await open(path)).status, 200, path);
  }
  for (const path of ['/wp-login.php', '/net-takoy', '/rabota/net-takoy']) {
    const res = await open(path);
    assert.equal(res.status, 404, path);
    assert.match(await res.text(), /<div id="root">/, path);
  }
});

test('короткие ссылки из постов ведут на бэкенд и не теряют метку', async () => {
  const cases = {
    '/s/obshchepit': '/api/subscribe/obshchepit/threads',
    '/s/obshchepit/telegram': '/api/subscribe/obshchepit/telegram',
    '/c/12/digest': '/api/contact/vacancy/12/digest',
    '/co/12/telegram': '/api/contact/order/12/telegram',
    '/g': '/api/go/group/threads',
    '/chat': '/api/go/chat/instagram',
    '/chat/threads': '/api/go/chat/threads',
    '/w/site?utm_source=site': '/api/go/whatsapp/site?utm_source=site',
  };
  for (const [path, to] of Object.entries(cases)) {
    const res = await open(path);
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('location'), `https://shabashka-zvkc.onrender.com${to}`, path);
  }
});

// Набор тестировщиков игры (29.12.2026): в Instagram ссылки не нажимаются, адрес набирают руками.
test('шабашка.com/igra ведёт на анкету Google — и с косой чертой, и с меткой', async () => {
  for (const path of ['/igra', '/igra/', '/igra?utm_source=instagram']) {
    const res = await open(path);
    assert.equal(res.status, 302, path);
    assert.match(res.headers.get('location'), /^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]{40,}\/viewform/, path);
  }
});

test('robots.txt и sitemap.xml берём у бэкенда; не ответил — 503, а не страница сайта', async () => {
  await withFetch(
    () => new Response('User-agent: *', { headers: { 'content-type': 'text/plain' } }),
    async (calls) => {
      const res = await open('/robots.txt');
      assert.equal(await res.text(), 'User-agent: *');
      assert.deepEqual(calls, ['https://shabashka-zvkc.onrender.com/robots.txt']);
    }
  );
  await withFetch(
    () => {
      throw new Error('нет связи');
    },
    async () => assert.equal((await open('/sitemap.xml')).status, 503)
  );
});

test('роботу — страница с текстом, человеку — как есть', async () => {
  await withFetch(
    () => Response.json({ vacancies: [{ id: 7, title: 'Повар в кафе' }], orders: [] }),
    async (calls) => {
      const bot = await (await open('/vacancies', { ua: 'Googlebot/2.1' })).text();
      assert.match(bot, /<h1>/);
      assert.match(bot, /Повар в кафе/);
      calls.length = 0;
      assert.doesNotMatch(await (await open('/vacancies')).text(), /<h1>/);
      assert.equal(calls.length, 0, 'ради человека на сервер не ходим');
    }
  );
});

test('превью вакансии в мессенджере собирает бэкенд', async () => {
  await withFetch(
    () => new Response('<html>Повар</html>', { headers: { 'content-type': 'text/html' } }),
    async (calls) => {
      assert.match(await (await open('/vacancies/12', { ua: 'WhatsApp/2' })).text(), /Повар/);
      assert.deepEqual(calls, ['https://shabashka-zvkc.onrender.com/vacancies/12']);
    }
  );
});

test('личные страницы — не для поиска, посадочная и «Вакансии дня» — со своим заголовком', async () => {
  assert.equal((await open('/login')).headers.get('x-robots-tag'), 'noindex');
  assert.equal((await open('/messages/5')).headers.get('x-robots-tag'), 'noindex');
  assert.equal((await open('/vacancies')).headers.get('x-robots-tag'), null);
  assert.doesNotMatch(await (await open('/rabota/bishkek')).text(), /<title>Работа и подработка в Бишкеке и Кыргызстане/);
  assert.match(await (await open('/day')).text(), /noindex/);
});

test('заголовки безопасности — на каждой странице, те же, что на Netlify', async () => {
  const block = TOML.split('[[headers]]').find((part) => /for = "\/\*"/.test(part));
  const toml = Object.fromEntries(
    [...block.matchAll(/^\s+([A-Z][\w-]+) = "([^"]+)"/gm)].map((m) => [m[1], m[2]])
  );
  assert.deepEqual(SECURITY_HEADERS, toml);
  for (const path of ['/', '/login', '/rabota/bishkek', '/net-takoy']) {
    const res = await open(path);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(name), value, path);
  }
});

test('один адрес сайта: www и http — на основной, технический адрес — не в поиск', async () => {
  const www = await open('/vacancies?page=2', { host: 'https://www.xn--80aaac0cyed.com' });
  assert.equal(www.status, 301);
  assert.equal(www.headers.get('location'), `${HOST}/vacancies?page=2`);
  const http = await open('/day', { host: 'http://xn--80aaac0cyed.com' });
  assert.equal(http.headers.get('location'), `${HOST}/day`);
  const pages = await open('/', { host: 'https://proba.pages.dev' });
  assert.equal(pages.status, 200);
  assert.equal(pages.headers.get('x-robots-tag'), 'noindex');
});

test('«не изменилось» (304) и настоящие файлы проходят как есть', async () => {
  const same = await open('/vacancies', { next: async () => new Response(null, { status: 304 }) });
  assert.equal(same.status, 304);
  const file = await open('/logo2.svg', {
    next: async () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
  });
  assert.equal(file.status, 200);
});

test('файлы сборки идут мимо обработки: они без лимита, и браузер их помнит', () => {
  const routes = JSON.parse(read('../cloudflare/static/_routes.json'));
  assert.deepEqual(routes.include, ['/*']);
  assert.ok(routes.exclude.includes('/assets/*'));
  assert.match(read('../cloudflare/static/_headers'), /\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
});

// Без своей 404-страницы в этой папке Cloudflare отвечал на старое имя файла главной страницей с кодом 200
// и пометкой «помнить год»: у открытой вкладки после выкладки ломались переходы.
test('старого файла сборки нет — 404, а не главная страница', () => {
  assert.match(read('../cloudflare/static/assets/404.html'), /^Файла нет/);
});

test('карточку ссылки на услугу рисует бэкенд: с её заголовком и ценой, а не общая', async () => {
  await withFetch(
    () => new Response('<h1>Шпаклёвка</h1>', { headers: { 'content-type': 'text/html' } }),
    async (calls) => {
      assert.match(await (await open('/ads/12?s=t', { ua: 'facebookexternalhit/1.1' })).text(), /Шпаклёвка/);
      assert.deepEqual(calls, ['https://shabashka-zvkc.onrender.com/ads/12?s=t']);
      calls.length = 0;
      await open('/ads/new', { ua: 'facebookexternalhit/1.1' });
      await open('/ads/12');
      assert.deepEqual(calls, [], 'форме и людям — обычная страница');
    }
  );
});
