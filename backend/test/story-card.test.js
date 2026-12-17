// Картинки историй (см. renderStory и renderChannelsStory в src/social/card.js):
// список с суммами и «мы есть в WhatsApp и Telegram». Подписи у истории нет, поэтому
// всё — на самой картинке, и важное не должно попасть под имя аккаунта и поле ответа.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadImage, createCanvas } = require('@napi-rs/canvas');

const card = require('../src/social/card');

const list = (look) => ({
  look,
  day: '17 декабря',
  head: 'Топ-5 вакансий дня по зарплате',
  rows: [
    { pay: 'от 60 000 сом', title: 'Курьер с личным авто' },
    { pay: 'от 45 000 сом', title: 'Медсестра в стоматологию' },
    { pay: 'от 40 000 сом', title: 'Повар горячего цеха' },
    { pay: 'от 35 000 сом', title: 'Бариста' },
    { pay: 'от 30 000 сом', title: 'Продавец-консультант' },
  ],
  note: '',
});

async function pixels(buffer) {
  const image = await loadImage(buffer);
  const ctx = createCanvas(image.width, image.height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data };
}

// Сколько контрастных точек в полосе: текст и знаки — не фон.
function marks({ width, data }, top, bottom) {
  let n = 0;
  for (let y = top; y < bottom; y += 3) {
    for (let x = 60; x < width - 60; x += 3) {
      const i = (y * width + x) * 4;
      const j = i - 3 * 4;
      const step = Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
      if (step > 120) n += 1;
    }
  }
  return n;
}

const stories = [
  ['утро', () => card.renderStory(list())],
  ['подработка', () => card.renderStory(list('orders'))],
  ['вечер', () => card.renderStory(list('evening'))],
  ['каналы', () => card.renderChannelsStory({ group: true, turn: 0 })],
  ['каналы без группы', () => card.renderChannelsStory({ group: false, turn: 1 })],
];

for (const [name, render] of stories) {
  test(`история «${name}»: JPEG 9:16, текст в безопасной зоне, есть миниатюра для WhatsApp`, async () => {
    const { image, thumbnail } = await render();
    assert.deepEqual([image[0], image[1]], [0xff, 0xd8], 'JPEG');
    assert.ok(image.length < 2 * 1024 * 1024, 'меньше двух мегабайт');
    const shot = await pixels(image);
    assert.deepEqual([shot.width, shot.height], [1080, 1920]);
    // Сверху — имя аккаунта, снизу — поле ответа: там своего текста быть не должно.
    assert.ok(marks(shot, 0, 230) < 10, 'верх пустой');
    assert.ok(marks(shot, 1600, 1920) < 10, 'низ пустой');
    assert.ok(marks(shot, 240, 1590) > 300, 'содержимое на месте');
    const small = await loadImage(thumbnail);
    assert.ok(small.width <= 120 && thumbnail.length < 12 * 1024, 'миниатюра маленькая');
  });
}

test('внизу списка — куда идти за телефонами', async () => {
  const shot = await pixels((await card.renderStory(list())).image);
  assert.ok(marks(shot, 1480, 1590) > 60, 'строка с адресом сайта');
});

test('заголовок истории про каналы меняется день ото дня', async () => {
  const [a, b] = await Promise.all([0, 1].map((turn) => card.renderChannelsStory({ group: true, turn })));
  assert.notDeepEqual(a.image, b.image);
});
