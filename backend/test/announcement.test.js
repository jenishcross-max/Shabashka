// Объявление «на Шабашке появились услуги мастеров» (src/telegram/announcement.js). Владелец, 24.12.2026: «вообще
// везде написать, что у нас теперь появились услуги, вы можете выкладывать свои услуги».
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadImage } = require('@napi-rs/canvas');

const { install, at } = require('./helpers/stub');

const claimed = new Map();
const requireSrc = install({
  [at('telegram/feedStats.js')]: {
    claimSetting: async (key, value) => {
      if (claimed.get(key) === value) return false;
      claimed.set(key, value);
      return true;
    },
  },
});
const announcement = requireSrc('telegram/announcement.js');
const { weight, THREADS_LIMIT } = requireSrc('social/video.js');

const at_ = (hour, minute = 0) => Date.UTC(2026, 11, 24, hour - 6, minute); // час по Бишкеку

function makeDeps(extra = {}) {
  const log = { telegram: [], whatsapp: [], social: [], reports: [], waits: [] };
  return {
    log,
    site: 'https://site.test',
    pretty: (link) => link.replace('https://site.test', 'шабашка.com'),
    whatsappReady: () => true,
    telegram: async (html, photo) => {
      log.telegram.push({ html, photo });
      return 'https://t.me/group/8';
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

test.beforeEach(() => claimed.clear());

test('выходит везде один раз: Telegram, WhatsApp, Threads, Instagram', async () => {
  const deps = makeDeps();
  assert.equal(await announcement.tick(deps, at_(15)), true);
  assert.equal(await announcement.tick(deps, at_(15, 1)), false, 'второй раз не выходит');
  assert.equal(await announcement.tick(makeDeps(), at_(16)), false, 'и после перезапуска тоже');

  const [{ html, photo }] = deps.log.telegram;
  const [wa] = deps.log.whatsapp;
  const [{ text, caption, link, instagramImages, targets }] = deps.log.social;
  for (const post of [html, wa, text, caption]) {
    assert.match(post, /услуг/i);
    assert.match(post, /бесплатно/i);
    assert.match(post, /тестовом режиме/, 'честно: раздел новый');
    assert.match(post, /шабашка\.com/);
    assert.doesNotMatch(post, /996|0\d{9}|провер|гарант|лучш/i);
    assert.doesNotMatch(post, /undefined|site\.test\/uslugi"?>https/);
  }
  assert.ok(html.length <= 1024, 'подпись к картинке в Telegram');
  assert.match(html, /href="https:\/\/site\.test\/s\/usluga\/telegram"/, 'анкета мастера в боте, видно, откуда пришли');
  assert.match(html, /href="https:\/\/site\.test\/uslugi\?s=tg"/);
  assert.match(wa, /шабашка\.com\/s\/usluga\/whatsapp/);
  assert.match(wa, /шабашка\.com\/uslugi\?s=w/);
  assert.ok(weight(text) <= THREADS_LIMIT);
  assert.equal(link, 'https://site.test/uslugi?s=t', 'под постом в Threads — карточка, которая нажимается');
  assert.deepEqual(targets, ['threads', 'instagram']);

  assert.equal(instagramImages.length, 1);
  assert.equal(photo, instagramImages[0]);
  assert.deepEqual([...photo.subarray(0, 2)], [0xff, 0xd8], 'Instagram берёт только JPEG');
  const image = await loadImage(photo);
  assert.deepEqual([image.width, image.height], [1080, 1350]);

  const [report] = deps.log.reports;
  for (const part of ['Telegram-группа', 'WhatsApp-канал', 'WhatsApp-группа', 'Threads', 'Instagram']) assert.ok(report.includes(part), part);
});

test('ночью не выходит, а днём ждёт WhatsApp — но не дольше двадцати минут', async () => {
  let open = false;
  const deps = makeDeps({ whatsappReady: () => open });
  assert.equal(await announcement.tick(deps, at_(9, 59)), false);
  assert.equal(await announcement.tick(deps, at_(21)), false);
  assert.equal(claimed.size, 0);

  assert.equal(await announcement.tick(deps, at_(12)), false, 'WhatsApp ещё подключается');
  assert.equal(await announcement.tick(deps, at_(12, 10)), false);
  open = true;
  assert.equal(await announcement.tick(deps, at_(12, 11)), true);

  claimed.clear();
  open = false;
  assert.equal(await announcement.tick(deps, at_(13)), false);
  assert.equal(await announcement.tick(deps, at_(13, 21)), true, 'остальные соцсети из-за него не ждут');
});

test('Threads не ответил — повтор только для него, в чаты второй раз не пишем', async () => {
  let failing = 1;
  const deps = makeDeps();
  const ok = deps.social;
  deps.social = async (job) => {
    const result = await ok(job);
    if (failing-- > 0) result.threads = { posted: false, reason: 'занят' };
    return result;
  };
  await announcement.tick(deps, at_(15));
  assert.deepEqual(deps.log.social.map((job) => job.targets), [['threads', 'instagram'], ['threads']]);
  assert.equal(deps.log.telegram.length, 1);
  assert.equal(deps.log.whatsapp.length, 1);
  assert.equal(deps.log.reports.length, 2);
});
