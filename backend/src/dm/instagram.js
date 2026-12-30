const store = require('./store');
const agent = require('./igAgent');
const find = require('./igFind');
const { withLock } = require('./lock');
const api = require('../social/instagramDm');
const feedStats = require('../telegram/feedStats');

// Автоответчик в директе Instagram (владелец, 27 декабря 2026). Раз в минуту смотрит переписки через API Meta,
// понимает вопрос (igAgent.js) и отвечает. Ноутбук и Chrome не нужны, в отличие от Threads (index.js).
//
// Включает его владелец кнопкой в боте: до этого бот только проверяет, пускает ли Meta к сообщениям. На
// написанное до включения не отвечает — там владелец уже мог договориться сам. Вмешался владелец — бот в этой
// переписке молчит полсуток.

const CHANNEL = 'instagram';
const MIN_MS = 60 * 1000;
const HOUR_MS = 60 * MIN_MS;
const TICK_MS = MIN_MS;
// При деплое старый процесс ещё жив: дадим ему уйти (см. leader.js).
const FIRST_TICK_MS = 2 * MIN_MS;
// Вопрос часто пишут в три сообщения подряд: ответим на все сразу.
const QUIET_MS = 20 * 1000;
// Позже 24 часов Meta отвечать не даёт; час — запас.
const WINDOW_MS = 23 * HOUR_MS;
const PAUSE_MS = 12 * HOUR_MS;
const DAY_MS = 24 * HOUR_MS;
// Больше за сутки один человек по делу не спросит: это спор с ботом или другой бот. Дальше молчим, и владельца ради
// этого не зовём — только если вдруг речь о рекламе или обмане.
const DAILY_MAX = 8;
const PAGE_SIZE = 6;
const RECHECK_MS = HOUR_MS;
const BUSY_MS = 10 * MIN_MS;

const KEYS = { on: 'dm:ig:on', since: 'dm:ig:since', access: 'dm:ig:access', asked: 'dm:ig:asked' };

let hooks = { admin: async () => {} };
const use = (given) => {
  hooks = { ...hooks, ...given };
};
const notify = (event) => hooks.admin(event).catch((err) => console.error('[директ Instagram] админу:', err.message));

let me = null;
let waitUntil = 0;
let failNotedAt = 0;
let running = false;
// Переписка → её updated_time, когда разобрали: не изменилась — не перечитываем.
let done = new Map();

const isOn = async () => (await feedStats.getSetting(KEYS.on)) === '1';
const count = (key) =>
  feedStats.bump(`dm.ig.${key}`).catch((err) => console.error('[директ Instagram] счётчик:', err.message));

// Пустил ли Meta к сообщениям. Говорим владельцу только о переменах, поэтому состояние — в базе.
async function setAccess(next, err) {
  const before = await feedStats.getSetting(KEYS.access);
  if (before !== next) await feedStats.setSetting(KEYS.access, next);
  if (next !== 'ok') {
    waitUntil = Date.now() + RECHECK_MS;
    if (before !== next) await notify({ type: next === 'empty' ? 'igEmpty' : 'igDenied', error: err && err.message });
    return;
  }
  if (!(await feedStats.getSetting(KEYS.asked))) {
    await feedStats.setSetting(KEYS.asked, '1');
    await notify({ type: 'igReady' });
  } else if (before && before !== 'ok') {
    await notify({ type: 'igBack' });
  }
}

const timeOf = (message) => Date.parse(message.created_time) || 0;
const isMine = ({ from }) =>
  !!from && ([me.id, me.user_id].map(String).includes(String(from.id)) || (!!me.username && from.username === me.username));

// 'wait' — человек ещё пишет, вернёмся через минуту.
async function handle(id, since) {
  const now = Date.now();
  const chat = (await store.get(CHANNEL, id)) || { history: [], seen: [] };
  const known = new Set(chat.seen);
  const fresh = (await api.messageIds(id)).filter((m) => !known.has(m.id) && now - timeOf(m) < DAY_MS);
  // Нового от человека нет — не читаем и сами сообщения: переписка владельца боту не нужна.
  if (!fresh.some((m) => timeOf(m) > since)) return 'done';

  const messages = [];
  for (const { id: messageId, created_time } of fresh) messages.push({ created_time, ...(await api.message(messageId)), id: messageId });
  messages.sort((a, b) => timeOf(a) - timeOf(b));

  // Своё сообщение, которого бот не писал, — это владелец.
  const botSaid = new Set(chat.history.filter((h) => h.from === 'bot').map((h) => h.text));
  const byOwner = messages.filter((m) => isMine(m) && !botSaid.has(m.message));
  const lastOwner = Math.max(0, ...byOwner.map(timeOf));
  let pausedUntil = chat.paused_until ? new Date(chat.paused_until).getTime() : 0;
  if (lastOwner) pausedUntil = Math.max(pausedUntil, lastOwner + PAUSE_MS);

  const asked = messages.filter((m) => !isMine(m) && timeOf(m) > since && now - timeOf(m) < WINDOW_MS);
  const last = asked.at(-1);
  if (last && pausedUntil <= now && now - timeOf(last) < QUIET_MS) return 'wait';

  const text = asked.map((m) => m.message || '').filter(Boolean).join('\n').trim();
  const botToday = chat.history.filter((h) => h.from === 'bot' && now - h.at < DAY_MS).length;
  const silent = !last || pausedUntil > now;
  let out = { replies: [], handoff: false };
  if (!silent && botToday >= DAILY_MAX) {
    const { intent } = agent.quick(text) || {};
    out = { replies: [], handoff: ['ad', 'scam'].includes(intent), intent };
  }
  else if (!silent) {
    const refs = asked.map(agent.refsOf);
    const all = (key) => [...new Set(refs.flatMap((ref) => ref[key]))];
    const codes = all('codes');
    out = await agent.answer({
      text,
      history: chat.history,
      refs: {
        listings: refs.flatMap((ref) => ref.listings),
        // Свои посты не ответили — обойдёмся без них: ответ важнее точной ссылки.
        media: [...all('media'), ...(codes.length ? await api.mediaByCodes(codes).catch(() => []) : [])],
      },
      media: !text,
      find,
    });
  }

  // Сначала запоминаем, потом отвечаем: оборвётся между ними — человек останется без ответа, но не получит двух.
  const person = last && last.from;
  const saved = chat.id ? chat : await store.create(CHANNEL, id, person && person.username);
  saved.peer_name = (person && person.username) || saved.peer_name;
  saved.lang = out.lang || saved.lang;
  saved.seen = [...chat.seen, ...messages.map((m) => m.id)];
  // Чей ход — для списка в боте: ведёт бот, позвали владельца, владелец ответил сам.
  if (out.handoff) saved.stage = 'handoff';
  else if (lastOwner) saved.stage = 'owner';
  else if (!silent) saved.stage = 'new';
  // Переписку, которую ведёт владелец, не храним: боту она не нужна. Пока владелец не ответил — дописываем: он
  // откроет её в боте.
  if (!silent || saved.stage === 'handoff') {
    saved.history = [...chat.history, ...asked.map((m) => ({ from: 'them', text: m.message || '', at: timeOf(m) }))];
  }
  saved.paused_until = pausedUntil > now ? new Date(pausedUntil) : null;
  if (out.handoff) saved.paused_until = new Date(now + PAUSE_MS);
  await store.save(saved);
  if (silent) return 'done';

  try {
    for (const reply of out.replies) {
      const sentId = await api.send(person.id, reply);
      saved.history.push({ from: 'bot', text: reply, intent: out.intent, ...(out.why && { why: out.why }), at: Date.now() });
      if (sentId) saved.seen.push(sentId);
    }
  } catch (err) {
    console.error(`[директ Instagram] ответ не ушёл: ${err.message}`);
    await store.save(saved);
    if (out.handoff || Date.now() - failNotedAt > HOUR_MS) {
      failNotedAt = Date.now();
      await notify({ type: 'igSendFailed', chat: saved, text, error: err.message });
    }
    return 'done';
  }
  if (out.replies.length) {
    await store.save(saved);
    await count('answered');
  }
  if (out.byModel) await count('model');
  if (out.handoff) {
    await count('handoff');
    await notify({ type: 'igHandoff', chat: saved, intent: out.why || out.intent, text });
  }
  return 'done';
}

async function check() {
  if (!api.isConfigured() || Date.now() < waitUntil) return;
  let list;
  try {
    if (!me) me = await api.self();
    list = await api.conversations();
  } catch (err) {
    if (api.isDenied(err)) await setAccess('denied', err);
    else if (api.isBusy(err)) waitUntil = Date.now() + BUSY_MS;
    else console.error(`[директ Instagram] переписки не прочитать: ${err.message}`);
    return;
  }
  // В директ пишут каждый день: пусто бывает, только если Meta их не отдаёт.
  await setAccess(list.length ? 'ok' : 'empty');
  if (!list.length) return;

  if (!(await isOn())) {
    waitUntil = Date.now() + RECHECK_MS;
    return;
  }
  const since = Number(await feedStats.getSetting(KEYS.since)) || Date.now();
  const next = new Map();
  for (const { id, updated_time: updated } of list) {
    if (done.get(id) === updated || Date.parse(updated) <= since) {
      next.set(id, updated);
      continue;
    }
    try {
      if ((await withLock(id, () => handle(id, since))) === 'done') next.set(id, updated);
    } catch (err) {
      if (api.isBusy(err)) {
        waitUntil = Date.now() + BUSY_MS;
        break;
      }
      console.error(`[директ Instagram] переписку не разобрать: ${err.message}`);
    }
  }
  done = next;
}

async function tick() {
  if (running) return;
  running = true;
  try {
    await check();
  } finally {
    running = false;
  }
}

// Кнопка в боте. Включили — отвечаем на то, что придёт с этой минуты.
async function turn(on) {
  if (on) await feedStats.setSetting(KEYS.since, String(Date.now()));
  await feedStats.setSetting(KEYS.on, on ? '1' : '0');
  await feedStats.setSetting(KEYS.asked, '1');
  done = new Map();
  waitUntil = 0;
}

async function status() {
  const today = await feedStats.day();
  return {
    configured: api.isConfigured(),
    on: await isOn(),
    access: (await feedStats.getSetting(KEYS.access)) || 'unknown',
    answered: today['dm.ig.answered'] || 0,
    handoff: today['dm.ig.handoff'] || 0,
    model: today['dm.ig.model'] || 0,
  };
}

// Кому и что ответил — для бота (см. telegram/instagramDmView.js). total — в выбранном списке, size — на странице.
async function chats({ page = 0, waiting = false } = {}) {
  const [rows, counts] = await Promise.all([
    store.page(CHANNEL, { waiting, limit: PAGE_SIZE, offset: page * PAGE_SIZE }),
    store.counts(CHANNEL),
  ]);
  return { rows, total: waiting ? counts.waiting : counts.total, waiting: counts.waiting, size: PAGE_SIZE };
}

async function chat(id) {
  const found = await store.byId(id);
  return found && found.channel === CHANNEL ? found : null;
}

let timer = null;

// Только в главном процессе (leader.js): два процесса прислали бы человеку два ответа.
function start(given) {
  use(given);
  if (timer || !api.isConfigured()) return;
  const run = () => tick().catch((err) => console.error('[директ Instagram]', err.message));
  setTimeout(run, FIRST_TICK_MS).unref();
  timer = setInterval(run, TICK_MS);
  timer.unref();
}

module.exports = { start, use, tick, turn, status, chats, chat, CHANNEL };
