// Номер в карточке — только тот, что стоит в самом объявлении (settlePhones в
// src/telegram/extract.js). До 21 декабря 2026 его брали таким, каким переписала модель, и с текстом
// не сверяли; из двух номеров модель чаще брала первый — «звонить», а кнопка на сайте — WhatsApp.
// Номера придуманные.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

process.env.GROQ_API_KEY = 'ключ-для-теста';
process.env.GROQ_DAILY_TOKENS = '10000000';
delete process.env.FALLBACK_API_URL;

const requireSrc = install({
  [at('categoriesRepo.js')]: { listNames: async () => ['Общепит', 'Другое'] },
  [at('telegram/notify.js')]: { ADMIN_IDS: new Set(['1']), isAllowed: () => true, notifyAdmins: async () => {} },
});

let answer = {};
global.fetch = async () => ({
  ok: true,
  status: 200,
  headers: { get: (name) => ({ 'x-ratelimit-remaining-tokens': '8000', 'x-ratelimit-reset-tokens': '1s' })[name] ?? null },
  json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: { total_tokens: 4000 } }),
});

const extract = requireSrc('telegram/extract.js');
const cook = (phone, title = 'Повар') => ({ is_listing: true, listing_type: 'vacancy', title, description: `${title} в кафе`, city: 'Бишкек', phone });
const read = (text, ...listings) => {
  answer = { listings };
  return extract.fromText(text);
};

test('модель ошиблась цифрой — номер берём из объявления', async () => {
  const [one] = await read('Нужен повар в кафе, 0700 123 456', cook('+996700123457'));
  assert.equal(one.phone, '+996700123456');
  assert.doesNotMatch(one.description, /Тел/, 'номер один — приписывать нечего');
});

test('номера в тексте нет — придуманный моделью на сайт не идёт', async () => {
  const [one] = await read('Требуется повар. Писать на Вотсап до 21:00 +99655501', cook('+996099655501'));
  assert.equal(one.phone, null);
  const [two] = await read('Требуется повар, адрес Киевская 12345678', cook('+996700123456'));
  assert.equal(two.phone, null);
});

test('номер записан необычно, но модель его прочла верно — оставляем', async () => {
  const [one] = await read('Требуется повар, тел 0700*123*456', cook('0700123456'));
  assert.equal(one.phone, '+996700123456');
});

test('номеров два: в карточку — WhatsApp, второй — в описание', async () => {
  const [one] = await read('Повар керек, байланыш номер 0507123456, ватсап номер 0990654321', cook('+996507123456'));
  assert.equal(one.phone, '+996990654321');
  assert.equal(one.description, 'Повар в кафе\nТел.: 0507 123 456');

  // Второй уже есть в описании — не повторяем; WhatsApp не назван — верим модели.
  const [two] = await read('Нужен повар 0551 123 456, 0557 123 456', { ...cook('0557123456'), description: 'Повар, 0551123456' });
  assert.equal(two.phone, '+996557123456');
  assert.equal(two.description, 'Повар, 0551123456');
});

test('объявлений несколько: у каждого свой номер, опечатку правим, чужой не приписываем', async () => {
  const list = await read(
    'Повар — 0555 123 456. Официант — 0700 111 222. Кассир, звоните.',
    cook('+996555123465'),
    cook('0700111222', 'Официант'),
    cook('+996990000000', 'Кассир')
  );
  assert.deepEqual(list.map((l) => l.phone), ['+996555123456', '+996700111222', null]);
  assert.doesNotMatch(list[0].description, /Тел/);
});
