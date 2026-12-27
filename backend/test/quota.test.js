// Суточная норма публикаций в Instagram: свой потолок, потолок площадки и
// исключение для платной рекламы (см. src/social/quota.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const QUOTA = path.resolve(__dirname, '..', 'src', 'social', 'quota.js');

// Модуль считает потолок при загрузке, из переменной окружения, — значит, на
// каждый набор настроек нужен свой экземпляр.
function fresh(env = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  delete require.cache[QUOTA];
  const quota = require(QUOTA);
  process.env = saved;
  return quota;
}

// Пять мест сверху — истории (17 декабря 2026, см. telegram/stories.js): Meta может
// считать их публикациями, и без этих мест они отнимали бы ролики.
test('по умолчанию — 55 мест, из них два в запасе под картинки', () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '' });
  assert.equal(quota.hardLimit(), 55);
  assert.equal(quota.RESERVE, 2, 'запас — не больше двух мест');
  assert.equal(quota.dailyLimit(), 53);
  // Маленький потолок — по-прежнему с запасом в пятую часть, а не в десяток.
  assert.equal(fresh({ INSTAGRAM_DAILY_LIMIT: '10' }).RESERVE, 2);
});

test('запас растёт вместе с потолком, но не съедает его целиком', () => {
  assert.equal(fresh({ INSTAGRAM_DAILY_LIMIT: '5' }).dailyLimit(), 4);
  assert.equal(fresh({ INSTAGRAM_DAILY_LIMIT: '50' }).dailyLimit(), 48);
  assert.equal(fresh({ INSTAGRAM_DAILY_LIMIT: '100' }).dailyLimit(), 98);
  // Потолок в одну публикацию — вырожденный случай, но упасть на нём нельзя.
  assert.ok(fresh({ INSTAGRAM_DAILY_LIMIT: '1' }).dailyLimit() >= 1);
});

// 25–27 декабря 2026 обычные ролики не выходили вовсе. Meta даёт аккаунту 50 публикаций, запас был
// десять, и ролики шли только до сорока. А сутки с картинками, рубриками и историями держались на
// 45–49: каждая картинка занимала место, которое освободила прежняя, и ниже сорока счёт не опускался.
test('обычный день — 47 публикаций из 50 от Meta — роликам не мешает', async () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '' });
  await quota.sync(async () => ({ used: 47, total: 50 }));
  assert.ok(quota.take(), 'место под ролик есть');
  assert.equal(quota.take(), false, 'последние два места — под картинки');
  assert.ok(quota.take(quota.hardLimit()), 'картинка ещё проходит');
});

test('места кончаются на мягком потолке, а картинка добирает до жёсткого', () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '10' });
  for (let i = 0; i < 8; i += 1) assert.ok(quota.take(), `ролик №${i + 1} должен пройти`);
  assert.equal(quota.left(), 0, 'под мягким потолком мест больше нет');
  assert.equal(quota.take(), false, 'девятый ролик не проходит');
  // Картинка идёт под жёстким потолком — там ещё два места (см. RESERVE).
  assert.ok(quota.take(quota.hardLimit()));
  assert.ok(quota.take(quota.hardLimit()));
  assert.equal(quota.take(quota.hardLimit()), false, 'жёсткий потолок тоже кончается');
});

test('платная реклама идёт сверх своего потолка — до нормы площадки', () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '10' });
  for (let i = 0; i < 10; i += 1) quota.take(quota.hardLimit());
  assert.equal(quota.take(quota.hardLimit()), false, 'обычное уже не проходит');
  assert.equal(quota.adLimit(), 100, 'без ответа Meta берём запасное число');
  assert.ok(quota.take(quota.adLimit()), 'реклама проходит');
});

test('число от Meta главнее своего: оно и есть настоящий потолок', async () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '50' });
  await quota.sync(async () => ({ used: 3, total: 25 }));
  assert.equal(quota.adLimit(), 25, 'потолок площадки — тот, что назвала сама Meta');
  assert.equal(quota.hardLimit(), 25, 'свой потолок выше площадочного не поднимается');
  assert.equal(quota.used(), 3, 'уже потраченное Meta считает за нас');
});

test('свои попытки после синхронизации складываются с ответом Meta, а не подменяют его', async () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '50' });
  await quota.sync(async () => ({ used: 5, total: 100 }));
  quota.take();
  quota.take();
  assert.equal(quota.used(), 7, 'пять от Meta плюс две свои');
});

test('ответ площадки не читается, когда она молчит', async () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '50' });
  quota.take();
  await quota.sync(async () => {
    throw new Error('сеть отвалилась');
  });
  assert.equal(quota.used(), 1, 'считаем по своему счётчику, а не падаем');
});

test('пока своих попыток не было, обещать срок освобождения нечем', () => {
  const quota = fresh({ INSTAGRAM_DAILY_LIMIT: '10' });
  assert.equal(quota.freeAt(), null);
  for (let i = 0; i < 8; i += 1) quota.take();
  const free = quota.freeAt();
  assert.ok(free instanceof Date, 'после своих попыток срок известен');
  const hours = (free.getTime() - Date.now()) / 3600000;
  assert.ok(hours > 23 && hours <= 24, `окно скользящее, а не до полуночи (вышло ${hours} ч)`);
});
