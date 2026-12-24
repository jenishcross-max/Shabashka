// Разовое объявление во всех наших соцсетях. Владелец, 24 декабря 2026: «вообще везде написать, что у нас теперь
// появились услуги, вы можете выкладывать свои услуги».
//
// Выходит само после выкладки, один раз: отметка — в app_settings, перезапуск его не повторит. Новое объявление —
// новые тексты, картинка и KEY.
const fs = require('fs/promises');
const path = require('path');
const feedStats = require('./feedStats');
const { publish } = require('./socialPost');
const { SLUG } = require('./serviceInvite');
const { tag } = require('../sourceTag');
const { bishkekHour } = require('../keepalive');
const { esc } = require('./api');

const KEY = 'announce:uslugi';
const VERSION = '2026-12-24';
const PICTURE = path.join(__dirname, '../../assets/announcement/uslugi.jpg');

const DAY_FROM = 10;
const DAY_TO = 21;
const TICK_MS = 60 * 1000;
// После выкладки WhatsApp подключается не сразу. Не подключился — остальные из-за него не ждут.
const WHATSAPP_WAIT_MS = 20 * 60 * 1000;

const KINDS = 'Ремонт, сварка, сантехника, электрика, перевозки, уборка, маникюр, репетиторы и другое.';
const CALL =
  'Вы мастер? Выложите свои услуги с ценами, это бесплатно. Напишите боту, что делаете и сколько берёте, и пришлите фото работ. Мы посмотрим и опубликуем.';
const NEWS = 'О новых мастерах будем рассказывать здесь же.';
const BETA = 'Раздел новый, работает в тестовом режиме.';

function posts({ site, pretty }) {
  const list = `${site}/uslugi`;
  const form = (from) => `${site}/s/${SLUG}/${from}`;
  const a = (href, text) => `<a href="${esc(href)}">${esc(text)}</a>`;
  const words = [
    'На Шабашке появились услуги мастеров 🛠',
    '',
    'Вы мастер? Напишите свои цены: сколько берёте за метр шпаклёвки, за розетку, за рейс, за маникюр. Заказчик увидит их ещё до звонка.',
    '',
    `Выложить услугу — бесплатно: ${pretty(list)}`,
    '',
    BETA,
  ].join('\n');
  return {
    title: '📣 <b>Объявление об услугах</b> — в соцсетях',
    telegram: [
      '🛠 <b>На Шабашке появились услуги мастеров</b>',
      '',
      KINDS,
      '',
      `${CALL} ${NEWS}`,
      '',
      `👉 Выложить услугу: ${a(form('telegram'), pretty(`${site}/s/${SLUG}`))}`,
      `🔎 Все услуги: ${a(tag(list, 'telegram'), pretty(list))}`,
      '',
      BETA,
    ].join('\n'),
    whatsapp: [
      '🛠 *На Шабашке появились услуги мастеров*',
      '',
      KINDS,
      '',
      `${CALL} ${NEWS}`,
      '',
      `👉 Выложить услугу, в Telegram: ${pretty(form('whatsapp'))}`,
      `🔎 Все услуги и форма на сайте: ${pretty(tag(list, 'whatsapp'))}`,
      '',
      BETA,
    ].join('\n'),
    threads: { text: words, link: tag(list, 'threads') },
    caption: `${words}\n\n#шабашка #мастер #услуги #ремонт #бишкек #кыргызстан`,
    picture: () => fs.readFile(PICTURE),
    inTelegram: true,
  };
}

let waiting = null; // с какого времени ждём WhatsApp

// true — вышло (или хотя бы пробовали). deps — как у socialPost.js, ещё site, pretty(link), whatsappReady().
async function tick(deps, now = Date.now()) {
  const hour = bishkekHour(new Date(now));
  if (hour < DAY_FROM || hour >= DAY_TO) return false;
  waiting ??= now;
  if (!deps.whatsappReady() && now - waiting < WHATSAPP_WAIT_MS) return false;
  waiting = null;
  if (!(await feedStats.claimSetting(KEY, VERSION))) return false;
  await publish(posts(deps), deps);
  return true;
}

function start(deps) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(deps);
    } catch (err) {
      console.error('[объявление]', err.message);
    } finally {
      busy = false;
    }
  }, TICK_MS);
  timer.unref();
}

module.exports = { start, tick, posts };
