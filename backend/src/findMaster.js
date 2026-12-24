// «Нужен мастер» в WhatsApp (владелец, 23 декабря 2026: «заходишь в WhatsApp, выбираешь категорию… подождите
// 10 минут, найдём того, кто откликнется»). Встало на место биржи: там за всё время была одна задача,
// потому что заказчику приходилось регистрироваться, а об откликах ему никто не сообщал.
//
// Заказчик пишет первым. Бот узнаёт, что и где сделать, и спрашивает мастеров с такой работой в Telegram:
// «Свободны?». Кто ответил «да», того бот показывает заказчику — цена, фото работ, отзывы, — и заказчик
// выбирает цифрой. Номер заказчика получает только выбранный мастер.
//
// Откуда пришло сообщение, модуль не знает: customer() шлёт обычный текст, номер варианта — цифра. Кнопок
// нет нарочно — цифра работает в любом WhatsApp. Настоящий номер ещё не подключён, пока это проба (demo/).
const db = require('./db');
const adsRepo = require('./adsRepo');
const mastersRepo = require('./mastersRepo');
const spam = require('./spam');
const { read, rank, stems } = require('./serviceMatch');
const { CATEGORY_LABELS, UNIT_LABELS } = require('./serviceRules');
const { GROUPS, worksOf } = require('./serviceWorks');
const { money } = require('./money');
const { displayPhone } = require('./phone');
const { blockedIn } = require('./telegram/blocklist');
const { esc } = require('./telegram/api');

const WAIT_MINUTES = 10;
const ASK_MAX = 10; // скольких спрашиваем разом
const CONTACTS = 3;
const DAILY = 5;
const LABELS = Object.values(CATEGORY_LABELS);
const CODES = Object.keys(CATEGORY_LABELS);

const EXAMPLES = {
  repair: 'поклеить обои, 18 м²',
  build: 'забор из профнастила, 30 метров',
  plumbing: 'поменять смеситель на кухне',
  electric: 'поменять 3 розетки',
  furniture: 'собрать шкаф-купе, 2 метра',
  appliance: 'не сливает воду стиральная машина',
  cargo: 'перевезти мебель, 4 этаж, нужны грузчики',
  cleaning: 'убрать двухкомнатную квартиру после ремонта',
  auto: 'не заводится машина, Хонда Фит',
  garden: 'спилить два дерева во дворе',
  beauty: 'маникюр с покрытием',
  care: 'няня на вечер, ребёнку 3 года',
  lessons: 'математика, 9 класс, два раза в неделю',
  events: 'фотограф на день рождения, 2 часа',
  sewing: 'подшить брюки, 2 штуки',
  digital: 'сайт для кафе, пять страниц',
  office: 'сдать отчёт в налоговую',
  other: 'повесить полку и карниз',
};
// Мастер считает по метрам и точкам — без объёма цену он не назовёт.
const VOLUME = { m2: '18 м²', meter: '10 метров', point: '3 точки' };

const one = ({ rows }) => rows[0] || null;
const waLink = (phone, text) => `https://wa.me/${String(phone).replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
const priceOf = ({ name, price, unit }) => `${name} — ${money(price)} сом ${UNIT_LABELS[unit]}`;
const pricesOf = ({ rows }, separator = '\n') => rows.map(priceOf).join(separator);
const labelOf = (request) => CATEGORY_LABELS[request.category] || CATEGORY_LABELS.other;
const ratingOf = (master) => (master?.reviews ? `Оценка ${master.rating}, отзывов: ${master.reviews}` : 'Отзывов пока нет');

// ---------- Заявка ----------

const LIVE = "step <> 'closed' AND created_at > NOW() - INTERVAL '1 day'";
const active = async (chat) => one(await db.query(`SELECT * FROM service_requests WHERE chat = $1 AND ${LIVE} ORDER BY id DESC LIMIT 1`, [chat]));

async function save(request, fields) {
  const keys = Object.keys(fields);
  Object.assign(request, fields);
  await db.query(`UPDATE service_requests SET ${keys.map((key, i) => `${key} = $${i + 2}`).join(', ')} WHERE id = $1`, [request.id, ...keys.map((key) => fields[key])]);
  return request;
}

// Кого из мастеров спросили — вместе с услугой, которую им предложим показать.
async function asked(requestId, statuses) {
  const { rows } = await db.query(
    `SELECT a.*, u.name, ads.whatsapp_phone AS phone
       FROM service_asks a JOIN users u ON u.id = a.user_id JOIN ads ON ads.id = a.ad_id
      WHERE a.request_id = $1 AND a.status = ANY($2::text[]) ORDER BY a.n, a.user_id`,
    [requestId, statuses]
  );
  return rows;
}

// Мастера под заявку, лучшие первыми, каждый — один раз, с самой подходящей услугой. Кто отказался или не
// подошёл — уже не в счёт.
async function candidates(request) {
  const out = new Set((await asked(request.id, ['busy', 'lost'])).map((item) => item.user_id));
  const { ads: open } = await adsRepo.list({ kind: 'service', limit: 1000 });
  const cards = await mastersRepo.cards(open.map((ad) => ad.user_id));
  const all = open.filter((ad) => ad.whatsapp_phone && ad.whatsapp_phone !== request.phone && !out.has(ad.user_id)).map((ad) => ({ ...ad, master: cards.get(ad.user_id) }));
  const found = rank(all, { text: request.work, category: request.category, city: read(request.place).city });
  const seen = new Set();
  // Объявления из чатов — под одним общим аккаунтом, а люди за ними разные: различаем по номеру.
  const ads = found.ads.filter((ad) => !seen.has(ad.whatsapp_phone) && seen.add(ad.whatsapp_phone));
  // Работа есть в чьём-то прайсе — остальные из рубрики не нужны.
  const fits = ads.filter((ad) => ad.fits);
  return { fits, others: ads.filter((ad) => !ad.fits) };
}

// ---------- Заказчику ----------

const numbered = (labels) => labels.map((label, i) => `${i + 1}. ${label}`).join('\n');
const worksIn = (category) => GROUPS.find(({ id }) => id === category)?.works || [];

const MENU = [
  'Здравствуйте! Это Шабашка, помогу найти мастера. Бесплатно, пока в тестовом режиме.',
  '',
  'Какая работа нужна? Ответьте цифрой или напишите своими словами:',
  '',
  numbered(LABELS),
].join('\n');

const ask = {
  category: () => MENU,
  work: (request) => {
    const works = worksIn(request.category);
    const words = `Например: ${EXAMPLES[request.category || 'other']}.`;
    return works.length
      ? `*${labelOf(request)}*\n\nЧто нужно сделать? Ответьте цифрой, можно несколькими, или напишите словами. ${words}\n\n${numbered(works.map(({ label }) => label))}`
      : `*${labelOf(request)}*\n\nЧто нужно сделать и сколько? ${words}`;
  },
  place: (request) => {
    const volume = !/\d/.test(request.work) && VOLUME[worksOf(request.work)[0]?.unit];
    return volume
      ? `Где это и сколько примерно? Напишите город и район. Например: Бишкек, Джал, ${volume}.`
      : 'Где это? Напишите город и район. Например: Бишкек, Джал.';
  },
};

const contactLine = (ad) =>
  [
    `*${ad.is_imported ? 'Объявление из чата, мы его не проверяли' : ad.owner_name}*`,
    ad.work ? pricesOf(ad) : ad.title,
    `WhatsApp: ${waLink(ad.whatsapp_phone)}`,
  ].join('\n');
// Владелец, 24 декабря 2026: «написать в самом боте, что мы не несём ответственность, проверять человека нужно
// самим». Стоит везде, где заказчик получает номер мастера.
const RULES =
  'Мы только сводим вас с мастером: документы и качество работы не проверяем, за работу и расчёты не отвечаем. Проверьте его сами, о сумме и сроке договоритесь до начала, деньги вперёд не отправляйте.';
const contacts = (ads) => [...ads.slice(0, CONTACTS).map(contactLine), RULES].join('\n\n');

// Город заказчик мог назвать вместе с работой — второй раз не повторяем.
const recap = ({ category, work, place }) =>
  [labelOf({ category }), work, ...(read(work).city === place ? [] : [place])].map((part) => part.replace(/\.$/, '')).join('. ');

// Следующий вопрос — тот, на который ещё нет ответа. Всё знаем — ищем.
async function next(request, deps) {
  const step = !request.work && !request.category ? 'category' : !request.work ? 'work' : !request.place ? 'place' : 'search';
  if (step !== 'search') {
    await save(request, { step });
    return deps.customer(request.chat, ask[step](request));
  }
  return search(request, deps);
}

// again — заказчик уже выбирал и отказался («другой»).
async function search(request, deps, { again = false } = {}) {
  await save(request, { step: 'search', asked_at: new Date(), told_at: null });
  const { fits, others } = await candidates(request);
  const known = fits.some(reachable);
  const n = await askMasters(request, known ? fits : others, deps);
  const lines = again ? [] : [`Принял: ${recap(request)}`, ''];
  if (n) {
    if (!known && fits.length) lines.push('Такую работу делают, напишите им сами:', '', contacts(fits), '', `А я спрошу остальных из раздела «${labelOf(request)}».`, '');
    else if (!known) lines.push(`Точно такой работы в прайсах не нашёл, поэтому спрашиваю всех из раздела «${labelOf(request)}».`, '');
    lines.push(
      `Спросил мастеров: ${n}. Кто ответит, что свободен, — сразу пришлю его цену и фото работ. Если за ${WAIT_MINUTES} минут никто не ответит, тоже напишу.`,
      '',
      'Ваш номер увидит только тот, кого вы выберете. Передумали — напишите «стоп».'
    );
  } else {
    await save(request, { told_at: new Date() });
    if (fits.length || others.length) {
      lines.push(fits.length ? 'Напишите мастерам сами, вот кто делает такую работу:' : `Точно такой работы в прайсах не нашёл. Мастера из раздела «${labelOf(request)}», напишите им сами:`);
      lines.push('', contacts(fits.length ? fits : others), '');
      lines.push('Если появится ещё кто-то, до завтра пришлю и его. Уже не нужно — напишите «стоп».');
    } else if (again) {
      lines.push('Больше никого с такой работой у нас пока нет. Заявку держу до завтра: появится мастер — спрошу его и напишу вам.');
    } else {
      lines.push('Мастеров по такой работе у нас пока нет. Заявку держу сутки: появится мастер — спрошу его и напишу вам. Уже не нужно — напишите «стоп».');
    }
  }
  if (!again) lines.push('', `Бот работает в тестовом режиме, возможны ошибки. Продолжая, вы соглашаетесь с условиями: ${deps.siteUrl}/terms`);
  return deps.customer(request.chat, lines.join('\n'));
}

// Мастер ответил «свободен» — показываем его («может взяться»: имя бывает и женским): цена этой работы, первое фото, отзывы.
async function show(request, answer, deps) {
  const ad = await adsRepo.get(answer.ad_id);
  const [found] = rank([ad], { text: request.work, category: ad.category }).ads;
  const master = (await mastersRepo.cards([ad.user_id])).get(ad.user_id);
  const photo = ad.photos?.[0];
  await deps.customer(
    request.chat,
    [
      `*${answer.n}. ${ad.owner_name}* — может взяться`,
      found.work ? pricesOf(found) : 'Этой работы в прайсе нет, цену спросите у мастера',
      ratingOf(master),
      `Фото и все цены: ${deps.siteUrl}/ads/${ad.id}`,
      '',
      `Подходит — ответьте ${answer.n}.`,
    ].join('\n'),
    photo ? { photo: deps.photoUrl(photo) } : {}
  );
}

// ---------- Мастерам ----------

const askButtons = (id) => ({
  reply_markup: { inline_keyboard: [[{ text: '✅ Свободен', callback_data: `fm:yes:${id}` }, { text: '❌ Не могу', callback_data: `fm:no:${id}` }]] },
});
const orderText = (request) => [`<b>${esc(labelOf(request))}</b>`, esc(request.work), `📍 ${esc(request.place)}`].join('\n');

// До кого бот дотянется: кто подал услугу через него.
const reachable = (ad) => ad.from_bot && !ad.is_imported;

// Возвращает, скольких спросил.
async function askMasters(request, ads, deps) {
  let n = 0;
  for (const ad of ads.filter(reachable)) {
    if (n >= ASK_MAX) break;
    const chatId = Number(await mastersRepo.telegramOf(ad.user_id));
    const fresh = one(
      await db.query(
        'INSERT INTO service_asks (request_id, user_id, ad_id, chat_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING user_id',
        [request.id, ad.user_id, ad.id, chatId]
      )
    );
    if (!fresh) continue;
    try {
      await deps.send(
        chatId,
        `🔔 <b>Заказчик ищет мастера</b>\n\n${orderText(request)}\n\n${
          ad.work
            ? `Сможете взяться? Если да, покажу ему вас и цену: «${esc(pricesOf(ad, '; '))}». Выбирает заказчик.`
            : 'Такой работы в вашем прайсе нет, но раздел ваш. Сможете взяться? Если да, покажу вас заказчику, цену он спросит у вас.'
        }`,
        askButtons(request.id)
      );
      n += 1;
    } catch (err) {
      console.error(`[нужен мастер] мастеру ${ad.user_id} не написал:`, err.message);
      await db.query('DELETE FROM service_asks WHERE request_id = $1 AND user_id = $2', [request.id, ad.user_id]);
    }
  }
  return n;
}

// Сбой у одного мастера не должен останавливать разговор с заказчиком.
const tell = (chatId, html, deps, extra) => deps.send(Number(chatId), html, extra).catch((err) => console.error('[нужен мастер] мастеру не написал:', err.message));

// Кнопки «Свободен» и «Не могу». true — наши.
async function onCallback(query, deps) {
  const [scope, action, rawId] = String(query.data || '').split(':');
  if (scope !== 'fm') return false;
  const id = Number(rawId);
  await deps.answer(query.id, '');
  const note = (text) => deps.edit(query.message.chat.id, query.message.message_id, text);
  const set = (from, to) =>
    db.query('UPDATE service_asks SET status = $4 WHERE request_id = $1 AND chat_id = $2 AND status = $3 RETURNING *', [id, query.from.id, from, to]).then(one);

  if (action === 'no') {
    if (await set('asked', 'busy')) await note('Понял, в этот раз без вас. Напишу, когда будет другая заявка.');
    return true;
  }
  const answer = await set('asked', 'free');
  if (!answer) return true;
  // Номер варианта даёт сама заявка: два мастера, ответившие разом, не получат одинаковый.
  const request = one(await db.query(`UPDATE service_requests SET last_n = last_n + 1 WHERE id = $1 AND step = 'search' AND ${LIVE} RETURNING *`, [id]));
  if (!request) {
    await note('Мастер уже не нужен: заказчик выбрал другого или передумал.');
    return true;
  }
  await db.query('UPDATE service_asks SET n = $3 WHERE request_id = $1 AND user_id = $2', [id, answer.user_id, request.last_n]);
  await note(`${orderText(request)}\n\n✅ Показал вас заказчику. Выберет — пришлю его номер.`);
  await show(request, { ...answer, n: request.last_n }, deps);
  return true;
}

// Появился новый мастер (услугу подтвердили в serviceReview.js) — спросим его о заявках, которые ещё ждут.
async function offer(ad, deps) {
  if (!ad?.from_bot) return;
  const { rows } = await db.query(`SELECT * FROM service_requests WHERE step = 'search' AND phone <> $1 AND ${LIVE} ORDER BY id`, [ad.whatsapp_phone]);
  for (const request of rows) {
    const found = rank([ad], { text: request.work, category: request.category, city: read(request.place).city });
    await askMasters(request, found.ads, deps);
  }
}

// ---------- Выбор ----------

async function choose(request, n, deps) {
  const free = await asked(request.id, ['free']);
  const picked = free.find((item) => item.n === n);
  if (!picked) {
    const lead = free.length ? `Под цифрой ${n} никого нет. Свободны:` : 'Пока никто не ответил, что свободен. Как ответят — сразу пришлю.';
    return deps.customer(request.chat, [lead, ...free.map((item) => `${item.n} — ${item.name}`)].join('\n'));
  }
  await save(request, { step: 'chosen' });
  await db.query("UPDATE service_asks SET status = 'chosen' WHERE request_id = $1 AND user_id = $2", [request.id, picked.user_id]);
  await deps.customer(
    request.chat,
    [
      `Вы выбрали: *${picked.name}*`,
      `WhatsApp: ${waLink(picked.phone)}`,
      '',
      'Заявка и ваш номер уже у мастера.',
      '',
      RULES,
      '',
      'Не сошлись — напишите «другой».',
    ].join('\n')
  );
  const hello = `Здравствуйте! Я с Шабашки, по вашей заявке: ${request.work}`.slice(0, 300);
  await tell(
    picked.chat_id,
    `✅ <b>Вас выбрали!</b>\n\n${orderText(request)}\n👤 ${esc(request.name)} · ${esc(displayPhone(request.phone))}\n\nНапишите сейчас, пока заказчик ждёт.`,
    deps,
    { reply_markup: { inline_keyboard: [[{ text: '💬 Написать в WhatsApp', url: waLink(request.phone, hello) }]] } }
  );
  for (const other of free) {
    if (other !== picked) await tell(other.chat_id, 'Заказчик выбрал другого мастера. Спасибо, что ответили!', deps);
  }
}

// «Другой»: прежнего отпускаем, показываем остальных свободных; их нет — спрашиваем, кого ещё не спрашивали.
async function another(request, deps) {
  for (const past of await asked(request.id, ['chosen'])) {
    await db.query("UPDATE service_asks SET status = 'lost' WHERE request_id = $1 AND user_id = $2", [request.id, past.user_id]);
    await tell(past.chat_id, 'Заказчик решил поискать другого мастера.', deps);
  }
  const free = await asked(request.id, ['free']);
  if (!free.length) return search(request, deps, { again: true });
  await save(request, { step: 'search' });
  return deps.customer(request.chat, ['Ещё свободны:', ...free.map((item) => `${item.n} — ${item.name}`), '', 'Ответьте цифрой.'].join('\n'));
}

// «Стоп» — говорим всем, кто ждёт. «Новая» после выбора прежнюю договорённость не отменяет.
async function close(request, deps, { cancel = true } = {}) {
  const waiting = await asked(request.id, cancel && request.step === 'chosen' ? ['chosen'] : ['free']);
  const { step } = request;
  await save(request, { step: 'closed' });
  if (step === 'chosen' && !cancel) return;
  for (const item of waiting) await tell(item.chat_id, 'Заказчик передумал, мастер ему уже не нужен.', deps);
}

// ---------- Что написал заказчик ----------

const FROM_SITE = /^\s*нужен мастер(?:\s*:\s*|\s*$)/i;
const STOP = /^(?:стоп|stop|отмена|отменить|не нужно|не надо|уже не нужно|уже нашли|уже наш[её]л|уже нашла)[.!]*$/i;
const ANOTHER = /^(?:друг\S+|другой мастер|другого)[.!]*$/i;
const AGAIN = /^(?:нов\S+|новая заявка|заново|сначала|меню|\/start)[.!]*$/i;
const THANKS = /^(?:(?:спасибо|большое|рахмат|чо[нң]|хорошо|ок|окей|ладно|понял|поняла|понятно|ясно|жду|да|👍)[\s,.!)]*)+$/iu;

// Рубрика и работа из первых слов. «Нужен сантехник» — это рубрика; «поменять смеситель на кухне» и просто
// «шпаклёвка» — уже работа.
function understand(text) {
  const rest = text.replace(FROM_SITE, '').trim();
  const at = LABELS.findIndex((label) => label.toLowerCase() === rest.toLowerCase());
  if (at >= 0) return { category: CODES[at], work: '', place: '' };
  const { category, city } = read(rest);
  const work = worksOf(rest).length || stems(rest).length >= 2 ? rest : '';
  return { category, work, place: work && city ? city : '' };
}

// «1», «1 и 4», «2, 5» — работы из списка группы. null — это не цифры или такой цифры нет.
function byNumbers(text, category) {
  if (!/^\d{1,2}(?:[\s,.;и]+\d{1,2})*[.)]?$/iu.test(text)) return null;
  const works = worksIn(category);
  const picked = [...new Set(text.match(/\d+/g))].map((n) => works[n - 1]);
  if (!picked.every(Boolean)) return null;
  // «Шпаклёвка, обои», но «Математика и физика, ОРТ».
  return picked.map(({ label }, i) => (i && !/^\p{Lu}{2}/u.test(label) ? label[0].toLowerCase() + label.slice(1) : label)).join(', ');
}

async function begin(who, text, deps) {
  const { n } = one(await db.query("SELECT COUNT(*)::int AS n FROM service_requests WHERE chat = $1 AND asked_at > NOW() - INTERVAL '1 day'", [who.chat]));
  if (n >= (deps.daily || DAILY)) return deps.customer(who.chat, `Сегодня вы уже отправили ${n} заявок. Напишите завтра.`);
  const { category, work, place } = understand(text);
  const { rows } = await db.query(
    "INSERT INTO service_requests (chat, phone, name, category, work, place, step) VALUES ($1, $2, $3, $4, $5, $6, 'category') RETURNING *",
    [who.chat, who.phone, String(who.name || 'Заказчик').slice(0, 60), category, work, place]
  );
  return next(rows[0], deps);
}

async function onMessage({ text: raw, ...who }, deps) {
  const text = String(raw || '').trim().slice(0, 1000);
  if (spam.forbidden(text) || (await blockedIn(who.phone))) return deps.customer(who.chat, 'С такой заявкой помочь не могу.');
  const request = await active(who.chat);
  if (!request) return THANKS.test(text) || STOP.test(text) ? null : begin(who, text, deps);

  if (STOP.test(text)) {
    await close(request, deps);
    return deps.customer(who.chat, 'Заявку отменил. Понадобится мастер — просто напишите сюда.');
  }
  if (FROM_SITE.test(text) || AGAIN.test(text)) {
    await close(request, deps, { cancel: false });
    return begin(who, AGAIN.test(text) ? '' : text, deps);
  }

  const number = /^\d{1,2}[.)]?$/.test(text) ? parseInt(text, 10) : null;
  const { step } = request;
  if (step === 'category') {
    if (CODES[number - 1]) return next(await save(request, { category: CODES[number - 1] }), deps);
    const known = understand(text);
    return next(await save(request, known.category || known.work ? known : { work: '' }), deps);
  }
  if (step === 'work') {
    const listed = byNumbers(text, request.category);
    if (listed) return next(await save(request, { work: listed }), deps);
    if (!/\p{L}{3}/u.test(text)) return deps.customer(who.chat, ask.work(request));
    return next(await save(request, { work: text, place: read(text).city || '' }), deps);
  }
  if (step === 'place') {
    if (!/\p{L}{2}/u.test(text)) return deps.customer(who.chat, ask.place(request));
    return next(await save(request, { place: text.slice(0, 200) }), deps);
  }

  if (THANKS.test(text)) return null;
  if (ANOTHER.test(text) && step === 'chosen') return another(request, deps);
  if (step === 'chosen') {
    const [master] = await asked(request.id, ['chosen']);
    return deps.customer(who.chat, `Напишите мастеру: ${waLink(master.phone)}\n\nНе сошлись — ответьте «другой». Нужна ещё одна работа — «новая».`);
  }
  if (number) return choose(request, number, deps);
  if (!/\p{L}{3}/u.test(text)) return null;
  await save(request, { work: `${request.work}\n${text}`.slice(0, 1500) });
  return deps.customer(who.chat, 'Добавил к заявке: мастер увидит это, когда вы его выберете.');
}

// Раз в минуту: кому за десять минут никто не ответил — пишем и даём контакты; старое закрываем и удаляем.
async function tick(deps, { minutes = WAIT_MINUTES } = {}) {
  await db.query("DELETE FROM service_requests WHERE created_at < NOW() - INTERVAL '90 days'");
  const { rows } = await db.query(
    `UPDATE service_requests SET told_at = NOW()
      WHERE step = 'search' AND told_at IS NULL AND last_n = 0 AND asked_at <= NOW() - $1 * INTERVAL '1 minute' AND ${LIVE} RETURNING *`,
    [minutes]
  );
  for (const request of rows) {
    const { fits, others } = await candidates(request);
    const ads = fits.length ? fits : others;
    const lines = ads.length
      ? [`Прошло ${WAIT_MINUTES} минут, свободным никто не отметился. Можно написать самим:`, '', contacts(ads)]
      : [`Прошло ${WAIT_MINUTES} минут. Все, кого я спросил, сейчас заняты.`];
    await deps.customer(
      request.chat,
      [
        ...lines,
        '',
        'Заявку держу до завтра: ответит кто-то ещё — сразу пришлю.',
      ].join('\n')
    );
  }
}

module.exports = { onMessage, onCallback, offer, tick, WAIT_MINUTES };
