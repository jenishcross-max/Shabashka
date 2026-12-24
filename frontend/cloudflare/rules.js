// Адреса и заголовки сайта для Cloudflare Pages — те же, что в netlify.toml: файл правил Cloudflare не умеет
// ни отвечать 404 со своей страницей, ни забирать sitemap.xml с другого сервера, поэтому правила
// разбирает cloudflare/handle.js. За тем, чтобы списки не разошлись, следит test/cloudflare.test.js.
export const RULES = [
  { from: '/robots.txt', to: 'https://shabashka-zvkc.onrender.com/robots.txt', status: 200 },
  { from: '/sitemap.xml', to: 'https://shabashka-zvkc.onrender.com/sitemap.xml', status: 200 },
  { from: '/s/:slug', to: 'https://shabashka-zvkc.onrender.com/api/subscribe/:slug/threads', status: 302 },
  { from: '/s/:slug/:from', to: 'https://shabashka-zvkc.onrender.com/api/subscribe/:slug/:from', status: 302 },
  { from: '/c/:id/:from', to: 'https://shabashka-zvkc.onrender.com/api/contact/vacancy/:id/:from', status: 302 },
  { from: '/co/:id/:from', to: 'https://shabashka-zvkc.onrender.com/api/contact/order/:id/:from', status: 302 },
  { from: '/g', to: 'https://shabashka-zvkc.onrender.com/api/go/group/threads', status: 302 },
  { from: '/g/:from', to: 'https://shabashka-zvkc.onrender.com/api/go/group/:from', status: 302 },
  { from: '/chat', to: 'https://shabashka-zvkc.onrender.com/api/go/chat/instagram', status: 302 },
  { from: '/chat/:from', to: 'https://shabashka-zvkc.onrender.com/api/go/chat/:from', status: 302 },
  { from: '/master', to: 'https://shabashka-zvkc.onrender.com/api/go/master/instagram', status: 302 },
  { from: '/master/:from', to: 'https://shabashka-zvkc.onrender.com/api/go/master/:from', status: 302 },
  { from: '/w', to: 'https://shabashka-zvkc.onrender.com/api/go/whatsapp/threads', status: 302 },
  { from: '/w/:from', to: 'https://shabashka-zvkc.onrender.com/api/go/whatsapp/:from', status: 302 },
  { from: '/orders', to: '/index.html', status: 200 },
  { from: '/orders/*', to: '/index.html', status: 200 },
  { from: '/vacancies', to: '/index.html', status: 200 },
  { from: '/vacancies/*', to: '/index.html', status: 200 },
  { from: '/tasks', to: '/index.html', status: 200 },
  { from: '/tasks/*', to: '/index.html', status: 200 },
  { from: '/ads', to: '/index.html', status: 200 },
  { from: '/ads/*', to: '/index.html', status: 200 },
  { from: '/uslugi', to: '/index.html', status: 200 },
  { from: '/uslugi/*', to: '/index.html', status: 200 },
  { from: '/mastera', to: '/index.html', status: 200 },
  { from: '/mastera/*', to: '/index.html', status: 200 },
  { from: '/rabota/*', to: '/index.html', status: 200 },
  { from: '/podborka', to: '/index.html', status: 200 },
  { from: '/day', to: '/index.html', status: 200 },
  { from: '/messages', to: '/index.html', status: 200 },
  { from: '/messages/*', to: '/index.html', status: 200 },
  { from: '/admin', to: '/index.html', status: 200 },
  { from: '/admin/*', to: '/index.html', status: 200 },
  { from: '/board', to: '/index.html', status: 200 },
  { from: '/login', to: '/index.html', status: 200 },
  { from: '/register', to: '/index.html', status: 200 },
  { from: '/favorites', to: '/index.html', status: 200 },
  { from: '/terms', to: '/index.html', status: 200 },
  { from: '/privacy', to: '/index.html', status: 200 },
  { from: '/verify-email', to: '/index.html', status: 200 },
  { from: '/my-orders', to: '/index.html', status: 200 },
  { from: '/my-vacancies', to: '/index.html', status: 200 },
  { from: '/my-tasks', to: '/index.html', status: 200 },
  { from: '/my-ads', to: '/index.html', status: 200 },
  { from: '/*', to: '/index.html', status: 404 },
];

export const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "frame-ancestors 'self' https://webvisor.com https://*.webvisor.com https://metrika.yandex.ru https://metrika.yandex.com https://metrica.yandex.com",
  'X-Content-Type-Options':
    "nosniff",
  'Referrer-Policy':
    "strict-origin-when-cross-origin",
};
