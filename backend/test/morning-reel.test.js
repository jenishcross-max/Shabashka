// «☕ Утро на Шабашке» в Instagram (аудит 10 декабря 2026). В Threads утренний
// топ — текстовый пост: пять сумм видны сразу, и подборки там собирают втрое
// больше одиночных постов. В Instagram тот же выпуск уходил обычным роликом —
// одна карточка за раз, первая сумма только ко второй секунде, обложка как у
// двадцати других роликов дня, а слов «Утро на Шабашке» не было ни на кадре, ни
// в подписи. Теперь у утреннего ролика свой первый кадр: весь топ списком с
// нулевого кадра, он же обложка в сетке; карточки короче; подпись начинается
// той же шапкой, что в Threads; запасная карусель открывается тем же списком.
const test = require('node:test');
const assert = require('node:assert/strict');

const card = require('../src/social/card');
const video = require('../src/social/video');

const vacancy = (title, budget) => ({
  parsed: { title, category: 'Транспорт', city: 'Бишкек', budget, phone: '+996700111222', description: 'График 5/2.' },
  listingType: 'vacancy',
});
const items = [
  vacancy('Курьер с личным авто (Аманат)', 60000),
  vacancy('Медсестра в стоматологию', 45000),
  vacancy('Продавец-консультант в магазин', 20000),
  vacancy('Продавец овощей и фруктов', 2000),
  vacancy('Мойщик в автомойку', 2000),
];
const morning = {
  day: '10 декабря',
  head: 'Топ-5 вакансий дня по зарплате',
  rows: [
    { pay: 'от 60 000 сом', title: 'Курьер с личным авто (Аманат)' },
    { pay: 'от 45 000 сом', title: 'Медсестра в стоматологию' },
    { pay: 'от 20 000 сом', title: 'Продавец-консультант в магазин' },
    { pay: '2 000 сом в день', title: 'Продавец овощей и фруктов' },
    { pay: '2 000 сом в день', title: 'Мойщик в автомойку' },
  ],
  note: '+21 новая вакансия за сутки',
};
const opts = { morning, collection: 'Топ-5 по зарплате', day: '10 декабря', cta: 'все вакансии на сайте' };

// Цвет точки кадра: холст отдаёт RGBA подряд, 720 точек в строке.
function pixel(buffer, x, y) {
  const i = (y * card.W + x) * 4;
  return { r: buffer[i], g: buffer[i + 1], b: buffer[i + 2] };
}
const isCoffee = ({ r, g, b }) => r < 110 && g < 90 && b < 80 && r >= b;
const isPaper = ({ r, g, b }) => r > 220 && g > 220 && b > 210;
// Суммы набраны янтарным — по ним и видно, что список уже на кадре.
const isAmber = ({ r, g, b }) => r > 200 && g > 130 && g < 215 && b < 130;
function amberIn(buffer, top, bottom) {
  let n = 0;
  for (let y = top; y < bottom; y += 2) for (let x = 0; x < card.W; x += 2) if (isAmber(pixel(buffer, x, y))) n += 1;
  return n;
}

test('утренний ролик открывается списком: все суммы видны с нулевого кадра', () => {
  const reel = card.createRenderer(items, opts);
  assert.ok(isCoffee(pixel(reel.frame(0), 20, 20)), 'свой «кофейный» фон, не кремовая бумага');
  // Ряды списка — середина кадра (в точках холста 720×1280).
  const atZero = amberIn(reel.frame(0), 380, 1000);
  const atCover = amberIn(reel.frame(reel.coverMs / 1000), 380, 1000);
  assert.ok(atZero > 500, `суммы на нулевом кадре: ${atZero}`);
  assert.ok(atZero >= atCover * 0.9, `на нулевом кадре не меньше, чем на обложке: ${atZero} против ${atCover}`);
});

test('обложка — кадр-список, а карточки после него короче обычных', () => {
  const reel = card.createRenderer(items, opts);
  const usual = card.createRenderer(items, { collection: 'Топ-5 по зарплате' });
  assert.ok(reel.coverMs < card.MORNING_SECONDS * 1000, 'обложку берём с кадра-списка');
  assert.ok(isCoffee(pixel(reel.frame(reel.coverMs / 1000), 20, 20)));
  assert.ok(reel.seconds <= 28, `утренний ролик не длиннее 28 с, а вышло ${reel.seconds}`);
  assert.ok(reel.seconds < usual.seconds, 'короче прежнего, хотя добавился кадр-список');
  assert.equal(usual.coverMs, card.COVER_AT * 1000, 'остальные ролики не тронуты');
  // Первая карточка после списка — на прежней бумаге.
  assert.ok(isPaper(pixel(reel.frame(card.MORNING_SECONDS + 3.0), 20, 1250)));
});

test('три строки вместо пяти — список не разваливается', () => {
  const three = { ...morning, rows: morning.rows.slice(0, 3), head: 'Топ-3 вакансии дня по зарплате', note: '' };
  const reel = card.createRenderer(items.slice(0, 3), { ...opts, morning: three });
  assert.ok(amberIn(reel.frame(0), 380, 1000) > 300);
});

test('подпись начинается той же шапкой, что утренний пост в Threads', () => {
  const text = video.caption(items, null, { ...opts, crosspost: '🧵 Threads: @ник' });
  assert.match(text, /^☕ Утро на Шабашке · 10 декабря\n💰 Топ-5 вакансий дня по зарплате\n\n1\. /);
  assert.doesNotMatch(text, /📋/, 'шапки обычного выпуска нет');
  assert.match(text, /\+996700111222/, 'телефоны на месте');
  const tags = text.split('\n').pop().split(' ');
  assert.equal(tags[0], '#утронашабашке', 'свой тег выпуска — первым');
  assert.ok(tags.includes('#шабашка'));
  assert.ok(tags.length <= 6, `тегов не больше шести: ${tags.join(' ')}`);
  assert.ok(text.length <= 2200, `Instagram берёт до 2200 знаков, а вышло ${text.length}`);
});

test('обычная подпись не изменилась', () => {
  const text = video.caption(items, null, { collection: 'Топ-5 по зарплате', day: '10 декабря' });
  assert.match(text, /^📋 Топ-5 по зарплате · 10 декабря\n/);
  assert.doesNotMatch(text, /утронашабашке/);
});

test('кадр-список картинкой 4:5 — первый слайд запасной карусели', async () => {
  const jpeg = await card.renderMorningStill(morning);
  assert.ok(jpeg.length > 10000);
  assert.equal(jpeg[0], 0xff, 'JPEG');
  assert.equal(jpeg[1], 0xd8);
});

// В списке «сумма — должность» слово «Требуется» в каждой строке — шум: оно
// съедает место, и длинная должность обрезается многоточием раньше времени.
test('в строке списка — должность без «Требуется» и «Нужен»', () => {
  assert.equal(card.listTitle('Требуется Медсестра в стоматологию'), 'Медсестра в стоматологию');
  assert.equal(card.listTitle('Требуются курьеры с личным авто'), 'Курьеры с личным авто');
  assert.equal(card.listTitle('Срочно требуется повар!'), 'Повар!');
  assert.equal(card.listTitle('СРОЧНО! Нужны грузчики'), 'Грузчики');
  assert.equal(card.listTitle('Ищем бариста в кофейню'), 'Бариста в кофейню');
  assert.equal(card.listTitle('Сварщик'), 'Сварщик', 'без приставки — как есть');
  assert.equal(card.listTitle('Требуется'), 'Требуется', 'от названия должно что-то остаться');
});

test('на обложке подсвечена первая строка', () => {
  assert.ok(card.MORNING_COVER_AT < card.MORNING_SECONDS / 5, 'подсветка ещё на первой строке');
});

// 16 декабря 2026: тот же кадр-список — у «🌙 Вечера» (оплата за день) и у
// «🧰 Подработки на сегодня». Цвет у каждого свой, чтобы выпуски различались в сетке.
const evening = { ...morning, look: 'evening', head: 'Топ-5 с оплатой за день', note: '' };
const dayOrders = { ...morning, look: 'orders', head: '5 свежих заказов', note: '' };

test('вечер и подработка — тот же список, но свой цвет', () => {
  const bg = (m) => {
    const frame = card.createRenderer(items, { ...opts, morning: m }).frame(0);
    assert.ok(amberIn(frame, 380, 1000) > 500, `${m.look}: суммы на нулевом кадре`);
    return pixel(frame, 20, 20);
  };
  const night = bg(evening);
  const green = bg(dayOrders);
  assert.ok(night.b > night.r && night.b > night.g, `вечер — синий, а вышел ${JSON.stringify(night)}`);
  assert.ok(green.g > green.r && green.g > green.b, `подработка — зелёная, а вышла ${JSON.stringify(green)}`);
});

test('подпись вечера и подработки — своя шапка и свой тег', () => {
  const night = video.caption(items, null, { ...opts, morning: evening });
  assert.match(night, /^🌙 Вечер на Шабашке · 10 декабря\n💰 Топ-5 с оплатой за день\n\n1\. /);
  assert.equal(night.split('\n').pop().split(' ')[0], '#вечернашабашке');
  const day = video.caption(items, null, { ...opts, morning: dayOrders });
  assert.match(day, /^🧰 Подработка на сегодня · 10 декабря\n💰 5 свежих заказов\n/);
  assert.equal(day.split('\n').pop().split(' ')[0], '#подработканасегодня');
});
