// Страница объявления для роботов (см. src/meta.js). Googlebot получал на ней
// <meta http-equiv="refresh"> на тот же адрес и пустое тело: в Search Console
// это «Ошибка переадресации», а 3,6 тыс. объявлений не попадали в индекс.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');

process.env.PUBLIC_URL = 'https://xn--80aaac0cyed.com';

const VACANCY = {
  id: 131,
  title: 'Официантка и уборщица нужны',
  description: '1 официантка, 1 уборщица нужны.\nГрафик с 09:00 до 19:00.\n\nАдрес: Ош базар. <script>alert(1)</script>',
  category: 'Другое',
  city: 'Бишкек',
  address: 'Ош базар',
  work_format: 'offline',
  employment_type: 'shift',
  experience: 'no_experience',
  requirements: 'Девушки от 20 до 25 лет',
  conditions: '',
  schedule: null,
  salary_min: 1500,
  salary_max: null,
  status: 'open',
  for_students: false,
  created_at: '2026-08-05T10:00:00Z',
  owner_name: 'Шабашка',
};

const ORDER = {
  id: 154,
  title: 'Нужен сантехник',
  description: 'Поменять смеситель на кухне',
  category: 'Сантехника',
  city: 'Бишкек',
  address: '',
  work_format: 'offline',
  budget: 2000,
  status: 'closed',
  created_at: '2026-08-05T10:00:00Z',
  owner_name: 'Айбек',
};

const rows = { vacancies: [VACANCY], orders: [ORDER] };

const requireSrc = install({
  [at('db/index.js')]: {
    query: async (sql, params) => {
      const table = /FROM (vacancies|orders)/.exec(sql)[1];
      // Соседние объявления для ссылок внизу.
      if (/ORDER BY \(category/.test(sql)) {
        return { rows: [{ id: 131, title: 'Сама эта вакансия', city: 'Бишкек' }, { id: 200, title: 'Бариста в кофейню', city: 'Бишкек' }] };
      }
      return { rows: rows[table].filter((r) => r.id === params[0]) };
    },
  },
});

const meta = requireSrc('meta.js');

const GOOGLEBOT =
  'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

let base;
let server;
test.before(async () => {
  const app = express();
  app.use(meta);
  app.use((req, res) => res.status(418).send('spa'));
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});
test.after(() => server.close());

const get = (path, ua = GOOGLEBOT) => fetch(`${base}${path}`, { headers: { 'user-agent': ua } });

test('Googlebot получает вакансию целиком, без переадресации на саму себя', async () => {
  const res = await get('/vacancies/131');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.doesNotMatch(html, /http-equiv="refresh"/i, 'переадресация на тот же адрес — «Ошибка переадресации»');
  assert.match(html, /<link rel="canonical" href="https:\/\/xn--80aaac0cyed\.com\/vacancies\/131">/);
  assert.match(html, /<h1>Официантка и уборщица нужны<\/h1>/);
  assert.match(html, /График с 09:00 до 19:00/, 'текст объявления — в самой странице');
  assert.match(html, /<h2>Требования<\/h2>/);
  assert.doesNotMatch(html, /<h2>Условия<\/h2>/, 'пустой раздел не выводим');
  assert.match(html, /от 1 500 сом/);
  assert.match(html, /Сменный график/);
  assert.match(html, /<meta name="description" content="Другое · Бишкек · от 1 500 сом в день — /);
  assert.doesNotMatch(html, /name="robots"/, 'открытую вакансию индексировать можно');
  assert.doesNotMatch(html, /<script>alert/, 'текст объявления экранирован');
  assert.match(html, /href="https:\/\/xn--80aaac0cyed\.com\/vacancies\/200"/, 'ссылки на соседние вакансии');
  assert.doesNotMatch(html, /Сама эта вакансия/, 'на саму себя страница не ссылается');

  const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1]);
  assert.equal(ld['@type'], 'JobPosting');
  assert.equal(ld.title, VACANCY.title);
  assert.equal(ld.jobLocation.address.addressLocality, 'Бишкек');
  assert.equal(ld.baseSalary.value.minValue, 1500);
  assert.equal(ld.jobLocationType, undefined, 'вакансия на месте — не удалённая');
  assert.equal(ld.applicantLocationRequirements, undefined);
  assert.equal(ld.validThrough, undefined, 'поданную на сайте закрывает автор — срока нет');
});

test('вакансия из чата — со сроком, как её закроет staleListings', async () => {
  const ldOf = async (vacancy) => {
    rows.vacancies = [vacancy];
    const html = await (await get('/vacancies/131')).text();
    rows.vacancies = [VACANCY];
    return JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1]);
  };

  const fresh = await ldOf({ ...VACANCY, is_imported: true, pinned: 0 });
  assert.equal(fresh.validThrough, '2026-08-26T10:00:00.000Z', '21 день от выхода');

  const bumped = await ldOf({ ...VACANCY, is_imported: true, pinned: 0, bumped_at: '2026-08-20T10:00:00Z' });
  assert.equal(bumped.validThrough, '2026-09-10T10:00:00.000Z', 'после поднятия — от поднятия');

  const pinned = await ldOf({ ...VACANCY, is_imported: true, pinned: 1 });
  assert.equal(pinned.validThrough, undefined, 'закреплённую staleListings не закрывает');
});

test('удалённая вакансия — с местом откликов, иначе Google не берёт её в блок вакансий', async () => {
  rows.vacancies = [{ ...VACANCY, work_format: 'online' }];
  const html = await (await get('/vacancies/131')).text();
  rows.vacancies = [VACANCY];

  const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1]);
  assert.equal(ld.jobLocationType, 'TELECOMMUTE');
  assert.deepEqual(ld.applicantLocationRequirements, { '@type': 'Country', name: 'Kyrgyzstan' });
});

test('закрытое объявление — превью остаётся, из поиска уходит', async () => {
  const res = await get('/orders/154');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /Объявление закрыто/);
  assert.match(html, /og:title" content="Нужен сантехник — Шабашка"/);
  assert.match(html, /2 000 сом/);

  rows.vacancies = [{ ...VACANCY, status: 'closed' }];
  const closed = await (await get('/vacancies/131')).text();
  assert.doesNotMatch(closed, /JobPosting/, 'закрытую вакансию Google не покажет в блоке вакансий как открытую');
  rows.vacancies = [{ ...VACANCY, is_example: true }];
  assert.doesNotMatch(await (await get('/vacancies/131')).text(), /JobPosting/, 'пример — не вакансия');
  rows.orders = [{ ...ORDER, budget: 26 }];
  const junk = await (await get('/orders/154')).text();
  assert.match(junk, /Цена договорная/, '«26 сом» — ошибка разбора');
  assert.doesNotMatch(junk, /26 сом/);
  rows.orders = [ORDER];
  rows.vacancies = [VACANCY];
});

test('нет такого объявления — 404 с noindex, а не пустая страница', async () => {
  const res = await get('/vacancies/999');
  assert.equal(res.status, 404);
  assert.match(await res.text(), /<meta name="robots" content="noindex">/);
});

test('человек и чужие адреса идут дальше, на SPA', async () => {
  assert.equal((await get('/vacancies/131', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0')).status, 418);
  assert.equal((await get('/orders/new')).status, 418);
});

test('robots.txt не закрывает личные страницы — иначе Google не увидит их noindex', async () => {
  const txt = await (await get('/robots.txt')).text();
  assert.doesNotMatch(txt, /Disallow/, '«Проиндексировано, несмотря на блокировку в файле robots.txt»');
  assert.match(txt, /^Sitemap: https:\/\/xn--80aaac0cyed\.com\/sitemap\.xml$/m);
});

test('«Проверка URL» в Search Console видит то же, что Googlebot', async () => {
  const res = await get('/vacancies/131', 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)');
  assert.match(await res.text(), /<h1>Официантка и уборщица нужны<\/h1>/);
});

// Аудит 12 ноября 2026 (docs/research/2026-11-audit.md): Googlebot видел у всех
// вакансий из чатов работодателя «Азамат Админов» (это админ, от чьего имени их
// публикует бот) и «1 500 сом в месяц» там, где платят за день.
test('разметка вакансии: работодатель из чата, оплата за день, разовая работа, мусорная сумма', async () => {
  const ldOf = async (vacancy) => {
    rows.vacancies = [vacancy];
    const html = await (await get('/vacancies/131')).text();
    rows.vacancies = [VACANCY];
    return JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1]);
  };

  const chat = await ldOf({ ...VACANCY, is_imported: true, owner_name: 'Азамат Админов', employment_type: 'gig' });
  assert.equal(chat.hiringOrganization.name, 'Частный работодатель');
  assert.equal(chat.employmentType, 'TEMPORARY');
  assert.equal(chat.baseSalary.value.unitText, 'DAY', 'меньше 5 000 сом — это оплата за день');

  const own = await ldOf({ ...VACANCY, owner_name: 'Кафе «Арзу»', employment_type: 'full_time', salary_min: 40000 });
  assert.equal(own.hiringOrganization.name, 'Кафе «Арзу»', 'поданную на сайте — от имени автора');
  assert.equal(own.baseSalary.value.unitText, 'MONTH');

  const junk = await ldOf({ ...VACANCY, salary_min: 10 });
  assert.equal(junk.baseSalary, undefined, '«10 сом» — ошибка разбора, а не зарплата');
});

// Search Console, 10 декабря 2026: «Страница не найдена» на объявлениях, которые
// фильтр удалил уже после того, как Google взял их из sitemap.
test('sitemap: свежие объявления из чатов ждут проверки фильтром, примеры не попадают', async () => {
  const seen = [];
  const db = require(at('db/index.js'));
  const query = db.query;
  db.query = async (sql, params) => {
    seen.push({ sql, params });
    return { rows: /FROM orders/.test(sql) ? [{ id: 7, created_at: '2026-12-01T10:00:00Z' }] : [] };
  };
  try {
    const res = await get('/sitemap.xml');
    assert.equal(res.status, 200);
    const xml = await res.text();
    assert.match(xml, /<loc>https:\/\/xn--80aaac0cyed\.com\/orders\/7<\/loc><lastmod>2026-12-01<\/lastmod>/);
    assert.equal(seen.length, 2, 'заказы и вакансии');
    for (const { sql, params } of seen) {
      assert.match(sql, /NOT is_example/);
      assert.match(sql, /NOT \(is_imported AND created_at > NOW\(\) - make_interval\(hours => \$1\)\)/);
      assert.deepEqual(params, [meta.IMPORT_HOLD_HOURS]);
    }
  } finally {
    db.query = query;
  }
});
