const crypto = require('crypto');
const db = require('../db');
const categoriesRepo = require('../categoriesRepo');
const professions = require('../professions');
const { invalidate } = require('../cache');
const moderation = require('../moderation');
const adsRepo = require('../adsRepo');
const serviceText = require('../serviceText');

// Одно объявление автор рассылает сразу в несколько чатов, и скриншоты приходят
// пачкой. Ключ повтора — телефон плюс сжатый заголовок: у одного и того же
// заказа они совпадут, даже если скриншот сделан из другого чата.
// У доски своего лимита нет — туда постят продажу, аренду и разовые услуги,
// и то же самое объявление там нормально повесить снова хоть на следующий день.
function dedupHash(parsed) {
  if (parsed.listing_type === 'board') return null;
  const key = [
    parsed.phone || '',
    String(parsed.title || '')
      .toLowerCase()
      .replace(/[^a-zа-яё0-9]+/gi, ''),
  ].join('|');
  if (key === '|') return null;
  return crypto.createHash('sha256').update(key).digest('hex');
}

// Окно повтора — час. Смысл проверки остался ровно один: поймать пачку, где то
// же объявление попало сразу в несколько скриншотов из разных чатов — иначе на
// сайте окажутся три одинаковые карточки, три поста в канале и три ролика, а
// заодно втрое сгорит часовой лимит Meta. Всё, что старше часа, — это уже не
// дубль, а осознанная повторная публикация: объявления живут долго, их поднимают
// и постят заново, и мешать этому нечем.
const DEDUP_WINDOW = '1 hour';

// Возвращает null, если такое объявление уже приходило в последний час.
// ad — платная реклама: она попадёт в список «📣 Реклама» в меню бота. Снятую
// рекламу повтором не считаем: сняли и прислали снова — это админ выкладывает
// её заново, а не та же реклама из второго чата.
// author — кто написал пост в группе: { username, link } (см. sourceWatcher.js).
async function create({ source, rawText, parsed, chatId, ad = false, author = null }) {
  const hash = dedupHash(parsed);
  if (hash) {
    const { rows: dup } = await db.query(
      `SELECT 1 FROM imported_listings
       WHERE dedup_hash = $1 AND created_at > NOW() - INTERVAL '${DEDUP_WINDOW}'
         ${ad ? "AND status <> 'rejected'" : ''}
       LIMIT 1`,
      [hash]
    );
    if (dup.length) return null;
  }
  const { rows } = await db.query(
    `INSERT INTO imported_listings (source, raw_text, parsed, dedup_hash, tg_chat_id, is_ad, author_username, source_link)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [source, rawText || null, parsed, hash, chatId, Boolean(ad), (author && author.username) || null, (author && author.link) || null]
  );
  return rows[0].id;
}

async function get(id) {
  const { rows } = await db.query('SELECT * FROM imported_listings WHERE id = $1', [id]);
  return rows[0] || null;
}

async function setParsed(id, parsed) {
  await db.query('UPDATE imported_listings SET parsed = $1 WHERE id = $2', [parsed, id]);
}

// Куда объявление уехало, кроме сайта. Приходит вразнобой: пост в канале — сразу
// при публикации, Threads — через минуты своей очереди, ролик Instagram — ещё
// позже. Поэтому не один UPDATE на все три поля, а дописывание того, что стало
// известно; пустые значения не трогают уже записанное.
const POST_FIELDS = {
  channelMessageId: 'channel_message_id',
  threadsPostId: 'threads_post_id',
  instagramMediaId: 'instagram_media_id',
};

async function setPosts(id, posts) {
  const pairs = Object.entries(POST_FIELDS).filter(([key]) => posts[key]);
  if (!id || !pairs.length) return;
  const set = pairs.map(([, column], i) => `${column} = $${i + 2}`).join(', ');
  await db.query(`UPDATE imported_listings SET ${set} WHERE id = $1`, [
    id,
    ...pairs.map(([key]) => String(posts[key])),
  ]);
}

async function setCard(id, chatId, messageId) {
  await db.query('UPDATE imported_listings SET tg_chat_id = $1, tg_message_id = $2 WHERE id = $3', [
    chatId,
    messageId,
    id,
  ]);
}

async function reject(id) {
  await db.query("UPDATE imported_listings SET status = 'rejected' WHERE id = $1", [id]);
}

// Аккаунт, от имени которого публикуются импортированные объявления, —
// администратор.
let ownerIdPromise = null;
function resolveOwnerId() {
  if (!ownerIdPromise) {
    ownerIdPromise = (async () => {
      const email = process.env.BOT_OWNER_EMAIL;
      if (email) {
        const { rows } = await db.query('SELECT id FROM users WHERE email = $1', [email]);
        if (rows[0]) return rows[0].id;
        throw new Error(`BOT_OWNER_EMAIL=${email}: такого пользователя нет`);
      }
      const { rows } = await db.query(
        "SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1"
      );
      if (!rows[0]) throw new Error('Нет администратора — задайте BOT_OWNER_EMAIL');
      return rows[0].id;
    })().catch((err) => {
      ownerIdPromise = null; // не кэшируем неудачу — следующая попытка начнёт заново
      throw err;
    });
  }
  return ownerIdPromise;
}

// Город по умолчанию: бот разбирает чаты Бишкека, и объявление без города
// почти всегда бишкекское. Ошибиться тут дешевле, чем не опубликовать вовсе.
const FALLBACK_CITY = 'Бишкек';
const FALLBACK_CATEGORY = 'Другое';

// Первая фраза описания как заголовок — обрезаем по границе слова, чтобы
// не получить «Нужен сантехник поменять смеси».
function titleFrom(description) {
  const first = String(description).split(/[.!?\n]/)[0].trim();
  if (first.length <= 70) return first;
  return `${first.slice(0, 70).replace(/\s+\S*$/, '')}…`;
}

// Достраивает объявление до публикуемого вида. Публикация идёт без подтверждения,
// спросить недостающее не у кого — поэтому пустые поля не повод остановиться,
// а повод подставить осмысленное значение. Возвращает { parsed, filled }:
// filled — список того, что дописали, чтобы это было видно в отчёте, а не молча.
async function applyDefaults(parsed) {
  const out = { ...parsed };
  const filled = [];

  if (!out.city) {
    out.city = FALLBACK_CITY;
    filled.push('город');
  }

  const known = await categoriesRepo.listNames();
  if (!known.includes(out.category)) {
    out.category = known.includes(FALLBACK_CATEGORY) ? FALLBACK_CATEGORY : known[0];
    filled.push('категория');
  }
  // «Другое» — последнее средство: сперва профессия по словам заголовка и
  // описания (см. professions.js). Выбор модели из списка не трогаем.
  if (out.category === FALLBACK_CATEGORY) {
    const profession = professions.guess(out.title, out.description);
    if (profession && known.includes(profession)) out.category = profession;
  }

  if (!out.title && out.description) {
    out.title = titleFrom(out.description);
    filled.push('заголовок');
  }
  if (!out.description && out.title) {
    out.description = out.title;
    filled.push('описание');
  }

  // Ни заголовка, ни описания — публиковать нечего, но и это не тупик:
  // категория с городом уже дают осмысленную строку.
  if (!out.title) {
    const kind =
      out.listing_type === 'vacancy' ? 'Вакансия' : out.listing_type === 'board' ? 'Объявление' : 'Заказ';
    out.title = `${kind}: ${out.category}`;
    out.description = `${out.title}. Подробности по телефону.`;
    filled.push('заголовок', 'описание');
  }

  return { parsed: out, filled };
}

// Чего не хватает, чтобы объявление можно было опубликовать.
async function validate(parsed) {
  const errors = [];
  if (!parsed.title) errors.push('нет заголовка');
  if (!parsed.description) errors.push('нет описания');
  if (!parsed.city) errors.push('не указан город');

  const known = await categoriesRepo.listNames();
  if (!known.includes(parsed.category)) errors.push('категория не из списка');

  return errors;
}

// Сумма для колонки INTEGER. Разбор отдаёт число, но в базу уходят и поля,
// собранные без модели (реклама «как есть»), и пустая строка там валила
// публикацию: «invalid input syntax for type integer».
function amount(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits ? Number(digits) : null;
}

// Повтор вакансии из чата (аудит 12 ноября 2026, см. docs/research): за неделю
// 37% вакансий — тот же номер и тот же заголовок. Каждая становилась новой
// карточкой, и список на сайте превращался в ленту повторов. Теперь повтор за
// REPEAT_DAYS поднимает старую открытую карточку наверх, а пост в соцсети уходит
// как раньше и ведёт на неё — число постов не меняется. Платную рекламу не
// склеиваем: у неё свои поднятия и снятие (см. adRaises.js).
// Неделя считается от последнего поднятия: кто постит каждый день, поднимает
// одну и ту же карточку, а не плодит новую раз в неделю (43 копии с одного
// номера 12 ноября 2026). Старые копии закрывает staleListings.closeRepeats.
// С 6 декабря 2026 так же склеиваются и заказы.
const REPEAT_DAYS = 7;
const titleKey = (title) =>
  String(title || '')
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, '');

// table — vacancies или orders. Карточку платного заказа не берём: повтор переписал
// бы её текст (см. publish).
const NOT_PAID = {
  vacancies: '',
  orders: 'AND NOT EXISTS (SELECT 1 FROM imported_listings il WHERE il.order_id = orders.id AND il.is_ad)',
};

async function repeatOf(table, parsed) {
  const phone = String(parsed.phone || '').replace(/\D/g, '');
  const key = titleKey(parsed.title);
  if (!phone || !key) return null;
  const { rows } = await db.query(
    `SELECT id, title, created_at FROM ${table}
      WHERE status = 'open' AND is_imported AND regexp_replace(COALESCE(whatsapp_phone, ''), '[^0-9]', '', 'g') = $1
        AND COALESCE(bumped_at, created_at) > NOW() - make_interval(days => $2)
        ${NOT_PAID[table]}
      ORDER BY id DESC`,
    [phone, REPEAT_DAYS]
  );
  // Строка целиком: по created_at пост повтора скажет «впервые 6 дек.».
  return rows.find((v) => titleKey(v.title) === key) || null;
}

// Тот же пост из группы, что уже выходил на неделе, — разбор берём прежний,
// без модели (аудит 10.12, п.5): объявления в группах повторяют каждый день, и
// вечером на них уходила суточная норма разбора. Ищем по номеру — он в посте
// один — и сверяем текст целиком (sameText). Из одного сообщения выходит и
// несколько объявлений — возвращаем все, что вышли из него разом.
async function earlierParse(phone, sameText) {
  const digits = String(phone || '').replace(/\D/g, '').slice(-9);
  if (digits.length < 9) return [];
  const { rows } = await db.query(
    `SELECT raw_text, parsed, created_at FROM imported_listings
      WHERE source = 'channel' AND status = 'published' AND NOT is_ad AND raw_text IS NOT NULL
        AND created_at > NOW() - make_interval(days => $2)
        AND regexp_replace(raw_text, '[^0-9]', '', 'g') LIKE '%' || $1 || '%'
      ORDER BY created_at DESC, id DESC
      LIMIT 30`,
    [digits, REPEAT_DAYS]
  );
  const same = rows.filter((row) => sameText(row.raw_text));
  if (!same.length) return [];
  const newest = new Date(same[0].created_at).getTime();
  return same.filter((row) => newest - new Date(row.created_at).getTime() < 10 * 60 * 1000).map((row) => row.parsed);
}

async function publish(id) {
  const row = await get(id);
  if (!row) throw new Error('Объявление не найдено');
  if (row.status === 'published') throw new Error('Уже опубликовано');

  const parsed = row.parsed;
  const errors = await validate(parsed);
  if (errors.length) throw new Error(`Не хватает данных: ${errors.join(', ')}`);

  const userId = await resolveOwnerId();

  // Не заказ и не вакансия (сдают квартиру, продают машину, предлагают свои
  // услуги) — это объявление раздела «Объявления». До октября 2026 такие жили
  // сутки на «Доске»; теперь у них вид и рубрика, а срока нет, как у заказов:
  // висит, пока не снимут через бота или админку. Тип остаётся board — на нём
  // держатся SOURCE_LISTING_TYPE, счётчики сводки и ролики «Объявления дня».
  if (parsed.listing_type === 'board') {
    const kind = parsed.ad_kind || 'service';
    const price = amount(parsed.budget);
    const words = `${parsed.title}\n${parsed.description}`;
    const isService = kind === 'service';
    const ad = await adsRepo.createImported({
      userId,
      kind,
      category: isService ? serviceText.categoryOf(words) : parsed.ad_category || 'other',
      title: parsed.title,
      description: parsed.description,
      price,
      priceUnit: isService ? serviceText.unitOf(words, price) : undefined,
      city: parsed.city,
      whatsappPhone: parsed.phone,
    });

    await db.query(
      "UPDATE imported_listings SET status = 'published', published_at = NOW(), ad_id = $1 WHERE id = $2",
      [ad.id, id]
    );
    invalidate('home:');

    return { type: 'board', id: ad.id };
  }

  if (parsed.listing_type === 'vacancy') {
    const repeat = row.is_ad ? null : await repeatOf('vacancies', parsed);
    if (repeat) {
      await db.query('UPDATE vacancies SET bumped_at = NOW() WHERE id = $1', [repeat.id]);
      await db.query(
        "UPDATE imported_listings SET status = 'published', published_at = NOW(), vacancy_id = $1 WHERE id = $2",
        [repeat.id, id]
      );
      invalidate('home:');
      return { type: 'vacancy', id: repeat.id, repeat: true, firstAt: repeat.created_at || null };
    }

    const inserted = await db.query(
      `INSERT INTO vacancies
        (user_id, title, description, category, employment_type, city, address, work_format, experience, salary_min, whatsapp_phone, is_imported, for_students)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, $12) RETURNING id`,
      [
        userId,
        parsed.title,
        parsed.description,
        parsed.category,
        parsed.employment_type || 'gig',
        parsed.city,
        parsed.address,
        parsed.work_format,
        parsed.experience || 'no_experience',
        amount(parsed.budget),
        parsed.phone,
        Boolean(parsed.for_students),
      ]
    );
    const vacancyId = inserted.rows[0].id;

    await db.query(
      "UPDATE imported_listings SET status = 'published', published_at = NOW(), vacancy_id = $1 WHERE id = $2",
      [vacancyId, id]
    );
    invalidate('home:');

    return { type: 'vacancy', id: vacancyId };
  }

  // У заказа повтор — это новый день и новое место: карточка та же, текст — из
  // последнего поста.
  const repeat = row.is_ad ? null : await repeatOf('orders', parsed);
  if (repeat) {
    await db.query('UPDATE orders SET bumped_at = NOW(), description = $2, city = $3, address = $4, budget = $5 WHERE id = $1', [
      repeat.id,
      parsed.description,
      parsed.city,
      parsed.address,
      amount(parsed.budget),
    ]);
    await db.query(
      "UPDATE imported_listings SET status = 'published', published_at = NOW(), order_id = $1 WHERE id = $2",
      [repeat.id, id]
    );
    invalidate('home:');
    return { type: 'order', id: repeat.id, repeat: true, firstAt: repeat.created_at || null };
  }

  const inserted = await db.query(
    `INSERT INTO orders (user_id, title, description, category, city, address, work_format, budget, whatsapp_phone, is_imported, for_students)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10) RETURNING id`,
    [
      userId,
      parsed.title,
      parsed.description,
      parsed.category,
      parsed.city,
      parsed.address,
      parsed.work_format,
      amount(parsed.budget),
      parsed.phone,
      Boolean(parsed.for_students),
    ]
  );
  const orderId = inserted.rows[0].id;

  await db.query(
    "UPDATE imported_listings SET status = 'published', published_at = NOW(), order_id = $1 WHERE id = $2",
    [orderId, id]
  );
  invalidate('home:'); // чтобы объявление сразу попало в ленту на главной

  return { type: 'order', id: orderId };
}

// Сколько объявлений ушло в Threads за последние дни — для /threads: по нему
// считается, сколько в среднем просмотров набирает один пост.
async function countThreadsPosts(days = 7) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM imported_listings
      WHERE threads_post_id IS NOT NULL AND published_at > NOW() - ($1 || ' days')::interval`,
    [String(days)]
  );
  return rows[0].n;
}

// Опубликованное — для «📥 Из групп» (/last), постранично, сначала новое. Посты
// из групп бот выкладывает молча, без карточки на каждый, и снять лишнее можно
// только из этого списка; присланное вручную — во вкладке «Мои».
// Снятое кнопкой (status = 'rejected') сюда не попадает. А то, что сошло с
// сайта само — записка с доски через сутки, закрытая вакансия, — остаётся с
// live = false: пост в канале и в Threads по-прежнему висит.
const PUBLISHED_FROM = {
  groups: "i.source = 'channel'",
  mine: "i.source <> 'channel'",
  all: 'true',
};
const publishedWhere = (from) => `i.status = 'published' AND ${PUBLISHED_FROM[from] || PUBLISHED_FROM.groups}`;

async function listPublished({ from = 'groups', limit = 10, offset = 0 } = {}) {
  const { rows } = await db.query(
    `SELECT i.id, i.parsed, i.source, i.is_ad, i.published_at, i.vacancy_id, i.order_id, i.board_post_id, i.ad_id,
            CASE
              WHEN i.vacancy_id IS NOT NULL THEN v.status = 'open'
              WHEN i.order_id IS NOT NULL THEN o.status = 'open'
              WHEN i.ad_id IS NOT NULL THEN a.status = 'open'
              ELSE b.id IS NOT NULL AND NOT b.hidden AND b.expires_at > NOW()
            END AS live
       FROM imported_listings i
       LEFT JOIN vacancies v ON v.id = i.vacancy_id
       LEFT JOIN orders o ON o.id = i.order_id
       LEFT JOIN ads a ON a.id = i.ad_id
       LEFT JOIN board_posts b ON b.id = i.board_post_id
      WHERE ${publishedWhere(from)}
      ORDER BY i.published_at DESC NULLS LAST, i.id DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  return rows;
}

async function countPublished(from = 'groups') {
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM imported_listings i WHERE ${publishedWhere(from)}`);
  return rows[0].n;
}

// Платная реклама для меню бота: сначала новые. Только та, что дошла до сайта
// (published_at), — отказы разбора, за которыми реклама вышла «как есть»
// второй карточкой, список не засоряют. Снятая остаётся в списке: по ней
// всё ещё спрашивают, сколько она набрала. Кампания в Threads — последняя по
// карточке, вместе с суммой просмотров по всем её постам.
async function listAds({ limit = 6, offset = 0 } = {}) {
  const { rows } = await db.query(
    `SELECT i.id, i.parsed, i.status, i.created_at, i.published_at,
            c.id AS campaign_id, c.goal, c.reported_at,
            COALESCE(p.views, 0)::int AS views, COALESCE(p.posts, 0)::int AS posts,
            COALESCE(g.sent, 0)::int AS groups_sent, COALESCE(g.total, 0)::int AS groups_total
       FROM imported_listings i
       LEFT JOIN LATERAL (
         SELECT id, goal, reported_at FROM ad_campaigns WHERE import_id = i.id ORDER BY id DESC LIMIT 1
       ) c ON true
       LEFT JOIN LATERAL (
         SELECT SUM(views) AS views, COUNT(*) AS posts FROM ad_posts WHERE campaign_id = c.id
       ) p ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE status IN ('sent', 'deleted')) AS sent, COUNT(*) AS total
           FROM ad_group_posts WHERE import_id = i.id
       ) g ON true
      WHERE i.is_ad AND i.published_at IS NOT NULL
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  return rows;
}

async function countAds() {
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS n FROM imported_listings WHERE is_ad AND published_at IS NOT NULL'
  );
  return rows[0].n;
}

// Поднятие рекламы на сайте (см. adRaises.js): вакансия, заказ и объявление —
// наверх ленты, старая записка на доске — ещё на сутки. Доска живёт сутки, а поднятия идут
// три дня: без продления на второй день группы и Threads вели бы на пропавшую
// карточку. row — уже прочитанная строка опубликованной рекламы. Возвращает,
// получилось ли.
async function bump(row) {
  let result = null;
  if (row.vacancy_id) {
    result = await db.query('UPDATE vacancies SET bumped_at = NOW() WHERE id = $1', [row.vacancy_id]);
  } else if (row.order_id) {
    result = await db.query('UPDATE orders SET bumped_at = NOW() WHERE id = $1', [row.order_id]);
  } else if (row.ad_id) {
    result = await db.query('UPDATE ads SET bumped_at = NOW() WHERE id = $1', [row.ad_id]);
  } else if (row.board_post_id) {
    result = await db.query(
      "UPDATE board_posts SET expires_at = GREATEST(expires_at, NOW() + INTERVAL '24 hours') WHERE id = $1",
      [row.board_post_id]
    );
  }
  return Boolean(result && result.rowCount);
}

// Снять уже опубликованное объявление с сайта. Подтверждения перед публикацией
// больше нет, поэтому убрать лишнее нужно уметь после неё — иначе чужой телефон
// останется в ленте навсегда.
// Удаляем со снимком в журнал модерации: чаще всего кнопку жмут именно потому,
// что в разбор попало лишнее — чужая переписка, не тот телефон, мошенническое
// объявление, — и это как раз те случаи, по которым потом спрашивают, что было
// на сайте и как быстро это убрали.
async function remove(id) {
  const row = await get(id);
  if (!row) throw new Error('Объявление не найдено');

  const target = row.vacancy_id
    ? { listingType: 'vacancy', listingId: row.vacancy_id }
    : row.order_id
      ? { listingType: 'order', listingId: row.order_id }
      : row.ad_id
        ? { listingType: 'ad', listingId: row.ad_id }
        : row.board_post_id
          ? { listingType: 'board', listingId: row.board_post_id }
          : null;
  if (!target) throw new Error('Это объявление на сайт не уходило');

  // Записка на доске могла пропасть сама — тогда удалять уже нечего, но пометить
  // импорт отклонённым всё равно надо, иначе кнопка так и будет предлагать удаление.
  await moderation.removeWithLog({ ...target, actor: 'bot', reason: 'снято через бота' });

  await reject(id);
  invalidate('home:');
}

// Сколько ещё опубликованных объявлений в том же ролике Instagram: id ролика
// получают все объявления из пачки (см. onReel в bot.js). Удалить ролик —
// убрать из Instagram и их.
async function othersInReel(mediaId, exceptId) {
  if (!mediaId) return 0;
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM imported_listings
      WHERE instagram_media_id = $1 AND id <> $2 AND status = 'published'`,
    [String(mediaId), exceptId]
  );
  return rows[0].n;
}

// Посты в группе у закрытых карточек — чтобы поправить их на «⛔ Набор
// закрыт» (см. staleListings.setOnClosed). Только опубликованные и только с
// постом в канале.
async function channelPostsOf(type, ids) {
  const link = { vacancy: 'vacancy_id', order: 'order_id' }[type];
  if (!link || !ids || !ids.length) return [];
  const { rows } = await db.query(
    `SELECT id, channel_message_id, parsed FROM imported_listings
      WHERE ${link} = ANY($1::int[]) AND channel_message_id IS NOT NULL AND status = 'published'`,
    [ids]
  );
  return rows;
}

// Все посты одного объявления, сначала новое: повтор поднимает старую карточку, но в канал и
// соцсети уходит своим постом, — у вакансии их бывает несколько.
async function postsOf(type, listingId) {
  const link = { vacancy: 'vacancy_id', order: 'order_id', ad: 'ad_id' }[type];
  if (!link) return [];
  const { rows } = await db.query(
    `SELECT id, parsed, is_ad, channel_message_id, threads_post_id, instagram_media_id FROM imported_listings
      WHERE ${link} = $1 AND status = 'published'
        AND COALESCE(channel_message_id::text, threads_post_id, instagram_media_id) IS NOT NULL
      ORDER BY id DESC`,
    [listingId]
  );
  return rows;
}

module.exports = {
  channelPostsOf,
  postsOf,
  earlierParse,
  othersInReel,
  bump,
  create,
  get,
  setParsed,
  setCard,
  setPosts,
  reject,
  publish,
  validate,
  applyDefaults,
  countThreadsPosts,
  listPublished,
  countPublished,
  listAds,
  countAds,
  remove,
  titleKey,
};
