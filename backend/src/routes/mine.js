const express = require('express');
const db = require('../db');
const asyncHandler = require('../asyncHandler');
const { reportLimiter } = require('../rateLimit');
const { normalizePhone } = require('../phone');

// «Как убрать объявление» (/ubrat на сайте): человеку звонят по объявлению, которого он не давал, или место
// уже занято. Он вводит свой номер, видит открытые объявления с ним и закрывает их обычной жалобой
// (reportsRepo.js). POST, хотя это чтение: номеру нечего делать в адресе и в логах.
const router = express.Router();
const LIMIT = 20;

const SQL = ['vacancy', 'order']
  .map((type) => {
    const table = type === 'vacancy' ? 'vacancies' : 'orders';
    return `SELECT '${type}' AS type, l.id, l.title, l.city, l.created_at,
              (l.is_imported AND l.pinned = 0
                AND NOT EXISTS (SELECT 1 FROM imported_listings i WHERE i.${type}_id = l.id AND i.is_ad)) AS instant
         FROM ${table} l
        WHERE l.status = 'open' AND RIGHT(regexp_replace(COALESCE(l.whatsapp_phone, ''), '\\D', '', 'g'), 9) = $1`;
  })
  .join(' UNION ALL ');

router.post(
  '/find',
  reportLimiter,
  asyncHandler(async (req, res) => {
    const { phone: given } = req.body || {};
    const phone = typeof given === 'string' ? normalizePhone(given) : null;
    if (!phone) return res.status(400).json({ error: 'Проверьте номер. Нужен кыргызский, например 0700 12 34 56.' });
    const { rows } = await db.query(`${SQL} ORDER BY created_at DESC LIMIT ${LIMIT}`, [phone.slice(-9)]);
    res.json({ listings: rows });
  })
);

module.exports = router;
