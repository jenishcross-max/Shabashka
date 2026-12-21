// Ссылка на WhatsApp-группу для общения (group — сама ссылка, см. whatsapp/group.js).
//
// Обычно — через шабашка.com/chat/<откуда>: переход виден в сводке (routes/go.js). Без «откуда» —
// короткий адрес, который набирают руками из Instagram. Threads — исключение: кириллический адрес
// там не нажимается (см. publish в social/threads.js), и 22 декабря 2026 люди писали, что не могут
// зайти в группу. Латинский chat.whatsapp.com нажимается; переходы оттуда не считаем.
function chatUrl(site, group, from = '') {
  if (!group) return '';
  if (from === 'threads') return group;
  return site ? `${site}/chat${from ? `/${from}` : ''}` : '';
}

module.exports = { chatUrl };
