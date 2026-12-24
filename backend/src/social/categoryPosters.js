// Цвет и рисунок профессии для кадра. Восемь первых — те же, что на главной сайта
// (frontend/src/professions.js). Рисунки — assets/art, копии frontend/src/art без фона: на Render
// папки сайта рядом нет. Рисунок поменяли на сайте — скопируйте и сюда (следит reel-poster.test.js).
const fs = require('fs');
const path = require('path');
const { loadImage } = require('@napi-rs/canvas');
const { createCanvas } = require('./draw');

const DIR = path.join(__dirname, '..', '..', 'assets', 'art');

const POSTERS = {
  'Общепит': ['food', '#ffb43b'],
  'Продажи': ['shop', '#ff8e86'],
  'Швейный цех': ['sew', '#b9a7f5'],
  'Стройка и разнорабочие': ['build', '#ffd84a'],
  'Водители и курьеры': ['drive', '#8cc7ff'],
  'Уборка': ['clean', '#86dcb0'],
  'Автомойка, СТО и АЗС': ['wash', '#7fd6e6'],
  'Склад и грузчики': ['box', '#f0c48f'],
  'Охрана': ['guard', '#9fc0ff'],
  'Офис': ['office', '#a9d3f5'],
  'Красота': ['beauty', '#ffa9cb'],
  'Ремонт': ['repair', '#8fd0f0'],
  'Грузоперевозки': ['truck', '#b5dd8f'],
  'Репетиторы': ['study', '#c3b4fa'],
  'Электрика': ['electric', '#a9b8ff'],
  'Сантехника': ['plumbing', '#8fdcf2'],
  'Сад и огород': ['garden', '#b8e59a'],
  'Дизайн': ['design', '#c9b6ff'],
  'Программирование и IT': ['code', '#8ec5ff'],
  'Переводы': ['translate', '#8fe3c6'],
  'Копирайтинг и тексты': ['text', '#ffc58f'],
  'Онлайн-консультации': ['call', '#ffd06b'],
  'Маркетинг и SMM': ['smm', '#ffb3a7'],
  'Бухгалтерия онлайн': ['calc', '#9be0cb'],
  'Психология и коучинг': ['talk', '#e3b5f3'],
  'Другое': ['other', '#ffcf6b'],
};
const posterOf = (category) => {
  const [art, color] = POSTERS[category] || POSTERS['Другое'];
  return { art, color };
};

// Две вакансии одной профессии подряд — не один и тот же кадр: второй достаётся свободный цвет.
const SPARE = ['#ffd84a', '#8cc7ff', '#86dcb0', '#ffb43b', '#b9a7f5', '#ff8e86'];
const freeColor = (color, used) => (used.includes(color) ? SPARE.find((spare) => !used.includes(spare)) || color : color);

// На холсте 720×1280 рисунок не крупнее 460 точек — больше держать в памяти незачем.
const ART = 480;
async function loadArt(id) {
  const svg = await fs.promises.readFile(path.join(DIR, `${id}.svg`), 'utf8');
  const image = await loadImage(Buffer.from(svg.replace('<svg ', `<svg width="${ART}" height="${ART}" `)));
  // Готовая картинка вместо SVG: иначе холст разбирал бы его на каждом из сотен кадров.
  const canvas = createCanvas(ART, ART);
  canvas.getContext('2d').drawImage(image, 0, 0, ART, ART);
  return canvas;
}

module.exports = { POSTERS, posterOf, freeColor, loadArt, DIR };
