const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { messageLimiter } = require('../rateLimit');
const asyncHandler = require('../asyncHandler');
const tasksRepo = require('../tasksRepo');
const ads = require('../adsRepo');

const router = express.Router();
router.use(requireAuth);

const MAX_BODY = 2000;

// С чего можно начать переписку: поле запроса, таблица и что ответить, если
// объявления нет или оно закрыто. Задачи биржи сюда не входят — там переписку
// открывает выбор исполнителя (см. tasksRepo.accept).
const STARTERS = {
  order: { field: 'orderId', table: 'orders', notFound: 'Заказ не найден', closed: 'Заказ закрыт, написать уже нельзя' },
  vacancy: {
    field: 'vacancyId',
    table: 'vacancies',
    notFound: 'Вакансия не найдена',
    closed: 'Вакансия закрыта, откликнуться уже нельзя',
  },
  ad: { field: 'adId', table: 'ads', notFound: 'Объявление не найдено', closed: 'Объявление закрыто, написать уже нельзя' },
};

function toId(raw) {
  const n = parseInt(raw, 10);
  return Number.isInteger(n) ? n : null;
}

function validateBody(raw) {
  const body = String(raw || '').trim();
  if (!body) return { error: 'Введите текст сообщения' };
  if (body.length > MAX_BODY) return { error: `Сообщение слишком длинное (макс. ${MAX_BODY} символов)` };
  return { body };
}

// Ветка вместе с данными объявления и именем собеседника — с проверкой,
// что текущий пользователь действительно её участник. listing_type определяет,
// из какой таблицы (orders/vacancies/tasks/ads) подтягивать заголовок и статус —
// совпадёт ровно одна из них, остальные дадут NULL.
async function loadParticipantConversation(id, userId) {
  const { rows } = await db.query(
    `SELECT c.id, c.listing_type, c.listing_id, c.seeker_id, c.employer_id, c.created_at,
            COALESCE(o.title, v.title, t.title, a.title) AS listing_title,
            COALESCE(o.status, v.status, t.status, a.status) AS listing_status,
            ${CHAT_CLOSED} AS chat_closed,
            ${POSTER_REPLIED} AS poster_replied,
            seeker.name AS seeker_name, seeker.phone AS seeker_phone,
            employer.name AS employer_name, employer.phone AS employer_phone
     FROM conversations c
     LEFT JOIN orders o ON c.listing_type = 'order' AND o.id = c.listing_id
     LEFT JOIN vacancies v ON c.listing_type = 'vacancy' AND v.id = c.listing_id
     LEFT JOIN tasks t ON c.listing_type = 'task' AND t.id = c.listing_id
     LEFT JOIN ads a ON c.listing_type = 'ad' AND a.id = c.listing_id
     LEFT JOIN task_offers tof
       ON c.listing_type = 'task' AND tof.task_id = c.listing_id AND tof.user_id = c.seeker_id
     JOIN users seeker ON seeker.id = c.seeker_id
     JOIN users employer ON employer.id = c.employer_id
     WHERE c.id = $1`,
    [id]
  );
  const conversation = rows[0];
  if (!conversation) return null;
  if (conversation.seeker_id !== userId && conversation.employer_id !== userId) return 'forbidden';
  return conversation;
}

// Переписка по задаче биржи открывается выбором исполнителя и закрывается, когда
// выбор отменили или отклик снял модератор: история остаётся, но телефоны
// скрыты и писать нельзя — номер заказчик открывал только выбранному.
const CHAT_CLOSED = "(c.listing_type = 'task' AND tof.status IS DISTINCT FROM 'accepted')";

// Номер автора объявления откликнувшемуся — только после ответа автора (12 дек
// 2026). Раньше его отдавали сразу после первого сообщения: написав «здравствуйте»
// под сотней объявлений, можно было собрать сотню личных номеров, хотя автор
// сам их не показывал (WhatsApp на карточке — его выбор, он и так виден). Ответил
// автор — значит, разговор ему интересен, и номер открывается. Номер
// откликнувшегося автор видит сразу: тот сам решил написать. У задач биржи своё
// правило — номер открывает выбор исполнителя (см. CHAT_CLOSED).
const POSTER_REPLIED =
  '(EXISTS (SELECT 1 FROM messages pm WHERE pm.conversation_id = c.id AND pm.sender_id = c.employer_id))';

// Собеседник и роль — то, что нужно фронтенду для отображения ветки.
// my_role: 'poster' — я разместил объявление, 'responder' — я откликнулся.
function shapeConversation(c, userId) {
  const iAmSeeker = c.seeker_id === userId;
  const posterPhoneOpen = c.listing_type === 'task' || Boolean(c.poster_replied);
  const otherPhone = iAmSeeker ? (posterPhoneOpen ? c.employer_phone : null) : c.seeker_phone;
  return {
    id: c.id,
    listing_type: c.listing_type,
    listing_id: c.listing_id,
    listing_title: c.listing_title,
    listing_status: c.listing_status,
    created_at: c.created_at,
    my_role: iAmSeeker ? 'responder' : 'poster',
    other_name: iAmSeeker ? c.employer_name : c.seeker_name,
    other_phone: c.chat_closed ? null : otherPhone,
    // Номер автора откроется, когда он ответит, — фронтенд так и пишет.
    phone_after_reply: !c.chat_closed && iAmSeeker && !posterPhoneOpen,
    chat_closed: c.chat_closed,
  };
}

// Начать переписку по заказу, вакансии или объявлению (или получить уже
// существующую) и сразу отправить сообщение
router.post(
  '/',
  messageLimiter,
  asyncHandler(async (req, res) => {
    const given = Object.entries(STARTERS)
      .map(([type, s]) => [type, toId(req.body?.[s.field])])
      .filter(([, id]) => id !== null);
    if (given.length !== 1) {
      return res.status(400).json({ error: 'Укажите ровно одно: заказ, вакансию или объявление' });
    }
    const [[listingType, listingId]] = given;
    const starter = STARTERS[listingType];

    const { body, error } = validateBody(req.body?.message);
    if (error) return res.status(400).json({ error });

    const { rows: listingRows } = await db.query(
      `SELECT id, user_id, status, is_imported, whatsapp_phone FROM ${starter.table} WHERE id = $1`,
      [listingId]
    );
    const listing = listingRows[0];
    if (!listing) return res.status(404).json({ error: starter.notFound });
    if (listing.user_id === req.user.id) {
      return res.status(400).json({ error: 'Это ваше объявление — написать самому себе нельзя' });
    }
    if (listing.status !== 'open') return res.status(400).json({ error: starter.closed });
    // Объявление из чата бот публикует от имени админа: сообщение ушло бы ему, а
    // автор о нём не узнал бы. Номер автора на карточке есть — туда и пишут.
    if (listing.is_imported && listing.whatsapp_phone) {
      return res.status(400).json({ error: 'Это объявление из чата — автор не увидит сообщение на сайте. Позвоните или напишите ему в WhatsApp' });
    }

    // Услугу из бота подал человек, который на сайт не заходит (telegram/serviceForm.js).
    if (listingType === 'ad' && (await ads.get(listingId))?.from_bot) {
      return res.status(400).json({ error: 'Мастер не читает сообщения на сайте. Напишите ему в WhatsApp' });
    }

    // ON CONFLICT DO UPDATE (а не DO NOTHING) — чтобы RETURNING отдал строку
    // и при повторном обращении, когда ветка уже существует.
    const { rows: convRows } = await db.query(
      `INSERT INTO conversations (listing_type, listing_id, seeker_id, employer_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (listing_type, listing_id, seeker_id) DO UPDATE SET last_message_at = NOW()
       RETURNING id`,
      [listingType, listingId, req.user.id, listing.user_id]
    );
    const conversationId = convRows[0].id;

    await db.query('INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3)', [
      conversationId,
      req.user.id,
      body,
    ]);
    await db.query('UPDATE conversations SET last_message_at = NOW() WHERE id = $1', [conversationId]);

    const conversation = await loadParticipantConversation(conversationId, req.user.id);
    res.status(201).json({ conversation: shapeConversation(conversation, req.user.id) });
  })
);

// Счётчики для значков в шапке: непрочитанные сообщения и новые отклики на мои
// задачи биржи. Один запрос на оба — он идёт при каждом переходе по сайту.
// Определён до '/:id', иначе Express принял бы 'unread-count' за id.
router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const [{ rows }, offers] = await Promise.all([
      db.query(
        `SELECT COUNT(*)::int AS n
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.sender_id <> $1 AND m.read_at IS NULL
           AND (c.seeker_id = $1 OR c.employer_id = $1)`,
        [req.user.id]
      ),
      tasksRepo.unseenCount(req.user.id),
    ]);
    res.json({ count: rows[0].n, offers });
  })
);

// Все мои переписки — и там, где я откликался, и там, где я разместил объявление
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await db.query(
      `SELECT c.id, c.listing_type, c.listing_id, c.seeker_id, c.employer_id, c.last_message_at,
              COALESCE(o.title, v.title, t.title, a.title) AS listing_title,
              COALESCE(o.status, v.status, t.status, a.status) AS listing_status,
              ${CHAT_CLOSED} AS chat_closed,
              seeker.name AS seeker_name, employer.name AS employer_name,
              (SELECT m.body FROM messages m WHERE m.conversation_id = c.id
                ORDER BY m.id DESC LIMIT 1) AS last_message,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id
                AND m.sender_id <> $1 AND m.read_at IS NULL)::int AS unread
       FROM conversations c
       LEFT JOIN orders o ON c.listing_type = 'order' AND o.id = c.listing_id
       LEFT JOIN vacancies v ON c.listing_type = 'vacancy' AND v.id = c.listing_id
       LEFT JOIN tasks t ON c.listing_type = 'task' AND t.id = c.listing_id
       LEFT JOIN ads a ON c.listing_type = 'ad' AND a.id = c.listing_id
       LEFT JOIN task_offers tof
         ON c.listing_type = 'task' AND tof.task_id = c.listing_id AND tof.user_id = c.seeker_id
       JOIN users seeker ON seeker.id = c.seeker_id
       JOIN users employer ON employer.id = c.employer_id
       WHERE c.seeker_id = $1 OR c.employer_id = $1
       ORDER BY c.last_message_at DESC`,
      [req.user.id]
    );

    const conversations = rows.map((c) => {
      const iAmSeeker = c.seeker_id === req.user.id;
      return {
        id: c.id,
        listing_type: c.listing_type,
        listing_id: c.listing_id,
        listing_title: c.listing_title,
        listing_status: c.listing_status,
        last_message_at: c.last_message_at,
        last_message: c.last_message,
        unread: c.unread,
        chat_closed: c.chat_closed,
        my_role: iAmSeeker ? 'responder' : 'poster',
        other_name: iAmSeeker ? c.employer_name : c.seeker_name,
      };
    });
    res.json({ conversations });
  })
);

// Ветка целиком; открытие ветки помечает входящие как прочитанные
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id === null) return res.status(404).json({ error: 'Переписка не найдена' });

    const conversation = await loadParticipantConversation(id, req.user.id);
    if (!conversation) return res.status(404).json({ error: 'Переписка не найдена' });
    if (conversation === 'forbidden') return res.status(403).json({ error: 'Это не ваша переписка' });

    // Отметка о прочтении и выборка сообщений не зависят друг от друга
    // (read_at клиенту не отдаётся), поэтому идут параллельно — база далеко,
    // и каждый лишний последовательный запрос заметно тормозит открытие ветки.
    const [, { rows: messages }] = await Promise.all([
      db.query(
        'UPDATE messages SET read_at = NOW() WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL',
        [id, req.user.id]
      ),
      db.query(
        `SELECT m.id, m.sender_id, m.body, m.created_at, u.name AS sender_name
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.conversation_id = $1
         ORDER BY m.id ASC`,
        [id]
      ),
    ]);

    res.json({ conversation: shapeConversation(conversation, req.user.id), messages });
  })
);

router.post(
  '/:id/messages',
  messageLimiter,
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id === null) return res.status(404).json({ error: 'Переписка не найдена' });

    const { body, error } = validateBody(req.body?.body);
    if (error) return res.status(400).json({ error });

    const conversation = await loadParticipantConversation(id, req.user.id);
    if (!conversation) return res.status(404).json({ error: 'Переписка не найдена' });
    if (conversation === 'forbidden') return res.status(403).json({ error: 'Это не ваша переписка' });
    if (conversation.chat_closed) {
      return res.status(403).json({ error: 'Заказчик отменил выбор — переписка по задаче закрыта' });
    }

    const { rows } = await db.query(
      'INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING id, sender_id, body, created_at',
      [id, req.user.id, body]
    );
    await db.query('UPDATE conversations SET last_message_at = NOW() WHERE id = $1', [id]);

    res.status(201).json({ message: { ...rows[0], sender_name: req.user.name } });
  })
);

module.exports = router;
