// Обёртка над Threads API и починка Instagram (см. src/social/threads.js и
// src/social/instagram.js). Здесь — то, что видно только по самим запросам:
// тег темы уходит отдельным полем, картинка публикуется через контейнер с
// ожиданием, статистика поста разбирается из ответа Meta, а Instagram больше
// не бросает пост на «media is not ready», которое проходит само за секунды.
const test = require('node:test');
const assert = require('node:assert/strict');

const { install, at } = require('./helpers/stub');

process.env.THREADS_USER_ID = '111';
process.env.INSTAGRAM_USER_ID = '222';
process.env.INSTAGRAM_ACCESS_TOKEN = 'ig';

// Паузы между опросами статуса — секунды; в тесте они ни к чему.
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms >= 1000 ? 1 : ms, ...rest);

const requireSrc = install({
  [at('social/tokens.js')]: { get: (platform) => (platform === 'threads' ? 'th' : 'ig') },
});

const calls = [];
let respond = () => ({});
global.fetch = async (url, options = {}) => {
  const u = new URL(String(url));
  const params = Object.fromEntries(
    options.body ? new URLSearchParams(String(options.body)) : u.searchParams
  );
  calls.push({ method: options.method || 'GET', path: u.pathname, params });
  const { status = 200, body = {} } = respond(u.pathname, params) || {};
  return { ok: status < 400, status, json: async () => body };
};

const threads = requireSrc('social/threads.js');
const instagram = requireSrc('social/instagram.js');

test('тег темы уходит отдельным полем и очищается под правила Meta', async () => {
  calls.length = 0;
  respond = (p) => {
    if (p.endsWith('/111/threads')) return { body: { id: 'c1' } };
    if (p.endsWith('/c1')) return { body: { status: 'FINISHED' } };
    if (p.endsWith('/threads_publish')) return { body: { id: 'post1' } };
    return {};
  };
  const id = await threads.publishText('текст объявления', { topicTag: '#шабашка.бишкек&' });
  assert.equal(id, 'post1');
  const create = calls.find((c) => c.path.endsWith('/111/threads'));
  assert.equal(create.params.media_type, 'TEXT');
  assert.equal(create.params.topic_tag, 'шабашкабишкек', 'без решётки, точки и амперсанда');
  assert.equal(create.params.access_token, 'th', 'токен — из хранилища, а не прямо из окружения');
});

test('пустой тег не отправляется вовсе', async () => {
  calls.length = 0;
  await threads.publishText('текст', { topicTag: '' });
  assert.equal(calls.find((c) => c.path.endsWith('/111/threads')).params.topic_tag, undefined);
});

test('картинка — контейнер IMAGE с адресом файла и подписью', async () => {
  calls.length = 0;
  await threads.publishImage('https://x.test/api/social/image/a.jpg', 'подпись', { topicTag: 'шабашка' });
  const create = calls.find((c) => c.path.endsWith('/111/threads'));
  assert.equal(create.params.media_type, 'IMAGE');
  assert.equal(create.params.image_url, 'https://x.test/api/social/image/a.jpg');
  assert.equal(create.params.text, 'подпись');
  assert.ok(calls.some((c) => c.path.endsWith('/threads_publish')), 'и опубликован');
});

test('видео ждёт обработки, пока Meta не скажет FINISHED', async () => {
  calls.length = 0;
  let polls = 0;
  respond = (p) => {
    if (p.endsWith('/111/threads')) return { body: { id: 'v1' } };
    if (p.endsWith('/v1')) {
      polls += 1;
      return { body: { status: polls < 4 ? 'IN_PROGRESS' : 'FINISHED' } };
    }
    if (p.endsWith('/threads_publish')) return { body: { id: 'post-v' } };
    return {};
  };
  assert.equal(await threads.publishVideo('https://x.test/v.mp4', 'ролик'), 'post-v');
  assert.equal(polls, 4);
});

test('статистика поста разбирается из ответа Meta', async () => {
  respond = (p) =>
    p.endsWith('/insights')
      ? {
          body: {
            data: [
              { name: 'views', values: [{ value: 1842 }] },
              { name: 'likes', values: [{ value: 12 }] },
              { name: 'replies', values: [{ value: 3 }] },
              { name: 'reposts', values: [{ value: 2 }] },
            ],
          },
        }
      : {};
  const stats = await threads.insights('post1');
  assert.deepEqual(stats, { views: 1842, likes: 12, replies: 3, reposts: 2, quotes: 0, shares: 0 });
});

test('просмотры аккаунта — сумма по дням, подписчики — отдельным числом', async () => {
  respond = (p, params) => {
    if (!p.endsWith('/threads_insights')) return {};
    if (params.metric === 'followers_count') {
      return { body: { data: [{ name: 'followers_count', total_value: { value: 3768 } }] } };
    }
    return {
      body: {
        data: [
          { name: 'views', values: [{ value: 60000 }, { value: 65000 }] },
          { name: 'likes', total_value: { value: 400 } },
        ],
      },
    };
  };
  const week = await threads.accountInsights({ since: 1, until: 2 });
  assert.equal(week.views, 125000);
  assert.equal(week.likes, 400);
  assert.equal(week.followers, 3768);
});

test('отказ по правам помечается — его не повторяют, а объясняют', async () => {
  respond = () => ({ status: 403, body: { error: { message: 'Application does not have permission', code: 10 } } });
  await assert.rejects(
    () => threads.insights('post1'),
    (err) => err.permission === true
  );
});

test('Instagram: «media is not ready» пережидается, а не уходит в повторы на часы', async () => {
  calls.length = 0;
  let publishes = 0;
  respond = (p) => {
    if (p.endsWith('/222/media')) return { body: { id: 'ic1' } };
    if (p.endsWith('/media_publish')) {
      publishes += 1;
      return publishes < 3
        ? {
            status: 400,
            body: {
              error: {
                message: 'The media is not ready for publishing, please wait for a moment',
                code: 9007,
                error_subcode: 2207027,
              },
            },
          }
        : { body: { id: 'ig-post' } };
    }
    return {};
  };
  assert.equal(await instagram.publishImage('https://x.test/i.jpg', 'подпись'), 'ig-post');
  assert.equal(publishes, 3, 'две неудачи «не готов» и успех');
});

// Свежий контейнер Meta называет FINISHED раньше, чем его видят публикация и
// карусель. 14 октября так упали карусель Scroll Book («дети недействительны»)
// и обычный пост («объект не найден»): оба — через секунду после FINISHED на
// первой же проверке. Контейнеры, которые сперва были IN_PROGRESS и прошли
// паузу опроса, не падали ни разу. Поэтому первая проверка — после паузы.
test('свежий контейнер не трогаем до паузы опроса, даже если Meta сразу говорит FINISHED', async () => {
  const events = [];
  const patched = global.setTimeout;
  global.setTimeout = (fn, ms, ...rest) => {
    if (ms >= 1000 && ms < 60 * 1000) events.push(`пауза ${ms}`);
    return patched(fn, ms, ...rest);
  };
  let seq = 0;
  respond = (p, params) => {
    if (p.endsWith('/111/threads')) {
      const id = params.media_type === 'CAROUSEL' ? 'car' : `ch${(seq += 1)}`;
      events.push(`создан ${id}`);
      return { body: { id } };
    }
    if (/\/(ch\d|car)$/.test(p)) {
      events.push(`статус ${p.split('/').pop()}`);
      return { body: { status: 'FINISHED' } };
    }
    if (p.endsWith('/threads_publish')) {
      events.push('публикация');
      return { body: { id: 'post-car' } };
    }
    return {};
  };
  try {
    assert.equal(await threads.publishCarousel(['https://x/1.jpg', 'https://x/2.jpg'], 'Scroll Book'), 'post-car');
  } finally {
    global.setTimeout = patched;
  }
  assert.deepEqual(events, [
    'создан ch1',
    'пауза 5000',
    'статус ch1',
    'создан ch2',
    'пауза 5000',
    'статус ch2',
    'создан car',
    'пауза 5000',
    'статус car',
    'публикация',
  ]);
});

// 1 января 2027 в 10:00 пост с картинкой про игру не вышел: контейнер был FINISHED, а публикация ответила «объект не
// найден» (24/4279009). Поста при таком ответе нет, контейнер просто ещё не виден, и через несколько секунд он проходит.
const notFound = { status: 400, body: { error: { message: 'Media Not Found', code: 24, error_subcode: 4279009 } } };
const lateContainer = (misses, seen) => (p, params) => {
  if (p.endsWith('/111/threads')) {
    seen.created += 1;
    return { body: { id: 'late' } };
  }
  if (p.endsWith('/late')) return { body: { status: 'FINISHED' } };
  if (p.endsWith('/threads_publish')) {
    seen.published.push(params.creation_id);
    return seen.published.length <= misses ? notFound : { body: { id: 'post-late' } };
  }
  return {};
};

test('Threads ещё не видит готовый контейнер — ждём и публикуем его же', async () => {
  const seen = { created: 0, published: [] };
  respond = lateContainer(2, seen);
  assert.equal(await threads.publishImage('https://x.test/i.jpg', 'игра'), 'post-late');
  assert.deepEqual(seen, { created: 1, published: ['late', 'late', 'late'] });
});

test('Threads так и не увидел контейнер — ошибка наверх, без бесконечных повторов', async () => {
  const seen = { created: 0, published: [] };
  respond = lateContainer(99, seen);
  await assert.rejects(threads.publishImage('https://x.test/i.jpg', 'игра'), /4279009/);
  assert.equal(seen.published.length, 4);
});

// Свои продукты (см. telegram/products.js) выходят каруселью: каждое фото —
// свой контейнер с is_carousel_item, потом общий со списком детей.
test('карусель в Threads и в Instagram: дети с пометкой, потом общий контейнер', async () => {
  calls.length = 0;
  let seq = 0;
  respond = (p, params) => {
    if (p.endsWith('/111/threads')) return { body: { id: params.media_type === 'CAROUSEL' ? 'car' : `ch${(seq += 1)}` } };
    if (/\/(ch\d|car)$/.test(p)) return { body: { status: 'FINISHED' } };
    if (p.endsWith('/threads_publish')) return { body: { id: 'post-car' } };
    return {};
  };
  assert.equal(await threads.publishCarousel(['https://x/1.jpg', 'https://x/2.jpg'], 'Пригласительные'), 'post-car');
  const created = calls.filter((c) => c.path.endsWith('/111/threads'));
  assert.deepEqual(
    created.map((c) => [c.params.media_type, c.params.is_carousel_item || '', c.params.children || '']),
    [
      ['IMAGE', 'true', ''],
      ['IMAGE', 'true', ''],
      ['CAROUSEL', '', 'ch1,ch2'],
    ]
  );
  assert.equal(created[2].params.text, 'Пригласительные');

  calls.length = 0;
  seq = 0;
  respond = (p, params) => {
    if (p.endsWith('/222/media')) return { body: { id: params.media_type === 'CAROUSEL' ? 'igcar' : `ig${(seq += 1)}` } };
    if (p.endsWith('/media_publish')) return { body: { id: 'ig-post' } };
    return {};
  };
  const urls = Array.from({ length: 12 }, (_, i) => `https://x/${i}.jpg`);
  assert.equal(await instagram.publishCarousel(urls, 'Подпись'), 'ig-post');
  const media = calls.filter((c) => c.path.endsWith('/222/media'));
  assert.equal(media.length, 11, 'больше десяти фото Instagram в карусель не берёт');
  assert.equal(media.at(-1).params.media_type, 'CAROUSEL');
  assert.equal(media.at(-1).params.children.split(',').length, 10);
  assert.equal(media.at(-1).params.caption, 'Подпись');
});

// Пробные ролики Instagram (Trial Reels, trial_params в API с конца 2025): их
// сначала видят только те, кто на аккаунт ещё не подписан, и удачный сам
// выходит к подписчикам (SS_PERFORMANCE). 21–22 ноября 2026 ролики-вакансии
// набирали 44–177 просмотров при 3 083 подписчиках (см.
// docs/plans/2026-11-22-whatsapp-instagram-growth.md) — проверяем, даст ли охват
// новых людей больше подписок. Включается IG_TRIAL_EVERY.
const reelFlow = (seen) => (p, params) => {
  if (p.endsWith('/222/media')) {
    seen.push(params);
    if (params.trial_params && seen.rejectTrial) {
      return { status: 400, body: { error: { message: '(#100) Invalid parameter', code: 100 } } };
    }
    return { body: { id: 'reel1' } };
  }
  if (p.endsWith('/reel1')) return { body: { status_code: 'FINISHED' } };
  if (p.endsWith('/media_publish')) return { body: { id: 'ig-reel' } };
  return {};
};

test('Instagram: пробный ролик — trial_params с выходом к подписчикам по успеху', async () => {
  const seen = [];
  respond = reelFlow(seen);
  assert.equal(await instagram.publishReel('https://x.test/v.mp4', 'подпись', 3600, { trial: true }), 'ig-reel');
  assert.equal(seen[0].media_type, 'REELS');
  assert.deepEqual(JSON.parse(seen[0].trial_params), { graduation_strategy: 'SS_PERFORMANCE' });

  seen.length = 0;
  await instagram.publishReel('https://x.test/v.mp4', 'подпись', 3600);
  assert.equal(seen[0].trial_params, undefined, 'обычный ролик — без пометки');
});

// #100 бывает и не из-за пометки — например, Meta не скачала видео. Тогда и без
// пометки ролик не пройдёт, и выключать пробные ролики из-за этого нельзя.
// Этот тест — до «не приняла»: тот выключает пробные до конца процесса.
test('Instagram: отказ не из-за пометки — ошибка наверх, пробные не выключаются', async () => {
  const seen = [];
  respond = (p, params) => {
    if (p.endsWith('/222/media')) {
      seen.push(params);
      return { status: 400, body: { error: { message: '(#100) The video_url is not valid', code: 100 } } };
    }
    return {};
  };
  await assert.rejects(instagram.publishReel('https://x.test/broken.mp4', 'подпись', 3600, { trial: true }), /video_url/);
  assert.equal(instagram.trialRejected(), false);

  seen.length = 0;
  respond = reelFlow(seen);
  await instagram.publishReel('https://x.test/v.mp4', 'подпись', 3600, { trial: true });
  assert.ok(seen[0].trial_params, 'следующий ролик — снова пробный');
});

test('Instagram: Meta не приняла пробный ролик — выходит обычным, и больше не пробуем', async () => {
  const seen = [];
  seen.rejectTrial = true;
  respond = reelFlow(seen);
  assert.equal(await instagram.publishReel('https://x.test/v.mp4', 'подпись', 3600, { trial: true }), 'ig-reel');
  assert.equal(seen.length, 2, 'вторая попытка — тем же роликом, без пометки');
  assert.ok(seen[0].trial_params);
  assert.equal(seen[1].trial_params, undefined);

  seen.length = 0;
  await instagram.publishReel('https://x.test/v.mp4', 'подпись', 3600, { trial: true });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].trial_params, undefined, 'до перезапуска — сразу обычным, без лишнего отказа');
});

// Истории (владелец, 17.12.2026: «чтобы бот самостоятельно публиковал сторисы»).
test('история Instagram — контейнер STORIES с картинкой, без подписи', async () => {
  calls.length = 0;
  respond = (p) => {
    if (p.endsWith('/222/media')) return { body: { id: 's1' } };
    if (p.endsWith('/222/media_publish')) return { body: { id: 'story1' } };
    return {};
  };
  assert.equal(await instagram.publishStory('https://x.test/api/social/image/s.jpg'), 'story1');
  const create = calls.find((c) => c.path.endsWith('/222/media'));
  assert.equal(create.params.media_type, 'STORIES');
  assert.equal(create.params.image_url, 'https://x.test/api/social/image/s.jpg');
  assert.equal(create.params.caption, undefined, 'подписи у истории нет');
  assert.equal(calls.find((c) => c.path.endsWith('/media_publish')).params.creation_id, 's1');
});

// Своих историй у Threads нет: Meta кладёт пост Threads в историю связанного
// Instagram (crossreshare_to_ig). Нужно разрешение threads_share_to_instagram.
const toStory = (refusal) => (p, params) => {
  if (p.endsWith('/111/threads')) {
    return refusal && params.crossreshare_to_ig ? { status: 400, body: { error: refusal } } : { body: { id: 'c7' } };
  }
  if (p.endsWith('/c7')) return { body: { status: 'FINISHED' } };
  if (p.endsWith('/threads_publish')) return { body: { id: 'post7', crossreshare_to_ig_status: 'SUCCESS' } };
  return {};
};
const creates = () => calls.filter((c) => c.path.endsWith('/111/threads'));

test('пост Threads — ещё и в историю Instagram, и мы знаем, вышла ли она', async () => {
  calls.length = 0;
  respond = toStory(null);
  const seen = [];
  assert.equal(await threads.publishText('текст', { onStory: (result) => seen.push(result) }), 'post7');
  assert.equal(creates()[0].params.crossreshare_to_ig, 'true');
  assert.deepEqual(seen, [{ shared: true, denied: false }]);

  calls.length = 0;
  await threads.publishText('обычный пост');
  assert.equal(creates()[0].params.crossreshare_to_ig, undefined, 'остальные посты в историю не идут');
});

test('историю не приняли — пост всё равно выходит', async () => {
  calls.length = 0;
  respond = toStory({ code: 100, message: 'No linked Instagram account' });
  const seen = [];
  assert.equal(await threads.publishText('текст', { onStory: (result) => seen.push(result) }), 'post7');
  assert.deepEqual(creates().map((c) => c.params.crossreshare_to_ig), ['true', undefined]);
  assert.deepEqual(seen, [{ shared: false, denied: false }]);
});

// Адрес шабашка.com в тексте поста Threads не нажимается: кириллицу он ссылкой не считает
// (проверено на живых постах 20 декабря 2026). Нажимается карточка — link_attachment.
const card = 'https://xn--80aaac0cyed.com/podborka?v=1,2,3&s=t';

test('ссылка уходит карточкой под постом, а не текстом', async () => {
  calls.length = 0;
  respond = toStory(null);
  assert.equal(await threads.publishText('список', { link: card }), 'post7');
  assert.equal(creates()[0].params.link_attachment, card);
  assert.equal(creates()[0].params.text, 'список');

  calls.length = 0;
  await threads.publishText('обычный пост');
  assert.equal(creates()[0].params.link_attachment, undefined);

  calls.length = 0;
  await threads.publishImage('https://x.test/i.jpg', 'подпись', { link: card });
  assert.equal(creates()[0].params.link_attachment, undefined, 'Meta берёт карточку только у текстовых постов');
});

test('карточку не приняли — пост выходит без неё', async () => {
  calls.length = 0;
  respond = (p, params) =>
    p.endsWith('/111/threads') && params.link_attachment
      ? { status: 400, body: { error: { code: 100, message: 'Invalid link' } } }
      : toStory(null)(p, params);
  assert.equal(await threads.publishText('список', { link: card }), 'post7');
  assert.deepEqual(creates().map((c) => c.params.link_attachment), [card, undefined]);
});

// 21.12.2026 выпуск в 13:00 в Threads не вышел: контейнер с карточкой создаётся, а отказ приходит
// уже при подготовке или публикации. Пост важнее карточки.
test('карточка сорвала уже созданный пост — он выходит без неё', async () => {
  const refuse = { status: 400, body: { error: { code: 100, message: 'Link preview failed' } } };
  const withCardFails = (where) => (p, params) => {
    if (p.endsWith('/111/threads')) return { body: { id: params.link_attachment ? 'bad' : 'good' } };
    if (p.endsWith('/bad')) return where === 'подготовка' ? { body: { status: 'ERROR', error_message: 'link' } } : { body: { status: 'FINISHED' } };
    if (p.endsWith('/good')) return { body: { status: 'FINISHED' } };
    if (p.endsWith('/threads_publish')) return params.creation_id === 'bad' ? refuse : { body: { id: 'post-good' } };
    return {};
  };
  for (const where of ['подготовка', 'публикация']) {
    calls.length = 0;
    respond = withCardFails(where);
    assert.equal(await threads.publishText('список', { link: card }), 'post-good', where);
    assert.deepEqual(creates().map((c) => c.params.link_attachment), [card, undefined], where);
  }
});

// Лимит площадки и непонятный обрыв без карточки не лечатся: второй пост мог бы выйти копией.
test('упор в лимит и обрыв на публикации — второй раз не выкладываем', async () => {
  for (const error of [{ code: 4, error_subcode: 2207051, message: 'Blocked' }, { code: 2, message: 'Unknown error' }]) {
    calls.length = 0;
    respond = (p) => {
      if (p.endsWith('/111/threads')) return { body: { id: 'c9' } };
      if (p.endsWith('/c9')) return { body: { status: 'FINISHED' } };
      if (p.endsWith('/threads_publish')) return { status: 400, body: { error } };
      return {};
    };
    await assert.rejects(threads.publishText('список', { link: card }), new RegExp(error.message));
    assert.equal(creates().length, 1);
  }
});

test('историю не приняли — карточка у поста остаётся', async () => {
  calls.length = 0;
  respond = toStory({ code: 100, message: 'No linked Instagram account' });
  assert.equal(await threads.publishText('список', { link: card, onStory: () => {} }), 'post7');
  assert.deepEqual(creates().map((c) => [c.params.crossreshare_to_ig, c.params.link_attachment]), [['true', card], [undefined, card]]);
});

test('нет разрешения — пост выходит, и до перезапуска про историю больше не просим', async () => {
  calls.length = 0;
  respond = toStory({ code: 10, message: 'Application does not have permission for this action' });
  const seen = [];
  const onStory = (result) => seen.push(result);
  assert.equal(await threads.publishText('текст', { onStory }), 'post7');
  assert.equal(await threads.publishText('завтра', { onStory }), 'post7');
  assert.deepEqual(creates().map((c) => c.params.crossreshare_to_ig), ['true', undefined, undefined]);
  assert.deepEqual(seen, [
    { shared: false, denied: true },
    { shared: false, denied: true },
  ]);
});

// «🔒 Закрыть» (closeListing.js) смотрит, стоит ли в старом посте номер.
test('что сейчас написано в посте — и ссылка на него', async () => {
  calls.length = 0;
  respond = (p) =>
    p.endsWith('/901')
      ? { body: { text: 'Повар, 0700 123 456', permalink: 'https://www.threads.com/post/a' } }
      : { body: { caption: 'Повар', permalink: 'https://www.instagram.com/reel/b' } };
  assert.deepEqual(await threads.postText('901'), { text: 'Повар, 0700 123 456', link: 'https://www.threads.com/post/a' });
  assert.deepEqual(await instagram.postText('801'), { text: 'Повар', link: 'https://www.instagram.com/reel/b' });
  assert.deepEqual(calls.map((c) => c.params.fields), ['text,permalink', 'caption,permalink']);
});

test('сам пост не прошёл — ошибка уходит наверх, а не прячется за историей', async () => {
  respond = (p) => (p.endsWith('/111/threads') ? { status: 400, body: { error: { code: 100, message: 'Invalid text' } } } : {});
  const seen = [];
  await assert.rejects(threads.publishText('плохой', { onStory: (r) => seen.push(r) }), /Invalid text/);
  assert.deepEqual(seen, []);
});
