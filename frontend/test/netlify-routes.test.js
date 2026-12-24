// Адреса сайта на Netlify (netlify.toml). Раньше любой несуществующий адрес отвечал
// 200 и главной страницей — поисковик держал мусорные адреса за настоящие (ревью
// 3 декабря 2026, docs/research/2026-12-03-audit.md). Теперь 200 — только у страниц,
// которые есть в App.jsx, остальное — 404 с той же SPA: она рисует «Не найдено».
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const TOML = readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8');

const RULES = TOML.split('[[redirects]]')
  .slice(1)
  .map((block) => ({
    from: /from = "([^"]+)"/.exec(block)[1],
    to: /to = "([^"]+)"/.exec(block)[1],
    status: Number(/status = (\d+)/.exec(block)[1]),
  }));

// Как Netlify: правила по порядку, «:имя» — один кусок адреса, «/*» — хвост
// любой длины, в том числе пустой.
const matches = (from, path) =>
  new RegExp(`^${from.replace(/\/\*$/, '(/.*)?').replace(/:\w+/g, '[^/]+')}$`).test(path);
const ruleFor = (path) => RULES.find((rule) => matches(rule.from, path));

test('каждая страница из App.jsx отвечает 200', () => {
  const routes = [...APP.matchAll(/path="(\/[^"]*)"/g)]
    .map((m) => m[1])
    // «/» — сам index.html, «/*» — обёртка публичной части.
    .filter((path) => !['/', '/*'].includes(path));
  assert.ok(routes.length > 20, `нашлось страниц: ${routes.length}`);
  for (const route of routes) {
    const path = route.replace(/:\w+/g, '12').replace(/\/\*$/, '');
    const rule = ruleFor(path);
    assert.deepEqual([rule.to, rule.status], ['/index.html', 200], path);
  }
  assert.equal(ruleFor('/admin/users').status, 200);
});

test('несуществующий адрес — 404 с той же SPA', () => {
  for (const path of ['/wp-login.php', '/net-takoy-stranicy', '/ordersss', '/vakansii/povar']) {
    const rule = ruleFor(path);
    assert.deepEqual([rule.to, rule.status], ['/index.html', 404], path);
  }
});

// Короткий шабашка.com/chat набирают руками: он на картинках историй и в подписях Instagram, где
// ссылки не нажимаются. Из Threads — /chat/threads.
test('шабашка.com/chat — переход из Instagram', () => {
  assert.match(ruleFor('/chat').to, /\/api\/go\/chat\/instagram$/);
});

test('служебные адреса по-прежнему ведут на бэкенд', () => {
  for (const path of ['/robots.txt', '/sitemap.xml', '/s/obshchepit', '/s/obshchepit/telegram', '/c/12/digest', '/c/12/telegram', '/co/12/telegram', '/g', '/g/whatsapp', '/chat', '/chat/telegram', '/w', '/w/site', '/master', '/master/threads']) {
    assert.match(ruleFor(path).to, /^https:\/\/shabashka-zvkc\.onrender\.com\//, path);
  }
});
