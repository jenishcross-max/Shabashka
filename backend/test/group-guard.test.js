// Модератор группы @Shabashkacom (см. src/telegram/groupGuard.js).
// Декабрь 2026: владелец — «очень много флуда, рекламы наркотиков и всякой
// фигни». За 2–7 декабря из 414 сообщений группы 45 уже удалены руками, а висят
// «Рега биржы через Намба… онлайн (18+), писать в лс» (12883) и «Под процент
// акча бере ала тургандар барбы» (12962); каждое четвёртое — служебное
// «вступил в группу». Ищущих работу и работодателей бот трогать не должен.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at, statsStub } = require('./helpers/stub');

const stats = statsStub();
const requireSrc = install({ [at('telegram/feedStats.js')]: stats.feedStats });
const guard = requireSrc('telegram/groupGuard.js');

const GROUP = -1003963768548;
const ADMIN = 111;
const MIN = 60 * 1000;

function harness() {
  const calls = [];
  const reports = [];
  const deps = {
    groupId: String(GROUP),
    allowUsernames: ['shabashkacom', 'shabashka_telegram_bot'],
    isAdmin: (id) => String(id) === String(ADMIN),
    call: async (method, payload) => {
      calls.push({ method, ...payload });
      return true;
    },
    report: async (text, extra) => reports.push({ text, extra }),
  };
  return { calls, reports, deps };
}

let nextId = 1000;
let nextUser = 7000;
const msg = (text, extra = {}) => ({
  message_id: (nextId += 1),
  chat: { id: GROUP, type: 'supergroup', username: 'Shabashkacom' },
  from: { id: (nextUser += 1), is_bot: false, first_name: 'Азамат' },
  date: 1765000000,
  text,
  ...extra,
});

const methods = (calls) => calls.map((c) => c.method);

test.beforeEach(() => guard.reset());

test('настоящие ищущие и работодатели из группы — не трогает', async () => {
  const { calls, deps } = harness();
  const fine = [
    'Падработкага 3 бала бар 2000 ден ойдо болсо жакшы болот лэ 0700123456',
    'Ищем подработку два парня 16 лет',
    'Ищу работу водителем вс категория есть, стаж 3года есть опыт есть знаю ПДД (атего хово спринтер и ТД) могу выезжать на дальние расстояния) 0555123456. Без авто',
    'Нас 2 парней не студенты Возраст 19 Нужна работа любая постоянная',
    'Есть ли на сегодня работа на ночь?подойдёт любая Сотовый:0700112233 Ватсап:0700112233',
    'Ассалам алейкум мага жумуш керек жашым 18де окубайм',
    'Здравствуйте! Ищу работу поваром. Есть 4 года опыта работы в России, Турции и Кыргызстане.',
    'Открыта вакансия на бариста и повара. БАРИСТА: график 08:00 до 18:00/21:00, оплата каждый день. Проспект Манаса',
    'Требуется кладовщик на склад стройматериалов, 35 000 сом, Аламедин рынок',
    'Срочно требуется официантки девушки от 18 лет с опытом работы в ночную смену в небольшой диско бар',
    'Требуется повар. Без вредных привычек (алкоголь, наркотики), оплата 2000 сом в день',
    'Нужен грузчик на склад соли и сахара, 1500 сом за смену',
    'Кому написат',
    'Горничная гостиница работа есть',
    'Пишите в ватсап wa.me/996700112233 — нужна уборщица в кафе',
    // «Кладчик» — каменщик, а не закладчик (заказ #O с сайта, 10.12.2026).
    'Керек: кладчик. Шабашка бар, кладчик керек. 1 бала билген.',
    'Ищу любую подработку. Здоровый и крепкий парень, 18 лет, готов к силовым работам: грузчик, складчик',
  ];
  for (const text of fine) {
    assert.equal(await guard.onMessage(msg(text), deps), false, text);
  }
  assert.deepEqual(calls, []);
});

test('наркотики: удаляет сообщение и запрещает писать, с отчётом и кнопкой «Разрешить писать»', async () => {
  for (const text of [
    'Мефедрон, гашиш, шишки — закладки по всему Бишкеку 24/7, пиши в лс',
    'Работа кладменом, 50 000 в неделю, без опыта, пиши @shop_kg',
    'М е ф в наличии, доставка',
    'Mефедрон кристаллы оптом',
    'Альфа-пвп, амфетамин, кокаин — качество',
    'Шишки и бошки в наличии, доставка по городу',
  ]) {
    const { calls, reports, deps } = harness();
    const m = msg(text);
    assert.equal(await guard.onMessage(m, deps), true, text);
    assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember'], text);
    assert.equal(calls[0].message_id, m.message_id);
    assert.equal(calls[1].user_id, m.from.id);
    // Не бан (11.12.2026, владелец: «не удалять и банить, а просто запрещать им
    // писать»): все права выключены, без срока.
    assert.ok(!methods(calls).includes('banChatMember'));
    assert.equal(calls[1].until_date, undefined, 'без срока — до кнопки');
    assert.equal(calls[1].use_independent_chat_permissions, true);
    assert.equal(calls[1].permissions.can_send_messages, false);
    assert.ok(Object.values(calls[1].permissions).every((v) => v === false));
    assert.equal(reports.length, 1);
    assert.match(reports[0].text, /Запретил писать/);
    assert.match(reports[0].text, /наркотики/);
    const button = reports[0].extra.reply_markup.inline_keyboard.flat()[0];
    assert.match(button.text, /Разрешить писать/);
    assert.equal(button.callback_data, `gr:${m.from.id}`);
  }
});

test('наркотики в имени спамера — тоже запрет писать, даже если текст безобидный', async () => {
  const { calls, deps } = harness();
  const m = msg('Всем привет', { from: { id: 9001, is_bot: false, first_name: 'ЗАКЛАДКИ БИШКЕК 24/7' } });
  assert.equal(await guard.onMessage(m, deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember']);
});

test('казино, ставки и «рега биржи»: удаляет и запрещает писать', async () => {
  for (const text of [
    '💳💳 Срочно, для тех кто ищет работу онлайн (18+). Рега биржы через Намба и другие. Подберем варианты, писать в лс💵💵',
    'Регистрация на бирже на ваш паспорт, 3000 сом сразу',
    '1xbet промокод, бонус 500% на первый депозит',
    'Мостбет — ставки на спорт, вывод за 5 минут',
    'Казино онлайн, слоты, выигрыш каждый день',
    'P2P арбитраж — доход 5000 в день, обучение бесплатно',
  ]) {
    const { calls, deps } = harness();
    assert.equal(await guard.onMessage(msg(text), deps), true, text);
    assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember'], text);
  }
});

test('интим и «вебкам-модель» — удаляет и запрещает писать', async () => {
  for (const text of ['Интим услуги, звони', 'Вебкам модель, работа онлайн 18+, 100$ в день', 'Эскорт Бишкек']) {
    const { calls, deps } = harness();
    assert.equal(await guard.onMessage(msg(text), deps), true, text);
    assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember'], text);
  }
});

test('займы под процент и сетевой найм — только удаляет, без запрета писать', async () => {
  for (const text of [
    'Под процент акча бере ала тургандар барбы туугандар',
    'Займ без справок и залога, деньги в долг за 1 час',
    'Требуются девушки и парни от 17 до 28 лет! Помощник администратора в офис, без опыта, всему научим, карьерный рост, места ограничены',
  ]) {
    const { calls, reports, deps } = harness();
    assert.equal(await guard.onMessage(msg(text), deps), true, text);
    assert.deepEqual(methods(calls), ['deleteMessage'], text);
    assert.equal(reports.length, 0, 'за удаление без запрета админа не дёргаем — только сводка');
  }
});

test('оформление на чужие документы (схема с подставными) — запрет писать', async () => {
  const { calls, deps } = harness();
  const text = 'Машина из Китая, нужна доверенность у нотариуса, 18+ с ID-картой, 2000 сомдон төлөнөт, загс барлар жарабайт';
  assert.equal(await guard.onMessage(msg(text), deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember']);
});

test('ссылки на чужие группы и каналы — удаляет; свои и личный WhatsApp — нет', async () => {
  const { calls, deps } = harness();
  assert.equal(await guard.onMessage(msg('Вступайте в нашу группу t.me/rabota_kg_vakansii'), deps), true);
  assert.equal(await guard.onMessage(msg('Работа тут https://t.me/+AbCdEf123'), deps), true);
  assert.equal(await guard.onMessage(msg('Группа в ватсапе chat.whatsapp.com/KxYz123'), deps), true);
  const hidden = msg('Подработка тут', { entities: [{ type: 'text_link', offset: 0, length: 10, url: 'https://t.me/other_jobs' }] });
  assert.equal(await guard.onMessage(hidden, deps), true, 'ссылка, спрятанная под словом');
  assert.equal(methods(calls).filter((m) => m === 'deleteMessage').length, 4);
  assert.ok(!methods(calls).includes('restrictChatMember'), 'за ссылку писать не запрещаем');

  calls.length = 0;
  assert.equal(await guard.onMessage(msg('Подписывайтесь t.me/Shabashkacom и бот t.me/shabashka_telegram_bot'), deps), false);
  assert.equal(await guard.onMessage(msg('Пишите wa.me/996700112233'), deps), false);
  assert.deepEqual(calls, []);
});

test('пересланное из чужого канала — удаляет', async () => {
  const { calls, deps } = harness();
  const fwd = msg('Лучшие вакансии в нашем канале', { forward_origin: { type: 'channel', chat: { id: -100555, type: 'channel' } } });
  assert.equal(await guard.onMessage(fwd, deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage']);
  calls.length = 0;
  const fromUser = msg('Ищу работу', { forward_origin: { type: 'user', sender_user: { id: 5 } } });
  assert.equal(await guard.onMessage(fromUser, deps), false, 'переслал от человека — это не реклама');
});

test('служебные «вступил» и «вышел» — убирает без отчёта', async () => {
  const { calls, reports, deps } = harness();
  const joined = msg(undefined, { new_chat_members: [{ id: 42, is_bot: false, first_name: 'Нурлан' }] });
  const left = msg(undefined, { left_chat_member: { id: 43, is_bot: false, first_name: 'Айбек' } });
  assert.equal(await guard.onMessage(joined, deps), true);
  assert.equal(await guard.onMessage(left, deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'deleteMessage']);
  assert.equal(reports.length, 0);
  assert.equal(stats.counters['guard.service'] >= 2, true);
});

test('флуд: тот же текст от того же человека за полчаса — удаляет повтор', async () => {
  const { calls, deps } = harness();
  const from = { id: 8080, is_bot: false, first_name: 'Бакыт' };
  const now = Date.UTC(2026, 11, 10, 8, 0);
  assert.equal(await guard.onMessage(msg('Жумуш керек 0700112233', { from }), deps, now), false);
  assert.equal(await guard.onMessage(msg('Жумуш   керек 0700112233!', { from }), deps, now + 5 * MIN), true, 'повтор');
  assert.equal(await guard.onMessage(msg('Жумуш керек 0700112233', { from }), deps, now + 45 * MIN), false, 'через 45 минут можно снова');
  assert.deepEqual(methods(calls), ['deleteMessage']);
});

test('флуд: больше пяти сообщений в минуту — лишние удаляет', async () => {
  const { calls, deps } = harness();
  const from = { id: 8181, is_bot: false, first_name: 'Нурбек' };
  const now = Date.UTC(2026, 11, 10, 8, 0);
  const results = [];
  for (let i = 0; i < 7; i += 1) results.push(await guard.onMessage(msg(`Сообщение номер ${i}`, { from }), deps, now + i * 1000));
  assert.deepEqual(results, [false, false, false, false, false, true, true]);
  assert.deepEqual(methods(calls), ['deleteMessage', 'deleteMessage']);
});

test('админов, ботов, анонимных админов и чужие чаты не трогает', async () => {
  const { calls, deps } = harness();
  const bad = 'Мефедрон закладки 24/7';
  assert.equal(await guard.onMessage(msg(bad, { from: { id: ADMIN, is_bot: false } }), deps), false, 'админ');
  assert.equal(await guard.onMessage(msg(bad, { from: { id: 5, is_bot: true } }), deps), false, 'бот');
  assert.equal(
    await guard.onMessage(msg(bad, { sender_chat: { id: GROUP, type: 'supergroup' } }), deps),
    false,
    'анонимный админ пишет от имени группы'
  );
  assert.equal(await guard.onMessage(msg(bad, { is_automatic_forward: true }), deps), false, 'пост из привязанного канала');
  assert.equal(await guard.onMessage(msg(bad, { chat: { id: -100999, type: 'supergroup' } }), deps), false, 'чужая группа');
  assert.equal(await guard.onMessage(msg(bad, { chat: { id: 5, type: 'private' } }), deps), false, 'личка');
  assert.deepEqual(calls, []);
});

// 11.12.2026: в группе снова висела реклама наркотиков. Спамеры пишут от
// имени своего канала: from — служебный Channel_Bot (is_bot), автор —
// sender_chat. Модератор пропускал такие сообщения целиком.
const CHANNEL_BOT = { id: 136817688, is_bot: true, first_name: 'Channel', username: 'Channel_Bot' };
const asChannel = (text, channel) => msg(text, { from: CHANNEL_BOT, sender_chat: { type: 'channel', ...channel } });

test('от имени чужого канала: удаляет и запрещает каналу писать', async () => {
  const { calls, reports, deps } = harness();
  const m = asChannel('Мефедрон, шишки — закладки 24/7, пиши в лс', { id: -1002222333444, title: 'Клад КГ', username: 'klad_kg' });
  assert.equal(await guard.onMessage(m, deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'banChatSenderChat']);
  assert.equal(calls[1].sender_chat_id, -1002222333444);
  assert.match(reports[0].text, /от имени канала: Клад КГ \(@klad_kg\)/);
  const button = reports[0].extra.reply_markup.inline_keyboard.flat()[0];
  assert.equal(button.callback_data, 'gc:-1002222333444');

  // Название канала — тоже реклама, даже если текст безобидный.
  calls.length = 0;
  assert.equal(await guard.onMessage(asChannel('Всем привет', { id: -1005, title: 'ЗАКЛАДКИ БИШКЕК 24/7' }), deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'banChatSenderChat']);

  // Ссылка на чужую группу от имени канала — только удалить.
  calls.length = 0;
  assert.equal(await guard.onMessage(asChannel('Работа тут t.me/rabota_kg', { id: -1006, title: 'Работа' }), deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage']);

  // Обычное объявление от имени канала — не трогает.
  calls.length = 0;
  assert.equal(await guard.onMessage(asChannel('Требуется грузчик, 1500 сом за смену', { id: -1007, title: 'Склад' }), deps), false);
  assert.deepEqual(calls, []);
});

test('свой канал (привязанный к группе или из списка) пишет от своего имени — не трогает', async () => {
  const { calls, deps } = harness();
  let asked = 0;
  deps.chat = async (chatId) => {
    assert.equal(chatId, GROUP);
    asked += 1;
    return { id: GROUP, linked_chat_id: -1008 };
  };
  const t0 = Date.UTC(2026, 11, 11, 6);
  assert.equal(await guard.onMessage(asChannel('Партнёры: t.me/jumush_partner', { id: -1008, title: 'Шабашка' }), deps, t0), false);
  assert.equal(await guard.onMessage(asChannel('Ещё: t.me/jumush_partner', { id: -1008, title: 'Шабашка' }), deps, t0 + 60000), false);
  assert.equal(asked, 1, 'getChat — один раз за полчаса');
  assert.equal(
    await guard.onMessage(asChannel('Партнёры: t.me/jumush_partner', { id: -1009, title: 'Наш', username: 'shabashkacom' }), deps, t0),
    false,
    'канал из списка своих'
  );
  assert.deepEqual(calls, []);
});

test('кнопка «Разрешить писать» под запретом каналу — снимает его', async () => {
  const { calls, deps } = harness();
  const answers = [];
  deps.answer = async (id, text) => answers.push(text);
  deps.edit = async () => {};
  const query = { id: 'q2', data: 'gc:-1002222333444', from: { id: ADMIN }, message: { chat: { id: ADMIN }, message_id: 56 } };
  assert.equal(await guard.onCallback(query, deps), true);
  assert.deepEqual(calls, [{ method: 'unbanChatSenderChat', chat_id: String(GROUP), sender_chat_id: -1002222333444 }]);
  assert.match(answers[0], /Разрешил/);
});

test('правка сообщения проверяется так же: спамер дописывает ссылку потом', async () => {
  const { calls, deps } = harness();
  const from = { id: 8282, is_bot: false, first_name: 'Улан' };
  const first = msg('Привет всем', { from });
  assert.equal(await guard.onMessage(first, deps), false);
  const edited = { ...first, text: 'Привет всем, закладки мефедрон тут', edit_date: 1765000100 };
  assert.equal(await guard.onMessage(edited, deps, Date.now(), { edited: true }), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember']);
});

test('подпись к фото проверяется как текст', async () => {
  const { calls, deps } = harness();
  const photo = msg(undefined, { photo: [{ file_id: 'x' }], caption: 'Казино онлайн, бонус на депозит' });
  assert.equal(await guard.onMessage(photo, deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember']);
});

test('нет прав администратора — говорит об этом админу один раз и не падает', async () => {
  const { reports, deps } = harness();
  deps.call = async (method) => {
    throw new Error(`Telegram ${method}: Bad Request: message can't be deleted`);
  };
  assert.equal(await guard.onMessage(msg('Мефедрон закладки'), deps), true);
  assert.equal(await guard.onMessage(msg('Казино онлайн слоты'), deps), true);
  const rights = reports.filter((r) => /администратор/.test(r.text));
  assert.equal(rights.length, 1, 'одно напоминание, а не на каждое сообщение');
  assert.match(rights[0].text, /Удаление сообщений/);
});

test('кнопка «Разрешить писать» — снимает запрет и убирает кнопку', async () => {
  const { calls, deps } = harness();
  const answers = [];
  deps.answer = async (id, text) => answers.push(text);
  deps.edit = async (chatId, messageId, extra) => calls.push({ method: 'edit', chatId, messageId, ...extra });
  const query = { id: 'q1', data: 'gr:9001', from: { id: ADMIN }, message: { chat: { id: ADMIN }, message_id: 55 } };
  assert.equal(await guard.onCallback(query, deps), true);
  const lift = calls.find((c) => c.method === 'restrictChatMember');
  assert.equal(lift.chat_id, String(GROUP));
  assert.equal(lift.user_id, 9001);
  assert.ok(Object.values(lift.permissions).every((v) => v === true), 'все права — так Telegram снимает ограничения');
  assert.ok(!methods(calls).includes('unbanChatMember'));
  assert.match(answers[0], /Разрешил/);
  assert.ok(calls.some((c) => c.method === 'edit'));
});

test('старая кнопка «Разблокировать» под прошлыми отчётами — снимает бан', async () => {
  const { calls, deps } = harness();
  const answers = [];
  deps.answer = async (id, text) => answers.push(text);
  deps.edit = async (chatId, messageId, extra) => calls.push({ method: 'edit', chatId, messageId, ...extra });
  const query = { id: 'q1', data: 'gu:9001', from: { id: ADMIN }, message: { chat: { id: ADMIN }, message_id: 55 } };
  assert.equal(await guard.onCallback(query, deps), true);
  const unban = calls.find((c) => c.method === 'unbanChatMember');
  assert.equal(unban.chat_id, String(GROUP));
  assert.equal(unban.user_id, 9001);
  assert.equal(unban.only_if_banned, true);
  assert.match(answers[0], /Разблокировал/);
  assert.ok(calls.some((c) => c.method === 'edit'));
  assert.equal(await guard.onCallback({ ...query, data: 'other:1' }, deps), false, 'чужие кнопки не наши');
});

test('сводка: что убрал за день', () => {
  const lines = guard.summaryLines((key) => ({ 'guard.drugs': 2, 'guard.casino': 1, 'guard.link': 3, 'guard.service': 40, 'guard.mute': 3 })[key] || 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^🛡 Группа: удалил 6/);
  assert.match(lines[0], /наркотики 2/);
  assert.match(lines[0], /запретил писать 3/);
  assert.doesNotMatch(lines[0], /заблокировал/);
  assert.match(lines[0], /служебных 40/);
  assert.deepEqual(guard.summaryLines(() => 0), []);
});

test('GROUP_GUARD=off — выключен', async () => {
  const { calls, deps } = harness();
  assert.equal(await guard.onMessage(msg('Мефедрон закладки'), { ...deps, enabled: false }), false);
  assert.deepEqual(calls, []);
});

// Админы группы, назначенные в самом Telegram, — не только те, кто в
// TELEGRAM_ADMIN_IDS: их ссылки на партнёров и пересылки модератор не трогает.
// Список берём у Telegram только тогда, когда есть что удалять, и держим
// полчаса — не на каждое сообщение группы.
test('админа группы не трогает; список админов спрашивает лениво и редко', async () => {
  const { calls, deps } = harness();
  const CO_ADMIN = 555;
  let asked = 0;
  deps.admins = async (chatId) => {
    assert.equal(chatId, GROUP);
    asked += 1;
    return [{ user: { id: CO_ADMIN } }, { user: { id: ADMIN } }];
  };
  const t0 = Date.UTC(2026, 11, 11, 6);
  assert.equal(await guard.onMessage(msg('Ищу работу грузчиком 0700123456'), deps, t0), false);
  assert.equal(asked, 0, 'обычное сообщение — Telegram не спрашиваем');

  const partner = (text) => msg(text, { from: { id: CO_ADMIN, is_bot: false, first_name: 'Админ' } });
  assert.equal(await guard.onMessage(partner('Наши партнёры: t.me/jumush_partner'), deps, t0), false);
  assert.equal(await guard.onMessage(partner('Ещё вакансии: t.me/jumush_partner'), deps, t0 + 10 * MIN), false);
  assert.equal(asked, 1, 'список админов — один раз за полчаса');
  assert.ok(!methods(calls).includes('deleteMessage'));

  assert.equal(await guard.onMessage(msg('Заходите: t.me/drugoi_chat'), deps, t0 + 11 * MIN), true, 'чужому — нельзя');
  await guard.onMessage(partner('Партнёры: t.me/jumush_partner'), deps, t0 + 31 * MIN);
  assert.equal(asked, 2, 'через полчаса список обновляется');
});

test('Telegram не отдал список админов — проверка идёт как обычно', async () => {
  const { calls, deps } = harness();
  deps.admins = async () => {
    throw new Error('Too Many Requests: retry after 5');
  };
  assert.equal(await guard.onMessage(msg('Мефедрон закладки 24/7'), deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember']);
});

// 12.12.2026, владелец: «бот должен удалять мошеннические сообщения». 10 декабря
// под таким постом в группе писали «Бул алдамчы экен» и «Группага кошобуз деп
// акча сурайт, жумуш жок»: деньги просят с ищущего — за группу, место, форму.
test('мошенники, что берут деньги с ищущих: удаляет и запрещает писать', async () => {
  for (const text of [
    'Работа в Бишкеке 3000 сом в день! Чтобы попасть в рабочую группу, нужно оплатить 500 сом за вступление. Пишите в лс',
    'Требуются грузчики, оплата каждый день. Вступительный взнос 300 сом',
    'Подработка есть, скиньте 200 сом за добавление в группу, там все заказы',
    'Работа курьером, предоплата за форму 1000 сом, потом выходите на смену',
    'Жумуш бар, группага кошуу учун 300 сом акча толойсуз, анан заказдар келет',
    'Работа для смелых, от 5000 сом в день, пиши в лс',
    'Легкие деньги без опыта, от 3000 в день, пиши в личку',
  ]) {
    const { calls, deps } = harness();
    assert.equal(await guard.onMessage(msg(text), deps), true, text);
    assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember'], text);
  }
});

test('честные вакансии со словами «оплата», «обучение», «предоплата» — не трогает', async () => {
  const { calls, deps } = harness();
  for (const text of [
    'Требуется официант, оплата каждый день, обучение бесплатное, Ала-Тоо',
    'Набор на курсы бариста: оплата за обучение не взимается, после курсов — работа в кофейне',
    'Продаю спецодежду, доставка по городу, предоплата 50%',
    'Нужны грузчики, оплата 1500 сом за смену, форму выдаём',
    'Ищу работу, могу оплатить проезд сам, 0700112233',
    'Требуется охранник, никаких взносов и вложений, зарплата 30 000 сом',
    'Мастер по ремонту, работа сложная, для смелых духом и рукастых — шучу, просто нужен электрик, 0555123456',
  ]) {
    assert.equal(await guard.onMessage(msg(text), deps), false, text);
  }
  assert.deepEqual(calls, []);
});

test('сбой сети при удалении — повторяет и удаляет со второго раза', async () => {
  const { calls, deps } = harness();
  const waits = [];
  deps.sleep = async (ms) => waits.push(ms);
  let fails = 1;
  deps.call = async (method, payload) => {
    calls.push({ method, ...payload });
    if (fails > 0) {
      fails -= 1;
      throw new Error('fetch failed');
    }
    return true;
  };
  const joined = msg(undefined, { new_chat_members: [{ id: 9, first_name: 'Бек' }] });
  assert.equal(await guard.onMessage(joined, deps), true);
  assert.deepEqual(methods(calls), ['deleteMessage', 'deleteMessage']);
  assert.equal(waits.length, 1);
});

test('сбой сети держится — после трёх попыток сдаётся и не зовёт про права', async () => {
  const { calls, reports, deps } = harness();
  deps.sleep = async () => {};
  deps.call = async (method, payload) => {
    calls.push({ method, ...payload });
    throw new Error('fetch failed');
  };
  assert.equal(await guard.onMessage(msg('Мефедрон закладки 24/7'), deps), true);
  assert.equal(calls.filter((c) => c.method === 'deleteMessage').length, 3);
  assert.equal(reports.filter((r) => /нет прав/.test(r.text)).length, 0);
});

test('«Too Many Requests: retry after N» — ждёт, сколько просит Telegram', async () => {
  const { deps } = harness();
  const waits = [];
  deps.sleep = async (ms) => waits.push(ms);
  let fails = 1;
  deps.call = async () => {
    if (fails-- > 0) throw new Error('Telegram deleteMessage: Too Many Requests: retry after 7');
    return true;
  };
  assert.equal(await guard.onMessage(msg('Казино онлайн, слоты'), deps), true);
  assert.deepEqual(waits, [7000]);
});

// 14.12.2026: с двух аккаунтов («Brian Garcia» 18:23, «Gary Jackson» 18:56) —
// «смелые мужчины… испачкать руки… есть к вам дельце», и один контакт для связи.
// Владелец: «100% наркотики или мошеннические». Модератор их пропустил.
const SHADY_1 = 'Есть тут смелые мужчины которые не бояться испачкать руки? Есть к вам дельце🫁 💵💵 пишите мне @miras22812';
const SHADY_2 = 'Есть тут смелые мужчины которые не бояться испачкать руки? Есть к вам дельце🫁 💵 Для связи ЛС:@miras22812';

test('«тёмная работа» (смелые мужчины, испачкать руки, дельце): удаляет и запрещает писать', async () => {
  for (const text of [
    SHADY_1,
    SHADY_2,
    'Есть дельце для смелых парней, хорошо платим, пиши в лс',
    'Ищу ребят, которые не боятся испачкать руки. Без лишних вопросов, оплата сразу, @fast_money_kg',
    'Есть дельце, 💵💵 пишите @kg_delo',
  ]) {
    const { calls, deps } = harness();
    assert.equal(await guard.onMessage(msg(text), deps), true, text);
    assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember'], text);
  }
});

test('честные вакансии со «смелыми», «испачкать руки» и «делом» — не трогает', async () => {
  const { calls, deps } = harness();
  for (const text of [
    'Смелые и сильные парни нужны на демонтаж, 2000 сом в день, 0700112233',
    'Работа на стройке, не боитесь испачкать руки — звоните 0555123456, Аламедин',
    'Есть дело для двух парней: переезд, 3000 сом, 0700112233',
    'Тема есть: нужен сварщик на объект в Джале, 2500 сом в день, пишите в лс',
  ]) {
    assert.equal(await guard.onMessage(msg(text), deps), false, text);
  }
  assert.deepEqual(calls, []);
});

test('контакт запрещённого спамера: похожий текст с нового аккаунта — запрет, предупреждение — только удаляет', async () => {
  const { calls, deps } = harness();
  const now = Date.UTC(2026, 11, 14, 12, 23);
  assert.equal(await guard.onMessage(msg(SHADY_1), deps, now), true);
  calls.length = 0;
  const variant = 'Есть тут мужчины которые не боятся работы? Есть к вам предложение 💵 пишите мне @miras22812';
  assert.equal(await guard.onMessage(msg(variant), deps, now + 30 * MIN), true, variant);
  assert.deepEqual(methods(calls), ['deleteMessage', 'restrictChatMember']);
  calls.length = 0;
  const warning = 'Осторожно, @miras22812 мошенник, не ведитесь';
  assert.equal(await guard.onMessage(msg(warning), deps, now + 40 * MIN), true, warning);
  assert.deepEqual(methods(calls), ['deleteMessage']);
  calls.length = 0;
  // Через неделю контакт забыт.
  assert.equal(await guard.onMessage(msg(variant.replace('💵', '')), deps, now + 8 * 24 * 60 * MIN), false);
  assert.deepEqual(calls, []);
});

test('одна рассылка с разных аккаунтов (тот же контакт и похожий текст или тот же текст) — удаляет обе, без запрета', async () => {
  {
    const { calls, deps } = harness();
    const now = Date.UTC(2026, 11, 14, 12, 0);
    const first = msg('Срочно нужны парни на ночную работу, 5000 в день, пишите @fastjob_kg');
    assert.equal(await guard.onMessage(first, deps, now), false);
    const second = msg('Нужны парни на ночную работу срочно, 5000 сом в день, писать @fastjob_kg');
    assert.equal(await guard.onMessage(second, deps, now + 20 * MIN), true);
    assert.deepEqual(
      calls.map((c) => [c.method, c.message_id]),
      [
        ['deleteMessage', second.message_id],
        ['deleteMessage', first.message_id],
      ]
    );
  }
  {
    const { calls, deps } = harness();
    const now = Date.UTC(2026, 11, 14, 12, 0);
    const text = 'Работа на дому, от 3000 сом в день, без опыта, звоните 0700998877';
    const first = msg(text);
    assert.equal(await guard.onMessage(first, deps, now), false);
    assert.equal(await guard.onMessage(msg(text), deps, now + MIN), true);
    assert.deepEqual(methods(calls), ['deleteMessage', 'deleteMessage']);
  }
});

test('ищущий отвечает работодателю его же контактом — это не рассылка', async () => {
  const { calls, deps } = harness();
  const now = Date.UTC(2026, 11, 14, 12, 0);
  assert.equal(await guard.onMessage(msg('Требуется кассир в магазин, 30 000 сом, пишите @hr_bishkek'), deps, now), false);
  assert.equal(await guard.onMessage(msg('@hr_bishkek здравствуйте, вакансия ещё актуальна? мне 20 лет'), deps, now + 5 * MIN), false);
  assert.equal(await guard.onMessage(msg('@hr_bishkek добрый день, я тоже хочу'), deps, now + 9 * MIN), false);
  assert.deepEqual(calls, []);
});
