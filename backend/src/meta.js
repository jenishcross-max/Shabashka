const express = require('express');
const db = require('./db');
const asyncHandler = require('./asyncHandler');
const { ORDER_FIELDS, VACANCY_FIELDS, AD_PAGE_FIELDS } = require('./sqlFields');
const { UNIT_LABELS } = require('./serviceRules');
const { money } = require('./money');
const EMPLOYMENT_TYPES = require('./employmentTypes');
const EXPERIENCE_LEVELS = require('./experienceLevels');
const landings = require('./landings');
const { BOT_UA_RE } = require('./bots');
const { VACANCY_DAYS } = require('./staleListings');
const { forReader } = require('./closedView');
const salaryUnit = require('./salaryUnit');
const { IMPORT_HOLD_HOURS } = require('./indexNow');

const router = express.Router();

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function baseUrl(req) {
  return process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

// В адресе может стоять что угодно: у сайта есть и /orders/new, и /orders/12/edit,
// а ссылку на такую страницу тоже пересылают в WhatsApp. Postgres на строку
// вместо числа отвечает ошибкой запроса, и превью этой страницы возвращало
// пятисотую вместо того, чтобы просто отдать обычную SPA-страницу.
function toId(raw) {
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 && String(n) === String(raw) ? n : null;
}

// Страница объявления для роботов — поисковиков и превью в мессенджерах. SPA
// они не выполняют или выполняют через раз, поэтому здесь весь текст
// объявления прямо в HTML, а в <head> — свои canonical, описание и og:-теги.
//
// Раньше тут была заглушка без текста с <meta http-equiv="refresh"> на этот же
// адрес. Превью в WhatsApp она давала, а Googlebot видел переадресацию
// страницы на саму себя («Ошибка переадресации» в Search Console) и пустую
// страницу — и объявления в индекс не попадали.
//
// Закрытое объявление отдаём с noindex: превью по старой ссылке остаётся, а из
// поиска оно уходит. Текст тот же, что видит человек на сайте, — это не
// подмена страницы для поисковика, а та же страница без JavaScript.
const label = (list, value) => (list.find((item) => item.value === value) || {}).label;

const paragraphs = (text) =>
  String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');

const section = (title, text) => (text && String(text).trim() ? `<h2>${title}</h2>\n${paragraphs(text)}` : '');

const posted = (date) =>
  new Date(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bishkek' });

// Как на карточке вакансии на сайте (formatSalary во фронтенде).
const salary = (min, max) => salaryUnit.payText('vacancy', min, max) || 'По договорённости';

// schema.org JobPosting ждёт свои значения employmentType — как в VacancyDetail.
const SCHEMA_EMPLOYMENT_TYPE = {
  full_time: 'FULL_TIME',
  part_time: 'PART_TIME',
  shift: 'OTHER',
  // Разовая работа — временная: так её и ищут в блоке вакансий Google.
  gig: 'TEMPORARY',
  internship: 'INTERN',
};

// Вакансию из чата бот публикует от имени админа, и Google видел у всех них
// работодателем его имя. Настоящего имени у нас нет — пишем честно.
const IMPORTED_EMPLOYER = 'Частный работодатель';

// Та же разметка, что SPA вставляет в VacancyDetail: по ней вакансия может
// попасть в блок вакансий Google. Googlebot SPA отсюда не видит — значит, и
// разметку должен получить здесь.
// Вакансию из чата бэкенд закрывает сам через VACANCY_DAYS после выхода или
// поднятия, кроме закреплённой (см. staleListings.js). Google должен знать
// этот срок, иначе показывает в поиске давно занятые места. Поданную на сайте
// закрывает автор — срока у неё нет.
function validThrough(v) {
  if (!v.is_imported || v.pinned) return null;
  const from = new Date(v.bumped_at || v.created_at).getTime();
  return new Date(from + VACANCY_DAYS * 24 * 3600 * 1000).toISOString();
}

function jobPosting(v) {
  const until = validThrough(v);
  const min = salaryUnit.clean(v.salary_min);
  const max = salaryUnit.clean(v.salary_max);
  return {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: v.title,
    description: v.description,
    datePosted: new Date(v.created_at).toISOString(),
    ...(until ? { validThrough: until } : {}),
    employmentType: SCHEMA_EMPLOYMENT_TYPE[v.employment_type] || 'OTHER',
    hiringOrganization: { '@type': 'Organization', name: v.is_imported ? IMPORTED_EMPLOYER : v.owner_name },
    jobLocation: {
      '@type': 'Place',
      address: { '@type': 'PostalAddress', addressLocality: v.city, addressCountry: 'KG' },
    },
    // У удалённой работы Google требует сказать, из какой страны можно
    // откликаться: без applicantLocationRequirements Search Console пишет
    // ошибку, и вакансия не попадает в блок вакансий.
    ...(v.work_format === 'online'
      ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'Kyrgyzstan' } }
      : {}),
    // Сумма меньше 5 000 сом — за день, мусор вроде «10 сом» — не зарплата (см. salaryUnit.js).
    ...(min || max
      ? {
          baseSalary: {
            '@type': 'MonetaryAmount',
            currency: 'KGS',
            value: {
              '@type': 'QuantitativeValue',
              minValue: min || max,
              maxValue: max || min,
              unitText: salaryUnit.unitText(min, max),
            },
          },
        }
      : {}),
  };
}

function page({ base, url, title, description, robots, jsonLd, body }) {
  const ld = jsonLd
    ? // «</script>» в тексте объявления закрыл бы тег раньше времени.
      `\n<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
    : '';
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
${robots ? `<meta name="robots" content="${robots}">\n` : ''}<link rel="canonical" href="${escapeHtml(url)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(url)}">
<meta property="og:image" content="${escapeHtml(`${base}/og-image.jpg`)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:site_name" content="Шабашка">
<meta name="twitter:card" content="summary_large_image">${ld}
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:0 auto;padding:16px;line-height:1.5;color:#1a1a1a}header a{margin-right:12px}.facts{color:#555}</style>
</head>
<body>
<header><a href="${base}/">Шабашка</a><a href="${base}/vacancies">Вакансии</a><a href="${base}/orders">Заказы</a></header>
<main>
${body}
</main>
</body>
</html>`;
}

// Ссылки на соседние объявления: Googlebot ходит по ссылкам, и страница
// без них — тупик, из которого он дальше сайта не узнает.
function moreLinks(base, path, heading, rows) {
  if (!rows.length) return '';
  const items = rows
    .map((r) => `<li><a href="${base}/${path}/${r.id}">${escapeHtml(r.title)}</a>${r.city ? ` — ${escapeHtml(r.city)}` : ''}</li>`)
    .join('\n');
  return `<nav>\n<h2>${heading}</h2>\n<ul>\n${items}\n</ul>\n</nav>`;
}

// Соседи у всех объявлений одной категории одни и те же, а запрос сортирует
// все открытые: индексом такой порядок не взять. Робот обходит тысячи страниц
// подряд — держим список по категории десять минут и убираем из него саму
// страницу уже здесь.
const NEIGHBOURS = 10;
const NEIGHBOURS_TTL_MS = 10 * 60 * 1000;
const neighboursCache = new Map();

async function neighbours(table, item) {
  const key = `${table}:${item.category}`;
  const cached = neighboursCache.get(key);
  let rows = cached && Date.now() - cached.at < NEIGHBOURS_TTL_MS ? cached.rows : null;
  if (!rows) {
    ({ rows } = await db.query(
      `SELECT id, title, city FROM ${table} WHERE status = 'open'
       ORDER BY (category = $1) DESC, COALESCE(bumped_at, created_at) DESC LIMIT ${NEIGHBOURS + 1}`,
      [item.category]
    ));
    neighboursCache.set(key, { at: Date.now(), rows });
  }
  return rows.filter((r) => r.id !== item.id).slice(0, NEIGHBOURS);
}

// 404 — такого адреса нет. 410 — объявление было, но его сняла модерация
// (фильтр мошенников, бот, админка): «удалено навсегда» Google убирает из
// индекса быстрее, чем 404. Удалённое автором в moderation_log не пишется и
// остаётся 404 — это тоже честный ответ.
function missing(res, base, code = 404) {
  res
    .status(code)
    .send(
      page({
        base,
        url: base,
        title: 'Объявление не найдено — Шабашка',
        description: 'Такого объявления нет: его удалили или адрес набран с ошибкой.',
        robots: 'noindex',
        body: '<h1>Объявление не найдено</h1>\n<p>Его удалили или адрес набран с ошибкой.</p>',
      })
    );
}

function article({ title, facts, closed, sections, url }) {
  return [
    '<article>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="facts">${facts.filter(Boolean).map(escapeHtml).join(' · ')}</p>`,
    closed ? '<p><strong>Объявление закрыто.</strong></p>' : '',
    ...sections,
    `<p><a href="${escapeHtml(url)}">Открыть на Шабашке и откликнуться</a></p>`,
    '</article>',
  ]
    .filter(Boolean)
    .join('\n');
}

// Как таблица называется в moderation_log (см. moderation.js).
const LOG_TYPE = { orders: 'order', vacancies: 'vacancy', ads: 'ad' };

// Заказ и вакансия — одна страница: разное только то, что из записи достаём.
// describe(item) → { description, facts, sections, jsonLd }.
function listingPage({ path, table, fields, moreHeading, describe, shown = () => true }) {
  router.get(
    `/${path}/:id`,
    asyncHandler(async (req, res, next) => {
      const ua = req.headers['user-agent'] || '';
      if (!BOT_UA_RE.test(ua)) return next();

      const id = toId(req.params.id);
      if (id === null) return next();

      const base = baseUrl(req);
      const { rows } = await db.query(
        `SELECT ${fields} FROM ${table} LEFT JOIN users ON users.id = ${table}.user_id WHERE ${table}.id = $1`,
        [id]
      );
      // Закрытое — без номера, как и на сайте (см. closedView.js).
      const item = rows[0] && shown(rows[0]) && forReader(rows[0]);
      if (!item) {
        const { rows: log } = await db.query(
          `SELECT 1 FROM moderation_log
            WHERE listing_type = $1 AND listing_id = $2 AND action = 'removed' LIMIT 1`,
          [LOG_TYPE[table], id]
        );
        return missing(res, base, log.length ? 410 : 404);
      }

      const url = `${base}/${path}/${item.id}`;
      const closed = item.status !== 'open';
      const { description, facts, sections, jsonLd = null } = describe(item, closed);
      const more = moreLinks(base, path, moreHeading, await neighbours(table, item));

      res.send(
        page({
          base,
          url,
          title: `${item.title} — Шабашка`,
          description: description.slice(0, 200),
          robots: closed ? 'noindex' : '',
          jsonLd,
          body: [article({ title: item.title, facts, closed, sections, url }), more].join('\n'),
        })
      );
    })
  );
}

const place = (item) => (item.work_format === 'online' ? 'Удалённо' : item.address);

listingPage({
  path: 'orders',
  table: 'orders',
  fields: ORDER_FIELDS,
  moreHeading: 'Ещё заказы',
  describe: (order) => {
    const budget = salaryUnit.payText('order', order.budget);
    return {
      description: `${order.category} · ${order.city}${budget ? ` · ${budget}` : ''} — ${order.description}`,
      facts: [order.category, order.city, place(order), budget || 'Цена договорная', `опубликовано ${posted(order.created_at)}`],
      sections: [section('Описание', order.description)],
    };
  },
});

listingPage({
  path: 'vacancies',
  table: 'vacancies',
  fields: VACANCY_FIELDS,
  moreHeading: 'Ещё вакансии',
  describe: (vacancy, closed) => {
    const pay = salary(vacancy.salary_min, vacancy.salary_max);
    return {
      description: `${vacancy.category} · ${vacancy.city} · ${pay} — ${vacancy.description}`,
      facts: [
        vacancy.category,
        vacancy.city,
        place(vacancy),
        pay,
        label(EMPLOYMENT_TYPES, vacancy.employment_type),
        label(EXPERIENCE_LEVELS, vacancy.experience),
        vacancy.for_students ? 'Можно студентам' : '',
        `опубликовано ${posted(vacancy.created_at)}`,
      ],
      sections: [
        section('Описание', vacancy.description),
        section('Требования', vacancy.requirements),
        section('Условия', vacancy.conditions),
        section('График', vacancy.schedule),
      ],
      // Закрытой вакансии разметка вредна: Google показал бы её в блоке
      // вакансий как открытую.
      // Примеру — тоже: такой вакансии нет.
      jsonLd: closed || vacancy.is_example ? null : jobPosting(vacancy),
    };
  },
});

// Объявление и услуга мастера: ссылку на неё ставим под постом «Новый мастер» (telegram/serviceShare.js), и
// карточка ссылки должна быть её, а не главной страницы. Фото мастера в ней нет: в соцсетях его не публикуем.
const PRICES_SHOWN = 3;
listingPage({
  path: 'ads',
  table: 'ads',
  fields: AD_PAGE_FIELDS,
  moreHeading: 'Ещё объявления',
  shown: (ad) => ['open', 'closed'].includes(ad.status), // ждущую проверки видит только автор
  describe: (ad) => {
    const where = [ad.city, ad.address].filter(Boolean).join(', ');
    const priced = (row) => `${money(row.price)} сом ${UNIT_LABELS[row.unit]}`;
    const prices = ad.prices.map((row) => `${row.name} — ${priced(row)}`);
    const pay = ad.price ? priced({ price: ad.price, unit: ad.price_unit }) : ad.kind === 'free' ? 'Даром' : 'Договорная';
    const facts = ad.kind === 'service' ? [ad.owner_name, where, prices.slice(0, PRICES_SHOWN).join(', ') || pay] : [where, pay];
    return {
      description: `${facts.join(' · ')} — ${ad.description}`,
      facts: [...facts, `опубликовано ${posted(ad.created_at)}`],
      sections: [section('Цены', prices.join('\n')), section('Описание', ad.description)],
    };
  },
});

// Личные страницы здесь не закрываем: запрет на обход не убирает адрес из
// индекса, а только не даёт Google увидеть noindex. Их noindex отдаёт Netlify
// (frontend/netlify/edge-functions/private-noindex.js).
router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /\nSitemap: ${baseUrl(req)}/sitemap.xml\n`);
});

// Объявление из чата первые часы может снять часовой фильтр мошенников
// (spamSweep.js) — насовсем, через DELETE. Если Google успел прочитать его в
// sitemap, потом он получает 404, и в Search Console растёт «Не найдено (404)»
// (письмо 10 декабря 2026, после правки фильтра 7 декабря). Поэтому свежее из
// чатов кладём в карту, только когда оно пережило хотя бы один проход фильтра.
const FRESH_HOLD = `NOT (is_imported AND created_at > NOW() - INTERVAL '${IMPORT_HOLD_HOURS} hours')`;

router.get(
  '/sitemap.xml',
  asyncHandler(async (req, res) => {
    const base = baseUrl(req);
    const { rows: orders } = await db.query(
      `SELECT id, created_at FROM orders
        WHERE status = 'open' AND NOT is_example AND ${FRESH_HOLD}
        ORDER BY created_at DESC LIMIT 5000`
    );
    const { rows: vacancies } = await db.query(
      `SELECT id, created_at FROM vacancies
        WHERE status = 'open' AND NOT is_example AND ${FRESH_HOLD}
        ORDER BY created_at DESC LIMIT 5000`
    );

    // Посадочные — сразу за разделами: это страницы под поисковые запросы
    // («работа официантом Бишкек»), см. landings.js.
    const staticUrls = ['', '/orders', '/vacancies', ...landings.map((l) => `/rabota/${l.slug}`), '/terms', '/privacy', '/ubrat'];
    const urls = [
      ...staticUrls.map((p) => `<url><loc>${base}${p}</loc></url>`),
      ...orders.map(
        (o) =>
          `<url><loc>${base}/orders/${o.id}</loc><lastmod>${new Date(o.created_at)
            .toISOString()
            .slice(0, 10)}</lastmod></url>`
      ),
      ...vacancies.map(
        (v) =>
          `<url><loc>${base}/vacancies/${v.id}</loc><lastmod>${new Date(v.created_at)
            .toISOString()
            .slice(0, 10)}</lastmod></url>`
      ),
    ];

    res.type('application/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join(
        '\n'
      )}\n</urlset>`
    );
  })
);

module.exports = router;
