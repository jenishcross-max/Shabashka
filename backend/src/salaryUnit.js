// За что сумма в вакансии — за день или за месяц. Модель разбора отдаёт голое
// число, а в чатах пишут «1500» и про смену, и про месяц. Месячной зарплаты меньше
// 5 000 сом в Кыргызстане не бывает — значит, это оплата за день или смену. Меньше
// 300 — ошибка разбора («10 сом»), такую сумму не показываем вовсе (аудит
// 12 ноября 2026, см. docs/research/2026-11-audit.md).
//
// Те же пороги — во фронтенде (frontend/src/salary.js): карточка и разметка для
// Google должны говорить одно и то же.
const { money } = require('./money');

const JUNK_BELOW = 300;
const DAILY_UP_TO = 4999;

// Сумма без мусора: меньше порога — как будто её нет.
const clean = (value) => (Number(value) >= JUNK_BELOW ? Number(value) : null);

// DAY или MONTH — для schema.org QuantitativeValue.unitText.
function unitText(min, max) {
  const top = Math.max(clean(min) || 0, clean(max) || 0);
  return top && top <= DAILY_UP_TO ? 'DAY' : 'MONTH';
}

// Сумма для кадра ролика: число, которое досчитывается, и слова вокруг него.
// amount 0 — суммы нет. Мусор отсекаем у вакансий и заказов: у объявления
// (board) цена любая — капучино стоит и 100 сом.
function payParts(listingType, value) {
  const number = Number(String(value ?? '').replace(/\D/g, '')) || 0;
  const amount = listingType === 'board' ? number : clean(number) || 0;
  const vacancy = listingType === 'vacancy';
  return {
    amount,
    prefix: vacancy ? 'от ' : '',
    suffix: vacancy && unitText(amount) === 'DAY' ? ' сом в день' : ' сом',
  };
}

// Та же сумма строкой — для постов и подборок; пустая строка — суммы нет.
// max бывает только у вакансии.
function payText(listingType, min, max) {
  const low = payParts(listingType, min);
  const high = max ? payParts(listingType, max) : { amount: 0 };
  if (!low.amount) return high.amount ? `до ${money(high.amount)}${high.suffix}` : '';
  if (high.amount > low.amount) return `${money(low.amount)}–${money(high.amount)}${high.suffix}`;
  return `${low.prefix}${money(low.amount)}${low.suffix}`;
}

module.exports = { clean, unitText, payParts, payText, JUNK_BELOW, DAILY_UP_TO };
