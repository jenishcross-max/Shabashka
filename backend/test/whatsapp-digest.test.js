// Подборки в WhatsApp-канал по расписанию (см. src/whatsapp/digest.js): пять раз
// в день, и у каждого выпуска своё лицо (16 декабря 2026): 9:00 — топ по
// зарплате, 12:00 и 18:00 — свежие вакансии, 15:00 — подработка, 21:00 — оплата
// за смену, в воскресенье в 12:00 — сколько платят. Номеров в посте нет, у каждой
// строки — ссылка на сайт с меткой WhatsApp.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at, statsStub } = require('./helpers/stub');

delete process.env.WA_HOURS;

const HOUR = 3600 * 1000;
const stats = statsStub();
const settings = new Map();
stats.feedStats.getSetting = async (key) => (settings.has(key) ? settings.get(key) : null);
stats.feedStats.setSetting = async (key, value) => settings.set(key, String(value));
stats.feedStats.claimSetting = async (key, value) => {
  if (settings.get(key) === String(value)) return false;
  settings.set(key, String(value));
  return true;
};
stats.feedStats.today = (now = Date.now()) => new Date(now + 6 * HOUR).toISOString().slice(0, 10);

const vacancy = (id, title, min, max = null) => ({
  id,
  listingType: 'vacancy',
  salary: { min, max },
  parsed: { title, city: 'Бишкек', phone: '+996700111222' },
});
const order = (id, title, budget) => ({
  id,
  listingType: 'order',
  parsed: { title, city: 'Ош', budget, phone: '+996700333444' },
});

const data = {
  vacancies: [
    vacancy(14, '*Водитель* на _грузовик_', 60000),
    vacancy(13, 'Повар в кафе', 40000, 50000),
    vacancy(11, 'Грузчик, звоните 0700 123 456', null),
  ],
  orders: [order(7, 'Покрасить забор', 3000), order(6, 'Собрать шкаф', null), order(5, 'Перевезти диван', 1500)],
  ordersTwoDays: [],
  top: [
    vacancy(14, '*Водитель* на _грузовик_', 60000),
    vacancy(9, 'Повар в кафе', 40000, 50000),
    vacancy(8, 'Кассир, звоните 0700 123 456', 35000),
  ],
  topTwoDays: [],
  daily: [vacancy(21, 'Грузчик на день', 2500), vacancy(22, 'Уборка офиса', 1500), vacancy(23, 'Посудомойщица', 1200)],
  stats: [
    { category: 'Общепит', n: 48, median: 30000 },
    { category: 'Стройка', n: 31, median: 45000 },
    { category: 'Торговля', n: 22, median: 28000 },
  ],
  failRepo: false,
};
const query = (rows) => {
  if (data.failRepo) throw new Error('база не ответила');
  return rows;
};
const asked = [];
const requireSrc = install({
  [at('rubricsRepo.js')]: {
    freshVacancies: async (options) => {
      asked.push(options);
      if (data.failRepo) throw new Error('база не ответила');
      return data.vacancies;
    },
    freshOrders: async ({ hours = 24 } = {}) => (hours > 24 ? data.ordersTwoDays : data.orders),
    topSalary: async ({ days }) => query(days > 1 ? data.topTwoDays : data.top),
    dailyPay: async () => query(data.daily),
    salaryStats: async () => query(data.stats),
  },
  [at('telegram/feedStats.js')]: stats.feedStats,
});
const digest = requireSrc('whatsapp/digest.js');

const posted = [];
const deps = {
  siteUrl: (type) => `https://xn--80aaac0cyed.com/${type === 'order' ? 'orders' : 'vacancies'}`,
  pretty: (url) => url.replace('https://xn--80aaac0cyed.com', 'шабашка.com'),
  fail: null,
  post: async (text) => {
    if (deps.fail) throw new Error(deps.fail);
    posted.push(text);
  },
};

// Время по Бишкеку (UTC+6). 10 ноября 2026 — вторник.
const bishkek = (day, hh, mm) => Date.UTC(2026, 10, day, hh - 6, mm);

test('подборка в 9:00 — один раз; проспали больше двух часов — ждём следующую', async () => {
  assert.equal(await digest.tick(deps, bishkek(10, 8, 55)), null, 'до девяти — рано');
  assert.equal(await digest.tick(deps, bishkek(10, 9, 5)), 'ok');
  assert.equal(await digest.tick(deps, bishkek(10, 10, 40)), null, 'этот слот уже вышел');
  assert.equal(await digest.tick(deps, bishkek(10, 11, 10)), null, 'окно 9–11 закрылось, до 12 — тишина');
  assert.equal(posted.length, 1);
  assert.equal(stats.counters['wa.ok'], 1);
});

// Первая подборка дня — «Утро на Шабашке» с датой, тот же топ по зарплате, что в
// Threads и группе (см. src/morning.js). Сумма — первой и жирным: за ней и идут.
test('9:00 — топ по зарплате: суммы жирным, ссылки на сайт, без номеров и чужой разметки', () => {
  const [text] = posted;
  assert.equal(
    text.split('\n').slice(0, -1).join('\n'),
    [
      '*☕ Утро на Шабашке · 10 ноября*',
      '💰 Топ-3 вакансии дня по зарплате',
      '',
      '1. *от 60 000 сом* — Водитель на грузовик, Бишкек',
      '👉 шабашка.com/vacancies/14?s=w',
      '',
      '2. *40 000–50 000 сом* — Повар в кафе, Бишкек',
      '👉 шабашка.com/vacancies/9?s=w',
      '',
      '3. *от 35 000 сом* — Кассир, звоните, Бишкек',
      '👉 шабашка.com/vacancies/8?s=w',
      '',
      'Все вакансии: шабашка.com/vacancies?s=w',
    ].join('\n')
  );
  assert.doesNotMatch(text, /0700|996/, 'номеров нет: звонок — с карточки на сайте');
  assert.equal(settings.get('wa:last_vacancy_id'), undefined, 'топ курсор свежих вакансий не двигает');
});

test('12:00 — свежие вакансии, без тех, что уже были в утреннем топе', async () => {
  settings.set('wa:last_vacancy_id', '7');
  const saved = data.vacancies;
  data.vacancies = [...saved, vacancy(10, 'Бариста', 30000)];
  assert.equal(await digest.tick(deps, bishkek(10, 12, 5)), 'ok');
  data.vacancies = saved;
  assert.equal(asked.at(-1).afterId, 7);
  const text = posted.at(-1);
  assert.match(text, /^\*💼 Свежие вакансии\*\n\n1\. \*40 000–50 000 сом\* — Повар в кафе, Бишкек\n/);
  assert.match(text, /\n2\. Грузчик, звоните, Бишкек\n/, 'без суммы — просто название');
  assert.doesNotMatch(text, /vacancies\/14\?/, 'водитель был в 9:00');
  assert.equal(settings.get('wa:last_vacancy_id'), '13', 'курсор — по вышедшим');
});

// «На сегодня» было неправдой: в списке — заказы за сутки, и вчерашний мог быть уже занят
// (владелец, 20.12.2026). Теперь у строки видно, когда заказ вышел.
test('в 15:00 — свежая подработка, и видно, когда вышел заказ', async () => {
  posted.length = 0;
  const saved = data.orders;
  data.orders = [{ ...saved[0], at: new Date(bishkek(10, 8, 40)) }, saved[1], { ...saved[2], at: new Date(bishkek(9, 18, 5)) }];
  assert.equal(await digest.tick(deps, bishkek(10, 15, 5)), 'ok');
  data.orders = saved;
  assert.match(posted[0], /\n3\. \*1 500 сом\* — Перевезти диван, Ош · вчера 18:05\n/);
  assert.match(posted[0], /^\*🧰 Свежая подработка\*\nЗаказы за сутки\n\n1\. \*3 000 сом\* — Покрасить забор, Ош · сегодня 08:40\n👉 шабашка\.com\/orders\/7\?s=w\n/);
  assert.match(posted[0], /\n2\. Собрать шкаф, Ош\n/, 'без бюджета — только город');
  assert.match(posted[0], /\nВсе заказы: шабашка\.com\/orders\?s=w\n/);
});

test('заказов за сутки мало — подработка за двое', async () => {
  posted.length = 0;
  const saved = data.orders;
  data.orders = saved.slice(0, 1);
  data.ordersTwoDays = saved;
  assert.equal(await digest.tick(deps, bishkek(11, 15, 5)), 'ok');
  assert.ok(posted[0].includes('3. *1 500 сом* — Перевезти диван'));
  assert.match(posted[0], /\nЗаказы за двое суток\n/, 'за сколько собрали — так и сказано');
  data.orders = saved;
  data.ordersTwoDays = [];
});

// Под «Оплатой за день» стояли вакансии, где деньги дают раз в месяц.
test('21:00 — «Вечер на Шабашке»: оплата за смену, и сказано, где платят каждый день', async () => {
  posted.length = 0;
  const saved = data.daily;
  data.daily = [{ ...saved[0], payout: 'daily' }, saved[1], { ...saved[2], payout: 'later' }];
  assert.equal(await digest.tick(deps, bishkek(11, 21, 5)), 'ok');
  assert.match(
    posted[0],
    /^\*🌙 Вечер на Шабашке · 11 ноября\*\n💵 Оплата за смену\n\n1\. \*от 2 500 сом в день\* — Грузчик на день, Бишкек · деньги каждый день\n/
  );
  assert.match(posted[0], /Уборка офиса, Бишкек\n/, 'не сказано — молчим');
  assert.match(posted[0], /Посудомойщица, Бишкек · деньги не каждый день\n/);
  data.daily = saved;
});

// Владелец, 30.12.2026: строка про тест игры — в одном выпуске в день, вечернем.
test('акция за тест игры — только в «Вечере», над последней строкой', async () => {
  posted.length = 0;
  for (const hour of [9, 12, 15, 18, 21]) {
    settings.set('wa:shown', '');
    await digest.tick(deps, bishkek(12, hour, 5));
  }
  assert.equal(posted.length, 5);
  assert.equal(posted[4].split('\n').at(-2), '🎁 10 дней рекламы бесплатно за тест игры: шабашка.com/igra?s=w');
  for (const other of posted.slice(0, 4)) assert.doesNotMatch(other, /igra/);
});

test('воскресенье, 12:00 — сколько платят в Бишкеке', async () => {
  posted.length = 0;
  assert.equal(await digest.tick(deps, bishkek(15, 12, 5)), 'ok');
  assert.match(
    posted[0],
    /^\*📊 Сколько предлагают в Бишкеке\*\n\n\*45 000 сом\* — Стройка\n\*30 000 сом\* — Общепит\n\*28 000 сом\* — Торговля\n\nЗарплата «от» — середина по 101 вакансии за месяц/
  );
  assert.match(posted[0], /\nВсе вакансии: шабашка\.com\/vacancies\?s=w\n/);
});

// Постов в день меньше стать не должно: не набралось на свой выпуск — выходят
// обычные свежие вакансии, но под той же шапкой утра и вечера.
test('данных на особый выпуск нет — вместо него свежие вакансии', async () => {
  const saved = { top: data.top, daily: data.daily, stats: data.stats };
  Object.assign(data, { top: [], daily: data.daily.slice(0, 1), stats: [] });
  settings.set('wa:shown', '');
  posted.length = 0;
  assert.equal(await digest.tick(deps, bishkek(22, 9, 5)), 'ok');
  assert.equal(await digest.tick(deps, bishkek(22, 12, 5)), 'ok');
  assert.equal(await digest.tick(deps, bishkek(22, 21, 5)), 'ok');
  Object.assign(data, saved);
  assert.match(posted[0], /^\*☕ Утро на Шабашке · 22 ноября\*\n💼 Свежие вакансии\n\n1\. /);
  assert.match(posted[1], /^\*💼 Свежие вакансии\*\n/);
  assert.match(posted[2], /^\*🌙 Вечер на Шабашке · 22 ноября\*\n💼 Свежие вакансии\n/);
});

// Последняя строка — по кругу: одна и та же пять раз в день перестаёт читаться. Бот —
// когда известен адрес сайта.
const rotating = (text) => text.split('\n').pop();

test('строка в конце — по кругу: переслать, бот, реакция, предупреждение', async () => {
  posted.length = 0;
  const full = { ...deps, groupUrl: () => 'https://chat.whatsapp.com/ABC', botUrl: 'https://xn--80aaac0cyed.com/s/menu/whatsapp' };
  for (const hour of [9, 12, 15, 18]) {
    settings.set('wa:shown', '');
    await digest.tick(full, bishkek(24, hour, 5));
  }
  const tails = posted.map(rotating);
  assert.equal(new Set(tails).size, 4, tails.join(' | '));
  assert.ok(tails.some((t) => /не проверяем.*[Нн]е платите/.test(t)), tails.join(' | '));
  assert.ok(tails.some((t) => /шабашка\.com\/s\/menu\/whatsapp$/.test(t)));

  posted.length = 0;
  for (const hour of [9, 12, 15, 18]) {
    settings.set('wa:shown', '');
    await digest.tick(deps, bishkek(25, hour, 5));
  }
  assert.ok(posted.every((text) => !/chat\.whatsapp|s\/menu|undefined/.test(text)), 'группы и адреса нет — и строки нет');
});

// Владелец, 18.12.2026: «пусть WhatsApp-канал даёт ссылку на группу, чтобы оттуда
// переходили в группу и там писали и общались», «может быть, снизу объявлений». Не последней
// строкой: низ длинного поста WhatsApp сворачивает, и ссылку могли не увидеть.
test('группа есть — ссылка на неё в каждом посте, сразу под объявлениями и один раз', async () => {
  posted.length = 0;
  const full = {
    ...deps,
    groupUrl: () => 'https://chat.whatsapp.com/ABC',
    botUrl: 'https://xn--80aaac0cyed.com/s/menu/whatsapp',
    telegramUrl: 'шабашка.com/g/whatsapp',
  };
  for (const hour of [9, 12, 15, 18, 21]) {
    settings.set('wa:shown', '');
    settings.set('wa:last_vacancy_id', '0');
    await digest.tick(full, bishkek(23, hour, 5));
  }
  assert.equal(posted.length, 5);
  for (const text of posted) {
    assert.match(text, /\n\n👥 \*Наша WhatsApp-группа\* — .*:\nhttps:\/\/chat\.whatsapp\.com\/ABC\n\nВсе (вакансии|заказы): /, text);
    assert.equal(text.match(/chat\.whatsapp\.com/g).length, 1, text);
  }
});

// Владелец, 17.12.2026: «чтобы люди знали, что у нас есть Telegram-группа». Строк по
// кругу столько же, сколько выпусков в день, — без сдвига каждая прилипла бы к своему часу.
test('Telegram-группа — своя строка, и в один и тот же час строки каждый день разные', async () => {
  const full = {
    ...deps,
    groupUrl: () => 'https://chat.whatsapp.com/ABC',
    botUrl: 'https://xn--80aaac0cyed.com/s/menu/whatsapp',
    telegramUrl: 'шабашка.com/g/whatsapp',
  };
  const tailsOf = async (day) => {
    posted.length = 0;
    for (const hour of [9, 12, 15, 18, 21]) {
      settings.set('wa:shown', '');
      settings.set('wa:last_vacancy_id', '0');
      await digest.tick(full, bishkek(day, hour, 5));
    }
    return posted.map(rotating);
  };
  const monday = await tailsOf(23);
  const tuesday = await tailsOf(24);
  assert.equal(new Set(monday).size, 5, monday.join(' | '));
  assert.ok(monday.some((t) => /Telegram-групп.*шабашка\.com\/g\/whatsapp$/.test(t)), monday.join(' | '));
  monday.forEach((tail, i) => assert.notEqual(tail, tuesday[i], `выпуск ${i}`));
});

test('меньше трёх — пропуск, курсор на месте', async () => {
  posted.length = 0;
  settings.set('wa:last_vacancy_id', '14');
  settings.set('wa:shown', '');
  const saved = data.vacancies;
  data.vacancies = saved.slice(0, 2);
  assert.equal(await digest.tick(deps, bishkek(10, 18, 5)), 'skip');
  data.vacancies = saved;
  assert.equal(posted.length, 0);
  assert.equal(stats.counters['wa.skip'], 1);
  assert.equal(settings.get('wa:last_vacancy_id'), '14');
  assert.equal(await digest.tick(deps, bishkek(10, 18, 15)), null, 'в этом слоте больше не пробует');
});

test('WhatsApp не принял пост — «не вышло», курсор на месте, второй раз в слот не лезем', async () => {
  posted.length = 0;
  settings.set('wa:last_vacancy_id', '10');
  settings.set('wa:shown', '');
  deps.fail = 'WhatsApp не подключился за минуту';
  try {
    assert.equal(await digest.tick(deps, bishkek(10, 21, 5)), 'fail');
    assert.equal(await digest.tick(deps, bishkek(10, 21, 15)), null);
  } finally {
    deps.fail = null;
  }
  assert.equal(stats.counters['wa.fail'], 1);
  assert.equal(settings.get('wa:last_vacancy_id'), '10');
});

test('база не ответила — слот освобождается, следующий обход пробует снова', async () => {
  posted.length = 0;
  data.failRepo = true;
  assert.equal(await digest.tick(deps, bishkek(11, 9, 5)), 'fail');
  data.failRepo = false;
  assert.equal(await digest.tick(deps, bishkek(11, 9, 15)), 'ok');
  assert.equal(posted.length, 1);
});

test('вне расписания (/whatsapp now) — вакансии сразу', async () => {
  posted.length = 0;
  settings.set('wa:last_vacancy_id', '0');
  assert.equal(await digest.publish(deps), 'ok');
  assert.match(posted[0], /^\*💼 Свежие вакансии\*/);
});

test('часы из WA_HOURS', () => {
  assert.deepEqual(digest.parseHours(''), [9, 12, 15, 18, 21]);
  assert.deepEqual(digest.parseHours(undefined), [9, 12, 15, 18, 21]);
  assert.deepEqual(digest.parseHours('off'), []);
  assert.deepEqual(digest.parseHours('21, 9,x,25,9'), [9, 21]);
});

// В группе 20 декабря 2026 весь день спрашивали «жумуш барбы?», а бот отвечал вопросом «кто
// свободен?». Настоящие заказы он туда не слал — теперь шлёт (см. tick в whatsapp/group.js).
test('список заказов для WhatsApp-группы: без уже показанных, с предупреждением', async () => {
  const now = bishkek(10, 9, 5);
  const saved = data.orders;
  data.orders = saved.map((item, i) => ({ ...item, at: new Date(now - (i + 1) * HOUR) }));
  const first = await digest.groupOrders(deps, { now });
  assert.deepEqual(first.ids, [7, 6, 5]);
  assert.match(
    first.text,
    /^\*🧰 Свежие заказы за сутки\*\n📞 Номер — по ссылке · Номери шилтемеде\n\n1\. \*3 000 сом\* — Покрасить забор, Ош · сегодня 08:05\n👉 шабашка\.com\/orders\/7\?s=w\n/
  );
  assert.match(first.text, /\nВсе заказы: шабашка\.com\/orders\?s=w\n⚠️ .*не проверяем.*[Нн]е платите/);
  assert.doesNotMatch(first.text, /996|chat\.whatsapp/, 'номеров в группе нет, и в себя группа не зовёт');
  assert.equal(await digest.groupOrders(deps, { now, shown: [7] }), null, 'новых меньше трёх — молчим');
  data.orders = saved;
});
