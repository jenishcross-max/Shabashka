// Рисунок профессии (src/professions.js) есть у каждой категории: и у первичных, и у
// добавленных позже. Новая категория без рисунка — упавший тест, а не серая дыра в списке.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { AD_ART, HOME_PROFESSIONS, PROFESSION_ART, artFor } from '../src/professions.js';
import { CATEGORIES as AD_CATEGORIES } from '../src/ads.js';

const require = createRequire(import.meta.url);
const CATEGORIES = ['defaultCategories', 'onlineCategories', 'professionCategories'].flatMap((name) =>
  require(`../../backend/src/${name}.js`)
);
const ART = new URL('../src/art/', import.meta.url);

test('у каждой категории бэкенда свой рисунок', () => {
  assert.deepEqual(
    CATEGORIES.filter((c) => !PROFESSION_ART[c]),
    []
  );
});

test('у каждой рубрики объявлений свой рисунок — вместо «Без фото»', () => {
  assert.deepEqual(
    AD_CATEGORIES.map(([id]) => id).filter((id) => !AD_ART[id]),
    []
  );
});

test('незнакомой категории — рисунок «Другого»', () => {
  assert.equal(artFor('Космонавты'), PROFESSION_ART['Другое']);
  assert.equal(artFor(undefined), PROFESSION_ART['Другое']);
});

// Vite кладёт файлы до 4 КБ прямо в код — без отдельного запроса на каждую карточку.
test('файлы рисунков на месте, одного размера и легче 4 КБ', () => {
  for (const id of new Set([...Object.values(PROFESSION_ART), ...Object.values(AD_ART)])) {
    const file = new URL(`${id}.svg`, ART);
    assert.ok(fs.existsSync(file), `нет ${id}.svg`);
    const svg = fs.readFileSync(file, 'utf8');
    assert.match(svg, /viewBox="0 0 100 100"/, id);
    assert.ok(Buffer.byteLength(svg) < 4096, `${id}.svg тяжелее 4 КБ`);
  }
});

test('на главной восемь профессий, все — настоящие категории', () => {
  assert.equal(HOME_PROFESSIONS.length, 8);
  for (const { category } of HOME_PROFESSIONS) assert.ok(CATEGORIES.includes(category), category);
});

// Рисунок без своего фона: плакат цветной целиком, и квадрат другого цвета на нём был бы заплаткой.
test('у каждого плаката на главной — свой цвет и рисунок без фона', () => {
  for (const { category, color } of HOME_PROFESSIONS) {
    assert.match(color, /^#[0-9a-f]{6}$/, category);
    const file = new URL(`cut/${PROFESSION_ART[category]}.svg`, ART);
    assert.ok(fs.existsSync(file), `нет cut/${PROFESSION_ART[category]}.svg`);
    assert.ok(Buffer.byteLength(fs.readFileSync(file)) < 4096, category);
  }
  assert.equal(new Set(HOME_PROFESSIONS.map((p) => p.color)).size, HOME_PROFESSIONS.length);
});
