// Ролик из объявлений в виде «Плакат» (см. draw.js).
//
// Как он устроен. Одиночное объявление: крупный план — крутится барабан с цифрами, на первый
// удар музыки встаёт сумма; потом она уезжает вверх, а снизу выскакивает карточка с названием и
// двумя-тремя строками (facts.js); в конце — «Номер — на сайте» и адрес. Пачка: то же самое, но
// крупный план только у первого, дальше — карточка за карточкой.
//
// Почему сумма первой: прежний кадр первую секунду стоял почти пустой, а смотреть ли ролик,
// решают как раз за неё. Суммы нет — её место занимает сама работа.
const { money } = require('../money');
const { payParts } = require('../salaryUnit');
const { withoutPhones } = require('../phone');
const { facts, plain } = require('./facts');
const { posterOf, freeColor, loadArt } = require('./categoryPosters');
const {
  createCanvas, Path2D, ensureFonts,
  DW, DH, PAD, MAXW, BEAT, INK, RED, WHITE, YELLOW, MEDIUM, BOLD, BLACK,
  clamp01, lerp, at, easeOut, easeOutHard, easeInOut, spring, pulse, mix, rgba,
  setFont, wrap, fit, plate, card, logo, burst, sticker, stickerWidth,
} = require('./draw');

const W = 720;
const H = 1280;
const FPS = 30;

// Сумма встаёт на первый удар музыки: до него — полсекунды раскатки.
const LAND = BEAT;
const HOOK_ONE = 4 * BEAT;
const HOOK_MANY = 3 * BEAT;
const ONE_SECONDS = 14 * BEAT;
const FIRST_SECONDS = 10 * BEAT;
const NEXT_SECONDS = 8 * BEAT;
const OUTRO_SECONDS = 6 * BEAT;
const CUT = 0.42;

// Студенческое — белым по синему: в ленте его узнают раньше, чем прочтут.
const STUDENT_BLUE = '#1d4ed8';
const STUDENT_MARKER = '#c4d6ff';

// Верх 250 точек Instagram закрывает именем аккаунта, низ 300 — подписью и кнопками.
const TOP_Y = 250;
const PAY_Y = 520;
const CARD_X = 52;
const CARD_Y = 812;
const CARD_W = DW - CARD_X * 2;
const CARD_END = 1506;
const CARD_PAD = 56;
const INNER = CARD_W - CARD_PAD * 2;
const FACT_X = 44;
const FACT_GAP = 24;
const TITLE_GAP = 34;
const TITLE_LINE = 1.1;
const FACT_LINE = 1.26;
const FOOTER_Y = 1546;

const DIGIT = /\d/;
const digitsIn = (amount) => money(amount).replace(/\D/g, '').length;

// ---------- разметка: считаем один раз на ролик ----------

// Название и строки делят одну карточку. Сначала пробуем крупное название и хотя бы две строки,
// потом одну, и только потом название мельчает.
function fitCard(ctx, title, list) {
  const room = CARD_END - CARD_Y - CARD_PAD * 2;
  const titleSizes = title ? [112, 104, 96, 88, 80, 74, 68, 62, 56] : [0];
  const attempt = (minTitle, minFacts) => {
    for (let n = list.length; n >= Math.min(minFacts, list.length); n -= 1) {
      for (const titleSize of titleSizes) {
        if (titleSize < minTitle && title) break;
        setFont(ctx, titleSize || 10, BLACK);
        const titleLines = title ? wrap(ctx, title, INNER) : [];
        if (titleLines.length > 4 || titleLines.some((line) => ctx.measureText(line).width > INNER)) continue;
        const titleH = titleLines.length * titleSize * TITLE_LINE;
        for (const factSize of [74, 68, 62, 56, 52, 48, 44]) {
          if (title && factSize > titleSize * 0.66) continue;
          setFont(ctx, factSize, MEDIUM);
          const lines = list.slice(0, n).map((fact) => wrap(ctx, fact, INNER - FACT_X));
          const factsH = Math.max(0, lines.reduce((h, fact) => h + fact.length * factSize * FACT_LINE + FACT_GAP, -FACT_GAP));
          const height = titleH + (titleH && n ? TITLE_GAP : 0) + factsH;
          if (height <= room) return { titleSize, titleLines, titleH, factSize, facts: lines, height: height + CARD_PAD * 2 };
        }
      }
    }
    return null;
  };
  const found = attempt(68, 2) || attempt(56, 1) || attempt(56, 0);
  if (found) return found;
  // Название в двадцать слов: мельче 56-го на телефоне не прочесть — срезаем многоточием.
  const { size, lines } = fit(ctx, title, BLACK, [56], INNER, 5);
  const titleH = lines.length * size * TITLE_LINE;
  return { titleSize: size, titleLines: lines, titleH, factSize: 44, facts: [], height: titleH + CARD_PAD * 2 };
}

function payLabel(listingType, pay) {
  if (listingType === 'vacancy') return !pay.amount ? 'ЗАРПЛАТА ДОГОВОРНАЯ' : / в день/.test(pay.suffix) ? 'ОПЛАТА ОТ' : 'ЗАРПЛАТА ОТ';
  if (listingType === 'board') return pay.amount ? 'ЦЕНА' : 'ЦЕНА ДОГОВОРНАЯ';
  return pay.amount ? 'ОПЛАТА' : 'ЦЕНА ДОГОВОРНАЯ';
}

function layout(ctx, { parsed, listingType }, { index = 0, total = 1, head, day, students = false, used = [] }) {
  // У доски объявлений категорий нет: там вперемешку жильё, вещи и услуги.
  const poster = posterOf(listingType === 'board' ? 'Другое' : parsed.category);
  const pay = payParts(listingType, parsed.budget);
  const title = plain(withoutPhones(parsed.title || ''));
  const color = students ? STUDENT_BLUE : freeColor(poster.color, used);
  const l = {
    index,
    art: poster.art,
    color,
    ink: students ? WHITE : INK,
    marker: students ? STUDENT_MARKER : color,
    light: students ? 0.12 : 0.28,
    amount: pay.amount,
    unit: pay.suffix.trim().toUpperCase(),
    label: payLabel(listingType, pay),
    city: plain(parsed.city),
    head: `${head}${total > 1 ? ` · ${index + 1}/${total}` : ''}`.toUpperCase(),
    day,
  };

  if (pay.amount) {
    setFont(ctx, 100, BLACK);
    // Цифры одной ширины: барабан крутится, и столбцы не должны дышать.
    l.digit = (Math.max(...[...'0123456789'].map((d) => ctx.measureText(d).width)) / 100) * 0.985;
    const em = [...money(pay.amount)].reduce((w, c) => w + (DIGIT.test(c) ? l.digit : 0.2), 0);
    l.big = Math.min(360, (MAXW - 40) / em);
    l.small = Math.min(230, 600 / em);
    l.smallWidth = l.small * em;
  } else {
    const hero = title.toUpperCase();
    // Две строки — крупнее, четыре — мельче: ниже стоит наклейка про оплату, а под ней адрес сайта.
    const sizes = [[2, [148]], [3, [132, 118]], [4, [98, 90, 80, 70, 60]]];
    for (const [count, steps] of sizes) {
      l.heroBig = fit(ctx, hero, BLACK, steps, MAXW, count);
      if (l.heroBig.lines.join(' ') === hero) break;
    }
    l.heroSmall = fit(ctx, hero, BLACK, [92, 84, 76, 68, 60, 54, 48, 42], 640, 4);
  }

  l.card = fitCard(ctx, pay.amount ? title : '', facts(parsed.description, title, 3));
  // Ни суммы, ни описания: карточке нечего показать, и весь кадр держит крупный план.
  l.bare = !l.card.titleLines.length && !l.card.facts.length;

  // Наклейки сверху делят одну строку: длинное название выпуска мельчает.
  const cityWidth = l.city ? stickerWidth(ctx, l.city, 38) + 24 : 0;
  l.headSize = 38;
  while (l.headSize > 24 && stickerWidth(ctx, l.head, l.headSize) > MAXW + 28 - cityWidth) l.headSize -= 1;
  l.cityX = DW - PAD + 14 - cityWidth + 24;
  return l;
}

// Когда на карточке появляется строка: у первой — в удар, у следующих — вдвое быстрее.
const factAt = (l, hook, i) => (hook ? hook + BEAT * (i + 2) : (l.amount ? 0.75 : 0.25) + (i * BEAT) / 2);

// ---------- объявление ----------

const BITS = Array.from({ length: 30 }, (_, i) => ({
  angle: -Math.PI * (0.06 + 0.88 * ((i * 0.618) % 1)),
  speed: 900 + ((i * 367) % 900),
  size: 12 + (i % 5) * 7,
  spin: (i % 2 ? 1 : -1) * (3 + (i % 4) * 2),
}));
function confetti(ctx, since, x, y, colors) {
  if (since <= 0 || since > 1.5) return;
  const drag = (1 - Math.exp(-2.2 * since)) / 2.2;
  BITS.forEach((bit, i) => {
    ctx.save();
    ctx.translate(x + Math.cos(bit.angle) * bit.speed * drag * 1.2, y + Math.sin(bit.angle) * bit.speed * drag * 1.5 + 900 * since * since);
    ctx.rotate(bit.spin * since);
    ctx.globalAlpha = 1 - at(since, 1.1, 0.4);
    ctx.fillStyle = colors[i % colors.length];
    if (i % 3) ctx.fillRect(-bit.size, -bit.size * 0.35, bit.size * 2, bit.size * 0.7);
    else {
      ctx.beginPath();
      ctx.arc(0, 0, bit.size * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });
}

// Рисунок профессии: падает сверху, приседает от удара и дальше качается в такт.
function drawArt(ctx, l, x, y, size, rotate, squash) {
  ctx.fillStyle = rgba(INK, 0.16);
  ctx.beginPath();
  ctx.ellipse(x, y + size * 0.36, size * 0.36 * (2 - squash), size * 0.055, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y + size * 0.35);
  ctx.scale(2 - squash, squash);
  ctx.rotate(rotate);
  ctx.drawImage(l.image, -size / 2, -size * 0.85, size, size);
  ctx.restore();
}

// Барабан с цифрами: столбцы останавливаются слева направо, последний — в удар.
function drawAmount(ctx, l, cx, cy, size, t) {
  const spinning = at(t, LAND - 0.02, 0.12);
  if (spinning < 1) {
    // Окошко — пока крутится: без него срезанные сверху и снизу цифры выглядят сбоем.
    const w = size * (digitsIn(l.amount) * l.digit + 0.42);
    const h = size * 1.02;
    ctx.save();
    ctx.globalAlpha = 1 - spinning;
    ctx.translate(cx, cy);
    ctx.scale(1 + 0.06 * easeOut(spinning), 1 + 0.06 * easeOut(spinning));
    card(ctx, -w / 2, -h / 2, w, h, size * 0.14, WHITE, [size * 0.035, size * 0.045]);
    ctx.restore();
  }

  ctx.save();
  setFont(ctx, size, BLACK);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = spinning < 0.5 ? INK : l.ink;
  const column = l.digit * size;
  const space = size * 0.2;
  const chars = [...money(l.amount)];
  const count = digitsIn(l.amount);
  let x = cx - chars.reduce((w, c) => w + (DIGIT.test(c) ? column : space), 0) / 2;
  let k = 0;
  for (const c of chars) {
    if (!DIGIT.test(c)) {
      x += space;
      continue;
    }
    const stop = LAND - (count - 1 - k) * 0.06;
    const p = at(t, LAND - 0.62, stop - LAND + 0.62);
    const settle = p >= 1 ? Math.sin((t - stop) * 30) * 0.08 * Math.exp(-(t - stop) * 12) : 0;
    const position = Number(c) - (1 - p) ** 2.2 * (9 + k * 3) + settle;
    const base = Math.floor(position);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - 4, cy - size / 2, column + 8, size);
    ctx.clip();
    for (const n of [base, base + 1]) {
      ctx.fillText(String(((n % 10) + 10) % 10), x + column / 2, cy + size * 0.03 + (n - position) * size);
    }
    ctx.restore();
    x += column;
    k += 1;
  }
  ctx.restore();
}

function drawPay(ctx, l, t, m, beat) {
  const punch = t < LAND ? 1 : 1 + 0.1 * Math.exp(-(t - LAND) * 9);
  const size = lerp(l.big, l.small, m) * punch;
  const cx = lerp(DW / 2, PAD + l.smallWidth / 2, m);
  const cy = lerp(1130, PAY_Y, m);
  const labelSize = lerp(52, 38, m);
  ctx.save();
  setFont(ctx, labelSize, BLACK);
  ctx.fillStyle = l.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(l.label, lerp(DW / 2, PAD + ctx.measureText(l.label).width / 2, m), cy - size / 2 - labelSize * 0.75);
  ctx.restore();

  drawAmount(ctx, l, cx, cy, size, t);

  const unitSize = lerp(76, 50, m);
  sticker(ctx, l.unit, lerp(DW / 2, PAD + stickerWidth(ctx, l.unit, unitSize) / 2, m), cy + size / 2 + 4, unitSize, {
    rotate: -0.05,
    scale: spring(t, LAND + 0.04, 3, 8) * (1 + 0.04 * beat),
    center: true,
  });
}

// Суммы нет — крупно сама работа. Первая строка на кадре с самого начала.
function drawHero(ctx, l, t, m, hook) {
  const lines = (hero, x, top, alpha, start, center) => {
    if (alpha <= 0) return;
    ctx.save();
    ctx.textAlign = center ? 'center' : 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = l.ink;
    setFont(ctx, hero.size, BLACK);
    hero.lines.forEach((line, i) => {
      const p = spring(t, start(i), 2.6, 9);
      ctx.globalAlpha = alpha * clamp01(p * 1.5);
      ctx.fillText(line, x, top + (i + 0.8) * hero.size * 1.02 + (1 - p) * 70);
    });
    ctx.restore();
  };
  const [bigTop, smallTop] = [1010, 362];
  const small = !l.bare && (!hook || m > 0.5);
  if (hook || l.bare) lines(l.heroBig, DW / 2, bigTop, l.bare ? 1 : 1 - at(t, hook - 0.1, 0.16), (i) => (i ? LAND - 0.5 + i * 0.17 : -0.4), true);
  if (small) lines(l.heroSmall, PAD, smallTop, hook ? at(t, hook + 0.08, 0.2) : 1, (i) => (hook ? hook + 0.1 : -0.25) + i * 0.06, false);
  const [hero, top] = small ? [l.heroSmall, smallTop + 26] : [l.heroBig, bigTop + 34];
  sticker(ctx, l.label, small ? PAD + 10 : DW / 2, top + hero.lines.length * hero.size * 1.02, small ? 34 : 44, {
    color: WHITE,
    ink: INK,
    rotate: -0.03,
    scale: spring(t, LAND + 0.1, 3, 8),
    center: !small,
  });
}

// Строка карточки: красная точка, текст, а цифры — под маркером, как будто выделили от руки.
const UNIT_WORD = /^(?:сом|лет|года|–|-)[,.;)]?$/;
function drawFact(ctx, l, lines, y, t, start) {
  const p = easeOutHard(at(t, start - 0.06, 0.38));
  if (p <= 0) return;
  const { factSize: size } = l.card;
  const left = CARD_X + CARD_PAD;
  ctx.save();
  ctx.globalAlpha = Math.min(1, p * 1.4);
  ctx.translate((1 - p) * -90, 0);

  const dot = spring(t, start, 3, 9);
  ctx.save();
  ctx.translate(left + 11, y + size * 0.66);
  ctx.rotate((1 - dot) * 2);
  ctx.scale(dot, dot);
  ctx.fillStyle = RED;
  plate(ctx, -11, -11, 22, 22, 6);
  ctx.restore();

  setFont(ctx, size, MEDIUM);
  const space = ctx.measureText(' ').width;
  lines.forEach((line, row) => {
    const baseline = y + row * size * FACT_LINE + size * 0.98;
    const words = line.split(' ');
    const marked = (i) => DIGIT.test(words[i] || '') || (UNIT_WORD.test(words[i] || '') && DIGIT.test(words[i - 1] || ''));
    let x = left + FACT_X;
    ctx.fillStyle = l.marker;
    words.forEach((word, i) => {
      const width = ctx.measureText(word).width;
      if (marked(i)) {
        const swipe = easeInOut(at(t, start + 0.25 + row * 0.08, 0.35));
        ctx.fillRect(x - 7, baseline - size * 0.86, (width + (marked(i + 1) ? 14 + space / 2 : 14)) * swipe, size * 1.12);
      }
      x += width + space;
    });
    ctx.fillStyle = INK;
    ctx.fillText(line, left + FACT_X, baseline);
  });
  ctx.restore();
}

function drawCard(ctx, l, t, hook) {
  if (l.bare || t < hook) return;
  const p = hook ? spring(t, hook, 2, 7.5) : 1;
  const { titleSize, titleLines, height } = l.card;
  ctx.save();
  ctx.translate(DW / 2, CARD_Y + height / 2 + (1 - p) * 1250);
  ctx.rotate((1 - p) * 0.12 - 0.008);
  ctx.translate(-DW / 2, -height / 2);
  card(ctx, CARD_X, 0, CARD_W, height, 46, WHITE);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  let y = CARD_PAD;
  let n = 0;
  for (const line of titleLines) {
    let x = CARD_X + CARD_PAD;
    setFont(ctx, titleSize, BLACK);
    ctx.fillStyle = INK;
    for (const word of line.split(' ')) {
      const q = hook ? easeOutHard(at(t, hook + 0.18 + n * 0.05, 0.4)) : 1;
      ctx.globalAlpha = q;
      ctx.fillText(word, x, y + titleSize * 0.86 + (1 - q) * 60);
      x += ctx.measureText(`${word} `).width;
      n += 1;
    }
    y += titleSize * TITLE_LINE;
  }
  ctx.globalAlpha = 1;
  if (titleLines.length) y += TITLE_GAP;
  l.card.facts.forEach((lines, i) => {
    drawFact(ctx, l, lines, y, t, factAt(l, hook, i));
    y += lines.length * l.card.factSize * FACT_LINE + FACT_GAP;
  });
  ctx.restore();
}

// Всё, кроме фона: картинка для ленты берёт это же, но в кадр 4:5 (см. still).
function drawListing(ctx, l, t, hook) {
  // m: 0 — крупный план, 1 — карточка.
  const m = l.bare ? 0 : hook ? easeInOut(at(t, hook - 0.12, 0.42)) : 1;
  const beat = t > LAND ? pulse(t) : 0;
  const shake = t > LAND ? Math.exp(-(t - LAND) * 11) * 16 : 0;
  ctx.save();
  ctx.translate(Math.sin(t * 95) * shake, Math.cos(t * 83) * shake);

  // В пачке конфетти — за карточкой: на ней в это время уже читают.
  const bits = () => confetti(ctx, t - LAND, lerp(540, 380, m), lerp(1120, PAY_Y, m), [RED, WHITE, INK, mix(l.color, INK, 0.25)]);
  if (m === 1) bits();
  drawCard(ctx, l, t, hook);
  const fall = spring(t + (m ? 0 : 0.16), m ? 0.05 : 0, 2.4, 6.5);
  const bump = t < 0.5 ? 0.16 * Math.exp(-(((t - 0.13) / 0.07) ** 2)) : 0;
  drawArt(
    ctx, l,
    lerp(DW / 2, 846, m), lerp(580, 640, m) + Math.sin(t * 2.2) * 8 - (1 - (hook || l.bare ? spring(t + 0.16, 0, 2.4, 6.5) : fall)) * 760,
    lerp(690, 400, m), Math.sin(t * 1.7) * 0.05, 1 - 0.09 * beat * (1 - m * 0.4) - bump
  );
  if (m < 1) bits();
  if (l.amount) drawPay(ctx, l, t, m, beat);
  else drawHero(ctx, l, t, m, hook);
  ctx.restore();

  sticker(ctx, l.head, PAD - 14, TOP_Y, l.headSize, { rotate: -0.035 });
  sticker(ctx, l.city, l.cityX, TOP_Y, 38, { color: WHITE, ink: INK, rotate: 0.03 });

  // Адрес сайта и число — внизу до конца кадра.
  const p = hook ? easeOutHard(at(t, (l.bare ? 0 : hook) + 0.3, 0.4)) : 1;
  if (p <= 0) return;
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 60);
  logo(ctx, PAD, FOOTER_Y, 74, RED, WHITE);
  ctx.fillStyle = l.ink;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  setFont(ctx, 50, BLACK);
  ctx.fillText('шабашка.com', PAD + 94, FOOTER_Y + 38);
  ctx.textAlign = 'right';
  setFont(ctx, 38, BOLD);
  ctx.fillText(l.day, DW - PAD, FOOTER_Y + 38);
  ctx.restore();
}

function drawScene(ctx, l, t, hook) {
  const m = l.bare ? 0 : hook ? easeInOut(at(t, hook - 0.12, 0.42)) : 1;
  burst(ctx, t + l.index * 2, l.color, lerp(DW / 2, 800, m), lerp(640, 620, m), DH, l.light);
  drawListing(ctx, l, t, hook);
}

// ---------- концовка ----------

const TAP = 1.75;
const TYPE_AT = 0.75;
const ADDRESS = 'шабашка.com';
const HAND = new Path2D('M36 6 a9 9 0 0 1 18 0 V44 l24 6 a12 12 0 0 1 9 13 l-4 26 a14 14 0 0 1 -14 12 H44 a14 14 0 0 1 -11 -5 L12 72 a8 8 0 0 1 11 -11 l13 11 Z');

function drawHand(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  ctx.rotate(-0.22);
  ctx.translate(-45, 0);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 7;
  ctx.strokeStyle = INK;
  ctx.fillStyle = '#ffd9b8';
  ctx.fill(HAND);
  ctx.stroke(HAND);
  ctx.restore();
}

// Бегущая лента: что ещё есть на сайте.
const TAPE = 'ЗАКАЗЫ  •  ВАКАНСИИ  •  УСЛУГИ  •  ';
function drawTape(ctx, t) {
  ctx.save();
  ctx.translate(DW / 2 + (1 - easeOutHard(at(t, 0.35, 0.6))) * 1300, 1430);
  ctx.rotate(-0.06);
  ctx.fillStyle = INK;
  ctx.fillRect(-700, -44, 1400, 112);
  ctx.fillStyle = YELLOW;
  ctx.fillRect(-700, -56, 1400, 112);
  setFont(ctx, 62, BLACK);
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const width = ctx.measureText(TAPE).width;
  for (let x = -700 - ((t * 190) % width); x < 700; x += width) ctx.fillText(TAPE, x, 4);
  ctx.restore();
}

// Адрес печатается в строке, и по ней жмёт палец: номер — на сайте, в кадре его нет.
function drawAddress(ctx, t) {
  const p = spring(t, BEAT, 2.2, 8);
  if (p <= 0) return;
  const press = Math.exp(-(((t - TAP) / 0.07) ** 2));
  const tapped = t > TAP;
  const [x, y, w, h] = [-468, -84, 936, 168];
  ctx.save();
  ctx.translate(DW / 2, 1010);
  const scale = p * (1 - 0.06 * press) * (tapped ? 1 + 0.02 * pulse(t) : 1);
  ctx.scale(scale, scale);
  card(ctx, x, y, w, h, h / 2, WHITE, [12, 14]);
  logo(ctx, -440, -54, 108, RED, WHITE);
  const typed = ADDRESS.slice(0, Math.floor(at(t, TYPE_AT, 0.75) * ADDRESS.length + 0.001));
  setFont(ctx, 88, BLACK);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  ctx.fillText(typed, -300, 4);
  if (!tapped && (typed.length < ADDRESS.length || Math.floor(t * 4) % 2)) {
    ctx.fillStyle = RED;
    ctx.fillRect(-296 + ctx.measureText(typed).width, -44, 7, 88);
  }
  if (tapped) {
    const ripple = easeOut(at(t, TAP, 0.5));
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    ctx.clip();
    ctx.globalAlpha = 0.35 * (1 - ripple);
    ctx.fillStyle = RED;
    ctx.beginPath();
    ctx.arc(250, 20, ripple * 800, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const reach = easeOutHard(at(t, TAP - 0.55, 0.5));
  if (reach > 0) drawHand(ctx, lerp(1180, 790, reach), lerp(1500, 1040, reach) - press * 14, 190 * (1 - 0.1 * press));
}

function drawOutro(ctx, t, cta) {
  burst(ctx, t, RED, DW / 2, 780, DH, 0.09);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = WHITE;
  setFont(ctx, 156, BLACK);
  ['НОМЕР —', 'НА САЙТЕ'].forEach((line, i) => {
    const p = spring(t, 0.18 + i * 0.12, 2.4, 8);
    ctx.globalAlpha = clamp01(p * 1.5);
    ctx.fillText(line, PAD - (1 - p) * 220, 640 + i * 166);
  });
  ctx.globalAlpha = 1;
  drawTape(ctx, t);
  drawAddress(ctx, t);
  const p = easeOutHard(at(t, 1, 0.5));
  ctx.save();
  ctx.globalAlpha = p;
  setFont(ctx, 44, BOLD);
  ctx.fillStyle = WHITE;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  wrap(ctx, cta, 640).slice(0, 2).forEach((line, i) => ctx.fillText(line, PAD, 1200 + i * 58 + (1 - p) * 40));
  ctx.restore();
}

// ---------- склейки ----------

// Косые полосы, которыми одна сцена сметает другую.
function sweep(ctx, p, colors, draw) {
  const path = (i) => {
    const x = easeInOut(clamp01(p * 1.24 - i * 0.08)) * (DW + 700) - 350;
    ctx.beginPath();
    ctx.moveTo(-800, -10);
    ctx.lineTo(x + 300, -10);
    ctx.lineTo(x - 300, DH + 10);
    ctx.lineTo(-800, DH + 10);
    ctx.closePath();
  };
  colors.forEach((color, i) => {
    path(i);
    ctx.fillStyle = color;
    ctx.fill();
  });
  ctx.save();
  path(colors.length);
  ctx.clip();
  draw();
  ctx.restore();
}

// Плакат сдвигает предыдущий: через раз — вбок и вверх.
function push(ctx, p, up, before, after) {
  const e = easeInOut(p);
  for (const [shift, draw] of [[-e, before], [1 - e, after]]) {
    ctx.save();
    ctx.translate(up ? 0 : shift * DW, up ? shift * DH : 0);
    ctx.beginPath();
    ctx.rect(0, 0, DW, DH);
    ctx.clip();
    draw();
    ctx.restore();
  }
}

// ---------- ролик целиком ----------

// items — [{ parsed, listingType }, …]. head — название выпуска, opener — первый экран до
// объявлений ({ seconds, cover, color, light, cues, draw }, см. listReel.js).
//
// Отдаёт кадры по одному: холст один на всю сборку — сотни отдельных бесплатный Render не
// переживёт. cues — метки для звуков (sound.js), quiet — где музыка затаится перед концовкой.
async function createReel(items, { head, day, cta, students = false, opener = null }) {
  ensureFonts();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const used = [];
  const scenes = [];
  const cues = opener ? [...opener.cues] : [];
  let start = opener ? opener.seconds : 0;
  for (const [index, item] of items.entries()) {
    const l = layout(ctx, item, { index, total: items.length, head, day, students, used });
    l.image = await loadArt(l.art);
    used.push(l.color);
    const one = items.length === 1;
    const first = index === 0 && !opener;
    const hook = first ? (one ? HOOK_ONE : HOOK_MANY) : 0;
    const seconds = first && one ? ONE_SECONDS : first || one ? FIRST_SECONDS : NEXT_SECONDS;
    scenes.push({ l, start, hook });
    if (start) cues.push(['whoosh', start, 0.5]);
    cues.push(['hit', start + LAND, first ? 0.75 : 0.5]);
    if (hook && !l.bare) cues.push(['whoosh', start + hook, 0.45]);
    l.card.facts.forEach((_, i) => cues.push(['pop', start + factAt(l, hook, i), 0.4]));
    start += seconds;
  }
  const outroAt = start;
  const seconds = outroAt + OUTRO_SECONDS;
  cues.push(['whoosh', outroAt, 0.55], ['typing', outroAt + TYPE_AT, 0.45], ['click', outroAt + TAP, 0.9], ['chime', outroAt + TAP + 0.05, 0.35]);

  const drawAt = (scene, t) => drawScene(ctx, scene.l, Math.max(0, t - scene.start), scene.hook);
  const opening = opener ? { color: opener.color, light: opener.light } : { color: scenes[0].l.color, light: scenes[0].l.light };

  return {
    seconds,
    frames: Math.round(seconds * FPS),
    // Обложка в сетке профиля: первый экран, а без него — первая карточка целиком.
    coverMs: Math.round((opener ? opener.cover : scenes[0].hook + (items.length === 1 ? 4 : 2.9)) * 1000),
    cues,
    quiet: [outroAt - BEAT, outroAt],
    frame(t) {
      ctx.setTransform(W / DW, 0, 0, W / DW, 0, 0);
      ctx.globalAlpha = 1;
      const cut = (when) => at(t, when - CUT / 2, CUT);
      const last = scenes[scenes.length - 1];
      if (t >= outroAt - CUT / 2) {
        const p = cut(outroAt);
        if (p < 1) {
          drawAt(last, t);
          sweep(ctx, p, [WHITE, INK], () => drawOutro(ctx, Math.max(0, t - outroAt), cta));
        } else {
          drawOutro(ctx, t - outroAt, cta);
          // Последний миг — снова цвет первого кадра: Instagram крутит ролик по кругу, и шва не видно.
          const back = at(t, seconds - 0.3, 0.3);
          if (back > 0) sweep(ctx, back, [INK, WHITE], () => burst(ctx, 0, opening.color, DW / 2, 640, DH, opening.light));
        }
      } else {
        const now = scenes.findLastIndex((scene) => t >= scene.start - (scene.start ? CUT / 2 : 0));
        const p = now < 0 || !scenes[now].start ? 1 : cut(scenes[now].start);
        if (now < 0) opener.draw(ctx, t);
        else if (p >= 1) drawAt(scenes[now], t);
        else push(ctx, p, now % 2 === 1, () => (now ? drawAt(scenes[now - 1], t) : opener.draw(ctx, t)), () => drawAt(scenes[now], t));
      }
      // data() отдаёт вид на пиксели самого холста, а поток пишет буфер не сразу — без копии
      // следующий кадр затёр бы ещё не ушедший в ffmpeg.
      return Buffer.from(canvas.data());
    },
  };
}

// То же объявление одним кадром 4:5 — когда ролик до Instagram не доехал или нужна картинка к
// посту. Кадр ролика выше: содержимое чуть уменьшаем, фон рисуем на всю картинку.
const STILL_W = 1080;
const STILL_H = 1350;
const STILL_SCALE = 0.93;
const STILL_AT = 2.45;
async function still(item, { head, day, students = false }) {
  ensureFonts();
  const canvas = createCanvas(STILL_W, STILL_H);
  const ctx = canvas.getContext('2d');
  const l = layout(ctx, item, { head, day, students });
  l.image = await loadArt(l.art);
  burst(ctx, STILL_AT, l.color, l.bare ? DW / 2 : 800, 420, STILL_H, l.light);
  ctx.translate((DW * (1 - STILL_SCALE)) / 2, 44 - TOP_Y * STILL_SCALE);
  ctx.scale(STILL_SCALE, STILL_SCALE);
  drawListing(ctx, l, STILL_AT, 0);
  // JPEG, а не PNG: Instagram принимает в ленту только его.
  return canvas.encode('jpeg', 92);
}

module.exports = { createReel, still, layout, W, H, FPS, STILL_W, STILL_H, STUDENT_BLUE, NEXT_SECONDS };
