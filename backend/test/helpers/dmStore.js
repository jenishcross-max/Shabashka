// Разговоры, очередь исходящих и чеки — в памяти, тем же набором функций,
// что у src/dm/store.js.
function memoryStore() {
  const chats = [];
  const outbox = [];
  const receipts = new Set();
  let seq = 0;
  const copy = (chat) => (chat ? JSON.parse(JSON.stringify({ ...chat, ad_image: null })) : null);
  const withImage = (chat) => chat && { ...copy(chat), ad_image: chat.ad_image };
  return {
    chats,
    outbox,
    get: async (channel, peer) => withImage(chats.find((c) => c.channel === channel && c.peer === peer)),
    byId: async (id) => withImage(chats.find((c) => c.id === id)),
    create: async (channel, peer, name) => {
      const chat = {
        id: (seq += 1),
        channel,
        peer,
        peer_name: name || null,
        stage: 'new',
        lang: 'ru',
        ad_text: null,
        ad_image: null,
        history: [],
        seen: [],
        payment: null,
        receipt_fails: 0,
        paused_until: null,
        campaign_id: null,
        updated_at: new Date(),
      };
      chats.push(chat);
      return withImage(chat);
    },
    save: async (chat) => {
      const i = chats.findIndex((c) => c.id === chat.id);
      chats[i] = { ...chat, updated_at: new Date() };
    },
    byCampaign: async (id) => withImage(chats.find((c) => c.campaign_id === id)),
    recent: async () => chats.map(copy),
    page: async (channel, { waiting = false, limit = 6, offset = 0 } = {}) =>
      chats
        .filter((c) => c.channel === channel && c.history.length && (!waiting || c.stage === 'handoff'))
        .sort((a, b) => b.updated_at - a.updated_at)
        .slice(offset, offset + limit)
        .map(copy),
    counts: async (channel) => {
      const shown = chats.filter((c) => c.channel === channel && c.history.length);
      return { total: shown.length, waiting: shown.filter((c) => c.stage === 'handoff').length };
    },
    peers: async () => chats.map((c) => c.peer),
    queue: async (chatId, text) => {
      outbox.push({ id: outbox.length + 1, chatId, text, sent: false });
    },
    outbox: async () => outbox.filter((o) => !o.sent),
    sent: async (id) => {
      outbox.find((o) => o.id === id).sent = true;
    },
    receiptSeen: async (keys) => keys.some((k) => receipts.has(k)),
    rememberReceipt: async (keys) => keys.forEach((k) => receipts.add(k)),
  };
}

module.exports = { memoryStore };
