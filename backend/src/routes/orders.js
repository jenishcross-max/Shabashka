const express = require('express');
const db = require('../db');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const categoriesRepo = require('../categoriesRepo');
const KNOWN_CITIES = require('../cities');
const { reportLimiter, listingLimiter, visitor } = require('../rateLimit');
const { LIMITS, asText, MAX_PAGE } = require('../listingFields');
const reportsRepo = require('../reportsRepo');
const asyncHandler = require('../asyncHandler');
const { ORDER_FIELDS } = require('../sqlFields');
const { invalidate } = require('../cache');
const works = require('../worksRepo');
const moderation = require('../moderation');
const { forReader, forList, forBatch, onlyCloses } = require('../closedView');
const { closedOnSite } = require('../staleListings');
const { abroadWork } = require('../abroad');
const { forStudents } = require('../students');
const bump = require('../bump');
const spam = require('../spam');
const { formPhone } = require('../phone');
const { isSeekerListing } = require('../seekers');

const router = express.Router();

const WORK_FORMATS = ['online', 'offline'];

// Заказ на самого себя (владелец, 20 декабря 2026: «убери «Ищу работу» из заказов»). Фильтр
// может ошибиться, поэтому в ответе сказано и как подать настоящий заказ: с «Требуется» он
// пропускает всегда (см. seekers.js).
const SEEKER_ERROR =
  'Похоже, вы сами ищете работу, а заказ — это когда нужен работник. Подайте в раздел «Объявления», вид «Ищу работу». Нужен работник — начните со слова «Требуется»';

const SORTS = {
  new: 'orders.pinned DESC, COALESCE(orders.bumped_at, orders.created_at) DESC',
  budget: 'orders.pinned DESC, orders.budget IS NULL, orders.budget DESC',
  priceDesc: 'orders.pinned DESC, orders.budget IS NULL, orders.budget DESC',
  priceAsc: 'orders.pinned DESC, orders.budget IS NULL, orders.budget ASC',
  popular: 'orders.pinned DESC, orders.views DESC',
};

function toId(raw) {
  const n = parseInt(raw, 10);
  return Number.isInteger(n) ? n : null;
}

router.get(
  '/categories',
  asyncHandler(async (req, res) => {
    res.json({ categories: await categoriesRepo.listNames({ format: req.query.format }) });
  })
);

// Список городов для автодополнения — известные + реально встречающиеся в заказах
router.get(
  '/cities',
  asyncHandler(async (_req, res) => {
    const { rows } = await db.query("SELECT DISTINCT city FROM orders WHERE status = 'open'");
    const used = rows.map((r) => r.city);
    const cities = [...new Set([...KNOWN_CITIES, ...used])].sort((a, b) => a.localeCompare(b, 'ru'));
    res.json({ cities });
  })
);

// Количество открытых заказов по категориям — для плиток на главной
router.get(
  '/category-counts',
  asyncHandler(async (req, res) => {
    // ?students=1 — числа у категорий только по объявлениям для студентов:
    // с фильтром «Для студентов» у категорий стояли общие числа («Ремонт 66»),
    // а в выдаче — ноль.
    const onlyStudents = req.query.students === '1';
    const { rows } = await db.query(
      `SELECT category, COUNT(*)::int AS count FROM orders
        WHERE status = 'open'${onlyStudents ? ' AND for_students' : ''} GROUP BY category`
    );
    const counts = Object.fromEntries(rows.map((r) => [r.category, r.count]));
    // Сколько открытых подходят студентам — число рядом с фильтром «Для студентов».
    const students = (
      await db.query("SELECT COUNT(*)::int AS n FROM orders WHERE status = 'open' AND for_students")
    ).rows[0].n;
    res.json({ counts, students });
  })
);

// Количество открытых заказов по городам — для пилюль на главной
router.get(
  '/city-counts',
  asyncHandler(async (_req, res) => {
    const { rows } = await db.query(
      "SELECT city, COUNT(*)::int AS count FROM orders WHERE status = 'open' GROUP BY city ORDER BY count DESC LIMIT 8"
    );
    res.json({ cities: rows });
  })
);

// Публичная сводная статистика — для полосы цифр на главной
router.get(
  '/public-stats',
  asyncHandler(async (_req, res) => {
    const usersCount = (await db.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n;
    const activeOrders = (await db.query("SELECT COUNT(*)::int AS n FROM orders WHERE status = 'open'")).rows[0].n;
    const citiesCount = (
      await db.query("SELECT COUNT(DISTINCT city)::int AS n FROM orders WHERE status = 'open'")
    ).rows[0].n;
    res.json({ usersCount, activeOrders, citiesCount });
  })
);

// Публичный список заказов — доступен всем без авторизации
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { city, q, sort, budgetMin, budgetMax, workFormat } = req.query;
    const hasBudget = req.query.hasBudget === 'true';
    const students = req.query.students === '1' || req.query.students === 'true';
    // Сверху тоже ограничиваем: page=1e18 переполнял OFFSET в Postgres, и
    // вместо пустой страницы сервер отвечал пятисотой.
    const page = Math.min(MAX_PAGE, Math.max(1, parseInt(req.query.page, 10) || 1));
    const limit = Math.min(48, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const offset = (page - 1) * limit;

    // category принимает как одно значение, так и список через запятую (мультивыбор)
    const knownCategories = await categoriesRepo.listNames();
    const categories = String(req.query.category || '')
      .split(',')
      .map((c) => c.trim())
      .filter((c) => knownCategories.includes(c));

    const clauses = ["orders.status = 'open'"];
    const params = [];
    const addParam = (value) => {
      params.push(value);
      return `$${params.length}`;
    };

    if (categories.length) {
      const placeholders = categories.map((c) => addParam(c)).join(',');
      clauses.push(`orders.category IN (${placeholders})`);
    }
    // Вид работы — по словам объявления (worksRepo.js): «шпаклёвка» и целиком «ремонт и отделка».
    const work = works.filter('orders', String(req.query.work || ''), addParam);
    if (work) clauses.push(work);
    if (workFormat === 'online' || workFormat === 'offline') {
      clauses.push(`orders.work_format = ${addParam(workFormat)}`);
    }
    if (city) {
      clauses.push(`orders.city ILIKE ${addParam(`%${city}%`)}`);
    }
    if (q) {
      const p = addParam(`%${q}%`);
      const named = works.matching('orders', String(q), addParam);
      clauses.push(`(orders.title ILIKE ${p} OR orders.description ILIKE ${p}${named ? ` OR ${named}` : ''})`);
    }
    if (hasBudget) {
      clauses.push('orders.budget IS NOT NULL');
    }
    if (students) clauses.push('orders.for_students');
    // За сутки, считая от поднятия: посадочная «Подработка на сегодня».
    if (req.query.fresh === '1') {
      clauses.push("COALESCE(orders.bumped_at, orders.created_at) > NOW() - interval '24 hours'");
    }
    const minVal = Number(budgetMin);
    if (budgetMin && Number.isFinite(minVal)) {
      clauses.push(`orders.budget >= ${addParam(minVal)}`);
    }
    const maxVal = Number(budgetMax);
    if (budgetMax && Number.isFinite(maxVal)) {
      clauses.push(`orders.budget <= ${addParam(maxVal)}`);
    }

    const where = `WHERE ${clauses.join(' AND ')}`;
    const orderBy = SORTS[sort] || SORTS.new;

    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM orders ${where}`, params)).rows[0].n;

    const limitPlaceholder = addParam(limit);
    const offsetPlaceholder = addParam(offset);
    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id
       ${where} ORDER BY ${orderBy} LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
      params
    );

    res.json({ orders: rows.map(forList), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  })
);

// Заказы текущего пользователя (заказчика)
router.get(
  '/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id WHERE orders.user_id = $1 ORDER BY orders.created_at DESC`,
      [req.user.id]
    );
    res.json({ orders: rows });
  })
);

// Пакетная выборка по id (для избранного) — не увеличивает счётчик просмотров
router.get(
  '/batch',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((s) => parseInt(s, 10))
      .filter(Number.isInteger)
      .slice(0, 100);
    if (ids.length === 0) return res.json({ orders: [] });

    const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id WHERE orders.id IN (${placeholders})`,
      ids
    );
    res.json({ orders: forBatch(rows, req.user) });
  })
);

router.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id === null) return res.status(404).json({ error: 'Заказ не найден' });

    await db.query('UPDATE orders SET views = views + 1 WHERE id = $1', [id]);
    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id WHERE orders.id = $1`,
      [id]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Заказ не найден' });
    res.json({ order: forReader(row, req.user) });
  })
);

// Похожие заказы — та же категория, желательно тот же город, без текущего
router.get(
  '/:id/similar',
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id === null) return res.json({ orders: [] });

    const { rows: currentRows } = await db.query('SELECT category, city FROM orders WHERE id = $1', [id]);
    const current = currentRows[0];
    if (!current) return res.json({ orders: [] });

    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id
       WHERE orders.status = 'open' AND orders.category = $1 AND orders.id != $2
       ORDER BY (orders.city = $3) DESC, orders.created_at DESC
       LIMIT 4`,
      [current.category, id, current.city]
    );
    res.json({ orders: rows.map(forList) });
  })
);

async function validateOrderFields(body, { partial }) {
  const { title, description, category, city, address, work_format, budget, whatsapp_phone } = body;
  const errors = [];
  const result = {};

  if (!partial || title !== undefined) {
    const t = asText(title);
    if (!t) errors.push('Укажите заголовок заказа');
    else if (t.length > LIMITS.title) errors.push(`Заголовок слишком длинный (макс. ${LIMITS.title} символов)`);
    else result.title = t;
  }
  if (!partial || description !== undefined) {
    const d = asText(description);
    if (!d) errors.push('Опишите заказ');
    else if (d.length > LIMITS.description) errors.push(`Описание слишком длинное (макс. ${LIMITS.description} символов)`);
    else result.description = d;
  }
  if (!partial || category !== undefined) {
    const knownCategories = await categoriesRepo.listNames();
    if (!knownCategories.includes(category)) errors.push('Некорректная категория');
    else result.category = category;
  }
  if (!partial || city !== undefined) {
    const c = asText(city);
    if (!c) errors.push('Укажите город');
    else if (c.length > LIMITS.city) errors.push(`Название города слишком длинное (макс. ${LIMITS.city} символов)`);
    else result.city = c;
  }
  if (!partial || address !== undefined) {
    const trimmed = String(address || '').trim();
    if (trimmed.length > 200) errors.push('Адрес слишком длинный (макс. 200 символов)');
    else result.address = trimmed || null;
  }
  if (!partial || work_format !== undefined) {
    if (!WORK_FORMATS.includes(work_format)) errors.push('Укажите формат работы — онлайн или офлайн');
    else result.work_format = work_format;
  }
  if (!partial || whatsapp_phone !== undefined) {
    // Номер необязателен — можно только через сайт. Набранный приводим к +996:
    // с «0500…» кнопка WhatsApp не открывается.
    const phone = formPhone(whatsapp_phone);
    if (phone === null) errors.push('Укажите номер WhatsApp в формате 0700 123 456 или оставьте поле пустым');
    else result.whatsapp_phone = phone || null;
  }
  if (!partial || budget !== undefined) {
    const budgetValue = budget ? Number(budget) : null;
    if (budget && (!Number.isFinite(budgetValue) || budgetValue < 0)) errors.push('Некорректный бюджет');
    else result.budget = budgetValue;
  }

  // «Подходит студентам» — галочка в форме. Не поставил, но написал в тексте
  // «можно студентам» — ставим сами, так же как боту (см. students.js). При
  // правке слушаемся галочки: её снимают осознанно.
  if (body.for_students !== undefined) result.for_students = body.for_students === true || body.for_students === 'true';
  if (!partial && !result.for_students) {
    result.for_students = forStudents([result.title, result.description].filter(Boolean).join('\n'));
  }

  // Только работа в Кыргызстане (см. abroad.js). При правке смотрим то, что
  // пришло: заграница в одном изменённом поле — тоже заграница.
  const abroad = abroadWork([result.title, result.description, result.city].filter(Boolean).join('\n'), {
    job: true,
  });
  if (abroad) errors.push(`Шабашка публикует только работу в Кыргызстане, а здесь указано «${abroad}»`);

  // Тот же фильтр, что у постов из групп (см. spam.js): через форму в августе
  // 2026 вышел заказ «съездить в Алматы и открыть Kaspi на загранпаспорт».
  const banned = spam.forbidden([result.title, result.description].filter(Boolean).join('\n'));
  if (banned) errors.push(banned);

  return { errors, result };
}

// Создать заказ — только авторизованные заказчики
router.post(
  '/',
  requireAuth,
  listingLimiter,
  asyncHandler(async (req, res) => {
    const { errors, result } = await validateOrderFields(req.body || {}, { partial: false });
    if (errors.length) return res.status(400).json({ error: errors[0] });
    if (isSeekerListing(result)) return res.status(400).json({ error: SEEKER_ERROR });

    const inserted = await db.query(
      `INSERT INTO orders (user_id, title, description, category, city, address, work_format, budget, whatsapp_phone, for_students)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [
        req.user.id,
        result.title,
        result.description,
        result.category,
        result.city,
        result.address,
        result.work_format,
        result.budget,
        result.whatsapp_phone,
        result.for_students,
      ]
    );

    invalidate('home:'); // чтобы свежий заказ сразу попал в ленту на главной

    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id WHERE orders.id = $1`,
      [inserted.rows[0].id]
    );

    res.status(201).json({ order: rows[0] });
  })
);

async function loadOwnedOrder(req, res, { allow = false } = {}) {
  const id = toId(req.params.id);
  if (id === null) {
    res.status(404).json({ error: 'Заказ не найден' });
    return null;
  }
  const { rows } = await db.query('SELECT * FROM orders WHERE id = $1', [id]);
  const order = rows[0];
  if (!order) {
    res.status(404).json({ error: 'Заказ не найден' });
    return null;
  }
  if (order.user_id !== req.user.id && !allow) {
    res.status(403).json({ error: 'Это не ваш заказ' });
    return null;
  }
  return order;
}

// Обновить заказ (статус и/или поля) — только владелец
router.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const order = await loadOwnedOrder(req, res, {
      allow: req.user.role === 'admin' && onlyCloses(req.body),
    });
    if (!order) return;

    const values = [];
    const updates = [];
    const addUpdate = (column, value) => {
      values.push(value);
      updates.push(`${column} = $${values.length}`);
    };

    if (req.body?.status !== undefined) {
      if (!['open', 'closed'].includes(req.body.status)) {
        return res.status(400).json({ error: 'Статус может быть только open или closed' });
      }
      if (req.body.status === 'open' && order.status !== 'open' && (await moderation.hiddenByAdmin('order', order.id))) {
        return res.status(403).json({ error: moderation.HIDDEN_ERROR });
      }
      addUpdate('status', req.body.status);
    }

    const editableKeys = [
      'title',
      'description',
      'category',
      'city',
      'address',
      'work_format',
      'budget',
      'whatsapp_phone',
      'for_students',
    ];
    const hasEditableField = editableKeys.some((k) => req.body?.[k] !== undefined);
    let next = order;
    if (hasEditableField) {
      const { errors, result } = await validateOrderFields(req.body, { partial: true });
      if (errors.length) return res.status(400).json({ error: errors[0] });
      for (const key of editableKeys) {
        if (result[key] !== undefined) addUpdate(key, result[key]);
      }
      next = { ...order, ...result };
    }
    // Закрыть «Ищу работу» можно, оставить или открыть заново — нет.
    if ((req.body?.status ?? order.status) === 'open' && isSeekerListing(next)) {
      return res.status(400).json({ error: SEEKER_ERROR });
    }

    if (updates.length === 0) return res.status(400).json({ error: 'Нечего обновлять' });

    values.push(order.id);
    await db.query(`UPDATE orders SET ${updates.join(', ')} WHERE id = $${values.length}`, values);
    invalidate('home:');
    if (req.body.status === 'closed' && order.status === 'open') {
      const actor = order.user_id === req.user.id ? 'author' : `admin:${req.user.id}`;
      await moderation.log({ listingType: 'order', listingId: order.id, action: 'closed', actor, reason: 'закрыто на сайте', snapshot: order });
      closedOnSite('order', order.id);
    }

    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id WHERE orders.id = $1`,
      [order.id]
    );
    res.json({ order: rows[0] });
  })
);

router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const order = await loadOwnedOrder(req, res);
    if (!order) return;

    if (order.status === 'open') await closedOnSite('order', order.id);
    await db.query('DELETE FROM orders WHERE id = $1', [order.id]);
    invalidate('home:');
    res.status(204).end();
  })
);

// Поднять заказ в списке — только владелец
router.post(
  '/:id/bump',
  requireAuth,
  asyncHandler(async (req, res) => {
    const order = await loadOwnedOrder(req, res);
    if (!order) return;

    // Раз в сутки, не чаще: иначе кнопка превращается в способ занять верх
    // ленты навсегда (см. bump.js).
    const early = bump.tooSoon(order);
    if (early) return res.status(429).json(early);

    await db.query('UPDATE orders SET bumped_at = NOW() WHERE id = $1', [order.id]);
    invalidate('home:');

    const { rows } = await db.query(
      `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id WHERE orders.id = $1`,
      [order.id]
    );
    res.json({ order: rows[0] });
  })
);

// Пожаловаться на заказ — доступно всем, без авторизации. Требовать аккаунт здесь
// нельзя: обманывают чаще всего исполнителя, а он на сайте не регистрируется.
router.post(
  '/:id/report',
  reportLimiter,
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id === null) return res.status(404).json({ error: 'Заказ не найден' });

    const given = reportsRepo.parse(req.body);
    if (!given) return res.status(400).json({ error: 'Укажите причину жалобы' });

    const report = await reportsRepo.create({ listingType: 'order', listingId: id, kind: given.kind, reason: given.text, ip: visitor(req) });
    if (!report) return res.status(404).json({ error: 'Заказ не найден' });
    res.status(201).json({ ok: true, closed: report.closed });
  })
);

module.exports = router;
