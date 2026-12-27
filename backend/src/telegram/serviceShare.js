// Новая услуга сама выходит в соцсетях, как только её подтвердили (владелец, 24 декабря 2026: «как только
// появятся новые услуги, сразу их публиковать: у нас появился новый мастер, его зовут Эрмек и так далее»).
// Telegram-группа, WhatsApp-канал и группа, Threads, Instagram.
//
// Только слова: ни номера, ни фото мастера (его же решение). Instagram без картинки пост не берёт — там
// карточка с теми же словами (card.js). О постах мастер предупреждён в форме и может отказаться (share_ok).
// Одна услуга — один пост: правка и повторное «Опубликовать» его не повторяют (adsRepo.claimShare).
const repo = require('../adsRepo');
const card = require('../social/card');
const { weight, THREADS_LIMIT } = require('../social/video');
const { UNIT_LABELS } = require('../serviceRules');
const { withoutPhones } = require('../phone');
const { tag } = require('../sourceTag');
const { money } = require('../money');
const { plural } = require('./format');
const { publish } = require('./socialPost');
const { esc } = require('./api');

const PRICES = 6; // строк прайса в посте, остальное — на сайте
const ON_CARD = 5;

const pay = (row) => `${money(row.price)} сом ${UNIT_LABELS[row.unit]}`;
const place = (ad) => [ad.city, ad.address].filter(Boolean).join(', ');

// Мастер мог вписать номер и в заголовок, и в прайс, и в имя.
const clean = (ad) => ({
  ...ad,
  owner_name: withoutPhones(ad.owner_name).trim() || 'мастер',
  title: withoutPhones(ad.title).trim(),
  address: withoutPhones(ad.address).trim(),
  prices: ad.prices.map((row) => ({ ...row, name: withoutPhones(row.name).trim() || 'Работа' })),
});

// first — у человека это первая услуга. «Его зовут» не пишем: мастером бывает и она.
function textOf(ad, { first, link, shown = PRICES }) {
  const rest = ad.prices.length - shown;
  return [
    first ? `🛠 У нас появился новый мастер, зовут ${ad.owner_name}` : `🛠 У нас появилась новая услуга, мастер — ${ad.owner_name}`,
    '',
    ad.title,
    ...ad.prices.slice(0, shown).map((row) => `• ${row.name} — ${pay(row)}`),
    ...(rest > 0 ? [`…и ещё ${rest} ${plural(rest, ['работа', 'работы', 'работ'])}`] : []),
    `📍 ${place(ad)}`,
    '',
    `Цены — от самого мастера. Написать мастеру: ${link}`,
  ].join('\n');
}

function forThreads(ad, options) {
  for (let shown = PRICES; shown >= 0; shown -= 1) {
    const text = textOf(ad, { ...options, shown });
    if (weight(text) <= THREADS_LIMIT) return text;
  }
  return textOf({ ...ad, address: '' }, { ...options, shown: 0 });
}

const hashtags = (ad) => ['#шабашка', '#мастер', '#услуги', `#${ad.city.toLowerCase().replace(/[^\p{L}\d]/gu, '')}`, '#кыргызстан'].join(' ');

const picture = (ad, { first, link }) =>
  card.renderMorningStill({
    look: first ? 'master' : 'service',
    day: ad.city,
    head: `${ad.owner_name}: ${ad.title}`,
    rows: ad.prices.slice(0, ON_CARD).map((row) => ({ pay: pay(row), title: row.name })),
    note: link,
  });

// true — услуга вышла (или хотя бы пробовали), false — уже выходила или мастер просил только сайт.
//
// deps — от бота, как у socialPost.js; ещё link(id) и pretty(link) — адрес услуги на сайте.
async function share(raw, deps) {
  const claimed = await repo.claimShare(raw.id);
  if (!claimed?.share_ok) return false;

  const ad = clean(raw);
  const { first } = claimed;
  const url = deps.link(ad.id);
  const address = deps.pretty(url);
  const text = textOf(ad, { first, link: address });

  // Метку вместо адреса мастер в своём тексте набрать не может.
  const html = esc(textOf(ad, { first, link: '\u0001' })).replace('\u0001', () => `<a href="${esc(tag(url, 'telegram'))}">${esc(address)}</a>`);
  await publish(
    {
      title: `📣 <b>${esc(ad.title)}</b> — вышло не везде`,
      onlyProblems: true,
      telegram: html,
      whatsapp: textOf(ad, { first, link: deps.pretty(tag(url, 'whatsapp')) }),
      picture: () => (deps.picture || picture)(ad, { first, link: address }),
      threads: { text: forThreads(ad, { first, link: address }), link: tag(url, 'threads') },
      caption: `${text}\n\n${hashtags(ad)}`,
    },
    deps
  );
  return true;
}

module.exports = { share, textOf };
