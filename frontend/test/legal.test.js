// Условия, политика и предупреждения у объявлений. Законы, на которые опираемся, —
// docs/research/2026-12-24-zakony.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const words = (file) => read(file).replace(/\{' '\}/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const terms = words('src/pages/Terms.jsx');
const privacy = words('src/pages/Privacy.jsx');

// До 24.12.2026 в политике стоял адрес на домене, которого нет: просьбы убрать данные не доходили.
test('почта одна и та же в подвале, условиях и политике, и не на домене, которого нет', () => {
  const files = ['src/components/Footer.jsx', 'src/pages/Terms.jsx', 'src/pages/Privacy.jsx'];
  const mails = new Set(files.flatMap((file) => read(file).match(/[\w.+-]+@[\w-]+\.\w+/g)));
  assert.equal(mails.size, 1, [...mails].join(', '));
  assert.doesNotMatch([...mails][0], /@shabashka\.kg$/);
});

test('у каждого объявления сказано, что мы только сводим людей и за работу не отвечаем', () => {
  const note = words('src/components/SafetyNote.jsx');
  assert.match(note, /только сводит людей/);
  assert.match(note, /не отвечает за работу, оплату и сроки/);
  assert.match(note, /[Пп]роверьте/);
  assert.match(words('src/components/FindMaster.jsx'), /за работу не отвечаем/);
});

test('людей «проверенными» не называем: личность и качество мы не проверяем', () => {
  const card = read('src/components/ListingCard.jsx').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(card, /Проверено/);
  assert.match(terms, /не проверяем личность/);
});

// Владелец, 24.12.2026: «написать, что это бета-тест, чтобы высокую ответственность не брать».
test('услуги в тестовом режиме: так сказано на каждой их странице и в условиях', () => {
  assert.match(words('src/components/BetaNote.jsx'), /Тестовый режим/);
  for (const file of ['components/ServiceTabs', 'pages/NewService', 'pages/Master']) assert.match(read(`src/${file}.jsx`), /<BetaNote/, file);
  assert.match(words('src/components/FindMaster.jsx'), /в тестовом режиме/);
  assert.match(read('src/pages/AdDetail.jsx'), /<SafetyNote[^>]* testing=\{isService\}/);
  assert.match(terms, /«Услуги»[^.]*«Нужен мастер»[^.]*тестовом режиме/);
  assert.match(terms, /Права, которые даёт вам закон, эти условия не отменяют/);
});

test('условия: жалоба — пять рабочих дней, о переменах предупреждаем за 30 дней', () => {
  assert.match(terms, /пяти рабочих дней/);
  assert.match(terms, /за 30 дней/);
});

// Цифровой кодекс, 114: о новых условиях — за месяц. Тем, кто уже с нами, старые действуют до даты в подвале.
test('о новых условиях сказано в подвале, дата — та же, что в условиях и политике, и не раньше чем через 30 дней', () => {
  const [, from] = read('src/components/Footer.jsx').match(/NEW_TERMS = '([\d-]+)'/);
  const day = new Date(from).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(' г.', '');
  assert.ok(terms.includes(`с ${day} года`), day);
  assert.ok(privacy.includes(`с ${day} года`), day);
  assert.ok(words('src/components/Footer.jsx').includes(`с ${day} года`), day);
  assert.ok(new Date(from) - new Date('2026-12-24') >= 30 * 86400000);
});

test('политика называет всё, чем сайт на самом деле пользуется', () => {
  assert.match(read('index.html'), /webvisor: true/);
  assert.match(privacy, /Яндекс Метрик/);
  assert.match(privacy, /запис\S+ действий/);
  for (const what of [/открытых чат/, /WhatsApp/, /Telegram/, /Google/, /за пределами Кыргызстана/, /семи рабочих дней/, /90 дней/]) assert.match(privacy, what);
});

// Владелец, 24.12.2026: новые услуги сразу публикуем в соцсетях, и мастера об этом надо предупредить.
test('о соцсетях мастер узнаёт до отправки и может отказаться; то же — в условиях и политике', () => {
  const form = words('src/pages/NewService.jsx');
  assert.match(form, /Telegram, WhatsApp, Threads и Instagram/);
  assert.match(form, /без номера и без фото/);
  assert.match(read('src/pages/NewService.jsx'), /type="checkbox"[^>]*share_ok/);
  assert.match(terms, /нов\S+ услуг\S*[^.]*соцсет/);
  assert.match(privacy, /[Уу]слуг\S*[^.]*соцсет[^.]*без номера/);
});

// Владелец, 25.12.2026: «памятку, чтобы было прям видно: если ваше объявление выложили, то как его удалить».
test('«Как убрать объявление» видно в подвале, у объявлений из чатов и в «Вакансиях дня»', () => {
  for (const file of ['components/Footer', 'components/SafetyNote', 'pages/Day']) assert.match(read(`src/${file}.jsx`), /to="\/ubrat"/, file);
  const page = words('src/pages/Remove.jsx');
  assert.match(page, /из открытых групп/, 'откуда у нас номер');
  assert.match(page, /30 дней не берём/, 'что будет завтра');
  assert.match(page, /удаляет только админ/, 'чего мы не можем');
  assert.ok(read('src/components/Footer.jsx').includes(read('src/pages/Remove.jsx').match(/[\w.+-]+@[\w-]+\.\w+/)[0]), 'почта та же');
});
