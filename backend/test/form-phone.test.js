// Номер в формах сайта. До 6 декабря 2026 его сохраняли как набрали — «0500 98 26
// 35», — и кнопка WhatsApp с ним не открывалась: у шести живых работодателей и
// заказчиков отклик терялся молча (ревью, docs/research/2026-12-03-audit.md).
// Заодно — переписка на сайте по объявлению из чата: она уходила админу, от чьего
// имени бот его публикует, а не автору. База — PGlite в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const pass = (_req, _res, next) => next();
const requireSrc = install({
  [at('db/index.js')]: db,
  [at('rateLimit.js')]: new Proxy({}, { get: () => pass }),
});

const { signToken } = requireSrc('middleware/auth.js');
const app = express();
app.use(express.json());
app.use('/api/orders', requireSrc('routes/orders.js'));
app.use('/api/vacancies', requireSrc('routes/vacancies.js'));
app.use('/api/conversations', requireSrc('routes/conversations.js'));
app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

let base = '';
let server;
let author;
let seeker;
test.before(async () => {
  for (const table of ['orders', 'vacancies']) {
    for (const column of ['for_students', 'is_example']) {
      await db.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} BOOLEAN NOT NULL DEFAULT false`);
    }
  }
  await db.query("INSERT INTO categories (name) VALUES ('Другое') ON CONFLICT DO NOTHING");
  const user = async (email, phone) =>
    (
      await db.query(
        `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
         VALUES ('Человек', $1, $2, 'x', true, 'customer') RETURNING *`,
        [email, phone]
      )
    ).rows[0];
  author = await user('author@test.kg', '+996700003001');
  seeker = await user('seeker@test.kg', '+996700003002');
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

async function call(path, body, { as = author, method = 'POST' } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signToken(as)}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const ORDER = { title: 'Перевезти диван', description: 'С 5 мкр на Восток-5', category: 'Другое', city: 'Бишкек', work_format: 'offline' };
const VACANCY = { ...ORDER, title: 'Повар', description: 'Кафе в центре', employment_type: 'full_time', experience: 'no_experience' };

for (const [name, path, key, fields] of [
  ['заказ', '/orders', 'order', ORDER],
  ['вакансия', '/vacancies', 'vacancy', VACANCY],
]) {
  test(`${name}: номер сохраняется с +996, иностранный — как есть, непонятный — ошибка`, async () => {
    const saved = async (phone) => (await call(path, { ...fields, whatsapp_phone: phone })).body[key].whatsapp_phone;
    assert.equal(await saved('0500 98-26-35'), '+996500982635');
    assert.equal(await saved('996 704 11 22 33'), '+996704112233');
    assert.equal(await saved('+7 705 123 45 67'), '+77051234567');
    assert.equal(await saved('8 705 123 45 67'), '+77051234567');
    assert.equal(await saved(''), null, 'номер необязателен');

    for (const phone of ['12345', '05009826351', '+996 500']) {
      const res = await call(path, { ...fields, whatsapp_phone: phone });
      assert.equal(res.status, 400, phone);
      assert.match(res.body.error, /0700 123 456/, 'подсказываем, как писать');
    }

    const { body } = await call(path, { ...fields, whatsapp_phone: '' });
    const edited = await call(`${path}/${body[key].id}`, { whatsapp_phone: '0555 11 22 33' }, { method: 'PATCH' });
    assert.equal(edited.body[key].whatsapp_phone, '+996555112233', 'при правке — так же');
  });
}

test('по объявлению из чата с номером переписки на сайте нет — она ушла бы админу', async () => {
  for (const [table, path, key, fields] of [
    ['orders', '/orders', 'order', ORDER],
    ['vacancies', '/vacancies', 'vacancy', VACANCY],
  ]) {
    const { body } = await call(path, { ...fields, whatsapp_phone: '0500 98-26-35' });
    const { id } = body[key];
    const write = () => call('/conversations', { [`${key}Id`]: id, message: 'Здравствуйте!' }, { as: seeker });

    await db.query(`UPDATE ${table} SET is_imported = true WHERE id = $1`, [id]);
    const refused = await write();
    assert.equal(refused.status, 400, key);
    assert.match(refused.body.error, /из чата/);
    const { rows } = await db.query('SELECT 1 FROM conversations WHERE listing_type = $1 AND listing_id = $2', [key, id]);
    assert.equal(rows.length, 0);

    // Номера нет — писать больше некуда, переписка остаётся.
    await db.query(`UPDATE ${table} SET whatsapp_phone = '' WHERE id = $1`, [id]);
    assert.equal((await write()).status, 201, `${key} без номера`);
    await db.query(`UPDATE ${table} SET is_imported = false, whatsapp_phone = '+996500982635' WHERE id = $1`, [id]);
    assert.equal((await write()).status, 201, `${key} с сайта`);
  }
});
