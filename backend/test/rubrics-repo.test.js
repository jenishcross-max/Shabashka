// Выборки для подборок (см. src/rubricsRepo.js) на живом SQL — PGlite в памяти.
// Здесь — свежие вакансии для WhatsApp-канала (см. src/whatsapp/digest.js):
// только новее прошлой подборки и по одной на работодателя.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const repo = requireSrc('rubricsRepo.js');

let userId;
test.before(async () => {
  // Эти колонки добавляет не schema.sql, а db/index.js при старте.
  await db.query('ALTER TABLE vacancies ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false');
  await db.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_example BOOLEAN NOT NULL DEFAULT false');
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ('Бот', 'repo@test.kg', '+996700004002', 'x', true, 'customer') RETURNING id`
  );
  userId = rows[0].id;
});

async function vacancy({
  title,
  phone = null,
  hours = 1,
  status = 'open',
  example = false,
  salary = 30000,
  category = 'Общепит',
  text = 'Описание',
}) {
  const { rows } = await db.query(
    `INSERT INTO vacancies (user_id, title, description, category, employment_type, city, salary_min,
                            whatsapp_phone, status, is_example, created_at)
     VALUES ($1, $2, $9, $8, 'full_time', 'Бишкек', $3, $4, $5, $6,
             NOW() - make_interval(hours => $7::int))
     RETURNING id`,
    [userId, title, salary, phone, status, example, hours, category, text]
  );
  return rows[0].id;
}

test('свежие вакансии: новее курсора, открытые, за сутки, по одной на номер', async () => {
  const before = await vacancy({ title: 'Уже была в подборке', phone: '+996700000001' });
  await vacancy({ title: 'Позавчерашняя', phone: '+996700000002', hours: 30 });
  await vacancy({ title: 'Закрытая', phone: '+996700000003', status: 'closed' });
  await vacancy({ title: 'Пример', phone: '+996700000004', example: true });
  await vacancy({ title: 'Повар (старое)', phone: '+996700000005', hours: 4 });
  const cook = await vacancy({ title: 'Повар', phone: '+996700000005', hours: 3 });
  const noPhone1 = await vacancy({ title: 'Без номера 1', phone: '', hours: 2 });
  const noPhone2 = await vacancy({ title: 'Без номера 2', phone: null, hours: 2 });

  const items = await repo.freshVacancies({ afterId: before, limit: 5 });
  assert.deepEqual(
    items.map((v) => v.id),
    [noPhone2, noPhone1, cook].sort((a, b) => b - a),
    'свежие сверху; у повара с двумя объявлениями — одно, без номера — каждое своё'
  );
  assert.equal(items.find((v) => v.id === cook).parsed.title, 'Повар', 'у работодателя — самое новое');
  assert.equal(items[0].listingType, 'vacancy');
  assert.deepEqual(items[0].salary, { min: 30000, max: null });
});

test('свежие вакансии: не больше limit', async () => {
  const items = await repo.freshVacancies({ afterId: 0, limit: 2 });
  assert.equal(items.length, 2);
});

// Вечерние рубрики (см. src/telegram/rubrics.js, аудит 12 ноября 2026).
test('рубрика спроса: только названные профессии за сутки, свежие сверху, по одной на номер', async () => {
  const loader = await vacancy({ title: 'Грузчик', phone: '+996700000101', hours: 2, category: 'Склад и грузчики' });
  const office = await vacancy({ title: 'Офис-менеджер', phone: '+996700000102', hours: 1, category: 'Офис' });
  await vacancy({ title: 'Грузчик (повтор)', phone: '+996700000101', hours: 5, category: 'Склад и грузчики' });
  await vacancy({ title: 'Каменщик вчера', phone: '+996700000103', hours: 30, category: 'Стройка и разнорабочие' });
  const items = await repo.byCategories(['Склад и грузчики', 'Офис', 'Стройка и разнорабочие'], { hours: 24 });
  assert.deepEqual(items.map((v) => v.id), [office, loader]);
});

test('оплата за день: сумма от 300 до 4 999 сом, крупные сверху', async () => {
  const shift = await vacancy({ title: 'Грузчик на день', phone: '+996700000201', salary: 2000 });
  const banquet = await vacancy({ title: 'Официант на банкет', phone: '+996700000202', salary: 1500 });
  await vacancy({ title: 'Мусор в сумме', phone: '+996700000203', salary: 10 });
  await vacancy({ title: 'Оклад', phone: '+996700000204', salary: 40000 });
  const items = await repo.dailyPay({ hours: 24 });
  assert.deepEqual(items.map((v) => v.id), [shift, banquet]);
});

test('сколько вакансий вышло за сутки — открытые, без примеров', async () => {
  const n = await repo.countFresh({ hours: 24 });
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM vacancies
      WHERE status = 'open' AND NOT is_example AND created_at > NOW() - INTERVAL '24 hours'`
  );
  assert.equal(n, rows[0].n);
  assert.ok(n > 0);
});

// Ревью 3 декабря 2026: в подборках рядом с работой стояли сетевой найм и «Ищу
// работу, 60 000 сом». Поданное на сайте с сайта не снимаем — это решает админ, а
// в посты подписчикам не берём.
test('сетевой найм и соискателей в подборки не берём, место занимает следующее', async () => {
  await db.query("UPDATE vacancies SET status = 'closed'");
  await db.query("UPDATE orders SET status = 'closed'");
  const mlm = 'MLM проект, финансовая независимость за полгода, пиши в лс 0700111222';
  const cook = await vacancy({ title: 'Повар', phone: '+996700000301', hours: 3, salary: 2000 });
  const waiter = await vacancy({ title: 'Официант', phone: '+996700000302', hours: 2, salary: 1500 });
  const partner = await vacancy({ title: 'Партнёр', phone: '+996700000303', salary: 4000 });
  await vacancy({ title: 'Ищу работу', phone: '+996700000304', salary: 3500 });
  await db.query('UPDATE vacancies SET description = $1, for_students = true WHERE id = $2', [mlm, partner]);
  await db.query('UPDATE vacancies SET for_students = true');

  const ids = (items) => items.map((v) => v.id);
  assert.deepEqual(ids(await repo.topSalary({ limit: 2 })), [cook, waiter]);
  assert.deepEqual(ids(await repo.dailyPay({ limit: 2 })), [cook, waiter]);
  assert.deepEqual(ids(await repo.forStudents({ limit: 2 })), [waiter, cook]);
  assert.deepEqual(ids(await repo.byCategories(['Общепит'], { limit: 2 })), [waiter, cook]);
  assert.deepEqual(ids(await repo.freshVacancies({ limit: 2 })).sort(), [cook, waiter].sort());

  // Схема может сидеть и в условиях.
  await db.query("UPDATE vacancies SET conditions = $1 WHERE id = $2", [mlm, waiter]);
  assert.deepEqual(ids(await repo.topSalary({ limit: 2 })), [cook]);

  // За рекламу заплачено: сетевой маркетинг за деньги выкладывать можно.
  await db.query(
    "INSERT INTO imported_listings (source, parsed, status, vacancy_id, is_ad) VALUES ('bot', '{}', 'published', $1, true)",
    [partner]
  );
  assert.deepEqual(ids(await repo.topSalary({ limit: 2 })), [partner, cook]);

  const order = async (title, phone) =>
    (
      await db.query(
        `INSERT INTO orders (user_id, title, description, category, city, budget, whatsapp_phone)
         VALUES ($1, $2, 'Описание', 'Другое', 'Бишкек', 1000, $3) RETURNING id`,
        [userId, title, phone]
      )
    ).rows[0].id;
  const fence = await order('Покрасить забор', '+996700000401');
  await order('Ищу работу', '+996700000402');
  assert.deepEqual(ids(await repo.freshOrders({ limit: 1 })), [fence]);
});

// Повтор заказа из чата теперь поднимает старую карточку (см. imports.js): в
// подборку она должна попасть как свежая, иначе постов станет меньше.
test('поднятый сегодня заказ — свежий', async () => {
  await db.query("UPDATE orders SET status = 'closed'");
  const { rows } = await db.query(
    `INSERT INTO orders (user_id, title, description, category, city, whatsapp_phone, created_at, bumped_at)
     VALUES ($1, 'Грузчики', 'Описание', 'Другое', 'Бишкек', '+996700000501', NOW() - INTERVAL '5 days', NOW() - INTERVAL '1 hour')
     RETURNING id`,
    [userId]
  );
  assert.deepEqual((await repo.freshOrders()).map((o) => o.id), [rows[0].id]);
});

// 20 декабря 2026, владелец: «как сделать так, чтобы меньше обманывать людей».
const clean = async () => {
  await db.query("UPDATE vacancies SET status = 'closed'");
  await db.query("UPDATE orders SET status = 'closed'");
};
const idsOf = (items) => items.map((item) => item.id);

test('топ по зарплате — без сдельной «в среднем 100 000»; мало твёрдых сумм — тогда с ней', async () => {
  await clean();
  const loud = await vacancy({ title: 'Каменщик', phone: '+996700000401', salary: 100000, text: 'Оплата сдельная, в среднем выше 100 000' });
  const cook = await vacancy({ title: 'Повар', phone: '+996700000402', salary: 50000 });
  const cashier = await vacancy({ title: 'Кассир', phone: '+996700000403', salary: 40000 });
  assert.deepEqual(idsOf(await repo.topSalary({})), [loud, cook, cashier], 'твёрдых две — выпуск всё равно выходит');
  const guard = await vacancy({ title: 'Охранник', phone: '+996700000404', salary: 30000 });
  await vacancy({ title: 'Официант на смену', phone: '+996700000405', salary: 2500 });
  assert.deepEqual(idsOf(await repo.topSalary({})), [cook, cashier, guard], 'и ставка за день — не рядом с окладами');
});

test('оплата за смену: где деньги дают раз в месяц — в конце, а выплата каждый день подписана', async () => {
  await clean();
  const monthly = await vacancy({ title: 'Уборщица', phone: '+996700000411', salary: 2500, text: 'Зарплата выдаётся раз в месяц' });
  const daily = await vacancy({ title: 'Грузчик', phone: '+996700000412', salary: 2000, text: 'Выплата ежедневно' });
  const unknown = await vacancy({ title: 'Официант', phone: '+996700000413', salary: 1500 });
  const items = await repo.dailyPay({});
  assert.deepEqual(idsOf(items), [daily, unknown, monthly]);
  assert.deepEqual(items.map((v) => v.payout), ['daily', null, 'later']);
});

test('одно объявление под разными номерами — одна строка', async () => {
  await clean();
  const text = 'Бытовая техника дүкөнүнө сатуучу керек, график 6/1, Джал 23, стажировка бар';
  await vacancy({ title: 'Сатуучу керек', phone: '+996700000421', hours: 3, text });
  const last = await vacancy({ title: 'Сатуучу балдар керек', phone: '+996700000422', hours: 2, text: `${text}!` });
  const other = await vacancy({ title: 'Повар', phone: '+996700000423', hours: 1 });
  const another = await vacancy({ title: 'Бариста', phone: '+996700000424', hours: 1 });
  assert.deepEqual(idsOf(await repo.freshVacancies({})), [another, other, last]);
});

test('новое за сутки — по карточкам на сайте: повтор из чата старую карточку новой не делает', async () => {
  await clean();
  await vacancy({ title: 'Повар', phone: '+996700000431' });
  await vacancy({ title: 'Бариста', phone: '+996700000432', hours: 30 });
  await db.query(
    `INSERT INTO orders (user_id, title, description, category, city, created_at, bumped_at)
     VALUES ($1, 'Разгрузить машину', 'Описание', 'Другое', 'Бишкек', NOW() - INTERVAL '3 days', NOW()),
            ($1, 'Покрасить забор', 'Описание', 'Другое', 'Бишкек', NOW() - INTERVAL '2 hours', NULL)`,
    [userId]
  );
  assert.deepEqual(await repo.freshCounts({ hours: 24 }), { vacancy: 1, order: 1 });
  const orders = await repo.freshOrders({});
  assert.equal(orders.length, 2, 'поднятый заказ — в списке свежих');
  assert.ok(orders.every((o) => o.at instanceof Date), 'когда вышел — для строки списка');
});
