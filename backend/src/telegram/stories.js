// Истории: Instagram и WhatsApp-группа (владелец, 17.12.2026: «хочу, чтобы бот
// самостоятельно публиковал сторисы в Инстаграме, в Threads и в WhatsApp»).
//
// Четыре в день: утренний топ, подработка, «мы есть в WhatsApp и Telegram» и вечерняя
// оплата за день. Списки — те же, что у рубрик (rubrics.js), картинки рисует
// social/card.js.
//  • Instagram — обычная история через API.
//  • WhatsApp — история группы для общения (story в whatsapp/group.js). У канала своих
//    историй через бота нет: WhatsApp включает их сам и не всем.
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
const { tag } = require('../sourceTag');

const HOUR_MS = 60 * 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
const LATE_HOURS = 2;
const ROWS = 5;

// Список из рубрики; null — данных мало. siteUrl рубрике нужен для ссылок в тексте.
async function list(key, deps, now) {
  const post = await RUBRICS.find((rubric) => rubric.key === key).make({ ...deps, now });
  return post && card.renderStory(post.morning(Math.min(ROWS, post.items.length)));
}

async function channels(deps, now) {
  const day = Math.floor((now + 6 * HOUR_MS) / (24 * HOUR_MS));
  return card.renderChannelsStory({ group: Boolean(await whatsapp.groupUrl()), turn: day });
}

const phones = (type) => ({ siteUrl, pretty }) => `📞 Телефоны — на сайте: ${pretty(tag(siteUrl(type), 'whatsapp'))}`;

// hour — по Бишкеку, через час после рубрики с тем же списком. caption — подпись под
// историей в WhatsApp (в Instagram подписи нет); без неё история в WhatsApp не идёт.
const STORIES = [
  { key: 'top', hour: 10, draw: (deps, now) => list('top', deps, now), caption: phones('vacancy') },
  { key: 'orders', hour: 14, draw: (deps, now) => list('orders', deps, now) },
  {
    key: 'channels',
    hour: 17,
    draw: channels,
    caption: ({ telegramUrl }) =>
      telegramUrl ? `✈️ Наша Telegram-группа: ${telegramUrl}` : 'Перешлите тому, кто ищет работу 🙌',
  },
  { key: 'daily', hour: 21, draw: (deps, now) => list('daily', deps, now), caption: phones('vacancy') },
];

// Отправить готовую картинку. Итог по площадкам: { ok, reason }; null — туда не шли.
async function send(story, picture, deps) {
  const [instagram, group] = await Promise.all([
    social
      .shareStory(picture.image)
      .then((r) => r && { ok: r.posted, reason: r.reason })
      .catch((err) => ({ ok: false, reason: err.message })),
    story.caption
      ? whatsapp
          .story({ ...picture, caption: story.caption(deps) })
          .then((r) => r && { ok: true })
          .catch((err) => ({ ok: false, reason: err.message }))
      : null,
  ]);
  for (const [key, label, result] of [['ig', 'Instagram', instagram], ['wa', 'WhatsApp', group]]) {
    if (!result) continue;
    if (!result.ok) console.error(`[истории] ${story.key}, ${label}: ${result.reason}`);
    await feedStats.bump(`story.${key}${result.ok ? '' : '.no'}`);
  }
  return { instagram, group };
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
      const { instagram, group } = await send(story, picture, deps);
      return [instagram, group].some((r) => r && r.ok) ? 'ok' : 'fail';
    }
    return null;
  } finally {
    busy = false;
  }
}

// /story [какая] — выпустить сейчас и сказать, что ответила каждая площадка. Расписание
// не трогает. Без слова — про каналы: ей не нужны свежие вакансии.
async function command(key, deps) {
  const story = STORIES.find((s) => s.key === (key || 'channels'));
  if (!story) return `🤷 Такой истории нет. Есть: ${STORIES.map((s) => `/story ${s.key}`).join(', ')}.`;
  const picture = await story.draw(deps, Date.now());
  if (!picture) return '🤷 Объявлений меньше трёх — истории нет.';
  const { instagram, group } = await send(story, picture, deps);
  const say = (label, result, none) =>
    `${label}: ${!result ? none : result.ok ? '✅ вышла' : `⚠️ ${esc(result.reason)}`}`;
  return [
    '📱 История',
    say('Instagram', instagram, '— не настроен'),
    say('WhatsApp-группа', group, story.caption ? '— группы нет' : '— эта история туда не идёт'),
  ].join('\n');
}

// deps — от бота: siteUrl(type) и pretty(url) — как у рубрик, telegramUrl — ссылка на
// Telegram-группу для подписи.
function start(deps) {
  if (!STORIES_ON) return;
  const run = () => tick(deps).catch((err) => console.error('[истории]', err));
  setInterval(run, TICK_MS).unref();
  setTimeout(run, 5 * 60 * 1000).unref();
  console.log(`[истории] в ${STORIES.map((s) => `${s.hour}:00`).join(', ')}`);
}

module.exports = { tick, start, command };
