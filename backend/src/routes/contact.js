// Счётчик отклика (аудит 12 ноября 2026, см. docs/research/2026-11-audit.md).
// Сколько людей написали или позвонили работодателю, не знал никто: Метрика
// видит только просмотры страниц, а кнопка WhatsApp вела прямо на wa.me. Без
// этого числа любое решение — «убрать номер из поста», «поднять кнопку» —
// принималось вслепую.
//
// GET /vacancy/:id/:from — кнопка «💬 WhatsApp» в подборке бота и под вакансией
// в Telegram-группе (короткий адрес шабашка.com/c/<id>/digest или /telegram, см.
// netlify.toml): считаем и ведём в WhatsApp работодателя. GET /order/:id/:from —
// то же для заказа (шабашка.com/co/<id>/telegram): кнопка под заказом в группе и
// строка в ответе ищущему (аудит 10 декабря 2026, п.3). POST /vacancy/:id и /order/:id — сигнал с карточки сайта (sendBeacon): кнопка
// сама открывает WhatsApp или звонок, а сюда только сообщает, что её нажали.
//
// Просмотр карточки здесь не пишется: его считает только сама карточка.
const express = require('express');
const asyncHandler = require('../asyncHandler');
const db = require('../db');
const feedStats = require('../telegram/feedStats');
const { BOT_UA_RE } = require('../bots');

const router = express.Router();

// Откуда человек: метка захода на сайт (см. sourceTag.js) или подборка бота.
// Чужое — direct: незнакомые слова не должны плодить ключи сводки.
const SOURCES = ['threads', 'telegram', 'instagram', 'bot', 'whatsapp', 'digest', 'direct'];
const HOW = ['wa', 'tel'];
const sourceOf = (from) => (SOURCES.includes(from) ? from : 'direct');

const siteUrl = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');

// Кому пишут: у вакансии и у заказа своя таблица, своя страница и своё слово в
// приветствии.
const KINDS = {
  vacancy: { table: 'vacancies', page: 'vacancies', word: 'вакансии' },
  order: { table: 'orders', page: 'orders', word: 'объявлению' },
};

function waLink(phone, title, word = KINDS.vacancy.word) {
  const text = encodeURIComponent(`Здравствуйте! Пишу по ${word} «${title}» на Шабашка.`);
  return `https://wa.me/${phone}?text=${text}`;
}

for (const [kind, { table, page, word }] of Object.entries(KINDS)) {
  router.get(
    `/${kind}/:id/:from?`,
    asyncHandler(async (req, res) => {
      const id = parseInt(req.params.id, 10);
      const { rows } = Number.isInteger(id)
        ? await db.query(`SELECT id, title, whatsapp_phone, status FROM ${table} WHERE id = $1`, [id])
        : { rows: [] };
      const listing = rows[0];
      const phone = String((listing && listing.whatsapp_phone) || '').replace(/\D/g, '');
      // Нет номера — пусть человек увидит карточку: там и переписка на сайте.
      // Закрытая — тоже на карточку: там «Закрыта» и похожие, а писать
      // работодателю, который уже набрал людей, незачем (аудит 10.12, п.9).
      if (!phone || (listing && listing.status === 'closed')) {
        return res.redirect(302, `${siteUrl()}/${page}/${req.params.id}`);
      }
      // Telegram сам открывает ссылку, чтобы нарисовать превью, — это не отклик.
      if (!BOT_UA_RE.test(req.get('user-agent') || '')) feedStats.bump(`contact.wa.${sourceOf(req.params.from)}`);
      res.redirect(302, waLink(phone, listing.title, word));
    })
  );
}

// sendBeacon шлёт тело как text/plain — разбираем его сами.
// У заказа кнопки те же, и считаются они вместе с вакансиями.
router.post(
  ['/vacancy/:id', '/order/:id'],
  express.text({ type: 'text/*' }),
  (req, res) => {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    const how = body && body.how;
    if (HOW.includes(how)) feedStats.bump(`contact.${how}.${sourceOf(body.from)}`);
    res.status(204).end();
  }
);

module.exports = router;
