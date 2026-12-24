// Общее для всех картинок и роликов соцсетей: шрифты, цвета, движение и простые фигуры.
//
// Вид «Плакат» — как у сайта с 23 декабря 2026: цвет профессии с лучами, рисунок, крупная чёрная
// сумма, белые карточки с жёсткой тенью. Ролики на него переведены 24 декабря по просьбе
// владельца: «сейчас как-то скучно». До этого все были на кремовой бумаге, как журнальная полоса.
//
// Верстаем в координатах 1080×1920, а холст ролика — 720×1280: пикселей вдвое меньше, и на
// бесплатном Render это разница между «собралось» и «убили по памяти».
const { createCanvas, GlobalFonts, Path2D } = require('@napi-rs/canvas');
const path = require('path');

const DW = 1080;
const DH = 1920;
const PAD = 72;
const MAXW = DW - PAD * 2;

// 120 ударов в минуту: все появления стоят на этой сетке, и музыка — тоже (tools/reel-music).
const BEAT = 0.5;

const INK = '#1b1415';
const RED = '#dd2e28';
const WHITE = '#ffffff';
const YELLOW = '#ffd84a';

// Кириллица, киргизские «ө, ү, ң» и латиница лежат в разных файлах — перечисляем все: чего нет
// в первом, холст берёт из следующего.
const SUBSETS = { cyrillic: 'Cyr', 'cyrillic-ext': 'Ext', latin: 'Lat', 'latin-ext': 'LatExt' };
const family = (weight) => Object.values(SUBSETS).map((suffix) => `Golos${weight}${suffix}`).join(', ');
const MEDIUM = family(500);
const BOLD = family(700);
const BLACK = family(900);

let fontsReady = false;
function ensureFonts() {
  if (fontsReady) return;
  const dir = path.join(path.dirname(require.resolve('@fontsource/golos-text/package.json')), 'files');
  for (const [subset, suffix] of Object.entries(SUBSETS)) {
    for (const weight of [500, 700, 900]) {
      GlobalFonts.registerFromPath(path.join(dir, `golos-text-${subset}-${weight}-normal.woff2`), `Golos${weight}${suffix}`);
    }
  }
  fontsReady = true;
}

// ---------- движение ----------

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, p) => a + (b - a) * p;
// Доля прожитого у куска анимации, который начинается в start и длится dur.
const at = (t, start, dur) => clamp01((t - start) / dur);
const easeOut = (p) => 1 - (1 - p) ** 3;
const easeOutHard = (p) => 1 - (1 - p) ** 5;
const easeInOut = (p) => (p < 0.5 ? 16 * p ** 5 : 1 - (-2 * p + 2) ** 5 / 2);
// Затухающая пружина от 0 к 1 с перелётом: вещь «встаёт», а не проявляется.
const spring = (t, start, speed = 2.6, damping = 7) =>
  t <= start ? 0 : 1 - Math.exp(-damping * (t - start)) * Math.cos(Math.PI * speed * (t - start));
// Толчок в такт: резко вверх и быстро назад.
const pulse = (t) => Math.exp((-(t % BEAT) / BEAT) * 6);

// ---------- цвет ----------

const channels = (hex) => [16, 8, 0].map((shift) => (parseInt(hex.slice(1), 16) >> shift) & 255);
const mix = (from, to, p) => {
  const b = channels(to);
  return `rgb(${channels(from).map((v, i) => Math.round(lerp(v, b[i], p))).join(',')})`;
};
const rgba = (hex, alpha) => `rgba(${channels(hex).join(',')},${alpha})`;

// ---------- текст ----------

const setFont = (ctx, size, weight) => {
  ctx.font = `${size}px ${weight}`;
};

// Переносы — по словам с настоящей шириной букв.
function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of String(text || '').split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (!line || ctx.measureText(next).width <= maxWidth) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Строка не влезла — режем по слову и ставим многоточие.
function ellipsize(ctx, text, maxWidth) {
  const full = String(text || '').trim();
  if (ctx.measureText(full).width <= maxWidth) return full;
  let s = full;
  while (s && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1).trimEnd();
  return `${s}…`;
}

// Самый крупный кегль из steps, при котором текст встаёт в maxLines строк и ни одно слово не
// вылезает. Не помог и самый мелкий — лишнее срезаем многоточием.
function fit(ctx, text, weight, steps, maxWidth, maxLines) {
  for (const size of steps) {
    setFont(ctx, size, weight);
    const lines = wrap(ctx, text, maxWidth);
    if (lines.length <= maxLines && lines.every((line) => ctx.measureText(line).width <= maxWidth)) return { size, lines };
  }
  const size = steps[steps.length - 1];
  const lines = wrap(ctx, text, maxWidth);
  const kept = lines.slice(0, maxLines);
  if (lines.length > maxLines) kept[maxLines - 1] = `${kept[maxLines - 1]} ${lines[maxLines]}`;
  return { size, lines: kept.map((line) => ellipsize(ctx, line, maxWidth)) };
}

// ---------- фигуры ----------

function plate(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

// Карточка с жёсткой тенью — главный приём «Плаката».
function card(ctx, x, y, w, h, r, color, shadow = [14, 16]) {
  ctx.fillStyle = INK;
  plate(ctx, x + shadow[0], y + shadow[1], w, h, r);
  ctx.fillStyle = color;
  plate(ctx, x, y, w, h, r);
}

// Логотип рисуем кодом: копия файла с сайта разъехалась бы с оригиналом при первой правке.
const LOGO_MARK = new Path2D('M30 32 V60 a10 10 0 0 0 20 0 V32 M50 32 V60 a10 10 0 0 0 20 0 V32');
function logo(ctx, x, y, size, color, ink) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.fillStyle = color;
  plate(ctx, 2, 2, 96, 96, 23);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 11;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(LOGO_MARK);
  ctx.restore();
}

// Фон: цвет и лучи, которые медленно крутятся вокруг (cx, cy).
const RAYS = 14;
function burst(ctx, t, color, cx, cy, height = DH, light = 0.28) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, DW, height);
  ctx.fillStyle = mix(color, WHITE, light);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(t * 0.16);
  for (let i = 0; i < RAYS; i += 1) {
    ctx.rotate((Math.PI * 2) / RAYS);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(2300, -255);
    ctx.lineTo(2300, 255);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

const stickerWidth = (ctx, text, size) => {
  setFont(ctx, size, BLACK);
  return ctx.measureText(text).width + size * 1.1;
};

// Наклейка: слово на цветной плашке, чуть вкривь. x — левый край или середина (center).
function sticker(ctx, text, x, y, size, { color = RED, ink = WHITE, rotate = 0, scale = 1, center = false } = {}) {
  if (scale <= 0 || !text) return;
  const w = stickerWidth(ctx, text, size);
  const h = size * 1.75;
  ctx.save();
  ctx.translate(center ? x : x + w / 2, y + h / 2);
  ctx.rotate(rotate);
  ctx.scale(scale, scale);
  card(ctx, -w / 2, -h / 2, w, h, size * 0.42, color, [7, 8]);
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, size * 0.04);
  ctx.restore();
}

module.exports = {
  createCanvas, Path2D, ensureFonts,
  DW, DH, PAD, MAXW, BEAT, INK, RED, WHITE, YELLOW, MEDIUM, BOLD, BLACK,
  clamp01, lerp, at, easeOut, easeOutHard, easeInOut, spring, pulse, mix, rgba,
  setFont, wrap, ellipsize, fit, plate, card, logo, burst, sticker, stickerWidth,
};
