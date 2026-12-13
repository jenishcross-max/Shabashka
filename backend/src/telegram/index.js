const crypto = require('crypto');
const express = require('express');
const tg = require('./api');
const bot = require('./bot');

// Секрет вебхука. До 12 декабря 2026 без TELEGRAM_WEBHOOK_SECRET проверки не было
// вовсе: любой, кто знает адрес /api/telegram/webhook, мог прислать «апдейт» от
// имени админа — нажатие кнопки «Опубликовать» или «Снять». Теперь секрет есть
// всегда: задан в переменной — берём его, нет — выводим из токена бота. Токен
// знают только Render и Telegram, а сам секрет бот передаёт Telegram при каждом
// запуске (setWebhook ниже), так что ничего настраивать не нужно.
function webhookSecret(env = process.env) {
  if (env.TELEGRAM_WEBHOOK_SECRET) return env.TELEGRAM_WEBHOOK_SECRET;
  if (!env.TELEGRAM_BOT_TOKEN) return '';
  return crypto.createHmac('sha256', env.TELEGRAM_BOT_TOKEN).update('shabashka-telegram-webhook').digest('hex');
}

const SECRET = webhookSecret();

// Сравнение за одинаковое время: по скорости ответа секрет не подобрать.
function sameSecret(given) {
  if (!SECRET || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const WEBHOOK_URL = process.env.TELEGRAM_WEBHOOK_URL || '';

const router = express.Router();

// Апдейты больше не выбрасываем при старте (аудит 10.12, п.10): с
// drop_pending_updates: true всё, что люди написали боту, пока Render
// перезапускал сервис, пропадало молча — нажатые кнопки, /start из группы.
// Цена — Telegram может прислать тот же апдейт дважды (не дождался ответа,
// повторил после перезапуска). Повторы отсеиваем по update_id.
const SEEN_MAX = 5000;
const seen = new Set();

function firstTime(update) {
  const id = update && update.update_id;
  if (!Number.isInteger(id)) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > SEEN_MAX) {
    // Set помнит порядок добавления — старые id уходят первыми.
    for (const old of seen) {
      seen.delete(old);
      if (seen.size <= SEEN_MAX / 2) break;
    }
  }
  return true;
}

function handle(update) {
  if (!firstTime(update)) return Promise.resolve(false);
  return bot.handleUpdate(update).then(() => true);
}

// Отвечаем Telegram сразу, а разбор запускаем в фоне: разбор скриншота занимает
// несколько секунд, а Telegram считает молчание дольше пары секунд сбоем и
// присылает тот же апдейт заново — получили бы дубли карточек.
router.post('/webhook', (req, res) => {
  // Без токена бот выключен — и принимать нечего.
  if (!sameSecret(req.get('X-Telegram-Bot-Api-Secret-Token'))) {
    return res.sendStatus(403);
  }
  res.sendStatus(200);
  handle(req.body).catch((err) => console.error('Telegram webhook:', err));
});

// Локально webhook некуда направить — там long polling. На Render free он бы не
// работал: сервис засыпает без входящих запросов, и опрос обрывается. Вебхук,
// наоборот, будит сервис входящим POST от Telegram.
async function startPolling() {
  await tg.call('deleteWebhook', { drop_pending_updates: false });
  console.log('Telegram-бот: long polling');

  let offset = 0;
  for (;;) {
    try {
      const updates = await tg.call('getUpdates', { offset, timeout: 30 });
      for (const update of updates) {
        offset = update.update_id + 1;
        await handle(update);
      }
    } catch (err) {
      console.error('Telegram polling:', err.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function start() {
  if (!bot.isConfigured()) {
    console.log('Telegram-бот выключен (нет TELEGRAM_BOT_TOKEN или TELEGRAM_ADMIN_IDS)');
    return;
  }

  // До настройки вебхука: объявления, отложенные прошлым процессом, должны
  // встать в очередь раньше того, что придёт сейчас, — они и ждут дольше.
  // Своих ошибок эта функция наружу не отдаёт, но упасть на ней бот не вправе:
  // не поднялось отложенное — работаем дальше без него.
  await bot.restoreDeferred().catch((err) => console.error('Отложенные объявления:', err));
  // Слежка за просмотрами рекламы и за заявками в ответах Threads. Обе
  // отчитываются в Telegram, поэтому и живут вместе с ботом.
  bot.startWatchers();

  if (WEBHOOK_URL) {
    await tg.call('setWebhook', {
      url: `${WEBHOOK_URL.replace(/\/$/, '')}/api/telegram/webhook`,
      secret_token: SECRET || undefined,
      // edited_message — для модератора группы (см. groupGuard.js).
      allowed_updates: ['message', 'edited_message', 'callback_query'],
      drop_pending_updates: false,
    });
    console.log('Telegram-бот: webhook');
    return;
  }

  startPolling(); // намеренно без await — это бесконечный цикл
}

module.exports = { router, start, firstTime, webhookSecret };
