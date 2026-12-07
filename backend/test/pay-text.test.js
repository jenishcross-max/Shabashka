// Сумма в постах (src/salaryUnit.js) — та же, что на карточке сайта. До 6 декабря
// 2026 в посте стояло «💰 2 500 сом (от)» — месяц это или день, человек гадал, — а
// ошибка разбора выходила как «💰 20 сом» (ревью, docs/research/2026-12-03-audit.md).
const test = require('node:test');
const assert = require('node:assert/strict');

const salaryUnit = require('../src/salaryUnit');
const video = require('../src/social/video');
const { money } = require('../src/money');

test('вакансия: меньше 5 000 — за день, меньше 300 — суммы как будто нет', () => {
  assert.equal(salaryUnit.payText('vacancy', 2500), `от ${money(2500)} сом в день`);
  assert.equal(salaryUnit.payText('vacancy', 40000), `от ${money(40000)} сом`);
  assert.equal(salaryUnit.payText('vacancy', 40000, 50000), `${money(40000)}–${money(50000)} сом`);
  assert.equal(salaryUnit.payText('vacancy', 1500, 2000), `${money(1500)}–${money(2000)} сом в день`);
  assert.equal(salaryUnit.payText('vacancy', 40000, 40000), `от ${money(40000)} сом`);
  // Мусор в одной из границ не превращает вилку в «20–40 000 сом».
  assert.equal(salaryUnit.payText('vacancy', 20, 40000), `до ${money(40000)} сом`);
  for (const junk of [20, 0, null, undefined, '']) assert.equal(salaryUnit.payText('vacancy', junk), '');
});

test('заказ — сумма целиком, мусор меньше 300 не показываем; у объявления цена любая', () => {
  assert.equal(salaryUnit.payText('order', 1500), `${money(1500)} сом`);
  assert.equal(salaryUnit.payText('order', 26), '');
  assert.equal(salaryUnit.payText('board', 100), '100 сом', '«капучино 100 сом» — обычная цена');
  assert.equal(salaryUnit.payText('board', 4200000), `${money(4200000)} сом`);
  assert.equal(salaryUnit.payText('board', null), '');
});

test('подпись Instagram и пост Threads говорят одно и то же', () => {
  const texts = (listingType, budget) => {
    const parsed = { title: 'Грузчик', description: 'На склад', category: 'Склад и грузчики', city: 'Бишкек', budget };
    return [
      video.caption([{ parsed, listingType, siteLink: 'шабашка.com/vacancies/1' }], null, {}),
      video.threadsText(parsed, listingType, 'шабашка.com/vacancies/1'),
    ];
  };
  for (const text of texts('vacancy', 2500)) assert.match(text, /💰 от 2 500 сом в день\n/);
  for (const text of texts('vacancy', 45000)) assert.match(text, /💰 от 45 000 сом\n/);
  for (const text of texts('order', 1500)) assert.match(text, /💰 1 500 сом\n/);
  for (const text of [...texts('vacancy', 20), ...texts('order', 26)]) assert.doesNotMatch(text, /💰|сом/);
});
