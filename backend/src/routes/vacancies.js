const express = require('express');
const db = require('../db');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const categoriesRepo = require('../categoriesRepo');
const KNOWN_CITIES = require('../cities');
const EMPLOYMENT_TYPES = require('../employmentTypes');
const EXPERIENCE_LEVELS = require('../experienceLevels');
const asyncHandler = require('../asyncHandler');
const { reportLimiter, listingLimiter, visitor } = require('../rateLimit');
const { LIMITS, asText, MAX_PAGE } = require('../listingFields');
const reportsRepo = require('../reportsRepo');
const { VACANCY_FIELDS } = require('../sqlFields');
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
const vacancyEvents = require('../vacancyEvents');

const router = express.Router();
const EMPLOYMENT_VALUES = EMPLOYMENT_TYPES.map((t) => t.value);
const EXPERIENCE_VALUES = EXPERIENCE_LEVELS.map((t) => t.value);

const WORK_FORMATS = ['online', 'offline'];
const SALARY_ORDER_ERROR = 'Минимальная зарплата не может быть больше максимальной';

const SORTS = {
  new: 'vacancies.pinned DESC, COALESCE(vacancies.bumped_at, vacancies.created_at) DESC',
  salaryDesc: 'vacancies.pinned DESC, vacancies.salary_max IS NULL, vacancies.salary_max DESC',
  salaryAsc: 'vacancies.pinned DESC, vacancies.salary_min IS NULL, vacancies.salary_min ASC',
  popular: 'vacancies.pinned DESC, vacancies.views DESC',
};

function toId(raw) {
  const n = parseInt(raw, 10);
  return Number.isInteger(n) ? n : null;
}

router.get('/employment-types', (_req, res) => {
  res.json({ employmentTypes: EMPLOYMENT_TYPES });
});

router.get('/experience-levels', (_req, res) => {
  res.json({ experienceLevels: EXPERIENCE_LEVELS });
});

router.get(
  '/category-counts',
  asyncHandler(async (req, res) => {
    // ?students=1 — числа у категорий только по объявлениям для студентов:
    // с фильтром «Для студентов» у категорий стояли общие числа («Ремонт 66»),
    // а в выдаче — ноль.
    const onlyStudents = req.query.students === '1';
    const { rows } = await db.query(
      `SELECT category, COUNT(*)::int AS count FROM vacancies
        WHERE status = 'open'${onlyStudents ? ' AND for_students' : ''} GROUP BY category`
    );
    const counts = Object.fromEntries(rows.map((r) => [r.category, r.count]));
    // Сколько открытых подходят студентам — число рядом с фильтром «Для студентов».
    const students = (
      await db.query("SELECT COUNT(*)::int AS n FROM vacancies WHERE status = 'open' AND for_students")
    ).rows[0].n;
    res.json({ counts, students });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { city, q, sort, employmentType, experience, workFormat } = req.query;
    const students = req.query.students === '1' || req.query.students === 'true';
    // Сверху тоже ограничиваем: page=1e18 переполнял OFFSET в Postgres, и
    // вместо пустой страницы сервер отвечал пятисотой.
    const page = Math.min(MAX_PAGE, Math.max(1, parseInt(req.query.page, 10) || 1));
    const limit = Math.min(48, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const offset = (page - 1) * limit;

    const knownCategories = await categoriesRepo.listNames();
    const categories = String(req.query.category || '')
      .split(',')
      .map((c) => c.trim())
      .filter((c) => knownCategories.includes(c));

    const clauses = ["vacancies.status = 'open'"];
    const params = [];
    const addParam = (value) => {
      params.push(value);
      return `$${params.length}`;
    };

    if (categories.length) {
      const placeholders = categories.map((c) => addParam(c)).join(',');
      clauses.push(`vacancies.category IN (${placeholders})`);
    }
    // Вид работы — по словам объявления (worksRepo.js): «шпаклёвка» и целиком «ремонт и отделка».
    const work = works.filter('vacancies', String(req.query.work || ''), addParam);
    if (work) clauses.push(work);
    if (students) clauses.push('vacancies.for_students');
    if (employmentType && EMPLOYMENT_VALUES.includes(employmentType)) {
      clauses.push(`vacancies.employment_type = ${addParam(employmentType)}`);
    }
    // Страницы /rabota/bez-opyta и /rabota/onlayn (см. frontend/src/landings.js).
    if (experience && EXPERIENCE_VALUES.includes(experience)) {
      clauses.push(`vacancies.experience = ${addParam(experience)}`);
    }
    if (WORK_FORMATS.includes(workFormat)) {
      clauses.push(`vacancies.work_format = ${addParam(workFormat)}`);
    }
    if (city) {
      clauses.push(`vacancies.city ILIKE ${addParam(`%${city}%`)}`);
    }
    if (q) {
      const p = addParam(`%${q}%`);
      const named = works.matching('vacancies', String(q), addParam);
      clauses.push(`(vacancies.title ILIKE ${p} OR vacancies.description ILIKE ${p}${named ? ` OR ${named}` : ''})`);
    }
    // Любое из слов через запятую — страница работодателя (/rabota/globus):
    // «Глобус» пишут и кириллицей, и латиницей. Обычный поиск q так не умеет.
    const words = String(req.query.words || '')
      .split(',')
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 5);
    if (words.length) {
      const any = words.map((w) => {
        const p = addParam(`%${w}%`);
        return `vacancies.title ILIKE ${p} OR vacancies.description ILIKE ${p}`;
      });
      clauses.push(`(${any.join(' OR ')})`);
    }

    const where = `WHERE ${clauses.join(' AND ')}`;
    const orderBy = SORTS[sort] || SORTS.new;

    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM vacancies ${where}`, params)).rows[0].n;

    const limitPlaceholder = addParam(limit);
    const offsetPlaceholder = addParam(offset);
    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id
       ${where} ORDER BY ${orderBy} LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
      params
    );

    res.json({ vacancies: rows.map(forList), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  })
);

router.get(
  '/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id WHERE vacancies.user_id = $1 ORDER BY vacancies.created_at DESC`,
      [req.user.id]
    );
    res.json({ vacancies: rows });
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
    if (ids.length === 0) return res.json({ vacancies: [] });

    const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id WHERE vacancies.id IN (${placeholders})`,
      ids
    );
    res.json({ vacancies: forBatch(rows, req.user) });
  })
);

router.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id === null) return res.status(404).json({ error: 'Вакансия не найдена' });

    await db.query('UPDATE vacancies SET views = views + 1 WHERE id = $1', [id]);
    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id WHERE vacancies.id = $1`,
      [id]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Вакансия не найдена' });
    res.json({ vacancy: forReader(row, req.user) });
  })
);

// «Ещё вакансии» под карточкой: без них с вакансии некуда было идти дальше, и
// человек уходил с сайта после одной карточки (исследование 18 октября 2026, см.
// docs/research). Впереди та же категория, потом тот же город, свежие выше.
// «Другое» за категорию не считаем: в нём 87% вакансий из чатов, подбор по нему
// — то же, что наугад. Просмотров не добавляет.
router.get(
  '/:id/similar',
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id === null) return res.json({ vacancies: [] });

    const { rows: currentRows } = await db.query('SELECT category, city FROM vacancies WHERE id = $1', [id]);
    const current = currentRows[0];
    if (!current) return res.json({ vacancies: [] });

    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id
       WHERE vacancies.status = 'open' AND vacancies.id != $1
       ORDER BY (vacancies.category = $2 AND $2 <> 'Другое') DESC, (vacancies.city = $3) DESC,
                COALESCE(vacancies.bumped_at, vacancies.created_at) DESC
       LIMIT 4`,
      [id, current.category, current.city]
    );
    res.json({ vacancies: rows.map(forList) });
  })
);

async function validateVacancyFields(body, { partial }) {
  const {
    title,
    description,
    category,
    employment_type,
    city,
    address,
    work_format,
    experience,
    requirements,
    conditions,
    salary_min,
    salary_max,
    schedule,
    whatsapp_phone,
  } = body;
  const errors = [];
  const result = {};

  if (!partial || title !== undefined) {
    const t = asText(title);
    if (!t) errors.push('Укажите название вакансии');
    else if (t.length > LIMITS.title) errors.push(`Заголовок слишком длинный (макс. ${LIMITS.title} символов)`);
    else result.title = t;
  }
  if (!partial || description !== undefined) {
    const d = asText(description);
    if (!d) errors.push('Опишите вакансию');
    else if (d.length > LIMITS.description) errors.push(`Описание слишком длинное (макс. ${LIMITS.description} символов)`);
    else result.description = d;
  }
  if (!partial || category !== undefined) {
    const knownCategories = await categoriesRepo.listNames();
    if (!knownCategories.includes(category)) errors.push('Некорректная категория');
    else result.category = category;
  }
  if (!partial || employment_type !== undefined) {
    if (!EMPLOYMENT_VALUES.includes(employment_type)) errors.push('Некорректный тип занятости');
    else result.employment_type = employment_type;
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
  if (!partial || experience !== undefined) {
    if (!EXPERIENCE_VALUES.includes(experience)) errors.push('Укажите требуемый опыт работы');
    else result.experience = experience;
  }
  if (!partial || requirements !== undefined) {
    const trimmed = String(requirements || '').trim();
    if (trimmed.length > 2000) errors.push('Требования слишком длинные (макс. 2000 символов)');
    else result.requirements = trimmed || null;
  }
  if (!partial || conditions !== undefined) {
    const trimmed = String(conditions || '').trim();
    if (trimmed.length > 2000) errors.push('Условия слишком длинные (макс. 2000 символов)');
    else result.conditions = trimmed || null;
  }
  if (!partial || schedule !== undefined) {
    const trimmed = String(schedule || '').trim();
    if (trimmed.length > 120) errors.push('График слишком длинный (макс. 120 символов)');
    else result.schedule = trimmed || null;
  }
  if (!partial || whatsapp_phone !== undefined) {
    // Номер необязателен — можно только через сайт. Набранный приводим к +996:
    // с «0500…» кнопка WhatsApp не открывается.
    const phone = formPhone(whatsapp_phone);
    if (phone === null) errors.push('Укажите номер WhatsApp в формате 0700 123 456 или оставьте поле пустым');
    else result.whatsapp_phone = phone || null;
  }
  if (!partial || salary_min !== undefined) {
    const value = salary_min ? Number(salary_min) : null;
    if (salary_min && (!Number.isFinite(value) || value < 0)) errors.push('Некорректная минимальная зарплата');
    else result.salary_min = value;
  }
  if (!partial || salary_max !== undefined) {
    const value = salary_max ? Number(salary_max) : null;
    if (salary_max && (!Number.isFinite(value) || value < 0)) errors.push('Некорректная максимальная зарплата');
    else result.salary_max = value;
  }
  // «Подходит студентам» — галочка в форме. Не поставил, но написал в тексте
  // «можно студентам» — ставим сами, так же как боту (см. students.js). При
  // правке слушаемся галочки: её снимают осознанно.
  if (body.for_students !== undefined) result.for_students = body.for_students === true || body.for_students === 'true';
  if (!partial && !result.for_students) {
    result.for_students = forStudents([result.title, result.description, result.requirements, result.conditions, result.schedule].filter(Boolean).join('\n'));
  }
  if (result.salary_min != null && result.salary_max != null && result.salary_min > result.salary_max) {
    errors.push(SALARY_ORDER_ERROR);
  }

  // Только работа в Кыргызстане (см. abroad.js). При правке смотрим то, что
  // пришло: заграница в одном изменённом поле — тоже заграница.
  const where = [result.title, result.description, result.city, result.requirements, result.conditions, result.schedule];
  const abroad = abroadWork(where.filter(Boolean).join('\n'), { job: true });
  if (abroad) errors.push(`Шабашка публикует только работу в Кыргызстане, а здесь указано «${abroad}»`);

  // Тот же фильтр, что у постов из групп (см. spam.js). Схема может сидеть и в
  // требованиях: «без ЗАГСа, 18+, ID-карта».
  const banned = spam.forbidden(where.filter(Boolean).join('\n'));
  if (banned) errors.push(banned);

  return { errors, result };
}

router.post(
  '/',
  requireAuth,
  listingLimiter,
  asyncHandler(async (req, res) => {
    const { errors, result } = await validateVacancyFields(req.body || {}, { partial: false });
    if (errors.length) return res.status(400).json({ error: errors[0] });

    const inserted = await db.query(
      `INSERT INTO vacancies
        (user_id, title, description, category, employment_type, city, address, work_format,
         experience, requirements, conditions, salary_min, salary_max, schedule, whatsapp_phone, for_students)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
      [
        req.user.id,
        result.title,
        result.description,
        result.category,
        result.employment_type,
        result.city,
        result.address,
        result.work_format,
        result.experience,
        result.requirements,
        result.conditions,
        result.salary_min,
        result.salary_max,
        result.schedule,
        result.whatsapp_phone,
        result.for_students,
      ]
    );

    invalidate('home:'); // чтобы свежая вакансия сразу попала в ленту на главной

    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id WHERE vacancies.id = $1`,
      [inserted.rows[0].id]
    );

    // Бот разошлёт её в группу, Threads и Instagram (см. telegram/siteShare.js).
    vacancyEvents.created(rows[0]);

    res.status(201).json({ vacancy: rows[0] });
  })
);

async function loadOwnedVacancy(req, res, { allow = false } = {}) {
  const id = toId(req.params.id);
  if (id === null) {
    res.status(404).json({ error: 'Вакансия не найдена' });
    return null;
  }
  const { rows } = await db.query('SELECT * FROM vacancies WHERE id = $1', [id]);
  const vacancy = rows[0];
  if (!vacancy) {
    res.status(404).json({ error: 'Вакансия не найдена' });
    return null;
  }
  if (vacancy.user_id !== req.user.id && !allow) {
    res.status(403).json({ error: 'Это не ваша вакансия' });
    return null;
  }
  return vacancy;
}

router.patch(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const vacancy = await loadOwnedVacancy(req, res, {
      allow: req.user.role === 'admin' && onlyCloses(req.body),
    });
    if (!vacancy) return;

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
      if (req.body.status === 'open' && vacancy.status !== 'open' && (await moderation.hiddenByAdmin('vacancy', vacancy.id))) {
        return res.status(403).json({ error: moderation.HIDDEN_ERROR });
      }
      addUpdate('status', req.body.status);
    }

    const editableKeys = [
      'title',
      'description',
      'category',
      'employment_type',
      'city',
      'address',
      'work_format',
      'experience',
      'requirements',
      'conditions',
      'salary_min',
      'salary_max',
      'schedule',
      'whatsapp_phone',
      'for_students',
    ];
    const hasEditableField = editableKeys.some((k) => req.body?.[k] !== undefined);
    if (hasEditableField) {
      const { errors, result } = await validateVacancyFields(req.body, { partial: true });
      if (errors.length) return res.status(400).json({ error: errors[0] });
      // Прислали одно «от» или одно «до» — сверяем с тем, что уже записано.
      const { salary_min: min, salary_max: max } = { ...vacancy, ...result };
      const paid = result.salary_min !== undefined || result.salary_max !== undefined;
      if (paid && min != null && max != null && min > max) return res.status(400).json({ error: SALARY_ORDER_ERROR });
      for (const key of editableKeys) {
        if (result[key] !== undefined) addUpdate(key, result[key]);
      }
    }

    if (updates.length === 0) return res.status(400).json({ error: 'Нечего обновлять' });

    values.push(vacancy.id);
    await db.query(`UPDATE vacancies SET ${updates.join(', ')} WHERE id = $${values.length}`, values);
    invalidate('home:');
    if (req.body.status === 'closed' && vacancy.status === 'open') {
      const actor = vacancy.user_id === req.user.id ? 'author' : `admin:${req.user.id}`;
      await moderation.log({ listingType: 'vacancy', listingId: vacancy.id, action: 'closed', actor, reason: 'закрыто на сайте', snapshot: vacancy });
      closedOnSite('vacancy', vacancy.id);
    }

    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id WHERE vacancies.id = $1`,
      [vacancy.id]
    );
    res.json({ vacancy: rows[0] });
  })
);

router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const vacancy = await loadOwnedVacancy(req, res);
    if (!vacancy) return;

    if (vacancy.status === 'open') await closedOnSite('vacancy', vacancy.id);
    await db.query('DELETE FROM vacancies WHERE id = $1', [vacancy.id]);
    invalidate('home:');
    res.status(204).end();
  })
);

// Поднять вакансию в списке — только владелец
router.post(
  '/:id/bump',
  requireAuth,
  asyncHandler(async (req, res) => {
    const vacancy = await loadOwnedVacancy(req, res);
    if (!vacancy) return;

    // Раз в сутки, не чаще: иначе кнопка превращается в способ занять верх
    // ленты навсегда (см. bump.js).
    const early = bump.tooSoon(vacancy);
    if (early) return res.status(429).json(early);

    await db.query('UPDATE vacancies SET bumped_at = NOW() WHERE id = $1', [vacancy.id]);
    invalidate('home:');

    const { rows } = await db.query(
      `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id WHERE vacancies.id = $1`,
      [vacancy.id]
    );
    res.json({ vacancy: rows[0] });
  })
);

// Пожаловаться на вакансию — доступно всем, без авторизации. «Работа» с
// предоплатой за форму или обучение приходит именно вакансией, и пожаловаться
// на неё должен успеть тот, кто ещё не завёл аккаунт.
router.post(
  '/:id/report',
  reportLimiter,
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(404).json({ error: 'Вакансия не найдена' });

    const given = reportsRepo.parse(req.body);
    if (!given) return res.status(400).json({ error: 'Укажите причину жалобы' });

    const report = await reportsRepo.create({ listingType: 'vacancy', listingId: id, kind: given.kind, reason: given.text, ip: visitor(req) });
    if (!report) return res.status(404).json({ error: 'Вакансия не найдена' });
    res.status(201).json({ ok: true, closed: report.closed });
  })
);

module.exports = router;
