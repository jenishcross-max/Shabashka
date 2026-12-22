// Сайт на Cloudflare Pages: один обработчик вместо правил netlify.toml и пяти edge-функций. Функции
// берём те же самые (netlify/edge-functions), чтобы роботы и превью видели одно и то же на любом хостинге.
//
// Сюда попадают только страницы и короткие ссылки. Файлы сборки идут мимо (static/_routes.json): они
// у Cloudflare без лимита, а обработчику бесплатно дано 100 000 запросов в сутки.
import { BACKEND_ORIGIN } from '../netlify/lib/bots.js';
import * as botPreview from '../netlify/edge-functions/bot-preview.js';
import * as landingMeta from '../netlify/edge-functions/landing-meta.js';
import * as podborkaMeta from '../netlify/edge-functions/podborka-meta.js';
import * as privateNoindex from '../netlify/edge-functions/private-noindex.js';
import * as sectionMeta from '../netlify/edge-functions/section-meta.js';
import { RULES, SECURITY_HEADERS } from './rules.js';

const EDGE = [botPreview, landingMeta, podborkaMeta, privateNoindex, sectionMeta];

// Как у Netlify: «:имя» — один кусок адреса, «/*» в конце — хвост любой длины, в том числе пустой.
const toRegExp = (from) =>
  new RegExp(`^${from.replace(/\/\*$/, '(?:/.*)?').replace(/:(\w+)/g, '(?<$1>[^/]+)')}/?$`);
const COMPILED = RULES.map((rule) => ({ ...rule, re: toRegExp(rule.from) }));
const EDGE_COMPILED = EDGE.map((fn) => ({ run: fn.default, res: [].concat(fn.config.path).map(toRegExp) }));

const isHtml = (res) => (res.headers.get('content-type') || '').includes('text/html');

// next отдаёт файл сайта: нет такого файла — index.html с кодом 200 (так Cloudflare раздаёт SPA).
export async function handle(request, next) {
  const url = new URL(request.url);

  // Один адрес у сайта: без www и по https. Netlify делал это сам.
  if (url.hostname.startsWith('www.') || (url.protocol === 'http:' && url.hostname.includes('xn--'))) {
    return Response.redirect(`https://${url.hostname.replace(/^www\./, '')}${url.pathname}${url.search}`, 301);
  }

  const rule = url.pathname === '/' ? null : COMPILED.find((r) => r.re.test(url.pathname));
  if (rule?.to.startsWith('https://')) return toBackend(rule, url, request);

  // Страницы нет — та же SPA («Не найдено»), но с честным 404. Настоящий файл (не HTML) и 304 не трогаем.
  // Новый Response нужен и затем, чтобы заголовки можно было менять: у ответа раздачи они только для чтения.
  const page = async () => {
    const res = await next();
    const status = rule?.status === 404 && res.status === 200 && isHtml(res) ? 404 : res.status;
    return new Response(res.body, { status, headers: res.headers });
  };

  const edge = EDGE_COMPILED.find((fn) => fn.res.some((re) => re.test(url.pathname)));
  const found = edge ? await edge.run(request, { next: page }) : await page();

  const headers = new Headers(found.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  // Технический адрес Cloudflare — копия сайта, в поиске ей не место.
  if (url.hostname.endsWith('.pages.dev')) headers.set('X-Robots-Tag', 'noindex');
  return new Response(found.body, { status: found.status, headers });
}

async function toBackend(rule, url, request) {
  if (rule.status !== 200) {
    const { groups = {} } = rule.re.exec(url.pathname);
    const to = new URL(rule.to.replace(/\/:(\w+)/g, (_, name) => `/${groups[name]}`));
    to.search = url.search;
    return Response.redirect(to.href, rule.status);
  }
  // robots.txt и sitemap.xml. Сервер не ответил — 503: «зайдите позже» поисковик поймёт, а страница
  // сайта вместо карты сказала бы ему, что карты больше нет.
  try {
    const res = await fetch(`${BACKEND_ORIGIN}${url.pathname}`, {
      headers: { 'user-agent': request.headers.get('user-agent') || '' },
    });
    return new Response(res.body, {
      status: res.status,
      headers: { 'content-type': res.headers.get('content-type') || 'text/plain' },
    });
  } catch {
    return new Response('Сервер просыпается, зайдите через минуту', { status: 503, headers: { 'retry-after': '60' } });
  }
}
