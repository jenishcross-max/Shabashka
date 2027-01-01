// Поток из групп до модели (см. handleMessage в src/telegram/sourceWatcher.js):
// сетевой найм и «доверенность на машину» отсеиваются по словам, их номер
// попадает в чёрный список, а одно и то же объявление, разосланное по
// десятку групп, разбирается один раз. Всё это бережёт суточную норму модели.
const test = require('node:test');
const assert = require('node:assert/strict');

// Журнал разбора («[источник] сообщение 1: …») — в тихий режим: на Windows
// строки в stdout вклинивались в служебный поток раннера, и он падал с
// «Unable to deserialize cloned data» на случайном тесте.
test.mock.method(console, 'log', () => {});

const { install, statsStub, at, chat, wait, adGroupsStub } = require('./helpers/stub');

// Читаем только SOURCE_GROUPS (см. pickSources в sourceWatcher.js). @Glavnaya есть и
// в SOURCE_CHANNEL — она основная; @melkaya только там — из неё не берём.
process.env.SOURCE_CHANNEL = '@glavnaya, @melkaya';
process.env.SOURCE_GROUPS = 'Glavnaya, @dop_jumush';

const tg = chat();
const stats = statsStub();
const parsed = [];
const ingested = [];
const ingestOpts = [];
let answer = () => [];

const groups = adGroupsStub();

// Посты, ждущие разбора (см. groupInbox.js), — вместо базы.
const inboxRows = new Map();
let inboxSeq = 0;
const inbox = {
  add: async (row) => {
    inboxSeq += 1;
    inboxRows.set(inboxSeq, row);
    return inboxSeq;
  },
  claim: async (id) => inboxRows.delete(id),
  restorable: async () => [...inboxRows].map(([id, row]) => ({ id, ...row })),
};
// Докуда прочитаны группы — в настройках.
const settings = new Map();
// Прежний разбор того же поста (см. imports.earlierParse): по умолчанию нет.
let earlier = async () => [];
stats.feedStats.getSetting = async (key) => settings.get(key) || null;
stats.feedStats.setSetting = async (key, value) => settings.set(key, String(value));

const requireSrc = install({
  [at('telegram/adGroups.js')]: groups,
  [at('telegram/api.js')]: tg.api,
  [at('telegram/notify.js')]: { ADMIN_IDS: new Set(['1']), isAllowed: () => true, notifyAdmins: async () => {} },
  [at('telegram/extract.js')]: {
    KEY_COUNT: 1,
    PACE_MS: 35000,
    hasPhone: (text) => /\d{3}\s?\d{3}\s?\d{3}/.test(text),
    fromText: async (text) => {
      parsed.push(text);
      return answer(text);
    },
  },
  [at('telegram/bot.js')]: {
    ingestFromSource: async (chatId, listings, opts) => {
      ingested.push(listings);
      ingestOpts.push(opts);
      return listings.length;
    },
  },
  [at('telegram/feedStats.js')]: stats.feedStats,
  [at('telegram/blocklist.js')]: stats.blocklist,
  [at('telegram/groupInbox.js')]: inbox,
  [at('telegram/imports.js')]: { earlierParse: (phone, sameText) => earlier(phone, sameText) },
});

const watcher = requireSrc('telegram/sourceWatcher.js');

let seq = 0;
const post = (text) => watcher.handleMessage({ id: (seq += 1), message: text, date: Math.floor(Date.now() / 1000) });

// Аудит 10.12, п.6: за сетевой найм пост отсеивается, но номер не блокируется —
// фильтр по словам может ошибиться, и с номером замолчал бы живой работодатель.
test('сетевой найм отсеивается без модели, но номер в чёрный список не идёт', async () => {
  await post(`Ищем Девушек и парней Помощника Администратора в офис! Можно и без опыта — всему научим!
Работа в офисе в центре города. Реальный карьерный рост. Возраст от 16 до 40 лет. 0700 123 456`);
  await wait(10);
  assert.equal(parsed.length, 0, 'к модели не ходили');
  assert.equal(stats.counters['grp.no.mlm'], 1);
  assert.ok(!stats.blocked.has('+996700123456'));
});

test('доверенность на машину из Китая отсеивается без модели, а номер — в чёрный список', async () => {
  await post(
    'Нотариуска барып Китайдан келген машинага доверность жазыш керек. Загс барлар жарабайт. Эч кандай зыяны тийбейт. Акчасы дароо колго берилет 0555 987 654'
  );
  await wait(10);
  assert.equal(parsed.length, 0);
  assert.equal(stats.counters['grp.no.drop'], 1);
  assert.ok(stats.blocked.has('+996555987654'));

  // Назавтра тот же человек пишет другими словами — номер его выдаёт.
  await post('Срочно нужен человек, звоните 0555987654');
  await wait(10);
  assert.equal(parsed.length, 0);
  assert.equal(stats.counters['grp.blocked'], 1);
});

test('то же объявление из второй группы не разбирается заново', async () => {
  answer = () => [{ is_listing: true, listing_type: 'order', title: 'Сантехник', phone: '+996700111222' }];
  await post('Нужен сантехник, поменять смеситель, Восток-5. 0700 111 222');
  await wait(20);
  assert.equal(parsed.length, 1);
  assert.equal(ingested.length, 1);

  // Другие эмодзи и пробелы — тот же текст.
  await post('🔥 Нужен сантехник,  поменять смеситель, Восток-5!! 0700 111 222');
  await wait(20);
  assert.equal(parsed.length, 1, 'повтор к модели не пошёл');
  assert.equal(stats.counters['grp.dup'], 1);
});

test('что не взяла модель — в сводку по причинам; сетевое после модели — ещё и в чёрный список', async () => {
  answer = () => [
    { is_listing: false, listing_type: 'other', title: 'Работа', note: 'не указана должность' },
    { is_listing: false, listing_type: 'other', title: 'Оформление', note: 'оформление машин или документов на чужое имя', spam: 'drop', phone: '+996777000111' },
  ];
  await post('Какое-то объявление, которое разберёт модель, 0777 000 111');
  await wait(20);
  assert.equal(stats.counters['grp.no.other'], 1);
  assert.equal(stats.counters['grp.no.drop'], 2);
  assert.ok(stats.blocked.has('+996777000111'));
  assert.equal(ingested.length, 1, 'публиковать было нечего');
});

test('повтор узнаётся по тексту и забывается через срок', () => {
  const now = Date.now();
  assert.equal(watcher.repeated('Продаю велосипед 0700222333', now), false);
  assert.equal(watcher.repeated('продаю   велосипед! 0700222333', now + 1000), true);
  assert.equal(watcher.repeated('Продаю велосипед 0700222333', now + 13 * 3600 * 1000), false, 'через 12 часов — уже не повтор');
});

test('номер группы в подписи поста в чёрный список не попадает — вместе с ним замолчала бы вся группа', async () => {
  const before = stats.blocked.size;
  await post(
    'Сетевой бизнес! Ищу партнёров в команду, пассивный доход. Звоните 0700 444 555\nПо рекламе в группе: 0555 000 000'
  );
  await wait(10);
  assert.equal(stats.blocked.size, before, 'два номера — неизвестно, чей; не запоминаем ни один');
  assert.ok(!stats.blocked.has('+996555000000'));
});

test('разбор упал на лимите — повтор того же текста разбирается заново', async () => {
  const limited = new Error('суточная норма разбора выбрана');
  limited.rateLimited = true;
  answer = () => {
    throw limited;
  };
  const before = parsed.length;
  await post('Требуется сварщик на объект, Аламедин, 2500 сом в день, 0700 999 888');
  await wait(20);
  assert.equal(parsed.length, before + 1);

  answer = () => [{ is_listing: true, listing_type: 'order', title: 'Сварщик', phone: '+996700999888' }];
  await post('Требуется сварщик на объект, Аламедин, 2500 сом в день, 0700 999 888');
  await wait(20);
  assert.equal(parsed.length, before + 2, 'после неудачи повтор не считается уже виденным');
});

test('наша же реклама в группе не разбирается как вакансия', async () => {
  const before = parsed.length;
  groups.isOwn = (message) => Boolean(message.out);
  await watcher.handleMessage({
    id: (seq += 1),
    out: true,
    message: 'Требуются бариста в кофейню, 1500 сом за смену. Ватсап 0500 160 633',
    date: Math.floor(Date.now() / 1000),
  });
  await wait(10);
  assert.equal(parsed.length, before, 'к модели не ходили');
  assert.ok(!stats.blocked.has('+996500160633'), 'и номер рекламодателя не в чёрном списке');
});

test('автор поста — ник и ссылка на пост: «Кому написать» предложит Telegram', async () => {
  const fromGroup = (sender, group, text) => {
    seq += 1;
    return {
      id: seq,
      message: text,
      date: Math.floor(Date.now() / 1000),
      getSender: async () => sender,
      getChat: async () => group,
    };
  };

  answer = () => [{ is_listing: true, listing_type: 'order', title: 'Плиточник', phone: '+996700333444' }];
  const first = fromGroup({ className: 'User', username: 'aibek_master' }, { username: 'bishkek_rabota' }, 'Нужен плиточник, ванная 6 м², Джал. 0700 333 444');
  await watcher.handleMessage(first);
  await wait(20);
  assert.deepEqual(ingestOpts.at(-1).author, { username: 'aibek_master', link: `https://t.me/bishkek_rabota/${first.id}` });

  // Пост от имени канала — не человек, ника нет; закрытая группа — без ссылки.
  answer = () => [{ is_listing: true, listing_type: 'order', title: 'Электрик', phone: '+996700555666' }];
  await watcher.handleMessage(fromGroup({ className: 'Channel', username: 'some_channel' }, {}, 'Нужен электрик, розетки, Асанбай. 0700 555 666'));
  await wait(20);
  assert.deepEqual(ingestOpts.at(-1).author, { username: null, link: null });
});

// Ревью 3 декабря 2026: упёрлись в норму модели — пост выбрасывали, и из групп
// выходила половина. Теперь он ждёт и выходит сам.
const limitError = (retryAt) => Object.assign(new Error('суточная норма разбора выбрана'), { rateLimited: true, retryAt });
const tick = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise(setImmediate);
};

test('норма модели выбрана — пост ждёт и разбирается сам, когда отпустит', async (t) => {
  // Завтра: про сегодняшний лимит админу уже сказано в тесте выше.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 24 * 3600 * 1000 });
  tg.clear();
  inboxRows.clear();
  const before = parsed.length;
  const out = ingested.length;
  const until = Date.now() + 2 * 3600 * 1000;
  answer = () => {
    throw limitError(until);
  };
  await post('Нужен маляр, квартира 60 м², Асанбай. 0700 121 212');
  await post('Нужен кровельщик, дача в Чон-Арыке. 0700 131 313');
  await tick();
  assert.equal(parsed.length, before + 2);
  assert.equal(inboxRows.size, 2, 'оба ждут и в базе — переживут перезапуск');
  assert.equal(tg.count(/выйдут сами/), 1, 'админу — один раз за день');

  // Тот же текст из другой группы второй раз не встаёт.
  await post('Нужен маляр, квартира 60 м², Асанбай. 0700 121 212');
  await tick();
  assert.equal(inboxRows.size, 2);

  answer = (text) => [{ is_listing: true, listing_type: 'order', title: text.slice(0, 12), phone: '+996700121212' }];
  t.mock.timers.tick(3600 * 1000);
  await tick();
  assert.equal(ingested.length, out, 'раньше срока не пробуем');
  t.mock.timers.tick(2 * 3600 * 1000);
  await tick();
  assert.equal(ingested.length, out + 2, 'вышли оба');
  assert.equal(inboxRows.size, 0);
});

test('пост, который другой экземпляр уже забрал, второй раз не выходит', async () => {
  answer = () => {
    inboxRows.clear();
    return [{ is_listing: true, listing_type: 'order', title: 'Плотник', phone: '+996700141414' }];
  };
  const out = ingested.length;
  await post('Нужен плотник, собрать беседку, Орто-Сай. 0700 141 414');
  await tick();
  assert.equal(ingested.length, out);
});

test('не разобрали по другой причине — в базе не копится', async () => {
  answer = () => {
    throw new Error('модель сломалась');
  };
  await post('Нужен стекольщик, окно на кухне, Тунгуч. 0700 151 515');
  await tick();
  assert.equal(inboxRows.size, 0);
});

test('после перезапуска дочитываем то, что ждало', async () => {
  inboxRows.set(77, { text: 'Нужен сторож на стройку, Кок-Жар. 0700 161 616', postedAt: Date.now() - 3600 * 1000 });
  answer = () => [{ is_listing: true, listing_type: 'vacancy', title: 'Сторож', phone: '+996700161616' }];
  const out = ingested.length;
  assert.equal(await watcher.restore(), 1);
  await tick();
  assert.equal(ingested.length, out + 1);
  assert.equal(ingestOpts.at(-1).author, null);
  assert.equal(inboxRows.size, 0);
});

test('старый пост не разбираем и не копим', async () => {
  const before = parsed.length;
  const stale = stats.counters['grp.stale'] || 0;
  seq += 1;
  await watcher.handleMessage({
    id: seq,
    message: 'Нужен сварщик вчера, Беловодское. 0700 171 717',
    date: Math.floor(Date.now() / 1000) - 13 * 3600,
  });
  await tick();
  assert.equal(parsed.length, before);
  assert.equal(inboxRows.size, 0);
  assert.equal(stats.counters['grp.stale'], stale + 1);
});

// Render ночью спит, а отсчёт начинался с самого свежего поста — всё написанное
// за это время пропадало.
test('группу читаем с того места, где остановились, — и после перезапуска', async () => {
  const history = [101, 102, 103].map((id) => ({ id, message: 'ок', date: Math.floor(Date.now() / 1000) }));
  const client = {
    getMessages: async (source, { limit, minId }) =>
      minId === undefined ? [history.at(-1)].slice(0, limit) : history.filter((m) => m.id > minId).slice(0, limit),
  };
  // Первый запуск: отсчёт — от самого свежего.
  await watcher.pollSource(client, '@jumush');
  await watcher.pollSource(client, '@jumush');
  history.push({ id: 104, message: 'ок', date: Math.floor(Date.now() / 1000) });
  await watcher.pollSource(client, '@jumush');
  assert.equal(settings.get('src:last:@jumush'), '104');

  // Перезапуск: пока спали, написали ещё два.
  settings.set('src:last:@rabota', '101');
  await watcher.pollSource(client, '@rabota');
  await watcher.pollSource(client, '@rabota');
  assert.equal(settings.get('src:last:@rabota'), '104', 'прочитаны 102–104');

  // Сохранённое место новее группы (её завели заново) — читаем с её конца.
  settings.set('src:last:@novaya', '99999');
  await watcher.pollSource(client, '@novaya');
  history.push({ id: 105, message: 'ок', date: Math.floor(Date.now() / 1000) });
  await watcher.pollSource(client, '@novaya');
  assert.equal(settings.get('src:last:@novaya'), '105');
});

// Аудит 10.12, п.5: вечером норма выбрана, и посты ждут до 06:16. Срок для
// ждущих — 18 ч, а не 12: иначе к утру их выбрасывали, а бот обещал «выйдут сами».
test('ждущий нормы пост живёт 18 ч, а что не дождалось — в сводку отдельно', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 3 * 24 * 3600 * 1000 });
  inboxRows.clear();
  const out = ingested.length;
  const lost = stats.counters['grp.lost'] || 0;
  // Норма отпустит через 14 ч: пост к этому времени старше 12 ч, но моложе 18.
  answer = () => {
    throw limitError(Date.now() + 14 * 3600 * 1000);
  };
  await post('Нужен грузчик на вечер, Ошский рынок. 0700 181 818');
  await tick();
  answer = () => [{ is_listing: true, listing_type: 'vacancy', title: 'Грузчик', phone: '+996700181818' }];
  t.mock.timers.tick(14 * 3600 * 1000 + 20 * 1000);
  await tick();
  assert.equal(ingested.length, out + 1, 'вышел, хотя ему больше 12 ч');

  // А этот не дождётся: норма отпустит через 20 ч.
  answer = () => {
    throw limitError(Date.now() + 20 * 3600 * 1000);
  };
  await post('Нужен сварщик на ночь, Кара-Жыгач. 0700 191 919');
  await tick();
  t.mock.timers.tick(20 * 3600 * 1000 + 20 * 1000);
  await tick();
  assert.equal(ingested.length, out + 1);
  assert.equal(stats.counters['grp.lost'], lost + 1);
  assert.equal(inboxRows.size, 0);
});

// 1 января 2027: «жумуш керек 3 балабыз» вышло заказом «Нужны 3 парня», и человеку звонили. Просьбу о
// работе узнаём словами и к модели не пускаем никогда, а не только когда норма выбрана.
test('ищущих работу к модели не пускаем', async () => {
  const before = parsed.length;
  const out = ingested.length;
  const seekers = stats.counters['grp.no.seeker'] || 0;
  answer = () => [{ is_listing: true, listing_type: 'order', title: 'Нужны 3 парня на завтра', phone: '+996700212121' }];
  await post('Ассалам аллейкум эртенкиге жумуш керек 3 балабыз номер 700212121');
  await post('Ищу работу водителем, есть права B, C. 0700 222 222');
  await wait(20);
  assert.equal(parsed.length, before, 'к модели не пошли');
  assert.equal(ingested.length, out, 'и не вышли');
  assert.equal(stats.counters['grp.no.seeker'], seekers + 2);

  answer = () => [{ is_listing: true, listing_type: 'order', title: 'Нужны 3 парня на монтаж', phone: '+996700202020' }];
  await post('Жумуш бар 3-бала керек монтаж. 0700 202 020');
  await wait(20);
  assert.equal(parsed.length, before + 1, 'работодатель разобран');
  assert.equal(ingested.length, out + 1);
});

test('пока норма выбрана, не ждёт и тот, в ком есть хоть намёк на поиск работы', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 6 * 24 * 3600 * 1000 });
  inboxRows.clear();
  answer = () => {
    throw limitError(Date.now() + 3 * 3600 * 1000);
  };
  await post('Нужен электрик в магазин, Джал. 0700 303 030');
  await tick();
  const before = parsed.length;
  const seekers = stats.counters['grp.no.seeker'] || 0;
  await post('Ищу работу, если есть кому нужен повар. Нужен график 2/2. 0700 313 131');
  await tick();
  assert.equal(parsed.length, before, 'к модели не пошёл');
  assert.equal(stats.counters['grp.no.seeker'], seekers + 1);

  answer = () => [{ is_listing: true, listing_type: 'order', title: 'Электрик', phone: '+996700303030' }];
  t.mock.timers.tick(3 * 3600 * 1000 + 20 * 1000);
  await tick();
  assert.equal(parsed.length, before + 1, 'норма снова есть — электрик разобран');
});

test('пост уже выходил на неделе — публикуем по прежнему разбору, без модели', async () => {
  const before = parsed.length;
  const out = ingested.length;
  const old = [{ is_listing: true, listing_type: 'vacancy', title: 'Повар', phone: '+996700232323' }];
  let asked = null;
  earlier = async (phone, sameText) => {
    asked = phone;
    return sameText('Требуется повар в кафе, Джал!!! 0700 232 323') ? old : [];
  };
  await post('Требуется повар в кафе, Джал. 0700 232 323');
  await tick();
  earlier = async () => [];
  assert.equal(asked, '+996700232323');
  assert.equal(parsed.length, before, 'к модели не ходили');
  assert.equal(ingested.length, out + 1);
  assert.deepEqual(ingested.at(-1), old);
  assert.equal(ingestOpts.at(-1).rawText, 'Требуется повар в кафе, Джал. 0700 232 323');
  assert.equal(stats.counters['grp.reused'], 1);

  // В прежнем разборе модель ошиблась цифрой (21.12.2026) — номер берём из самого поста.
  earlier = async () => [{ ...old[0], phone: '+996700242425' }];
  await post('Требуется повар в кафе, Аламедин. 0700 242 424');
  await tick();
  earlier = async () => [];
  assert.equal(ingested.at(-1)[0].phone, '+996700242424');
});

// Владелец, 24.12.2026: «может, мы не будем из чатов публиковать услуги?» Услуга на сайте — только от самого
// мастера: с прайсом и проверкой. Остальные объявления и вакансии из того же поста выходят как раньше.
test('услуги из группы не публикуем: ни по новому разбору, ни по прежнему', async () => {
  const out = ingested.length;
  const service = { is_listing: true, listing_type: 'board', ad_kind: 'service', title: 'Ремонт ванной', phone: '+996700454545' };
  const flat = { is_listing: true, listing_type: 'board', ad_kind: 'rent_out', title: 'Сдаю комнату', phone: '+996700454545' };
  answer = () => [service, flat];
  await post('Делаем ремонт ванной под ключ, ещё сдаю комнату в Джале. 0700 454 545');
  await tick();
  assert.deepEqual(ingested.slice(out), [[flat]]);
  assert.equal(stats.counters['grp.no.service'], 1);

  answer = () => [service];
  await post('Ремонт ванной комнаты под ключ, кафель, сантехника. 0700 454 545');
  await tick();
  assert.equal(ingested.length, out + 1);
  assert.equal(stats.counters['grp.no.service'], 2);

  const before = parsed.length;
  earlier = async () => [service];
  await post('Ремонт ванных комнат под ключ, кафель и сантехника, Бишкек. 0700 454 545');
  await tick();
  earlier = async () => [];
  answer = () => [];
  assert.equal(parsed.length, before, 'пост знакомый — модель не зовём');
  assert.equal(ingested.length, out + 1);
  assert.equal(stats.counters['grp.no.service'], 3);
});

// Из больших чужих групп к модели идёт только «ищем работника»: две трети постов
// там — такси, услуги и квартиры, и они съели бы суточную норму (см. hiring.js).
test('дополнительная группа: вакансия идёт к модели, услуги — нет; в основной разбирается всё', async () => {
  let id = 500;
  const history = [{ id, message: 'ок', date: Math.floor(Date.now() / 1000) }];
  const client = {
    getMessages: async (source, { limit, minId }) =>
      minId === undefined ? [history.at(-1)] : history.filter((m) => m.id > minId).slice(0, limit),
  };
  const say = (message) => history.push({ id: (id += 1), message, date: Math.floor(Date.now() / 1000) });
  answer = () => [];
  await watcher.pollSource(client, '@dop_jumush');
  const before = parsed.length;
  const service = 'Портер такси, мусор алып кетебиз, үй көчүрөбүз 0700 313 131';
  const job = 'Кафеге посуда жуучу кыз керек, күнүнө 1500 сом 0700 323 232';
  say(service);
  say(job);
  await watcher.pollSource(client, '@dop_jumush');
  await tick();
  assert.deepEqual(parsed.slice(before), [job]);
  assert.equal(stats.counters['grp.extra'], 1);

  // Основная группа: то же объявление об услуге разбирается, как раньше.
  settings.set('src:last:@glavnaya', String(id));
  await watcher.pollSource(client, '@glavnaya');
  say(service);
  await watcher.pollSource(client, '@glavnaya');
  await tick();
  assert.deepEqual(parsed.slice(before), [job, service]);
  assert.equal(stats.counters['grp.extra'], 1);
});

test('читаем только свой список групп: лишняя из SOURCE_CHANNEL не читается', () => {
  // Написание основной — как в SOURCE_CHANNEL: по нему в базе записано, докуда прочитано.
  assert.deepEqual(watcher.sources(), ['@glavnaya', '@dop_jumush']);
});

// Решение владельца 19.12.2026: только три большие проверенные группы — из мелких и
// с мошенниками выходили объявления, которых хозяин номера не давал.
test('список по умолчанию — три группы, свой список его заменяет', () => {
  const main = ['Rabota_Bishkeke', 'Bishkek_reklama_chaty'];
  assert.deepEqual(watcher.pickSources('', main), ['Rabota_Bishkeke', 'bishkek_jumush', 'bishkekcareer']);
  assert.deepEqual(watcher.pickSources('@svoya', main), ['@svoya']);
  // SOURCE_CHANNEL пуст — автоимпорт выключен целиком.
  assert.deepEqual(watcher.pickSources('', []), []);
});
