const express = require('express');
const db = require('../db');
const KNOWN_CITIES = require('../cities');
const asyncHandler = require('../asyncHandler');
const { cached } = require('../cache');
const { ORDER_FIELDS, VACANCY_FIELDS } = require('../sqlFields');
const instagram = require('../social/instagram');
const tasksRepo = require('../tasksRepo');
const adsRepo = require('../adsRepo');
const { withPhotoUrls } = require('../adsView');
const { forList } = require('../closedView');
const dayFeed = require('../dayFeed');

const router = express.Router();

const REFERENCE_TTL = 60 * 1000; // счётчики и списки обновляются не чаще раза в минуту
const FEED_TTL = 30 * 1000;
// Подписчики Instagram считаются в тот же часовой лимит Graph API, что и
// публикация роликов (см. social/instagram.js), а само число за день почти
// не меняется — одного запроса в сутки достаточно, и квоту, нужную для
// постинга, вообще не трогаем.
const INSTAGRAM_TTL = 24 * 60 * 60 * 1000;
// Выпусков за сутки: «Утро», «Подработка», один по профессиям и «Вечер».
const HOME_DIGESTS = 4;

// Всё, что нужно главной странице, одним запросом. Раньше она дёргала семь
// разных эндпоинтов, и на медленной связи с базой каждый добавлял свою задержку.
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    // Общей статистики здесь нет: главная её не показывает, а это был полный
    // проход по users на каждое истечение кэша.
    const [cityCounts, orders, vacancies, cities, instagramFollowers, tasks, ads, counts, categoryCounts, digests] = await Promise.all([
      cached('home:city-counts', REFERENCE_TTL, async () => {
        const { rows } = await db.query(
          "SELECT city, COUNT(*)::int AS count FROM orders WHERE status = 'open' GROUP BY city ORDER BY count DESC LIMIT 8"
        );
        return rows;
      }),

      cached('home:orders', FEED_TTL, async () => {
        const { rows } = await db.query(
          `SELECT ${ORDER_FIELDS} FROM orders JOIN users ON users.id = orders.user_id
           WHERE orders.status = 'open'
           ORDER BY orders.pinned DESC, orders.created_at DESC LIMIT 8`
        );
        return rows.map(forList);
      }),

      cached('home:vacancies', FEED_TTL, async () => {
        const { rows } = await db.query(
          `SELECT ${VACANCY_FIELDS} FROM vacancies JOIN users ON users.id = vacancies.user_id
           WHERE vacancies.status = 'open'
           ORDER BY vacancies.pinned DESC, vacancies.created_at DESC LIMIT 6`
        );
        return rows.map(forList);
      }),

      cached('home:cities', REFERENCE_TTL, async () => {
        const { rows } = await db.query("SELECT DISTINCT city FROM orders WHERE status = 'open'");
        const used = rows.map((r) => r.city);
        return [...new Set([...KNOWN_CITIES, ...used])].sort((a, b) => a.localeCompare(b, 'ru'));
      }),

      // Бейдж с подписчиками — вещь необязательная: если Instagram не настроен
      // или Graph API споткнулся, отдаём null и молчим, а не роняем всю главную.
      cached('home:instagram-followers', INSTAGRAM_TTL, async () => {
        if (!instagram.isConfigured()) return null;
        try {
          return await instagram.followers();
        } catch (err) {
          console.error('Подписчики Instagram:', err.message);
          return null;
        }
      }),

      // Четыре свежие задачи биржи — для блока наверху главной.
      cached('home:tasks', FEED_TTL, async () => (await tasksRepo.list({ limit: 4 })).tasks),

      // Четыре свежих объявления «сдам/продам» — для блока под биржей.
      cached('home:ads', FEED_TTL, async () => (await adsRepo.list({ limit: 4 })).ads.map((ad) => withPhotoUrls(forList(ad)))),

      // Плитки «Что ищете?»: сколько открыто в каждом разделе. Четыре счёта по
      // индексам статуса одним запросом; сбрасывается вместе со всем home: при
      // каждой подаче, а так — раз в минуту. today_* — для живой строки над
      // заголовком («+19 заказов и +73 вакансии за сутки»): показывает, что
      // сайт живой, а не заброшенная доска.
      cached('home:counts', REFERENCE_TTL, async () => {
        const { rows } = await db.query(
          `SELECT (SELECT COUNT(*)::int FROM orders WHERE status = 'open') AS orders,
                  (SELECT COUNT(*)::int FROM vacancies WHERE status = 'open') AS vacancies,
                  (SELECT COUNT(*)::int FROM tasks WHERE status = 'open') AS tasks,
                  (SELECT COUNT(*)::int FROM ads WHERE status = 'open') AS ads,
                  (SELECT COUNT(*)::int FROM orders
                    WHERE status = 'open' AND created_at > now() - interval '24 hours') AS today_orders,
                  (SELECT COUNT(*)::int FROM vacancies
                    WHERE status = 'open' AND created_at > now() - interval '24 hours') AS today_vacancies`
        );
        return rows[0];
      }),

      // Число вакансий у профессий на главной (frontend/src/professions.js).
      cached('home:category-counts', REFERENCE_TTL, async () => {
        const { rows } = await db.query(
          "SELECT category, COUNT(*)::int AS count FROM vacancies WHERE status = 'open' GROUP BY category"
        );
        return Object.fromEntries(rows.map((r) => [r.category, r.count]));
      }),

      // Последние выпуски — блок «Вакансии дня»: «Вечер», «Подработка», «Утро» переключаются прямо на
      // главной. Не собрались — главная живёт без них.
      dayFeed
        .current()
        .then((day) => day.digests.slice(0, HOME_DIGESTS))
        .catch((err) => {
          console.error('Вакансии дня:', err.message);
          return [];
        }),
    ]);

    // digest — вкладкам, открытым до 23 декабря 2026: они знают только последний выпуск.
    const digest = digests[0] || null;
    res.json({ cityCounts, orders, vacancies, cities, instagramFollowers, tasks, ads, counts, categoryCounts, digests, digest });
  })
);

module.exports = router;
