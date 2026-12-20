// Истории: Instagram, WhatsApp-канал и WhatsApp-группа (владелец, 17.12.2026: «хочу, чтобы бот
// самостоятельно публиковал сторисы в Инстаграме, в Threads и в WhatsApp»).
//
// Четыре в день, все — вакансии дня (владелец, 18.12.2026: «в сторисы пусть попадают именно
// вакансии дня — утро на Шабашке, вечер на Шабашке и так далее»): утренний топ, подработка,
// свежие вакансии днём и вечерняя оплата за день. Списки утра, подработки и вечера — те же, что
// у рубрик (rubrics.js), картинки рисует social/card.js. Куда ещё зайти — в подписи в WhatsApp;
// в Instagram подписи нет, поэтому адрес WhatsApp-группы — и на самой картинке.
//  • Instagram — обычная история через API.
//  • WhatsApp — история канала и история группы для общения (story в whatsapp/channel.js
//    и whatsapp/group.js).
//  • Threads своих историй не имеет: один пост в день Meta кладёт в историю Instagram
//    (onStory в rubrics.js).
//
// Устроено как рубрики: обход раз в 10 минут, день занимается в базе до выхода, итог — в
// счётчиках сводки. STORIES=off — не выпускать.
const feedStats = require('./feedStats');
const { esc } = require('./api');
const { RUBRICS, STORIES_ON } = require('./rubrics');
const card = require('../social/card');
const social = require('../social');
const whatsapp = require('../whatsapp');
const repo = require('../rubricsRepo');
const { tag } = require('../sourceTag');
const { payText } = require('../salaryUnit');
const { plural } = require('./format');
const { dayLabel } = require('../morning');
const { localPhone } = require('../phone');

const HOUR_MS = 60 * 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
const LATE_HOURS = 2;
const ROWS = 5;
const MIN_ITEMS = 3;

// Картинка. Нижняя строка списка — адрес WhatsApp-группы (короткий: его набирают руками);
// группы нет — то, что было у выпуска.
async function render(deps, morning) {
  const chat = deps.waChat ? await deps.waChat('').catch(() => '') : '';
  return card.renderStory(chat ? { ...morning, note: `WhatsApp-группа: ${deps.pretty(chat)}` } : morning);
}

// Номер у каждой строки: в истории Instagram ни подписи, ни ссылок, и люди писали владельцу
// «можете дать номер этой вакансии» (20.12.2026).
const withPhones = (rows, items) =>
  rows.map((row, i) => {
    const phone = localPhone(items[i].parsed.phone);
    return phone ? { ...row, phone } : row;
  });

// Список из рубрики; null — данных мало. siteUrl рубрике нужен для ссылок в тексте.
async function list(key, deps, now) {
  const post = await RUBRICS.find((rubric) => rubric.key === key).make({ ...deps, now });
  if (!post) return null;
  const morning = post.morning(Math.min(ROWS, post.items.length));
  return render(deps, { ...morning, rows: withPhones(morning.rows, post.items) });
}

// «День на Шабашке»: самые свежие вакансии с зарплатой. Без суммы строка на картинке пустая,
// такие пропускаем.
async function day(deps, now) {
  const items = (await repo.freshVacancies({ limit: ROWS * 3 })).filter(
    (item) => item.salary && (item.salary.min || item.salary.max)
  );
  if (items.length < MIN_ITEMS) return null;
  const n = Math.min(ROWS, items.length);
  return render(deps, {
    look: 'day',
    day: dayLabel(now),
    head: `${n} ${plural(n, ['свежая вакансия', 'свежие вакансии', 'свежих вакансий'])}`,
    rows: withPhones(
      items
        .slice(0, n)
        .map((item) => ({ pay: payText('vacancy', item.salary.min, item.salary.max), title: item.parsed.title })),
      items
    ),
    note: '',
  });
}

const phones = (type) => ({ siteUrl, pretty }) => `📞 Позвонить и узнать условия — на сайте: ${pretty(tag(siteUrl(type), 'whatsapp'))}`;

// hour — по Бишкеку, через час после рубрики с тем же списком. caption(deps) — первая строка
// подписи в WhatsApp (в Instagram подписи нет), вторую добавляет площадка (см. PLACES).
const STORIES = [
  { key: 'top', hour: 10, draw: (deps, now) => list('top', deps, now), caption: phones('vacancy') },
  { key: 'orders', hour: 14, draw: (deps, now) => list('orders', deps, now), caption: phones('order') },
  { key: 'day', hour: 17, draw: day, caption: phones('vacancy') },
  { key: 'daily', hour: 21, draw: (deps, now) => list('daily', deps, now), caption: phones('vacancy') },
];

// Куда ещё зайти — под подписью. Владелец, 18.12.2026: из канала — в WhatsApp-группу для
// общения, из группы — в Telegram-группу. Ссылки нет — строки нет.
const withLine = (caption, line) => [caption, ...(line ? [line] : [])].join('\n');
const chatLine = (url) => url && `💬 Пишите и общайтесь в нашей WhatsApp-группе: ${url}`;
const telegramLine = (url) => url && `✈️ Наша Telegram-группа — вакансии там сразу, как выходят: ${url}`;

// Куда идёт история: key — счётчик сводки, none — что сказать, если площадки нет.
// send отвечает null, когда туда не шли.
const PLACES = [
  {
    key: 'ig',
    label: 'Instagram',
    none: '— не настроен',
    send: async (story, { image }) => {
      const r = await social.shareStory(image);
      if (r && !r.posted) throw new Error(r.reason);
      return r;
    },
  },
  {
    key: 'wa',
    label: 'WhatsApp-канал',
    none: '— канал выключен',
    send: async (story, picture, deps) =>
      whatsapp.channelStory({ ...picture, caption: withLine(story.caption(deps), chatLine(await whatsapp.groupUrl())) }),
  },
  {
    key: 'wag',
    label: 'WhatsApp-группа',
    none: '— группы нет',
    send: (story, picture, deps) =>
      whatsapp.groupStory({ ...picture, caption: withLine(story.caption(deps), telegramLine(deps.telegramUrl)) }),
  },
];

// Отправить готовую картинку везде сразу. Итог — по площадкам: { label, none, ok, reason };
// ok null — туда не шли.
async function send(story, picture, deps) {
  return Promise.all(
    PLACES.map(async ({ key, label, none, send: to }) => {
      const result = { label, none, ok: null, reason: '' };
      try {
        if (!(await to(story, picture, deps))) return result;
        result.ok = true;
      } catch (err) {
        Object.assign(result, { ok: false, reason: err.message });
        console.error(`[истории] ${story.key}, ${label}: ${err.message}`);
      }
      await feedStats.bump(`story.${key}${result.ok ? '' : '.no'}`);
      return result;
    })
  );
}

// Один обход: первая история, чьё окно открыто и которой сегодня ещё не было. День
// занимаем до выхода — перезапуск лучше потеряет историю, чем выложит её дважды; не
// ответила база — освобождаем. 'ok' | 'skip' | 'fail' или null — сейчас не время.
let busy = false;
async function tick(deps, now = Date.now()) {
  if (busy) return null;
  busy = true;
  try {
    const hour = new Date(now + 6 * HOUR_MS).getUTCHours();
    for (const story of STORIES) {
      if (hour < story.hour || hour >= story.hour + LATE_HOURS) continue;
      const mark = `story:${story.key}`;
      if (!(await feedStats.claimSetting(mark, feedStats.today(now)))) continue;
      let picture;
      try {
        picture = await story.draw(deps, now);
      } catch (err) {
        console.error(`[истории] ${story.key}: картинки нет:`, err.message);
        await feedStats.setSetting(mark, '').catch(() => {});
        return 'fail';
      }
      if (!picture) {
        await feedStats.bump('story.skip');
        return 'skip';
      }
      return (await send(story, picture, deps)).some((r) => r.ok) ? 'ok' : 'fail';
    }
    return null;
  } finally {
    busy = false;
  }
}

// /story [какая] — выпустить сейчас и сказать, что ответила каждая площадка. Расписание
// не трогает. Без слова — утро на Шабашке: топ за двое суток набирается всегда.
async function command(key, deps) {
  const story = STORIES.find((s) => s.key === (key || 'top'));
  if (!story) return `🤷 Такой истории нет. Есть: ${STORIES.map((s) => `/story ${s.key}`).join(', ')}.`;
  const picture = await story.draw(deps, Date.now());
  if (!picture) return '🤷 Объявлений меньше трёх — истории нет.';
  const results = await send(story, picture, deps);
  return [
    '📱 История',
    ...results.map(({ label, none, ok, reason }) => `${label}: ${ok === null ? none : ok ? '✅ вышла' : `⚠️ ${esc(reason)}`}`),
  ].join('\n');
}

// deps — от бота: siteUrl(type) и pretty(url) — как у рубрик, telegramUrl — ссылка на
// Telegram-группу для подписи, waChat(from) — на WhatsApp-группу (как у рубрик).
function start(deps) {
  if (!STORIES_ON) return;
  const run = () => tick(deps).catch((err) => console.error('[истории]', err));
  setInterval(run, TICK_MS).unref();
  setTimeout(run, 5 * 60 * 1000).unref();
  console.log(`[истории] в ${STORIES.map((s) => `${s.hour}:00`).join(', ')}`);
}

module.exports = { tick, start, command };
