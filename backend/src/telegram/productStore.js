// Свои продукты админа в базе (см. telegram/products.js и таблицы products,
// product_posts в schema.sql).
const db = require('../db');

// Telegram присылает альбом пачкой сообщений почти одновременно, и
// «прочитать — дописать — записать» теряло бы фото. Поэтому дописываем одним
// UPDATE, и предел проверяет сама база.
const MAX_TEXTS = 20;
// Больше десяти фото Instagram в карусель не берёт.
const MAX_PHOTOS = 10;
// Каждое видео — отдельный выход, а не часть карусели: пяти роликов на
// чередование хватает, а больше — это уже склад, а не реклама.
const MAX_VIDEOS = 5;

const one = ({ rows }) => rows[0] || null;

const list = () => db.query('SELECT * FROM products ORDER BY created_at').then(({ rows }) => rows);

const get = (id) => db.query('SELECT * FROM products WHERE id = $1', [id]).then(one);

const create = (name) => db.query('INSERT INTO products (name) VALUES ($1) RETURNING *', [name]).then(one);

// null — предел уже выбран.
const addText = (id, text) =>
  db
    .query(
      `UPDATE products SET texts = texts || jsonb_build_array($2::text)
       WHERE id = $1 AND jsonb_array_length(texts) < $3 RETURNING *`,
      [id, text, MAX_TEXTS]
    )
    .then(one);

// photo — { file_id, kind }: kind «photo» — сжатое фото, «document» — фото,
// присланное файлом. Скачиваются они одинаково, а показать их альбомом в чате
// можно только порознь: Telegram не мешает в одном альбоме фото и файлы.
const addPhoto = (id, photo) =>
  db
    .query(
      `UPDATE products SET photos = photos || jsonb_build_array(jsonb_build_object('file_id', $2::text, 'kind', $3::text))
       WHERE id = $1 AND jsonb_array_length(photos) < $4 RETURNING *`,
      [id, photo.file_id, photo.kind, MAX_PHOTOS]
    )
    .then(one);

// video — { file_id, kind }: kind «video» — присланное роликом, «document» —
// файлом. Как и с фото, показать их обратно в чате можно только порознь.
const addVideo = (id, video) =>
  db
    .query(
      `UPDATE products SET videos = videos || jsonb_build_array(jsonb_build_object('file_id', $2::text, 'kind', $3::text))
       WHERE id = $1 AND jsonb_array_length(videos) < $4 RETURNING *`,
      [id, video.file_id, video.kind, MAX_VIDEOS]
    )
    .then(one);

// jsonb - число убирает элемент массива по номеру.
const removeText = (id, index) =>
  db.query('UPDATE products SET texts = texts - $2::int WHERE id = $1 RETURNING *', [id, index]).then(one);

const removePhoto = (id, index) =>
  db.query('UPDATE products SET photos = photos - $2::int WHERE id = $1 RETURNING *', [id, index]).then(one);

const removeVideo = (id, index) =>
  db.query('UPDATE products SET videos = videos - $2::int WHERE id = $1 RETURNING *', [id, index]).then(one);

// perDay — сколько раз в день, только при days = 1; иначе расписание в днях.
const setEvery = (id, days, perDay = null) =>
  db
    .query('UPDATE products SET every_days = $2, per_day = $3 WHERE id = $1 RETURNING *', [
      id,
      days || null,
      days === 1 && perDay > 1 ? perDay : null,
    ])
    .then(one);

const setPaused = (id, paused) =>
  db.query('UPDATE products SET paused = $2 WHERE id = $1 RETURNING *', [id, paused]).then(one);

// Выходить ли ещё и в нашу Telegram- и WhatsApp-группу.
const setGroups = (id, on) =>
  db.query('UPDATE products SET to_groups = $2 WHERE id = $1 RETURNING *', [id, on]).then(one);

const remove = (id) => db.query('DELETE FROM products WHERE id = $1', [id]);

// Чей черёд выйти по расписанию: дольше всех ждущий — первым.
//
// «N раз в день» делят дневное окно (windowMin минут, см. productViews.js)
// поровну: три выхода на 10:00–21:00 — раз в 3 ч 40 мин. Последний выход дня
// отодвигает следующий за 21:00, и он ждёт утра: так выходов в день ровно N, а
// утро каждый день начинается заново с 10:00.
//
// Выход занимают до очереди (см. claim), а пишут в product_posts, когда
// площадки ответили. Если между этим Render перезапустился — деплой, нехватка
// памяти, — очередь стёрта вместе с постом, а продукт числится вышедшим и ждал
// бы следующего срока через несколько дней. Поэтому выход без единой записи
// через час после захвата считаем потерянным: продукт выходит снова. Час —
// с запасом: впереди продукта в очереди только срочные, это минуты.
const due = (windowMin) =>
  db
    .query(
      `SELECT * FROM products p
       WHERE NOT paused AND every_days IS NOT NULL AND jsonb_array_length(texts) > 0
         AND (posted_at IS NULL
           OR posted_at <= NOW() - CASE WHEN per_day > 1 THEN make_interval(mins => $1::int / per_day)
                                       ELSE make_interval(days => every_days) END
           OR (posted_at <= NOW() - INTERVAL '1 hour' AND NOT EXISTS (
             SELECT 1 FROM product_posts pp WHERE pp.product_id = p.id AND pp.created_at >= p.posted_at)))
       ORDER BY posted_at NULLS FIRST LIMIT 1`,
      [windowMin]
    )
    .then(one);

// Занять выход: кнопка и расписание могли сработать одновременно, и продукт
// вышел бы дважды подряд. Проходит только тот, кто застал turn прежним.
const claim = (id, turn) =>
  db
    .query('UPDATE products SET turn = turn + 1, posted_at = NOW() WHERE id = $1 AND turn = $2 RETURNING *', [id, turn])
    .then(one);

// Не вышло нигде — тот же текст пойдёт и в следующий раз. Время выхода не
// возвращаем: иначе расписание пробовало бы снова каждые десять минут.
const unclaim = (id) => db.query('UPDATE products SET turn = GREATEST(turn - 1, 0) WHERE id = $1', [id]);

const logPost = ({ productId, platform, postId = null, link = null, textNo, note = null }) =>
  db.query(
    `INSERT INTO product_posts (product_id, platform, post_id, link, text_no, note)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [productId, platform, postId, link, textNo, note]
  );

const posts = (productId, limit = 8) =>
  db
    .query('SELECT * FROM product_posts WHERE product_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2', [
      productId,
      limit,
    ])
    .then(({ rows }) => rows);

// Выходы всех продуктов с момента since — для сводки: что вышло сегодня.
const postsSince = (since) =>
  db
    .query('SELECT * FROM product_posts WHERE created_at >= $1 ORDER BY created_at, id', [since])
    .then(({ rows }) => rows);

module.exports = {
  list,
  get,
  create,
  addText,
  addPhoto,
  addVideo,
  removeText,
  removePhoto,
  removeVideo,
  setEvery,
  setPaused,
  setGroups,
  remove,
  due,
  claim,
  unclaim,
  logPost,
  posts,
  postsSince,
  MAX_PHOTOS,
  MAX_VIDEOS,
};
