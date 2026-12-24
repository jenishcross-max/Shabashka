// Подписи к постам (см. src/social/video.js).
//
// Два разных ограничения. В Instagram подпись длинная, но ссылки в ней не
// кликабельны — поэтому там адрес объявления и зов в шапку профиля. В Threads пост не
// длиннее 500 знаков, причём эмодзи считаются байтами UTF-8, то есть за четыре;
// зато ссылка работает, и адрес объявления идёт прямо в тексте.
//
// И отдельно — разнообразие. Одинаковый хвост под сотней постов подряд вместе с
// одинаковым макетом и есть то, по чему площадка отличает рассылку от живого
// аккаунта, а вместе с ним уходят и просмотры.
const test = require('node:test');
const assert = require('node:assert/strict');

const video = require('../src/social/video');
const { forPost, phonesIn } = require('../src/phone');

const parsed = {
  title: 'Нужен сантехник',
  description: 'Поменять смеситель в квартире, инструмент свой',
  category: 'Сантехника',
  city: 'Бишкек',
  budget: 2000,
  phone: '+996700111222',
};
const item = { parsed, listingType: 'order', siteLink: 'шабашка.com/orders/12' };

test('в подписи есть всё, по чему на объявление откликаются', () => {
  const text = video.caption([item], null, {});
  assert.match(text, /Нужен сантехник/);
  assert.match(text, /Сантехника · Бишкек/);
  assert.match(text, /2 000 сом/, 'цена с разрядами, а не «2000»');
  assert.match(text, /шабашка\.com\/orders\/12/);
  assert.match(text, /#шабашка/);
  assert.doesNotMatch(text, /🧵/, 'в обычном ролике в Threads не зовём');
});

// Владелец, 21.12.2026: «писать номер не нужно… я удаляю видео, которое может в будущем набирать
// просмотры». Номер — на сайте, там его закрывают вместе с вакансией.
test('номер в постах — на сайте, а у платной рекламы — прямо в тексте', () => {
  const noPhone = { ...parsed, ...forPost({ ...parsed, description: 'Инструмент свой. Тел.: 0700 111 222' }) };
  const plain = { ...item, parsed: noPhone };
  for (let i = 0; i < 30; i += 1) {
    const text = video.caption([plain], null, {});
    assert.deepEqual(phonesIn(text), [], text);
    assert.match(text, /\nИнструмент свой\.\n📞 Номер — на сайте: шабашка\.com\/orders\/12\n/);
    assert.doesNotMatch(text, /номеру выше/);
  }
  const post = video.threadsText(noPhone, 'order', 'шабашка.com/orders/12');
  assert.deepEqual(phonesIn(post), [], post);
  assert.match(post, /\n📞 Номер — по ссылке ниже\n\nИнструмент свой\.\n\nшабашка\.com\/orders\/12$/);

  assert.match(video.caption([item], null, { ad: true }), /📞 \+996700111222/);
  assert.match(video.threadsText(parsed, 'order', 'шабашка.com/orders/12', { ad: true }), /📞 \+996700111222/);
  // Номера в объявлении не было — и обещать его нечего.
  const none = forPost({ ...parsed, phone: null });
  assert.doesNotMatch(video.threadsText(none, 'order', 'шабашка.com/orders/12'), /📞/);
  assert.match(video.caption([{ ...item, parsed: none }], null, {}), /\nшабашка\.com\/orders\/12\n/);
});

// Владелец, 25.12.2026: «если ваше объявление выложили, то как его удалить» — чтобы было видно.
test('в подписи Instagram сказано, как убрать своё объявление, а у платной рекламы этого нет', () => {
  assert.match(video.caption([item], null, {}), /Объявление ваше, а вы его не давали\? Убрать: шабашка\.com\/ubrat/);
  assert.doesNotMatch(video.caption([item], null, { ad: true }), /ubrat/);
});

test('рубрика зовёт в Threads сразу после сайта', () => {
  const text = video.caption([item], null, { cta: 'все заказы на сайте', crosspost: '🧵 В Threads: @ник' });
  assert.match(text, /Все заказы на сайте — Шабашка\.com, ссылка в шапке профиля\.\n🧵 В Threads: @ник\n/);
});

test('хвост из тегов не повторяется слово в слово от поста к посту', () => {
  const tails = new Set();
  for (let i = 0; i < 30; i += 1) tails.add(video.caption([item], null, {}).split('\n').pop());
  assert.ok(tails.size > 1, 'набор тегов собирается заново каждый раз');
  for (const tail of tails) {
    assert.match(tail, /#шабашка/, 'постоянные теги на месте');
    assert.match(tail, /#подработкабишкек/);
    const tags = tail.split(' ');
    assert.equal(new Set(tags).size, tags.length, 'теги не повторяются внутри поста');
    assert.ok(tags.length <= 6, `тегов не больше шести, а вышло ${tags.length}`);
  }
});

test('концовка тоже вразнобой, но всегда зовёт в шапку профиля', () => {
  const lines = new Set();
  for (let i = 0; i < 30; i += 1) {
    const rows = video.caption([item], null, {}).split('\n');
    lines.add(rows.find((row) => row.includes('Шабашка.com')) || '');
  }
  assert.ok(lines.size > 1);
  for (const line of lines) assert.match(line, /Шабашка\.com/);
});

test('у объявления с доски свои теги — по «подработке» туда приходили не те', () => {
  const tail = video
    .caption([{ ...item, listingType: 'board', parsed: { ...parsed, title: 'Продаю дом' } }], null, {})
    .split('\n')
    .pop();
  assert.match(tail, /#объявлениябишкек/);
  assert.ok(!/#подработкабишкек/.test(tail), tail);
});

test('автор трека называется обязательно — это условие лицензии', () => {
  const credit = '♪ Hyperfun — Kevin MacLeod (incompetech.com), фрагмент';
  assert.match(video.caption([item], credit, {}), /Kevin MacLeod/);
});

test('описание ужимается, когда объявлений в ролике много', () => {
  const long = { ...item, parsed: { ...parsed, description: 'очень подробно. '.repeat(80) } };
  const five = video.caption([long, long, long, long, long], null, {});
  assert.ok(five.length < 2200, `в подпись Instagram влезает 2200 знаков, а вышло ${five.length}`);
});

test('пост в Threads укладывается в 500 знаков, считая эмодзи за четыре', () => {
  const long = { ...parsed, description: 'Очень подробное описание работы. '.repeat(30) };
  const text = video.threadsText(long, 'order', 'шабашка.com/orders/12');
  let weight = 0;
  for (const ch of text) weight += ch.codePointAt(0) > 0xffff ? Buffer.byteLength(ch) : 1;
  assert.ok(weight <= 500, `вес поста ${weight}`);
  assert.match(text, /шабашка\.com\/orders\/12/, 'адрес обязан остаться');
  assert.match(text, /…/, 'обрезанное описание кончается многоточием, а не обрубком');
});

test('короткое объявление в Threads не режется', () => {
  const text = video.threadsText({ ...parsed, description: 'Коротко и ясно' }, 'vacancy', 'шабашка.com/vacancies/3');
  assert.match(text, /Коротко и ясно/);
  assert.ok(!/…/.test(text));
});

test('повтор в Threads начинается с «🔁 Снова ищут» (аудит 10.12, п.8)', () => {
  const text = video.threadsText(parsed, 'vacancy', 'шабашка.com/vacancies/3', {
    repeat: '🔁 Снова ищут · впервые 6 дек.',
  });
  assert.ok(text.startsWith('🔁 Снова ищут · впервые 6 дек.\n'), text);
});

test('по умолчанию реклама выходит без пометки — так решил владелец', () => {
  assert.equal(video.adLine(), '');
  const text = video.threadsText(parsed, 'vacancy', 'шабашка.com/vacancies/3', { ad: true });
  assert.ok(!text.includes('Реклама'), text);
});

test('пометку рекламы и тег можно выключить словом off — Render не всегда даёт пустое значение', () => {
  const saved = { ...process.env };
  const { optional } = video;
  for (const value of ['off', 'OFF', 'none', 'нет', '-', '']) {
    process.env.AD_LABEL = value;
    assert.equal(optional('AD_LABEL', 'Реклама'), '', `«${value}» выключает`);
  }
  process.env.AD_LABEL = 'Жарнама';
  assert.equal(optional('AD_LABEL', 'Реклама'), 'Жарнама', 'своё слово берётся как есть');
  delete process.env.AD_LABEL;
  assert.equal(optional('AD_LABEL', 'Реклама'), 'Реклама', 'не задано — по умолчанию');
  process.env = saved;
});

test('студенческое объявление названо так первой строкой — и в Instagram, и в Threads', () => {
  const studentItem = { ...item, listingType: 'vacancy', parsed: { ...parsed, for_students: true } };
  const caption = video.caption([studentItem], null, {});
  assert.match(caption, /^📋 Вакансии для студентов/, 'шапка подписи — название выпуска');
  assert.match(caption, /🎓 Вакансия для студентов: Нужен сантехник/);
  assert.match(caption, /#работадлястудентов|#подработкадлястудентов|#студентыбишкек/);
  assert.match(video.threadsText(studentItem.parsed, 'vacancy', 'шабашка.com/v/1'), /^🎓 Вакансия для студентов/);
  assert.match(video.threadsText({ ...parsed, for_students: true }, 'order', ''), /^🎓 Подработка для студентов/);
  assert.doesNotMatch(video.caption([item], null, {}), /студент/, 'обычное — без пометки');
});

test('зов подписаться — следом за зовом на сайт, и только когда его дали', () => {
  const text = video.caption([item], null, { follow: '🔔 Подпишись — каждый день 60+ новых вакансий и подработок' });
  assert.match(text, /ссылка в шапке профиля\.\n🔔 Подпишись — каждый день 60\+/);
  assert.doesNotMatch(video.caption([item], null, {}), /🔔/);
});
