// Заголовки безопасности сайта (netlify.toml). Без frame-ancestors чужая страница могла показать
// Шабашку внутри себя и подставить свои кнопки поверх наших. Вебвизор Метрики показывает сайт в
// рамке сам — его адреса разрешены (yandex.ru/support/metrica, «Вебвизор»).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const TOML = readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8');
const block = TOML.split('[[headers]]').find((part) => /for = "\/\*"/.test(part)) || '';
const header = (name) => (new RegExp(`${name} = "([^"]+)"`).exec(block) || [])[1];

test('на всех страницах — запрет чужих рамок, но не для вебвизора', () => {
  const csp = header('Content-Security-Policy');
  assert.match(csp, /^frame-ancestors 'self' /);
  for (const host of ['https://webvisor.com', 'https://*.webvisor.com', 'https://metrika.yandex.ru']) {
    assert.ok(csp.split(' ').includes(host), host);
  }
  // Другие правила (откуда грузить скрипты) сломали бы Метрику и вход через Google.
  assert.doesNotMatch(csp, /;|script-src|default-src/);
  assert.equal(header('X-Frame-Options'), undefined, 'он закрыл бы и вебвизор');
});

test('тип файла не угадывать, адрес страницы чужим сайтам не отдавать', () => {
  assert.equal(header('X-Content-Type-Options'), 'nosniff');
  assert.equal(header('Referrer-Policy'), 'strict-origin-when-cross-origin');
});
