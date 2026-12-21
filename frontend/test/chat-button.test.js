// Под постом в Threads нажимается только карточка, а в Instagram — только шапка профиля. Пост зовёт
// в WhatsApp-группу, человек попадает на страницу сайта — а там была лишь кнопка канала, где писать
// нельзя. 22 декабря 2026 люди писали, что не могут зайти в группу.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('на страницах, куда ведут посты, есть кнопка WhatsApp-группы', () => {
  for (const page of ['VacancyDetail', 'OrderDetail', 'Day', 'Podborka']) {
    assert.match(read(`pages/${page}.jsx`), /<ChatButton\b/, page);
  }
});

test('кнопка ведёт в группу, а не в канал, и так и называется', () => {
  const [, button] = read('components/GroupButtons.jsx').match(/export function ChatButton([\s\S]*?)\n}\n/) || [];
  assert.ok(button, 'ChatButton есть');
  assert.match(button, /api\.chatUrl\('site'\)/);
  assert.match(button, /группе WhatsApp/);
  assert.doesNotMatch(button, /канал/i);
});
