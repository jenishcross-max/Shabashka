// Ролики в виде «Плакат» (src/social/poster.js, 24 декабря 2026): сумма на первый удар музыки,
// карточка с двумя-тремя строками, «Номер — на сайте» в конце. Проверяем то, что ломалось или
// решает, досмотрят ли: первый кадр не пустой, текст не вылезает, звук стоит на движении.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createCanvas } = require('@napi-rs/canvas');

const card = require('../src/social/card');
const poster = require('../src/social/poster');
const { POSTERS, posterOf, DIR } = require('../src/social/categoryPosters');
const { ensureFonts } = require('../src/social/draw');
const categories = require('../src/defaultCategories');
const online = require('../src/onlineCategories');
const professions = require('../src/professionCategories');

const order = (extra = {}) => ({
  listingType: 'order',
  parsed: { title: 'Нужны 3 разнорабочих', description: 'Адрес: ул. Горького 10. Время: 10:00 - 18:00. Обед за наш счёт.', category: 'Стройка и разнорабочие', city: 'Бишкек', budget: 2000, ...extra },
});

function pixel(buffer, x, y) {
  const i = (y * card.W + x) * 4;
  return [buffer[i], buffer[i + 1], buffer[i + 2]];
}
const isInk = ([r, g, b]) => r < 60 && g < 50 && b < 50;
const isRed = ([r, g, b]) => r > 200 && g < 90 && b < 90;
function count(buffer, is, top, bottom) {
  let n = 0;
  for (let y = top; y < bottom; y += 2) for (let x = 0; x < card.W; x += 2) if (is(pixel(buffer, x, y))) n += 1;
  return n;
}
const ctx = () => {
  ensureFonts();
  return createCanvas(10, 10).getContext('2d');
};
const layout = (item, opts = {}) => poster.layout(ctx(), item, { head: 'Заказ дня', day: '24 декабря', ...opts });

test('первый кадр не пустой: с суммой — крутятся цифры, без суммы — название', async () => {
  const [paid, bare] = await Promise.all([card.createRenderer([order()]), card.createRenderer([order({ budget: null })])]);
  assert.ok(count(paid.frame(0), isInk, 600, 900) > 2000, 'цифры на нулевом кадре');
  assert.ok(count(bare.frame(0), isInk, 600, 900) > 1000, 'первая строка названия на нулевом кадре');
});

test('одиночное объявление — 10 секунд, пачка из трёх — 16', async () => {
  const one = await card.createRenderer([order()]);
  const three = await card.createRenderer([order(), order(), order()]);
  assert.equal(one.seconds, 10);
  assert.equal(three.seconds, 16);
  assert.equal(one.frames, 300);
  assert.ok(one.coverMs < 7000 && one.coverMs > 4000, 'обложка — карточка, а не концовка');
});

test('удар стоит ровно там, где встаёт сумма, и всё — на сетке в полудоли', async () => {
  const { cues, seconds, quiet } = await card.createRenderer([order(), order(), order()]);
  assert.deepEqual(cues.filter(([name]) => name === 'hit').map(([, at]) => at), [0.5, 5.5, 9.5]);
  for (const [name, at] of cues) {
    assert.ok(at >= 0 && at < seconds, `${name} на ${at}`);
    if (name !== 'chime') assert.equal((at * 4) % 1, 0, `${name} на ${at} — мимо доли`);
  }
  assert.deepEqual(quiet, [12.5, 13], 'музыка затихает перед концовкой');
});

test('концовка красная, и последний кадр уже цвета первого — ролик крутится по кругу без шва', async () => {
  const reel = await card.createRenderer([order()]);
  assert.ok(isRed(pixel(reel.frame(8.5), 20, 1250)));
  const [first, last] = [pixel(reel.frame(0), 20, 1270), pixel(reel.frame(reel.seconds - 1 / 30), 20, 1270)];
  assert.ok(Math.abs(first[0] - last[0]) < 45 && last[1] > 180, `${first} и ${last}`);
});

test('две вакансии одной профессии в пачке — разного цвета', async () => {
  const reel = await card.createRenderer([order(), order()]);
  assert.notDeepEqual(pixel(reel.frame(4), 20, 1250).map((v) => v >> 5), pixel(reel.frame(8.5), 20, 1250).map((v) => v >> 5));
});

test('цена — крупно и не шире полосы, какой бы ни была', () => {
  for (const budget of [500, 2000, 45000, 1500000, 120000000]) {
    const l = layout(order({ budget }));
    const digits = String(budget).length;
    assert.ok(l.big * digits * l.digit < 936, `${budget}: на крупном плане`);
    assert.ok(l.smallWidth <= 601, `${budget}: рядом с рисунком`);
  }
  assert.ok(layout(order({ budget: 2000 })).big > 300);
});

test('подпись к сумме: за день, в месяц, договорная', () => {
  const vacancy = (budget) => layout({ ...order({ budget }), listingType: 'vacancy' });
  assert.deepEqual([vacancy(1500).label, vacancy(1500).unit], ['ОПЛАТА ОТ', 'СОМ В ДЕНЬ']);
  assert.deepEqual([vacancy(40000).label, vacancy(40000).unit], ['ЗАРПЛАТА ОТ', 'СОМ']);
  assert.equal(vacancy(null).label, 'ЗАРПЛАТА ДОГОВОРНАЯ');
  assert.equal(layout(order()).label, 'ОПЛАТА');
  assert.equal(layout({ ...order(), listingType: 'board' }).label, 'ЦЕНА');
});

// Объявления приходят из чатов: название бывает и в слово, и в двадцать.
const LONG = 'Требуются разнорабочие на строительство многоэтажного дома с проживанием и трёхразовым питанием, оплата каждую неделю без задержек, смотрите подробности';
const WORD = 'Электрогазосварщик-монтажник';
test('длинное название и длинное слово помещаются на карточке', () => {
  const c = ctx();
  for (const title of [LONG, WORD, 'Повар', 'Үй тазалоочу керек']) {
    for (const budget of [2000, null]) {
      const l = layout(order({ title, budget }));
      assert.ok(l.card.height <= 1506 - 812, `${title}: высота ${l.card.height}`);
      const check = (lines, size, max) => {
        c.font = `${size}px Golos900Cyr, Golos900Ext, Golos900Lat, Golos900LatExt`;
        for (const line of lines) assert.ok(c.measureText(line).width <= max, `«${line}» шире ${max}`);
      };
      check(l.card.titleLines, l.card.titleSize, 864);
      if (!budget) {
        check(l.heroBig.lines, l.heroBig.size, 936);
        check(l.heroSmall.lines, l.heroSmall.size, 640);
        assert.ok(l.heroBig.lines.length * l.heroBig.size * 1.02 <= 410, 'наклейка об оплате не налезает на адрес');
      }
    }
  }
});

test('номер, вписанный в название или описание, в кадр не попадает', () => {
  const l = layout(order({ title: 'Электрик 0555 12 34 56', description: 'Звоните +996 700 12 34 56. Адрес: Горького 10.' }));
  const shown = JSON.stringify([l.card.titleLines, l.card.facts]);
  assert.doesNotMatch(shown, /555|700/);
  assert.match(shown, /Электрик/);
});

test('нет ни суммы, ни описания — весь ролик крупный план, без пустой карточки', () => {
  const l = layout(order({ budget: null, description: '' }));
  assert.equal(l.bare, true);
  assert.equal(layout(order({ budget: null })).bare, false);
});

test('у каждой категории свой рисунок, незнакомой достаётся «Другое»', () => {
  for (const name of [...categories, ...[online, professions].flatMap((list) => (Array.isArray(list) ? list : []))]) {
    const title = typeof name === 'string' ? name : name.name;
    assert.ok(POSTERS[title], `нет рисунка для «${title}»`);
  }
  for (const [art] of Object.values(POSTERS)) assert.ok(fs.existsSync(path.join(DIR, `${art}.svg`)), art);
  assert.equal(posterOf('Космонавтика').art, 'other');
  assert.equal(posterOf(undefined).art, 'other');
});

// На Render папки сайта нет, поэтому рисунки скопированы. Поменяли на сайте — скопируйте и сюда.
test('рисунки главных профессий те же, что на сайте', () => {
  const site = path.join(__dirname, '..', '..', 'frontend', 'src', 'art', 'cut');
  for (const file of fs.readdirSync(site)) {
    const text = (name) => fs.readFileSync(name, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(text(path.join(DIR, file)), text(path.join(site, file)), file);
  }
});

test('картинка 4:5 — JPEG', async () => {
  const jpeg = await card.renderStill(order());
  assert.deepEqual([jpeg[0], jpeg[1]], [0xff, 0xd8]);
  assert.ok(jpeg.length > 40000);
});
