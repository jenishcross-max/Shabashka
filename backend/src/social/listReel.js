// Первый экран выпусков: список «сумма — должность» у утра, вечера, подработки и дня, и надпись
// «для студентов» у студенческих. Списком же рисуются истории и карточка нового мастера.
//
// Все суммы стоят на кадре с самого начала (аудит 10 декабря 2026): в Threads тот же выпуск —
// текстовый пост, пять сумм видны сразу, и он собирал втрое больше одиночных. Поэтому строки не
// выезжают, а только подпрыгивают в такт по одной — взгляд идёт за ними. Фон у каждого выпуска
// свой, тёмный: он узнаётся в сетке профиля среди ярких роликов с одной вакансией.
const { lookOf } = require('../morning');
const { plain } = require('./facts');
const { STUDENT_BLUE } = require('./poster');
const {
  Path2D,
  DW, DH, PAD, MAXW, BEAT, INK, RED, WHITE, YELLOW, MEDIUM, BOLD, BLACK,
  at, easeInOut, spring, pulse, rgba, setFont, wrap, ellipsize, fit, plate, card, burst, sticker, stickerWidth,
} = require('./draw');

const LIST_SECONDS = 9 * BEAT;
// Обложка — когда подпрыгнула первая строка, а вторая ещё нет.
const LIST_COVER_AT = 0.95;
const INTRO_SECONDS = 4 * BEAT;
const INTRO_COVER_AT = 1.2;

// Новый мастер или услуга — красным, как верх сайта (telegram/serviceShare.js).
const SERVICE = { bg: '#b81f1b', cream: '#ffffff', amber: '#ffd75e' };
const COLORS = {
  morning: { bg: '#3b2418', cream: '#f6ead8', amber: '#ffc04d' },
  evening: { bg: '#1b2352', cream: '#eef0ff', amber: '#ffcf5c' },
  orders: { bg: '#0f4437', cream: '#eafaf3', amber: '#ffcf5c' },
  day: { bg: '#8c2a17', cream: '#fff1ea', amber: '#ffc24d' },
  master: SERVICE,
  service: SERVICE,
};
const colorsOf = (look) => COLORS[look] || COLORS.morning;
const LIGHT = 0.07;

// ---------- знаки выпусков: эмодзи на сервере нарисовать нечем ----------

// Утро — чашка, над ней плывёт пар.
function cup(ctx, t, { amber, cream }) {
  ctx.fillStyle = amber;
  plate(ctx, 12, 44, 58, 42, 12);
  plate(ctx, 4, 90, 78, 8, 4);
  ctx.strokeStyle = amber;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(72, 62, 12, -Math.PI / 2, Math.PI / 2);
  ctx.stroke();
  ctx.strokeStyle = rgba(cream, 0.75);
  ctx.lineWidth = 5;
  for (let i = 0; i < 3; i += 1) {
    const x = 24 + i * 16;
    const shift = Math.sin(t * 2.4 + i * 1.7) * 4;
    ctx.beginPath();
    ctx.moveTo(x + shift, 36);
    ctx.bezierCurveTo(x + 8 + shift, 26, x - 8 - shift, 18, x - shift, 6);
    ctx.stroke();
  }
}

// Вечер — месяц со звёздами, они мерцают.
function moon(ctx, t, { amber, cream, bg }) {
  const circle = (x, y, r) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  ctx.fillStyle = amber;
  circle(46, 54, 38);
  ctx.fillStyle = bg;
  circle(62, 42, 33);
  [[70, 30, 5], [88, 56, 4], [60, 60, 3]].forEach(([x, y, r], i) => {
    ctx.fillStyle = rgba(cream, 0.65 + Math.sin(t * 2.4 + i * 2) * 0.3);
    circle(x, y, r);
  });
}

// Подработка — ящик с инструментом, ручка покачивается.
function toolbox(ctx, t, { amber, bg }) {
  ctx.strokeStyle = amber;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(46, 38 + Math.sin(t * 2.4) * 2, 18, Math.PI, 0);
  ctx.stroke();
  ctx.fillStyle = amber;
  plate(ctx, 4, 40, 84, 52, 10);
  ctx.fillStyle = bg;
  ctx.fillRect(4, 60, 84, 6);
  plate(ctx, 38, 54, 16, 18, 4);
}

// День — солнце, лучи поворачиваются.
function sun(ctx, t, { amber }) {
  ctx.translate(46, 54);
  ctx.fillStyle = amber;
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = amber;
  ctx.lineWidth = 8;
  ctx.rotate(t * 0.3);
  for (let i = 0; i < 8; i += 1) {
    ctx.rotate(Math.PI / 4);
    ctx.beginPath();
    ctx.moveTo(34, 0);
    ctx.lineTo(46, 0);
    ctx.stroke();
  }
}

const ICONS = { morning: cup, evening: moon, orders: toolbox, day: sun, master: toolbox, service: toolbox };

// ---------- список ----------

// «Требуется Медсестра в стоматологию» → «Медсестра в стоматологию»: слово «требуется» в каждой
// строке — шум, и из-за него длинная должность обрезается раньше времени.
const WANTED = /^(?:срочно[!,.\s]*)?(?:требу(?:е|ю)тся|нужн(?:ы|а|о)|нужен|ищем|ищу)[\s:!,.-]+/iu;
function listTitle(title) {
  const full = String(title || '').trim();
  const rest = full.replace(WANTED, '').trim();
  return rest ? rest[0].toUpperCase() + rest.slice(1) : full;
}

// Высота блока. В ролике и истории он стоит с 250-й точки: выше — имя аккаунта, ниже 1480-й —
// подпись и кнопки. В картинке 4:5 своих кнопок нет — блок по центру.
const BLOCK = 1220;
const TOP = 250;
const ROW_X = PAD - 20;
const ROW_W = MAXW + 40;
const BADGE = 92;

function listLayout(ctx, list, height) {
  const { size, lines } = fit(ctx, plain(list.head), BLACK, [96, 88, 80, 72, 64], MAXW, 2);
  const n = list.rows.length;
  const headH = 170 + lines.length * size * 1.06;
  const noteH = list.note ? 96 : 0;
  const rowH = Math.min(178, Math.floor((BLOCK - headH - 30 - noteH) / Math.max(n, 1)));
  const used = headH + 30 + n * rowH + noteH;
  // Строк мало (у мастера может не быть и прайса) — блок в картинке съезжает к середине.
  const top = height === DH ? TOP : Math.round((height - used) / 2);
  const rows = list.rows.map((row, i) => {
    const paySize = Math.min(60, Math.round(rowH * 0.37));
    const titleSize = Math.min(40, Math.round(rowH * 0.25));
    const room = ROW_W - BADGE - 36;
    setFont(ctx, titleSize, MEDIUM);
    const title = ellipsize(ctx, listTitle(plain(row.title)), room);
    const pay = fit(ctx, plain(row.pay), BLACK, [paySize, paySize - 6, paySize - 12, paySize - 18], room, 1);
    return { y: top + headH + 30 + i * rowH, pay: pay.lines[0] || '', paySize: pay.size, title, titleSize };
  });
  return { top, headSize: size, head: lines, rows, rowH, note: list.note, noteY: top + headH + 30 + n * rowH + 56, day: list.day, look: list.look };
}

function drawList(ctx, L, t, height) {
  const look = COLORS[L.look] ? L.look : 'morning';
  const colors = colorsOf(look);
  burst(ctx, t, colors.bg, DW * 0.78, L.top + 60, height, LIGHT);

  // Знак и название выпуска, рядом — число.
  ctx.save();
  ctx.translate(PAD - 6, L.top - 4);
  ctx.scale(1.12, 1.12);
  ctx.lineCap = 'round';
  ICONS[look](ctx, t, colors);
  ctx.restore();
  const title = lookOf(look).title.toUpperCase();
  let size = 46;
  while (size > 30 && stickerWidth(ctx, title, size) > MAXW - 130) size -= 2;
  sticker(ctx, title, PAD + 122, L.top - 2, size, { color: RED, rotate: -0.02 });
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  setFont(ctx, 38, BOLD);
  ctx.fillStyle = rgba(colors.cream, 0.85);
  ctx.fillText(L.day, PAD + 126, L.top + 128);

  setFont(ctx, L.headSize, BLACK);
  ctx.fillStyle = colors.cream;
  L.head.forEach((line, i) => ctx.fillText(line, PAD, L.top + 160 + L.headSize * (0.86 + i * 1.06)));

  L.rows.forEach((row, i) => {
    // Удар i-й строки: подпрыгнула, на миг стала янтарной — и ход к следующей.
    const since = t - BEAT * (i + 1);
    const hop = since > 0 ? Math.exp(-since * 7) : 0;
    const active = since >= 0 && since < BEAT;
    const h = L.rowH - 18;
    ctx.save();
    ctx.translate(DW / 2, row.y + h / 2);
    ctx.scale(1 + 0.045 * hop, 1 + 0.045 * hop);
    ctx.rotate((i % 2 ? 1 : -1) * 0.004);
    ctx.translate(-DW / 2, -h / 2);
    card(ctx, ROW_X, 0, ROW_W, h, 26, active ? colors.amber : WHITE, [9, 10]);
    ctx.fillStyle = active ? WHITE : colors.amber;
    plate(ctx, ROW_X + 18, h / 2 - 29, 58, 58, 18);
    ctx.fillStyle = INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    setFont(ctx, 38, BLACK);
    ctx.fillText(String(i + 1), ROW_X + 47, h / 2 + 2);
    ctx.textAlign = 'left';
    const text = row.paySize + row.titleSize * 1.25;
    const y = (h - text) / 2;
    setFont(ctx, row.paySize, BLACK);
    ctx.fillText(row.pay, ROW_X + BADGE, y + row.paySize / 2);
    setFont(ctx, row.titleSize, MEDIUM);
    ctx.fillText(row.title, ROW_X + BADGE, y + row.paySize + row.titleSize * 0.72);
    ctx.restore();
  });

  if (L.note) {
    setFont(ctx, 42, BOLD);
    ctx.fillStyle = rgba(colors.cream, 0.95);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(ellipsize(ctx, plain(L.note), MAXW), PAD, L.noteY);
  }
}

function listOpener(list) {
  let L;
  return {
    seconds: LIST_SECONDS,
    cover: LIST_COVER_AT,
    color: colorsOf(list.look).bg,
    light: LIGHT,
    cues: list.rows.map((_, i) => ['pop', BEAT * (i + 1), 0.4]),
    draw(ctx, t) {
      L = L || listLayout(ctx, list, DH);
      drawList(ctx, L, t, DH);
    },
  };
}

// ---------- студенческий первый экран ----------

const CAP_BOARD = new Path2D('M50 8 L100 30 L50 52 L0 30 Z');
const CAP_BODY = new Path2D('M20 42 V64 C20 76 80 76 80 64 V42 L50 56 Z');
function cap(ctx, x, y, size, rotate) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotate);
  ctx.scale(size / 100, size / 100);
  ctx.translate(-50, -40);
  ctx.fillStyle = '#dbe6ff';
  ctx.fill(CAP_BODY);
  ctx.fillStyle = WHITE;
  ctx.fill(CAP_BOARD);
  ctx.strokeStyle = YELLOW;
  ctx.fillStyle = YELLOW;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(50, 30);
  ctx.lineTo(90, 40);
  ctx.lineTo(90, 70);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(90, 74, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function studentOpener(items, day) {
  const types = new Set(items.map((item) => item.listingType));
  const what = types.size > 1 ? 'РАБОТА' : types.has('order') ? 'ПОДРАБОТКА' : items.length > 1 ? 'ВАКАНСИИ' : 'ВАКАНСИЯ';
  return {
    seconds: INTRO_SECONDS,
    cover: INTRO_COVER_AT,
    color: STUDENT_BLUE,
    light: 0.12,
    cues: [['hit', BEAT, 0.75]],
    draw(ctx, t) {
      burst(ctx, t, STUDENT_BLUE, DW / 2, 640, DH, 0.12);
      // Шапочка падает с потолка — на нулевом кадре она уже видна.
      cap(ctx, DW / 2, 640 - (1 - spring(t + 0.16, 0, 2.4, 6.5)) * 700 + Math.sin(t * 2.2) * 8, 420 * (1 + 0.04 * pulse(t)), Math.sin(t * 1.7) * 0.06);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = WHITE;
      const lines = [[what, 1010, -0.4], ['ДЛЯ СТУДЕНТОВ', 1160, 0.12]];
      for (const [text, y, start] of lines) {
        const { size } = fit(ctx, text, BLACK, [150, 138, 126, 116, 106, 96], MAXW, 1);
        const p = spring(t, start, 2.6, 9);
        setFont(ctx, size, BLACK);
        ctx.globalAlpha = Math.min(1, p * 1.5);
        ctx.fillText(text, DW / 2, y + (1 - p) * 80);
      }
      ctx.globalAlpha = 1;
      sticker(ctx, `шабашка.com · ${day}`, DW / 2, 1230, 46, { color: YELLOW, ink: INK, rotate: -0.03, scale: spring(t, BEAT, 3, 8), center: true });
    },
  };
}

// ---------- строка внизу истории ----------

const FOOT_Y = 1484;
const FOOT_H = 96;
function drawFoot(ctx, text, look) {
  ctx.fillStyle = colorsOf(look).amber;
  plate(ctx, PAD, FOOT_Y, MAXW, FOOT_H, FOOT_H / 2);
  ctx.fillStyle = INK;
  setFont(ctx, 46, BLACK);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, DW / 2, FOOT_Y + FOOT_H / 2 + 2);
}

module.exports = {
  listOpener, studentOpener, listLayout, drawList, drawFoot, listTitle,
  LIST_SECONDS, LIST_COVER_AT, INTRO_SECONDS,
};
