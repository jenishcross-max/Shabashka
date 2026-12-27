// Новая услуга сама выходит в соцсетях после «Опубликовать» (src/telegram/serviceShare.js). Владелец,
// 24.12.2026: «как только появятся новые услуги, сразу их публиковать», «не будешь публиковать фотку, а
// просто будешь говорить: у нас появился новый мастер, его зовут Эрмек и так далее».
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadImage } = require('@napi-rs/canvas');

const { install, at } = require('./helpers/stub');
const { memoryDb } = require('./helpers/pglite');

const db = memoryDb();
const requireSrc = install({ [at('db/index.js')]: db });
const serviceShare = requireSrc('telegram/serviceShare.js');
const repo = requireSrc('adsRepo.js');
const { weight, THREADS_LIMIT } = requireSrc('social/video.js');

const plain = (text) => text.replace(/\u00a0/g, ' ');

function makeDeps(extra = {}) {
  const log = { telegram: [], whatsapp: [], social: [], reports: [], waits: [] };
  return {
    log,
    link: (id) => `https://site.test/ads/${id}`,
    pretty: (link) => link.replace('https://site.test', 'шабашка.com'),
    telegram: async (html) => {
      log.telegram.push(html);
      return 'https://t.me/group/7';
    },
    whatsapp: async (text) => {
      log.whatsapp.push(text);
      return [{ place: 'WhatsApp-канал', posted: true }, { place: 'WhatsApp-группа', posted: true }];
    },
    social: async (job) => {
      log.social.push(job);
      return Object.fromEntries(job.targets.map((name) => [name, { posted: true, id: `${name}-1` }]));
    },
    postLink: async (platform, id) => `https://${platform}.test/${id}`,
    report: async (html) => log.reports.push(html),
    wait: async (ms) => log.waits.push(ms),
    ...extra,
  };
}

let people = 0;
async function master(name = 'Нурлан') {
  people += 1;
  const { rows } = await db.query(
    `INSERT INTO users (name, email, phone, password_hash, email_verified, role)
     VALUES ($1, $2, $3, 'x', true, 'customer') RETURNING id`,
    [name, `share${people}@test.kg`, `+9967000071${String(people).padStart(2, '0')}`]
  );
  return rows[0].id;
}
async function submit(userId, extra = {}) {
  return repo.create(
    userId,
    {
      kind: 'service',
      category: 'repair',
      title: 'Шпаклёвка и покраска стен',
      description: 'Инструмент свой',
      price: 100,
      price_unit: 'm2',
      prices: [
        { name: 'Шпаклёвка', price: 100, unit: 'm2' },
        { name: 'Выезд', price: 1500, unit: 'total' },
      ],
      city: 'Бишкек',
      address: 'Асанбай',
      whatsapp_phone: `+99670012${String(userId).padStart(4, '0')}`,
      photos: ['u1/a.jpg', 'u1/b.jpg'],
      share_ok: true,
      ...extra,
    },
    'pending'
  );
}
const approve = async (id) => repo.approve(id, (await repo.get(id)).review_round);
const publish = async (id, deps) => serviceShare.share(await approve(id), deps);

test('подтвердили первую услугу — «новый мастер» во всех пяти местах, без номера', async () => {
  const deps = makeDeps();
  const id = await submit(await master());
  assert.equal(await publish(id, deps), true);

  const [html] = deps.log.telegram;
  const [wa] = deps.log.whatsapp;
  const [{ text, caption, link, instagramImages, targets }] = deps.log.social;
  for (const post of [html, wa, text, caption].map(plain)) {
    for (const part of ['У нас появился новый мастер, зовут Нурлан', 'Шпаклёвка и покраска стен', 'Шпаклёвка — 100 сом за м²', 'Выезд — 1 500 сом за всё', 'Бишкек, Асанбай', `шабашка.com/ads/${id}`, 'от самого мастера']) {
      assert.ok(post.includes(part), `${part}: ${post}`);
    }
    assert.doesNotMatch(post, /996|700 ?12/, 'номера в постах нет');
    assert.doesNotMatch(post, /провер|гарант|лучш/i, 'за мастера не ручаемся');
    assert.doesNotMatch(post, /фото|u1\//i, 'фото мастера в соцсети не идут');
  }
  assert.match(html, new RegExp(`href="https://site\\.test/ads/${id}\\?s=tg"`), 'видно, что пришли из Telegram');
  assert.equal(link, `https://site.test/ads/${id}?s=t`, 'под постом в Threads — карточка, которая нажимается');
  assert.ok(wa.includes('?s=w'));
  // Без картинки Instagram пост не берёт: там карточка с теми же словами, а не фото работ.
  assert.equal(instagramImages.length, 1);
  const image = await loadImage(instagramImages[0]);
  assert.deepEqual([image.width, image.height], [1080, 1350]);
  assert.match(caption, /#шабашка/);
  assert.deepEqual(targets, ['threads', 'instagram']);

  // Вышло везде — владельцу не пишем: он просил меньше сообщений (27 декабря 2026).
  assert.deepEqual(deps.log.reports, []);
});

test('вторая услуга того же мастера — «новая услуга», а не «новый мастер»', async () => {
  const deps = makeDeps();
  const who = await master('Бакыт');
  await publish(await submit(who), makeDeps());
  await publish(await submit(who, { title: 'Сантехник' }), deps);
  assert.match(deps.log.social[0].text, /У нас появилась новая услуга, мастер — Бакыт[\s\S]*Сантехник/);
  assert.doesNotMatch(deps.log.social[0].text, /новый мастер/);
});

test('одна услуга — один пост: ни передумали, ни правка, ни вторая кнопка его не повторяют', async () => {
  const deps = makeDeps();
  const id = await submit(await master());
  const ad = await approve(id);
  assert.deepEqual(await Promise.all([serviceShare.share(ad, deps), serviceShare.share(ad, deps)]), [true, false]);
  await repo.reject(id, 0, 'нет');
  assert.equal(await publish(id, deps), false);
  await repo.update(id, { title: 'Другой заголовок' }, { review: true });
  assert.equal(await publish(id, deps), false);
  assert.equal(deps.log.social.length, 1);
});

test('мастер не разрешил соцсети — только сайт; разрешит потом — старую услугу новой не назовём', async () => {
  const deps = makeDeps();
  const id = await submit(await master(), { share_ok: undefined });
  assert.equal(await publish(id, deps), false);
  await repo.update(id, { share_ok: true, title: 'Плитка' }, { review: true });
  assert.equal(await publish(id, deps), false);
  assert.deepEqual([deps.log.telegram, deps.log.whatsapp, deps.log.social, deps.log.reports], [[], [], [], []]);
});

test('номер, который мастер вписал в заголовок, прайс или имя, в пост не попадает', async () => {
  const deps = makeDeps();
  const id = await submit(await master('Эрмек 0700 555 111'), {
    title: 'Грузчики, звоните 0700 123 456',
    prices: [{ name: 'Переезд, WhatsApp 0555 12 34 56', price: 800, unit: 'hour' }],
  });
  await publish(id, deps);
  const [{ text, caption }] = deps.log.social;
  for (const post of [text, caption, deps.log.whatsapp[0], deps.log.telegram[0]]) {
    assert.doesNotMatch(post, /0700|0555|123 456|555 111/, post);
    assert.match(post, /Грузчики/);
    assert.match(post, /Переезд/);
  }
});

test('длинный прайс: Threads берёт 500 знаков', async () => {
  const deps = makeDeps();
  const prices = Array.from({ length: 20 }, (_, i) => ({ name: `Работа ${i + 1} ${'очень подробно '.repeat(4)}`.trim(), price: 1000000, unit: 'month' }));
  const id = await submit(await master('Александр Константинопольский'), { title: 'Ш'.repeat(100), prices, address: 'А'.repeat(200) });
  await publish(id, deps);
  const { text } = deps.log.social[0];
  assert.ok(weight(text) <= THREADS_LIMIT, `${weight(text)}`);
  assert.ok(text.includes(`шабашка.com/ads/${id}`), 'адрес на месте');
  assert.match(text, /и ещё \d+ работ/);
});

test('разметка в словах мастера пост в Telegram не ломает', async () => {
  const deps = makeDeps();
  await publish(await submit(await master('<b>Иван')), deps);
  assert.ok(deps.log.telegram[0].includes('&lt;b&gt;Иван'));
});

test('одно место не ответило — остальные выходят, Threads и Instagram пробуем ещё раз', async () => {
  let calls = 0;
  const deps = makeDeps({
    telegram: async () => {
      throw new Error('Telegram <молчит>');
    },
    whatsapp: async () => [{ place: 'WhatsApp-канал', posted: false, reason: 'номер не привязан' }],
  });
  deps.social = async (job) => {
    calls += 1;
    deps.log.social.push(job);
    return Object.fromEntries(job.targets.map((name) => [name, name === 'threads' && calls < 3 ? { posted: false, reason: 'занято' } : { posted: true, id: '1' }]));
  };
  await publish(await submit(await master()), deps);
  assert.deepEqual(deps.log.social.map((job) => job.targets), [['threads', 'instagram'], ['threads'], ['threads']], 'второй раз — только туда, куда не вышло');
  assert.equal(deps.log.waits.length, 2);
  assert.equal(deps.log.reports.length, 1, 'одно сообщение — когда всё кончилось');
  const [report] = deps.log.reports;
  assert.match(report, /Шпаклёвка/);
  assert.match(report, /❌ Telegram-группа: Telegram &lt;молчит&gt;/);
  assert.match(report, /❌ WhatsApp-канал: номер не привязан/);
  assert.match(report, /✅ Threads: https:/);
  assert.match(report, /✅ Instagram: https:/);
  assert.doesNotMatch(report, /занято|ещё раз/, 'Threads в итоге вышел');
});

test('Threads был занят, но со второй попытки вышло — владельца не беспокоим', async () => {
  let calls = 0;
  const deps = makeDeps();
  deps.social = async (job) => {
    calls += 1;
    return Object.fromEntries(job.targets.map((name) => [name, name === 'threads' && calls < 2 ? { posted: false, reason: 'занято' } : { posted: true, id: '1' }]));
  };
  await publish(await submit(await master()), deps);
  assert.equal(calls, 2);
  assert.deepEqual(deps.log.reports, []);
});

test('услугу сняли, пока пост ждал очереди, — не повторяем', async () => {
  const deps = makeDeps({ social: async (job) => Object.fromEntries(job.targets.map((name) => [name, { posted: false, closed: true, reason: 'объявление уже закрыто' }])) });
  await publish(await submit(await master()), deps);
  assert.equal(deps.log.waits.length, 0);
});

test('карточка не нарисовалась — остальные выходят, а Instagram без картинки нельзя', async () => {
  const deps = makeDeps({
    picture: async () => {
      throw new Error('нет шрифта');
    },
  });
  await publish(await submit(await master()), deps);
  assert.deepEqual(deps.log.social[0].targets, ['threads']);
  assert.match(deps.log.reports[0], /❌ Instagram: .*нет шрифта/);
});
