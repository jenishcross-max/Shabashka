// Подошли ли ключи для удаления постов (README, «Ключи для удаления»). Проверять их удалением нельзя,
// поэтому спрашиваем у Meta права. Владелец вписал ключ на Render — бот сам пишет, что удаление заработало.
const threads = require('./threads');
const instagram = require('./instagram');

const WORDS = {
  ok: '✅ удаляю сам',
  none: '⚠️ нет ключа Facebook, дам ссылки на посты',
  denied: '⚠️ у ключа нет права удалять',
  blind: '⚠️ ключ Facebook не видит наш Instagram',
  unknown: '❔ проверить не вышло',
};
const NAMES = { threads: '🧵 Threads', instagram: '📸 Instagram' };

async function check() {
  const ask = (api) =>
    api.isConfigured()
      ? api.removalState().catch((err) => {
          console.error('[удаление] ключ не проверить:', err.message);
          return 'unknown';
        })
      : null;
  const [forThreads, forInstagram] = await Promise.all([ask(threads), ask(instagram)]);
  return { threads: forThreads, instagram: forInstagram };
}

const linesOf = (state) => [
  '🗑 Удаление постов рекламы:',
  ...Object.keys(NAMES)
    .filter((site) => state[site])
    .map((site) => `${NAMES[site]} — ${WORDS[state[site]]}`),
];

const lines = async () => linesOf(await check());

// Пишем, только когда удаление на площадке заработало или перестало работать.
const KEY = 'removal:keys';

async function announce({ getSetting, setSetting }, notify) {
  const before = JSON.parse((await getSetting(KEY)) || '{}');
  const now = await check();
  // Meta не ответила — остаётся то, что знали.
  for (const site of Object.keys(now)) if (now[site] === 'unknown') now[site] = before[site] || 'unknown';
  const changed = Object.keys(now).some((site) => (now[site] === 'ok') !== (before[site] === 'ok'));
  await setSetting(KEY, JSON.stringify(now));
  if (changed) await notify(linesOf(now).join('\n'));
}

// Раз после старта: новый ключ на Render — это всегда перезапуск.
function start(settings, notify) {
  setTimeout(
    () => announce(settings, notify).catch((err) => console.error('[удаление] проверка ключей:', err.message)),
    90 * 1000
  ).unref();
}

module.exports = { check, lines, announce, start };
