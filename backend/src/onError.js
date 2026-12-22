// Последний обработчик Express. Мусор в запросе — ошибка того, кто прислал: 400, а не пятисотая со
// стеком в логах. Своя ошибка — 500 без подробностей наружу.
//
// Коды Postgres: 22003 — число не влезает в столбец (?ids=99999999999), 22P02 — не число там, где
// нужно число, 22021 — нулевой байт в тексте (?q=%00).
const BAD_INPUT = new Set(['22003', '22P02', '22021']);

module.exports = function onError(err, _req, res, next) {
  if (res.headersSent) return next(err);
  // express.json и другие модули Express говорят статус сами: битый JSON — 400, большое тело — 413.
  const status = BAD_INPUT.has(err.code) ? 400 : err.status;
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'Некорректный запрос' });
  console.error(err);
  return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
};
