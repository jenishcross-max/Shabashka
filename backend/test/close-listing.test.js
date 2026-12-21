// «🔒 Закрыть» в боте (src/telegram/closeListing.js). Владельцу пишут «уберите объявление», он удалял
// пост в Threads и ролик — и терял просмотры (21 декабря 2026). Теперь карточка закрывается, посты
// остаются, а бот говорит, где в старых постах ещё стоит номер, и даёт готовый ответ человеку.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const closing = requireSrc('telegram/closeListing.js');

const sent = [];
const answers = [];
const edited = [];
const cancelled = [];
let texts = {};
let digests = [];
let editFails = null;
const deps = {
  send: async (chatId, text, extra) => sent.push({ chatId, text, extra }),
  answer: async (id, text) => answers.push(text),
  esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  url: (type, id) => `https://шабашка.com/${{ vacancy: 'vacancies', order: 'orders', ad: 'ads' }[type]}/${id}`,
  editPost: async (messageId, parsed) => {
    if (editFails) throw new Error(editFails);
    edited.push([Number(messageId), parsed && parsed.title]);
  },
  postLink: (messageId) => `https://t.me/shabashka/${messageId}`,
  postTexts: async ({ threadsPostId, instagramMediaId }) => ({
    threads: threadsPostId ? texts[threadsPostId] || null : null,
    instagram: instagramMediaId ? texts[instagramMediaId] || null : null,
  }),
  digests: async () => digests,
  cancelAd: async (id) => cancelled.push(id),
  removeThreads: async (id) => `🧵 удалил пост импорта ${id}`,
  pause: async () => {},
};
const press = (data) => ({ id: 'q', data, message: { chat: { id: 7 }, message_id: 1 } });
const buttons = (m) => ((m.extra && m.extra.reply_markup && m.extra.reply_markup.inline_keyboard) || []).flat().map((b) => b.callback_data);

let userId;
test.before(async () => {
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Бот', 'close@test.kg', '+996700007001', 'x', true, 'customer') RETURNING id`
  );
  userId = rows[0].id;
});
test.beforeEach(() => {
  for (const list of [sent, answers, edited, cancelled]) list.length = 0;
  texts = {};
  digests = [];
  editFails = null;
});

async function vacancy(posts = [], { isAd = false } = {}) {
  const { rows } = await db.query(
    `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, work_format, experience, whatsapp_phone)
     VALUES ($1, 'Повар в <кафе>', 'Описание', 'Общепит', 'gig', 'Бишкек', 'offline', 'no_experience', '+996700123456') RETURNING id`,
    [userId]
  );
  const id = rows[0].id;
  const importIds = [];
  for (const [channel, threads, instagram] of posts) {
    const added = await db.query(
      `INSERT INTO imported_listings (source, status, vacancy_id, parsed, channel_message_id, threads_post_id, instagram_media_id, is_ad)
       VALUES ('channel', 'published', $1, '{"title":"Повар"}', $2, $3, $4, $5) RETURNING id`,
      [id, channel, threads, instagram, isAd]
    );
    importIds.push(added.rows[0].id);
  }
  return { id, importIds };
}
const status = async (id) => (await db.query('SELECT status FROM vacancies WHERE id = $1', [id])).rows[0]?.status;

test('закрывает: карточка и посты остаются, пост в группе — «Набор закрыт», ответ человеку готов', async () => {
  const { id } = await vacancy([[55, '901', '801'], [56, '902', null]]);
  texts = {
    901: { text: 'Повар в кафе — 2 000 сом', link: 'https://www.threads.com/post/901' },
    902: { text: 'Повар, с 9:00 до 18:00', link: 'https://www.threads.com/post/902' },
    801: { text: 'Повар в кафе', link: 'https://www.instagram.com/reel/801' },
  };
  assert.equal(await closing.onCallback(press(`cl:vacancy:${id}`), deps), true);
  assert.equal(await status(id), 'closed', 'строка на месте: посты ведут на неё');
  assert.deepEqual(edited, [[56, 'Повар'], [55, 'Повар']], 'и у повтора тоже');
  const [report] = sent;
  assert.match(report.text, /🔒 <b>Вакансия закрыта<\/b>: «<a href="https:\/\/шабашка\.com\/vacancies\/\d+">Повар в &lt;кафе&gt;<\/a>»/);
  assert.match(report.text, /номера.*больше нет/i);
  assert.match(report.text, /Telegram-группе — «⛔ Набор закрыт»/);
  assert.match(report.text, /Threads и Instagram остались/);
  assert.doesNotMatch(report.text, /⚠️/);
  assert.match(report.text, /<code>[^<]*вакансия закрыта[^<]*<\/code>/i, 'ответ — одним нажатием');
  assert.deepEqual(buttons(report), []);

  await closing.onCallback(press(`cl:vacancy:${id}`), deps);
  assert.equal(answers.at(-1), 'Уже закрыто');
  assert.equal(sent.length, 1);
});

test('старый пост с номером: говорит где, Threads предлагает удалить, в Instagram — стереть номер', async () => {
  const { id, importIds } = await vacancy([[null, '903', '803']]);
  texts = {
    903: { text: 'Повар в кафе\n📞 +996 700 123-456', link: 'https://www.threads.com/post/903' },
    803: { text: 'Повар. Тел 0700123456', link: 'https://www.instagram.com/reel/803' },
  };
  digests = [{ title: '☕ Утро на Шабашке · 21 декабря', link: 'https://www.threads.com/post/700', others: 4 }];
  await closing.onCallback(press(`cl:vacancy:${id}`), deps);
  const [report] = sent;
  assert.match(report.text, /⚠️ В <a href="https:\/\/www\.threads\.com\/post\/903">посте Threads<\/a> стоит номер/);
  assert.match(report.text, /⚠️ В <a href="https:\/\/www\.instagram\.com\/reel\/803">подписи к ролику<\/a> стоит номер[^]*ролик и просмотры останутся/);
  assert.match(report.text, /⚠️ Номер есть и в выпуске «<a href="https:\/\/www\.threads\.com\/post\/700">☕ Утро на Шабашке · 21 декабря<\/a>»[^\n]*4/);
  assert.deepEqual(buttons(report), [`cl:th:${importIds[0]}`]);

  await closing.onCallback(press(`cl:th:${importIds[0]}`), deps);
  assert.equal(sent.at(-1).text, `🧵 удалил пост импорта ${importIds[0]}`);
});

test('чужой номер в ролике на троих — не наш; не прочитали пост — так и говорит', async () => {
  const { id } = await vacancy([[null, '904', '804']]);
  texts = { 804: { text: 'Швея 0555 000 111', link: 'https://www.instagram.com/reel/804' } };
  await closing.onCallback(press(`cl:vacancy:${id}`), deps);
  assert.doesNotMatch(sent[0].text, /стоит номер/);
  assert.match(sent[0].text, /Не смог проверить, нет ли номера в посте Threads/);
});

test('пост в группе уже поправлен или удалён — не ошибка; другая ошибка — ссылка', async () => {
  editFails = 'Bad Request: message is not modified';
  await closing.onCallback(press(`cl:vacancy:${(await vacancy([[60, null, null]])).id}`), deps);
  assert.match(sent.at(-1).text, /Набор закрыт/);
  editFails = 'Forbidden: bot is not a member';
  await closing.onCallback(press(`cl:vacancy:${(await vacancy([[61, null, null]])).id}`), deps);
  assert.match(sent.at(-1).text, /⚠️ Пост в Telegram-группе не поправить[^\n]*https:\/\/t\.me\/shabashka\/61/);
});

test('реклама — поднятия отменяются; поданное на сайте — без строк про посты', async () => {
  const ad = await vacancy([[62, '905', null]], { isAd: true });
  texts = { 905: { text: 'Реклама 0700123456', link: '' } };
  await closing.onCallback(press(`cl:vacancy:${ad.id}`), deps);
  assert.deepEqual(cancelled, ad.importIds);
  assert.match(sent.at(-1).text, /Поднятия рекламы отменены/);

  const site = await vacancy();
  await closing.onCallback(press(`cl:vacancy:${site.id}`), deps);
  assert.doesNotMatch(sent.at(-1).text, /Threads|Telegram|Instagram/);
  assert.equal(await closing.onCallback(press('fd:start'), deps), false, 'чужие кнопки не трогаем');
  assert.equal(await closing.onCallback(press('cl:vacancy:999999'), deps), true);
  assert.equal(answers.at(-1), 'Уже закрыто');
});
