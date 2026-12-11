const crypto = require('crypto');
const os = require('os');
// База — при первом запросе: bot.js, который зовёт whenLeader, грузят и тесты без базы.
const db = { query: (...args) => require('./db').query(...args) };

// Один «главный» процесс для фоновых задач (аудит 10.12, п.10).
//
// При деплое Render держит старый и новый процесс вместе, пока новый не
// поднимется. Оба запускали таймеры: сводка приходила дважды, подборка
// подписчикам — дважды, а чтение групп через юзер-сессию из двух мест подряд
// Telegram наказывает AUTH_KEY_DUPLICATED и сбрасывает сессию.
//
// Теперь фоновые задачи стартуют только у того, кто держит аренду в базе.
// Аренда, а не pg_try_advisory_lock: база стоит за пулером Supabase, и в
// режиме транзакций сессионный замок может отпустить чужое соединение. Строка
// с holder и сроком работает при любом пулере. Держатель продлевает её раз в
// 30 секунд; умер — через 90 секунд её забирает следующий.
//
// LEADER_LOCK=off — выключить (все задачи стартуют сразу, как раньше). База
// не ответила при старте — тоже стартуем сразу: двойная сводка лучше, чем
// бот, который молча ничего не делает.

const NAME = 'background';
const TTL_SEC = 90;
const RENEW_MS = 30 * 1000;
const RETRY_MS = 20 * 1000;

const holder = `${process.env.RENDER_INSTANCE_ID || os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`;

const tasks = [];
let leading = false;
let started = false;
let timer = null;

async function claim() {
  const { rows } = await db.query(
    `INSERT INTO leases (name, holder, expires_at) VALUES ($1, $2, NOW() + make_interval(secs => $3::int))
     ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
       WHERE leases.holder = EXCLUDED.holder OR leases.expires_at < NOW()
     RETURNING holder`,
    [NAME, holder, TTL_SEC]
  );
  return rows.length > 0 && rows[0].holder === holder;
}

function runTasks() {
  if (started) return;
  started = true;
  for (const { name, fn } of tasks.splice(0)) {
    try {
      const result = fn();
      if (result && typeof result.catch === 'function') result.catch((err) => console.error(`[${name}]`, err));
    } catch (err) {
      console.error(`[${name}]`, err);
    }
  }
}

// Задача, которая должна идти в одном процессе. Если этот процесс уже главный
// — стартует сразу.
function whenLeader(name, fn) {
  tasks.push({ name, fn });
  if (started) {
    started = false;
    runTasks();
  }
}

async function step() {
  let ok;
  try {
    ok = await claim();
  } catch (err) {
    if (!leading && !started) {
      console.error('[главный] аренду не взять, запускаю фоновые задачи без неё:', err.message);
      leading = true;
      runTasks();
    }
    return;
  }
  if (ok && !leading) {
    leading = true;
    console.log(`[главный] фоновые задачи в этом процессе (${holder})`);
    runTasks();
  } else if (!ok && leading) {
    // Аренду забрал другой — значит, нас считали мёртвым (процесс завис дольше
    // 90 с). Таймеры уже идут; остановить их по одному нечем — говорим в лог.
    leading = false;
    console.error('[главный] аренду забрал другой процесс — возможны двойные фоновые задачи');
  } else if (!ok && !started) {
    console.log('[главный] фоновые задачи держит другой процесс — жду');
  }
}

async function start() {
  if (/^(off|0|false|no)$/i.test(String(process.env.LEADER_LOCK || ''))) {
    leading = true;
    runTasks();
    return;
  }
  await step();
  const loop = async () => {
    await step().catch((err) => console.error('[главный]', err.message));
    timer = setTimeout(loop, leading ? RENEW_MS : RETRY_MS);
    timer.unref();
  };
  timer = setTimeout(loop, leading ? RENEW_MS : RETRY_MS);
  timer.unref();
}

const isLeader = () => leading;

// Для тестов: забыть состояние.
function reset() {
  tasks.length = 0;
  leading = false;
  started = false;
  if (timer) clearTimeout(timer);
  timer = null;
}

module.exports = { start, whenLeader, isLeader, step, reset, holder, TTL_SEC };
