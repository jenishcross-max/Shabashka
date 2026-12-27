// Поиск объявления для ответа в директе Instagram (src/dm/igFind.js) — на настоящем Postgres в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const find = requireSrc('dm/igFind.js');
const works = requireSrc('dm/igWorks.js');

test.before(async () => {
  await db.query("INSERT INTO users (id, name, email, phone, password_hash) VALUES (1, 'Админ', 'a@example.com', '', 'x')");
  const vacancy = (id, title, city, status = 'open', phone = '+996700000001') =>
    db.query(
      `INSERT INTO vacancies (id, user_id, title, description, category, employment_type, city, status, whatsapp_phone, created_at)
       VALUES ($1, 1, $2, 'описание', 'Другое', 'full_time', $3, $4, $5, $6)`,
      [id, title, city, status, phone, new Date(Date.now() - id * 60000)]
    );
  await vacancy(1, 'Повар в кафе', 'Бишкек');
  await vacancy(2, 'Ашпозчу керек, 0700 11 22 33', 'Ош');
  await vacancy(3, 'Повар-сушист', 'Бишкек', 'closed');
  await vacancy(4, 'Монтажник пластиковых окон', 'Бишкек');
  await vacancy(5, 'Помощник повара', 'Бишкек');
  await vacancy(6, 'Повар на смену', 'Бишкек');
  await db.query(
    "INSERT INTO imported_listings (id, source, parsed, status, vacancy_id, instagram_media_id) VALUES (1, 'test', '{}', 'published', 3, '1789')"
  );
});

test('по профессии — только открытые, свежие первыми, на обоих языках и не больше трёх', async () => {
  const found = await find.byWork(works.read('номер повара'));
  assert.deepEqual(found.map((f) => f.id), [1, 2, 5]);
  assert.ok(found.every((f) => f.open && f.type === 'vacancy'));
});

test('телефон из названия в ответ не попадает', async () => {
  const [, second] = await find.byWork(works.read('повар'));
  assert.doesNotMatch(second.title, /\d{2} \d{2}/);
});

test('город сужает поиск', async () => {
  const found = await find.byWork(works.read('повар, Ош'));
  assert.deepEqual(found.map((f) => f.id), [2]);
});

test('по словам модели находятся все слова сразу', async () => {
  const found = await find.byWork(works.fromWords('монтажник окон'));
  assert.deepEqual(found.map((f) => f.id), [4]);
});

test('спецсимволы в словах модели запрос не ломают', async () => {
  assert.deepEqual(await find.byWork(works.fromWords('повар (((*')), await find.byWork(works.fromWords('повар')));
  assert.equal(works.fromWords('(((*'), null);
});

test('пост Instagram ведёт к своему объявлению, даже закрытому', async () => {
  const [card] = await find.byRefs({ listings: [], media: ['1789'] });
  assert.deepEqual([card.type, card.id, card.open], ['vacancy', 3, false]);
});

test('ссылка на объявление — к нему же; незнакомая — ничего', async () => {
  assert.deepEqual((await find.byRefs({ listings: [{ type: 'vacancy', id: 1 }], media: [] })).map((f) => f.id), [1]);
  assert.deepEqual(await find.byRefs({ listings: [{ type: 'order', id: 99 }], media: ['нет'] }), []);
});
