// Адрес нашей Telegram-группы: TELEGRAM_GROUP_URL, по умолчанию t.me/Shabashkacom,
// off — никуда не звать.
function telegramGroup() {
  const raw = String(process.env.TELEGRAM_GROUP_URL ?? 't.me/Shabashkacom').trim();
  if (/^(off|no|нет|-)?$/i.test(raw)) return '';
  return /^https?:\/\//.test(raw) ? raw : `https://${raw}`;
}

// Ссылка для поста или кнопки — через шабашка.com/g/<откуда>: переход посчитается в
// сводке (см. routes/go.js). Адреса сайта нет — прямая.
function telegramGroupLink(siteUrl, from) {
  const group = telegramGroup();
  return group && siteUrl ? `${siteUrl}/g/${from}` : group;
}

module.exports = { telegramGroup, telegramGroupLink };
