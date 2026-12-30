// /podborka?v=12,13,14 — вакансии из поста (см. src/podborka.js), /day — «Вакансии дня» (src/day.js), /igra —
// набор тестировщиков игры (src/igra.js).
// Threads, Telegram и WhatsApp рисуют карточку ссылки по заголовку из HTML: без этой функции там стоял
// бы заголовок главной. Подставляем всем, в API не ходим. В поиске этим страницам делать нечего: завтра
// половина вакансий закроется.
import { landingHtml } from '../lib/landingHtml.js';
import { DAY_META } from '../../src/day.js';
import { IGRA_META } from '../../src/igra.js';
import { podborkaMeta, podborkaPath, readIds } from '../../src/podborka.js';

const OWN = { '/day': DAY_META, '/igra': IGRA_META };

export default async (request, context) => {
  const response = await context.next();
  if (!(response.headers.get('content-type') || '').includes('text/html')) return response;

  const url = new URL(request.url);
  const list = readIds(url.searchParams);
  const path = url.pathname.replace(/\/$/, '');
  const html = landingHtml(await response.text(), {
    landing: OWN[path] || podborkaMeta(list.kind),
    url: `${url.origin}${OWN[path] ? path : podborkaPath(list)}`,
    noindex: true,
  });

  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.set('X-Robots-Tag', 'noindex');
  return new Response(html, { status: response.status, headers });
};

export const config = { path: ['/podborka', '/day', '/igra'] };
