// Страница «Вакансии из поста» — /podborka?v=12,13,14 (см. src/podborka.js). На неё ведёт карточка
// под выпуском в Threads: там ровно те объявления, что в посте, и в том же порядке, с номерами.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { arrange, localPhone, podborkaMeta, readIds } from '../src/podborka.js';
import { landingHtml } from '../netlify/lib/landingHtml.js';

const read = (query) => readIds(new URLSearchParams(query));

test('v — вакансии, o — заказы; мусор и повторы отбрасываем', () => {
  assert.deepEqual(read('v=9564,9526,9511'), { kind: 'vacancies', ids: [9564, 9526, 9511] });
  assert.deepEqual(read('o=1577,1576&utm_source=threads'), { kind: 'orders', ids: [1577, 1576] });
  assert.deepEqual(read('v=12,абв,12,-3,0,1.5,,13').ids, [12, 13]);
  assert.deepEqual(read('').ids, []);
  assert.equal(read(`v=${Array.from({ length: 50 }, (_, i) => i + 1).join(',')}`).ids.length, 10);
});

test('порядок и номера — как в посте, закрытые видно', () => {
  const items = [
    { id: 13, status: 'open' },
    { id: 12, status: 'closed' },
    { id: 11, status: 'open' },
  ];
  assert.deepEqual(
    arrange([11, 12, 13, 14], items).map(({ n, id, item }) => [n, id, item && item.id]),
    [
      [1, 11, 11],
      [2, 12, null],
      [3, 13, 13],
      [4, 14, null],
    ]
  );
});

test('номер показываем так, как его набирают', () => {
  assert.equal(localPhone('+996555123456'), '0555 123 456');
  assert.equal(localPhone('+77051234567'), '+77051234567');
  assert.equal(localPhone(null), '');
});

// По этому заголовку Threads, Telegram и WhatsApp рисуют карточку ссылки.
test('в карточке ссылки — что внутри, а не заголовок главной', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const [kind, word] of [['vacancies', 'вакансий'], ['orders', 'заказов']]) {
    const html = landingHtml(index, { landing: podborkaMeta(kind), url: 'https://xn--80aaac0cyed.com/podborka', noindex: true });
    assert.match(html, new RegExp(`<meta property="og:title" content="Номера и условия ${word} из поста — Шабашка"`));
    assert.match(html, /<meta name="robots" content="noindex" \/>/);
  }
});
