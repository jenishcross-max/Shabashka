-- Шабашка — схема базы данных (PostgreSQL: Neon / Supabase)

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  phone         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  city          TEXT,
  role          TEXT NOT NULL DEFAULT 'customer', -- customer | admin
  is_blocked    INTEGER NOT NULL DEFAULT 0,
  email_verified BOOLEAN NOT NULL DEFAULT true,
  verify_token  TEXT,
  verify_token_expires TIMESTAMPTZ,
  token_version INTEGER NOT NULL DEFAULT 0, -- сменился — прежние входы погашены
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL,
  category       TEXT NOT NULL,
  city           TEXT NOT NULL,
  address        TEXT, -- примерный адрес/район — без точного адреса и подъезда
  work_format    TEXT NOT NULL DEFAULT 'offline', -- online | offline
  budget         INTEGER,
  whatsapp_phone TEXT, -- необязателен: можно вести переписку только на сайте
  status         TEXT NOT NULL DEFAULT 'open', -- open | closed
  views          INTEGER NOT NULL DEFAULT 0,
  pinned         INTEGER NOT NULL DEFAULT 0,
  bumped_at      TIMESTAMPTZ, -- когда объявление последний раз подняли в списке (см. /bump)
  is_imported    BOOLEAN NOT NULL DEFAULT false, -- взято ботом из чужого чата, автор не проверен
  for_students   BOOLEAN NOT NULL DEFAULT false, -- работодатель сказал, что подходит студентам (см. students.js)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_category ON orders(category);
CREATE INDEX IF NOT EXISTS idx_orders_city ON orders(city);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

-- Жалобы на объявления. listing_type/listing_id — полиморфная ссылка (orders,
-- vacancies или board_posts), как в conversations. Внешнего ключа здесь нет
-- намеренно: жалоба должна пережить удаление объявления, иначе после «скрыть»
-- не остаётся ни следа разбора, ни доказательства, что нарушение убрали.
-- snapshot — копия объявления на момент жалобы: пока её разбирают, автор успевает
-- поправить текст, и без копии непонятно, на что жаловались.
CREATE TABLE IF NOT EXISTS reports (
  id           SERIAL PRIMARY KEY,
  listing_type TEXT NOT NULL DEFAULT 'order', -- order | vacancy | board
  listing_id   INTEGER NOT NULL,
  reason       TEXT NOT NULL,
  kind         TEXT,                          -- mine | filled | taken | wrong | scam | other (reportsRepo.js)
  visitor      TEXT,                          -- отпечаток адреса: второй человек или второе нажатие
  snapshot     JSONB,
  resolved     INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- idx_reports_listing создаётся в db/index.js после миграции — на уже
-- развёрнутых базах (там reports ещё с order_id, без listing_type) этот файл
-- выполняется целиком раньше миграции, и индекс здесь падал бы на колонке,
-- которой ещё нет (см. idx_conversations_listing по той же причине).

-- Журнал модерации: см. moderation.js. Здесь остаётся всё, что сняли с сайта,
-- вместе с полной копией объявления — это единственный источник ответа на вопрос
-- «а что там вообще было написано» после удаления.
CREATE TABLE IF NOT EXISTS moderation_log (
  id           SERIAL PRIMARY KEY,
  listing_type TEXT NOT NULL,        -- order | vacancy | board
  listing_id   INTEGER NOT NULL,
  action       TEXT NOT NULL,        -- removed | hidden | closed | dismissed
  actor        TEXT NOT NULL,        -- admin:<id> | bot
  reason       TEXT,
  snapshot     JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moderation_log_listing ON moderation_log(listing_type, listing_id);

CREATE TABLE IF NOT EXISTS categories (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  work_formats  TEXT NOT NULL DEFAULT 'both', -- online | offline | both
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vacancies (
  id              SERIAL PRIMARY KEY,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL,
  category        TEXT NOT NULL,
  employment_type TEXT NOT NULL, -- full_time | part_time | shift | gig | internship
  city            TEXT NOT NULL,
  address         TEXT,
  work_format     TEXT NOT NULL DEFAULT 'offline', -- online | offline
  experience      TEXT NOT NULL DEFAULT 'no_experience', -- no_experience | 1-3 | 3-6 | 6+
  requirements    TEXT, -- требования к кандидату
  conditions      TEXT, -- условия работы
  salary_min      INTEGER,
  salary_max      INTEGER,
  schedule        TEXT, -- например «Пн–Пт, 9:00–18:00»
  whatsapp_phone  TEXT, -- необязателен: можно вести переписку только на сайте
  status          TEXT NOT NULL DEFAULT 'open', -- open | closed
  views           INTEGER NOT NULL DEFAULT 0,
  pinned          INTEGER NOT NULL DEFAULT 0,
  bumped_at       TIMESTAMPTZ, -- когда вакансию последний раз подняли в списке (см. /bump)
  is_imported     BOOLEAN NOT NULL DEFAULT false, -- взято ботом из чужого чата, автор не проверен
  for_students    BOOLEAN NOT NULL DEFAULT false, -- работодатель сказал, что подходит студентам (см. students.js)
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Переписка по объявлению (заказу или вакансии) между тем, кто его разместил,
-- и тем, кто откликается. listing_type/listing_id — полиморфная ссылка (на
-- orders или vacancies), поэтому здесь нет FK на конкретную таблицу — целостность
-- проверяется в коде роута. Одна ветка на пару (объявление, автор отклика).
CREATE TABLE IF NOT EXISTS conversations (
  id              SERIAL PRIMARY KEY,
  listing_type    TEXT NOT NULL, -- order | vacancy
  listing_id      INTEGER NOT NULL,
  seeker_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- автор отклика
  employer_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- автор объявления
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (listing_type, listing_id, seeker_id)
);

CREATE INDEX IF NOT EXISTS idx_conversations_seeker ON conversations(seeker_id);
CREATE INDEX IF NOT EXISTS idx_conversations_employer ON conversations(employer_id);
-- idx_conversations_listing создаётся в db/index.js после миграции — на уже
-- развёрнутых базах колонки listing_type/listing_id появляются только там,
-- а этот файл выполняется целиком до миграции.

CREATE TABLE IF NOT EXISTS messages (
  id              SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body            TEXT NOT NULL,
  read_at         TIMESTAMPTZ, -- NULL = получатель ещё не открывал ветку
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);

CREATE INDEX IF NOT EXISTS idx_vacancies_category ON vacancies(category);
CREATE INDEX IF NOT EXISTS idx_vacancies_city ON vacancies(city);
CREATE INDEX IF NOT EXISTS idx_vacancies_user ON vacancies(user_id);

-- Объявления, вытащенные ботом из скриншотов и пересланных сообщений (WhatsApp,
-- Telegram). Сюда они попадают в статусе pending и ждут, пока администратор
-- нажмёт «Опубликовать» — автопубликация чужого текста слишком дорого обходится
-- по качеству и по чужим персональным данным. parsed — разбор Claude в JSON.
CREATE TABLE IF NOT EXISTS imported_listings (
  id            SERIAL PRIMARY KEY,
  source        TEXT NOT NULL DEFAULT 'telegram', -- откуда пришло: whatsapp | telegram
  raw_text      TEXT,        -- исходный текст, если пересылали сообщение
  parsed        JSONB,       -- разбор в поля заказа (см. telegram/extract.js)
  dedup_hash    TEXT,        -- одно объявление постят в несколько чатов — режем повторы
  status        TEXT NOT NULL DEFAULT 'pending', -- pending | published | rejected
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  vacancy_id    INTEGER REFERENCES vacancies(id) ON DELETE SET NULL,
  board_post_id INTEGER, -- записка на доске; без REFERENCES, потому что она пропадает сама
  tg_chat_id    BIGINT,      -- чат и сообщение с карточкой — чтобы обновить её после решения
  tg_message_id BIGINT,
  -- Куда объявление ушло, кроме сайта: автор находит работника и просит снять
  -- объявление, а висит оно в четырёх местах сразу. Пост в канале и в Threads
  -- бот удаляет сам по этим id; инстаграмный нужен, чтобы дать на него ссылку —
  -- удаление медиа Meta даёт только через Facebook Login (см. README).
  channel_message_id BIGINT,
  threads_post_id    TEXT,
  instagram_media_id TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at  TIMESTAMPTZ, -- когда ушло на сайт; по нему считается счётчик за день
  is_ad         BOOLEAN NOT NULL DEFAULT false, -- платная реклама: по ней список «📣 Реклама» в меню бота
  -- Кто написал пост в группе и где он лежит (см. sourceWatcher.js): «Кому
  -- написать» даёт админу написать автору в Telegram, а не засорять WhatsApp.
  author_username TEXT,
  source_link   TEXT
);

-- «Доска» — быстрые объявления, которые живут сутки и пропадают сами. Шесть
-- часов не пережидали даже одну смену: повесил утром — к вечеру уже нет, а
-- ролик и пост в канале ещё висят и ведут в пустоту. Сутки — это ровно тот
-- срок, за который объявление увидят и те, кто заходит на сайт вечером.
-- Отдельная таблица, а не флаг в orders: у заказа есть категория, бюджет,
-- переписка, статус и жизнь в поиске, а здесь всё это лишнее — записка на
-- доске нужна ровно на день. Срок хранится в expires_at, а не считается
-- от created_at в запросах: так его видно в самой строке и его можно продлить,
-- не трогая время публикации.
-- Писать на доску можно и без аккаунта: регистрация ради записки, которая живёт
-- сутки, отпугивает больше, чем спасает. У гостя вместо user_id — guest_id,
-- случайная строка из его браузера: по ней считается лимит и по ней же он снимает
-- своё объявление. Это не защита от подмены, а удобство — цена вопроса тут
-- объявление на день, а не доступ к аккаунту.
CREATE TABLE IF NOT EXISTS board_posts (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER REFERENCES users(id) ON DELETE CASCADE, -- NULL у гостей
  guest_id       TEXT,   -- заполнен, только если объявление повесил гость
  author_name    TEXT,   -- имя гостя; у зарегистрированных берём из users
  text           TEXT NOT NULL,
  city           TEXT NOT NULL,
  whatsapp_phone TEXT, -- у гостя обязателен: связаться с ним больше нечем
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at     TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '24 hours',
  pinned         BOOLEAN NOT NULL DEFAULT FALSE, -- поднимает объявление в общей ленте, ставит только админ
  hidden         BOOLEAN NOT NULL DEFAULT FALSE, -- скрыто модератором, но не удалено — видно только в админке
  is_imported    BOOLEAN NOT NULL DEFAULT FALSE  -- взято ботом из чужого чата, автор не проверен
);

CREATE INDEX IF NOT EXISTS idx_board_posts_guest ON board_posts(guest_id);

CREATE INDEX IF NOT EXISTS idx_board_posts_expires ON board_posts(expires_at);
CREATE INDEX IF NOT EXISTS idx_board_posts_user ON board_posts(user_id);

-- Не уникальный: повтор режется по времени в коде (см. telegram/imports.js),
-- а не в базе — тот же дубль можно опубликовать заново спустя час.
CREATE INDEX IF NOT EXISTS idx_imported_dedup
  ON imported_listings(dedup_hash) WHERE dedup_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_imported_status ON imported_listings(status);

-- Отложенный разбор: объявление пришло, а суточная или минутная норма модели
-- была выбрана — бот обещал вернуться к нему сам и должен сдержать обещание
-- даже после перезапуска. Раньше это жило только в памяти процесса, и на
-- бесплатном Render платная реклама исчезала молча (см. telegram/deferred.js).
-- Здесь только исходный текст: разбора ещё нет, до модели дело не дошло.
CREATE TABLE IF NOT EXISTS deferred_parses (
  id         SERIAL PRIMARY KEY,
  chat_id    BIGINT NOT NULL,   -- куда отчитываться, когда дойдут руки
  message_id BIGINT,            -- само сообщение: рекламу «как есть» копируем в канал по нему
  text       TEXT NOT NULL,
  is_ad      BOOLEAN NOT NULL DEFAULT FALSE, -- платная реклама ждёт дольше и выходит даже без разбора
  attempt    INTEGER NOT NULL DEFAULT 0,     -- сколько заходов уже было (см. PENDING_MAX_ATTEMPTS)
  retry_at   TIMESTAMPTZ NOT NULL,           -- когда модель обещала отпустить
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deferred_retry ON deferred_parses(retry_at);

-- Посты из групп, которые ждут разбора (см. telegram/groupInbox.js): строка живёт,
-- пока пост не разобрали, и переживает перезапуск Render.
CREATE TABLE IF NOT EXISTS group_inbox (
  id         SERIAL PRIMARY KEY,
  text       TEXT NOT NULL,
  posted_at  TIMESTAMPTZ NOT NULL -- когда написали в группе: старое не дочитываем
);

-- Настройки, которые приложение меняет само. Сейчас это продлённые токены Meta:
-- переменную окружения на Render изнутри не поменять, а токен живёт шестьдесят
-- дней и продлевается раз в неделю (см. social/tokens.js).
CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Платная реклама в Threads и её просмотры. Рекламу у Шабашки покупают с
-- обещанием «1000+ просмотров за сутки», и проверить обещание можно только
-- статистикой самого поста. Кампания — одна реклама; постов у неё может быть
-- несколько: если она недобирает, её поднимают повтором, и просмотры
-- складываются (см. social/adTracker.js).
CREATE TABLE IF NOT EXISTS ad_campaigns (
  id            SERIAL PRIMARY KEY,
  chat_id       BIGINT NOT NULL,     -- куда слать отчёт
  import_id     INTEGER,             -- карточка на сайте, если реклама стала объявлением
  title         TEXT NOT NULL,
  threads_text  TEXT NOT NULL,       -- что ушло в Threads: по нему делается повтор
  media_kind    TEXT,                -- image | video | card | NULL (просто текст)
  media_file_id TEXT,                -- файл рекламодателя в Telegram: скачать заново для повтора
  card          JSONB,               -- { parsed, listingType } — нарисовать карточку заново
  goal          INTEGER NOT NULL DEFAULT 1000,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  warned_at     TIMESTAMPTZ,         -- предупреждение о недоборе уже было
  reported_at   TIMESTAMPTZ          -- итоговый отчёт за сутки уже отправлен
);

CREATE TABLE IF NOT EXISTS ad_posts (
  id              SERIAL PRIMARY KEY,
  campaign_id     INTEGER NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  threads_post_id TEXT NOT NULL,
  permalink       TEXT,
  posted_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  views           INTEGER NOT NULL DEFAULT 0,
  likes           INTEGER NOT NULL DEFAULT 0,
  replies         INTEGER NOT NULL DEFAULT 0,
  reposts         INTEGER NOT NULL DEFAULT 0,
  quotes          INTEGER NOT NULL DEFAULT 0,
  shares          INTEGER NOT NULL DEFAULT 0,
  checked_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ad_posts_campaign ON ad_posts(campaign_id);

-- ИИ-продавец рекламы в директе Threads (см. src/dm). Разговор живёт в базе:
-- человек, которому бот отправил номер МБанка, пришлёт чек и через час, а
-- Render к тому времени может перезапуститься. history — последние реплики
-- (кто, текст, была ли картинка), seen — ключи уже разобранных сообщений,
-- payment — что модель прочитала на чеке и что проверить не удалось.
CREATE TABLE IF NOT EXISTS dm_chats (
  id            SERIAL PRIMARY KEY,
  channel       TEXT NOT NULL DEFAULT 'threads',
  peer          TEXT NOT NULL,              -- имя пользователя собеседника
  peer_name     TEXT,
  stage         TEXT NOT NULL DEFAULT 'new', -- см. src/dm/agent.js
  lang          TEXT NOT NULL DEFAULT 'ru',  -- ru | ky
  ad_text       TEXT,                        -- текст рекламы, который выложим
  ad_image      BYTEA,                       -- фото к рекламе, если прислали
  history       JSONB NOT NULL DEFAULT '[]',
  seen          JSONB NOT NULL DEFAULT '[]',
  payment       JSONB,
  receipt_fails INTEGER NOT NULL DEFAULT 0,
  paused_until  TIMESTAMPTZ,                 -- владелец или админ ведёт разговор сам
  campaign_id   INTEGER,                     -- реклама, которую он оплатил (ad_campaigns)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (channel, peer)
);

CREATE INDEX IF NOT EXISTS idx_dm_chats_campaign ON dm_chats(campaign_id) WHERE campaign_id IS NOT NULL;

-- Что бот пишет сам, не в ответ: ссылку на вышедший пост, отчёт за сутки.
-- Расширение забирает это при каждом обходе директа и отмечает отправленным.
CREATE TABLE IF NOT EXISTS dm_outbox (
  id         SERIAL PRIMARY KEY,
  chat_id    INTEGER NOT NULL REFERENCES dm_chats(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dm_outbox_pending ON dm_outbox(id) WHERE sent_at IS NULL;

-- Принятые чеки: хеш картинки и номер операции. Один чек — одна реклама.
CREATE TABLE IF NOT EXISTS dm_receipts (
  key        TEXT PRIMARY KEY,
  chat_id    INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_open ON ad_campaigns(created_at) WHERE reported_at IS NULL;

-- Счётчики событий за день (по Бишкеку) для сводки в Telegram: сколько вышло
-- из групп, сколько отсеяно и почему, сколько ушло в Threads и Instagram
-- (см. telegram/feedStats.js). Посты из групп бот больше не расписывает по
-- одному — вместо пяти сообщений на пост раз в несколько часов приходит сводка.
CREATE TABLE IF NOT EXISTS bot_counters (
  day DATE NOT NULL,
  key TEXT NOT NULL,
  n   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);

-- Номера, с которых в группы шлют сетевой найм и прочий мусор (см.
-- telegram/blocklist.js). Посты с ними из групп не разбираются вовсе. Срок —
-- потому что номер может смениться хозяином, а фильтр — ошибиться.
-- Аренда «главного» процесса для фоновых задач (см. src/leader.js): при
-- деплое два процесса не должны вместе слать сводку и читать группы.
CREATE TABLE IF NOT EXISTS leases (
  name       TEXT PRIMARY KEY,
  holder     TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS blocked_phones (
  phone      TEXT PRIMARY KEY,   -- +996XXXXXXXXX
  reason     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- Реклама в группах Telegram — тех же, из которых бот берёт вакансии (см.
-- telegram/adGroups.js). Строка — один пост одной рекламы в одной группе: и
-- очередь (pending), и итог (sent / failed / skipped / deleted). В базе, а не
-- в памяти: по группам реклама расходится по одной, с паузами, и перезапуск
-- Render посреди рассылки не должен её обрывать.
CREATE TABLE IF NOT EXISTS ad_group_posts (
  id            SERIAL PRIMARY KEY,
  import_id     INTEGER NOT NULL,     -- реклама (imported_listings)
  chat_id       BIGINT NOT NULL,      -- куда говорить о сбоях
  target        TEXT NOT NULL,        -- группа, как она записана в AD_GROUPS / SOURCE_CHANNEL
  title         TEXT,                 -- название группы на момент отправки
  text          TEXT NOT NULL,
  media_kind    TEXT,                 -- image | video | NULL
  media_file_id TEXT,                 -- файл рекламодателя в Telegram (Bot API)
  media_meta    JSONB,                -- размеры и длительность ролика
  status        TEXT NOT NULL DEFAULT 'pending',
  not_before    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts      INTEGER NOT NULL DEFAULT 0,
  message_id    BIGINT,
  link          TEXT,
  views         INTEGER,              -- только у каналов: в группах Telegram просмотры не считает
  note          TEXT,                 -- почему не ушло или ушло не так (без картинки)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at       TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ad_group_posts_due ON ad_group_posts(not_before) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_ad_group_posts_import ON ad_group_posts(import_id);

-- Свои продукты админа (см. telegram/products.js): пригласительные,
-- приложение и всё, что он продаёт сам, а не размещает за других. Бот
-- выкладывает их в Threads и Instagram по кнопке и по расписанию, каждый раз со
-- следующим текстом из списка, чтобы посты не повторялись слово в слово.
CREATE TABLE IF NOT EXISTS products (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,                -- для меню, в посты не идёт
  texts       JSONB NOT NULL DEFAULT '[]',  -- варианты текста поста, по очереди
  photos      JSONB NOT NULL DEFAULT '[]',  -- фото в Telegram: { file_id, kind }, по порядку
  every_days  INTEGER,                      -- раз в сколько дней выходить; NULL — только по кнопке
  per_day     INTEGER,                      -- при every_days = 1: сколько раз в день; NULL — один
  to_groups   BOOLEAN NOT NULL DEFAULT false, -- ещё и в нашу Telegram- и WhatsApp-группу
  paused      BOOLEAN NOT NULL DEFAULT false,
  turn        INTEGER NOT NULL DEFAULT 0,   -- сколько раз выходил: по нему следующий текст
  posted_at   TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Каждый выход продукта на каждой площадке — и удачный, и нет.
CREATE TABLE IF NOT EXISTS product_posts (
  id          SERIAL PRIMARY KEY,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  platform    TEXT NOT NULL,     -- threads | instagram | telegram | whatsapp (группы)
  post_id     TEXT,              -- id поста на площадке; NULL — не вышло
  link        TEXT,
  text_no     INTEGER NOT NULL,  -- какой по счёту текст ушёл, с нуля
  note        TEXT,              -- почему не вышло
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_posts_product ON product_posts(product_id, created_at);

-- Поднятия платной рекламы по расписанию (см. telegram/adRaises.js): строка —
-- одно поднятие одной рекламы. План строится при публикации по настройкам
-- («☰ Меню → 🔁 Поднятия рекламы») и дальше живёт сам: перезапуск Render его
-- не теряет.
CREATE TABLE IF NOT EXISTS ad_raises (
  id          SERIAL PRIMARY KEY,
  import_id   INTEGER NOT NULL,      -- реклама (imported_listings)
  chat_id     BIGINT NOT NULL,       -- куда писать о сбоях и об итоге
  due_at      TIMESTAMPTZ NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending | running | done | failed | skipped | cancelled
  result      JSONB,                 -- что вышло где: { site, threads, instagram, groups, note }
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  done_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ad_raises_due ON ad_raises(due_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_ad_raises_import ON ad_raises(import_id);

-- Биржа услуг: заказчик описывает задачу, исполнители предлагают цену и срок,
-- заказчик выбирает одного (правила — в exchange.js, запросы — в tasksRepo.js).
-- Отдельно от orders намеренно: заказы читают бот, автопостинг в Threads и
-- Instagram, рубрики и sitemap, и задача биржи, попавшая туда по забытому
-- фильтру, ушла бы в соцсети. Статусы: open → assigned → done; assigned → open
-- (заказчик отменил выбор); open/assigned → cancelled. Исполнитель — это отклик
-- со статусом accepted, отдельной колонки нет: выбор и задача не разойдутся.
CREATE TABLE IF NOT EXISTS tasks (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- заказчик
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  category    TEXT NOT NULL,
  city        TEXT NOT NULL,
  address     TEXT,     -- район или ориентир, без точного адреса
  work_format TEXT NOT NULL DEFAULT 'offline', -- online | offline
  budget      INTEGER,  -- ориентир заказчика; NULL — «цену предложат исполнители»
  when_text   TEXT,     -- когда нужно, своими словами: «в субботу утром»
  status      TEXT NOT NULL DEFAULT 'open', -- open | assigned | done | cancelled
  views       INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);

-- Отклик исполнителя: цена за всю работу, срок и что именно сделает. Один на пару
-- (задача, исполнитель) — правка обновляет его, а не плодит новые. Целиком отклики
-- видит только заказчик: открытые цены превращают биржу в торги на понижение.
-- seen_at — когда заказчик открыл список; по NULL считается значок «новые».
-- Статусы: active | accepted (выбран) | withdrawn (отозвал сам) | dropped
-- (заказчик отменил выбор) | removed (снят модератором).
CREATE TABLE IF NOT EXISTS task_offers (
  id         SERIAL PRIMARY KEY,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- исполнитель
  price      INTEGER NOT NULL,
  term       TEXT NOT NULL,
  comment    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active',
  seen_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_task_offers_user ON task_offers(user_id);
-- Второго выбранного исполнителя не будет даже при двух одновременных «Выбрать».
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_offers_accepted
  ON task_offers(task_id) WHERE status = 'accepted';

-- Объявления: сдам, сниму, продам, куплю, отдам даром. Отдельная таблица, а не
-- orders и не board_posts: те читают бот, автопостинг и рубрики, а объявления
-- пока живут только на сайте. photos — пути в хранилище Supabase, первый — обложка.
CREATE TABLE IF NOT EXISTS ads (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,              -- rent_out | rent | sell | buy | free
  category       TEXT NOT NULL,              -- housing | rest | transport | tech | home | things | animals | other
  title          TEXT NOT NULL,
  description    TEXT NOT NULL,
  price          INTEGER,                    -- сомы; NULL — «договорная» или «даром»
  price_unit     TEXT,                       -- total | day | month | hour; NULL, если цены нет
  city           TEXT NOT NULL,
  address        TEXT,
  whatsapp_phone TEXT,
  photos         JSONB NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL DEFAULT 'open', -- open | closed (автор) | removed (модератор)
  views          INTEGER NOT NULL DEFAULT 0,
  bumped_at      TIMESTAMPTZ,                -- «поднять» раз в сутки (см. bump.js)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ads_feed ON ads(status, (COALESCE(bumped_at, created_at)) DESC);
CREATE INDEX IF NOT EXISTS idx_ads_user ON ads(user_id);

-- Объявления из открытых групп (бот, см. telegram/imports.js) — бывшие записки
-- «Доски». Автор не проверен, на сайте у них плашка «из открытых чатов».
-- Колонки добавляются здесь, а не в CREATE TABLE: на проде таблицы уже есть.
ALTER TABLE ads ADD COLUMN IF NOT EXISTS is_imported BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE imported_listings ADD COLUMN IF NOT EXISTS ad_id INTEGER;

-- Реклама, которую после перезапуска выложили в Threads заново: очередь Threads
-- живёт в памяти и перезапуск её теряет (см. telegram/adRaises.js). Метка —
-- чтобы повторить один раз, а не на каждом перезапуске.
ALTER TABLE imported_listings ADD COLUMN IF NOT EXISTS resent_at TIMESTAMPTZ;

-- Видео у своих продуктов (см. telegram/products.js): { file_id, kind } из
-- Telegram. Ролик выходит Reels в Instagram и видео в Threads; видео и фото
-- чередуются по выходам. Колонкой отдельно: на проде таблица уже есть.
ALTER TABLE products ADD COLUMN IF NOT EXISTS videos JSONB NOT NULL DEFAULT '[]';

-- Подписка на новые вакансии по профессии в Telegram-боте (см.
-- telegram/subscriptions.js). chat_id — личка подписчика, category — категория
-- вакансий. Докуда уже разослали — в app_settings (subs:last_vacancy_id).
CREATE TABLE IF NOT EXISTS subscriptions (
  chat_id    BIGINT NOT NULL,
  category   TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (chat_id, category)
);

-- Задачу биржи раздают в Threads, Telegram-канал и подписчикам бота после
-- одобрения админом (см. telegram/taskShare.js). shared_at — когда раздали:
-- второе нажатие (другой админ, двойной тап) ничего не повторит.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ;

-- «Кому написать» (см. telegram/outreach.js): авторы объявлений из групп, которым
-- админ предложил написать в WhatsApp. Номер — ключ: одному человеку второй раз
-- не предлагаем, сколько бы объявлений он ни разместил.
CREATE TABLE IF NOT EXISTS outreach_contacts (
  phone        TEXT PRIMARY KEY,
  listing_type TEXT NOT NULL, -- order | vacancy
  listing_id   INTEGER NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Вход WhatsApp-канала (см. whatsapp/auth.js): ключи шифрования второго номера,
-- которым бот выкладывает подборки в канал. В базе, а не в папке, как в
-- примерах Baileys: у бесплатного Render нет диска, и после каждого деплоя номер
-- пришлось бы привязывать заново. key — 'creds' (сам вход) или '<тип>-<id>'
-- (ключи переписки), value — JSON, где Buffer записан через BufferJSON.
CREATE TABLE IF NOT EXISTS wa_auth (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Отклик на бирже без аккаунта (см. guestOffer в routes/tasks.js): вместо
-- user_id — имя и WhatsApp, заказчик пишет гостю сам. С одного номера такой
-- отклик один: второй уже из аккаунта.
ALTER TABLE task_offers ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE task_offers ADD COLUMN IF NOT EXISTS guest_name TEXT;
ALTER TABLE task_offers ADD COLUMN IF NOT EXISTS guest_phone TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_offers_guest_phone
  ON task_offers(guest_phone) WHERE user_id IS NULL;

-- Услуги с прайсом (см. serviceRules.js). prices — строки { name, price, unit }, первая из них же в
-- price и price_unit: по ним сортировка и карточки. Услугу с сайта сначала смотрит владелец в боте:
-- status — ещё и pending | rejected, approved_at — когда подтвердил, review_note — причина отказа для
-- автора. review_round растёт с каждой отправкой: кнопка под старой карточкой решает только про то,
-- что в ней показано.
ALTER TABLE ads ADD COLUMN IF NOT EXISTS prices JSONB NOT NULL DEFAULT '[]';
ALTER TABLE ads ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS review_note TEXT;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS review_round INTEGER NOT NULL DEFAULT 0;

-- Новая услуга сама выходит в соцсетях (см. telegram/serviceShare.js). share_ok — мастер видел в форме, что
-- так будет, и не отказался: у поданных раньше — false. announced_at — решено при первом «Подтвердить»:
-- второй раз услугу новой не назовём.
ALTER TABLE ads ADD COLUMN IF NOT EXISTS share_ok BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS announced_at TIMESTAMPTZ;

-- Мастера (см. mastersRepo.js). Строка появляется, когда владелец подтвердил первую услугу человека.
-- phones — номера, под которыми он выходил: второй аккаунт с таким номером услугу не подаст, и плохие
-- отзывы новой регистрацией не сбросить. photo — своё фото, по желанию. ads.owner_photo — фото, которое
-- прислали вместе с услугой и которого владелец ещё не видел: после «Подтвердить» оно переезжает сюда.
CREATE TABLE IF NOT EXISTS masters (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  photo      TEXT,
  phones     TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE ads ADD COLUMN IF NOT EXISTS owner_photo TEXT;

-- Отзывы: от человека мастеру — один, поправить можно. removed — убрал владелец в боте.
CREATE TABLE IF NOT EXISTS master_reviews (
  id         SERIAL PRIMARY KEY,
  master_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text       TEXT NOT NULL,
  reply      TEXT,
  status     TEXT NOT NULL DEFAULT 'open', -- open | removed
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (master_id, author_id)
);

-- Услуга через бота, без регистрации (см. telegram/serviceForm.js). telegram_id — чей это аккаунт,
-- telegram_phone — номер, который прислал сам Telegram: такой номер не выдуман. service_drafts —
-- недописанная анкета: чат, на каком вопросе остановились и что уже ответили.
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_id BIGINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_phone TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram ON users(telegram_id);
CREATE TABLE IF NOT EXISTS service_drafts (
  chat_id    BIGINT PRIMARY KEY,
  step       TEXT NOT NULL,
  data       JSONB NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- «Нужен мастер» в WhatsApp (см. findMaster.js). Заявка: что нужно и на каком шаге разговор —
-- category | work | place | search | chosen | closed. service_asks — кого из мастеров спросили «свободны?» и
-- что ответил: asked | free | busy | chosen | lost; n — номер, под которым его видит заказчик.
CREATE TABLE IF NOT EXISTS service_requests (
  id         SERIAL PRIMARY KEY,
  chat       TEXT NOT NULL,
  phone      TEXT NOT NULL,
  name       TEXT NOT NULL,
  category   TEXT,
  work       TEXT NOT NULL DEFAULT '',
  place      TEXT NOT NULL DEFAULT '',
  step       TEXT NOT NULL,
  last_n     INTEGER NOT NULL DEFAULT 0,
  asked_at   TIMESTAMPTZ,
  told_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_requests_chat ON service_requests(chat, id DESC);
CREATE TABLE IF NOT EXISTS service_asks (
  request_id INTEGER NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ad_id      INTEGER NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  chat_id    BIGINT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'asked',
  n          INTEGER,
  PRIMARY KEY (request_id, user_id)
);
