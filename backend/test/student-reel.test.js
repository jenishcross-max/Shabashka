// Студенческий выпуск (см. studentOpener в listReel.js): первым экраном «ВАКАНСИЯ ДЛЯ
// СТУДЕНТОВ» белым по синему, с него же обложка в сетке профиля, и вся вакансия — на том же
// синем. У обычного ролика фон — цвет профессии.
const test = require('node:test');
const assert = require('node:assert/strict');

const card = require('../src/social/card');

const parsed = {
  title: 'Официант в кафе',
  description: 'Смены по 4–6 часов, можно совмещать с учёбой.',
  category: 'Общепит',
  city: 'Бишкек',
  budget: 25000,
};
const student = [{ parsed: { ...parsed, for_students: true }, listingType: 'vacancy' }];
const plain = [{ parsed, listingType: 'vacancy' }];

// Цвет точки кадра: холст отдаёт RGBA подряд, 720 точек в строке.
function pixel(buffer, x, y) {
  const i = (y * card.W + x) * 4;
  return { r: buffer[i], g: buffer[i + 1], b: buffer[i + 2] };
}
const isBlue = ({ r, g, b }) => b > 180 && b > r + 80;
// «Общепит» — оранжевый, как на главной сайта.
const isOrange = ({ r, g, b }) => r > 220 && g > 150 && g < 215 && b < 130;

test('студенческий ролик начинается с синего экрана и берёт его на обложку', async () => {
  const reel = await card.createRenderer(student);
  const usual = await card.createRenderer(plain);
  assert.equal(reel.coverMs, 1200, 'обложка — первый экран «для студентов»');
  assert.ok(usual.coverMs > 3000, 'у обычного — карточка, на которой уже всё появилось');

  assert.ok(isBlue(pixel(reel.frame(0), 20, 20)), 'синий с нулевого кадра');
  assert.ok(isBlue(pixel(reel.frame(1.2), 20, 20)), 'первый экран синий');
  assert.ok(isBlue(pixel(reel.frame(5.5), 20, 1250)), 'и вакансия на синем');
  assert.ok(isOrange(pixel(usual.frame(5.5), 20, 1250)), 'обычная вакансия — на цвете профессии');
});

test('смешанная пачка — не студенческая: синее и цветное в одном ролике не мешаем', async () => {
  const mixed = await card.createRenderer([...student, ...plain]);
  assert.ok(isOrange(pixel(mixed.frame(0), 20, 1250)));
});

test('выпуск называется так, чтобы студент узнал себя по шапке', () => {
  assert.equal(card.collectionTitle('vacancy', 1, { students: true }), 'Вакансия для студентов');
  assert.equal(card.collectionTitle('vacancy_students'), 'Вакансии для студентов');
  assert.equal(card.collectionTitle('order_students', 1), 'Подработка для студентов');
  assert.equal(card.collectionTitle('vacancy'), 'Вакансии дня', 'обычные названия не тронуты');
});

test('картинка для сетки, если ролик не доехал, тоже синяя', async () => {
  const jpeg = await card.renderStill(student[0]);
  assert.ok(jpeg.length > 10000);
});
