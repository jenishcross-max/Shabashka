// Ссылка на WhatsApp-группу для каждого места (см. src/waChat.js). 22 декабря 2026 люди писали,
// что не могут зайти в группу: в Threads адрес «шабашка.com/chat/threads» не нажимается.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chatUrl } = require('../src/waChat');

const SITE = 'https://xn--80aaac0cyed.com';
const GROUP = 'https://chat.whatsapp.com/ABCdef123456789';

test('в Threads — сама ссылка группы: латинский адрес там нажимается, шабашка.com — нет', () => {
  assert.equal(chatUrl(SITE, GROUP, 'threads'), GROUP);
  assert.equal(chatUrl('', GROUP, 'threads'), GROUP, 'адрес сайта ей не нужен');
});

test('в остальных местах — через сайт, переход виден в сводке', () => {
  assert.equal(chatUrl(SITE, GROUP, 'telegram'), `${SITE}/chat/telegram`);
  assert.equal(chatUrl(SITE, GROUP), `${SITE}/chat`, 'короткий — его набирают руками');
});

test('группы нет — ссылки нет', () => {
  for (const from of ['threads', 'telegram', '']) assert.equal(chatUrl(SITE, '', from), '');
  assert.equal(chatUrl('', GROUP, 'telegram'), '');
});
