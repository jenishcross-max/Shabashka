// Зарплата в карточке вакансии. Модель разбора отдаёт голое число, а в чатах
// «1500» пишут и про смену, и про месяц. Месячной зарплаты меньше 5 000 сом в
// Кыргызстане не бывает — значит, это оплата за день или смену. Меньше 300 —
// ошибка разбора («10 сом»): такую сумму не показываем вовсе (аудит 12 ноября
// 2026, см. docs/research/2026-11-audit.md). Те же пороги — у разметки для Google
// (backend/src/salaryUnit.js): карточка и поиск должны говорить одно и то же.
export const JUNK_BELOW = 300;
export const DAILY_UP_TO = 4999;

const clean = (value) => (Number(value) >= JUNK_BELOW ? Number(value) : null);
const money = (value) => value.toLocaleString('ru-RU');

// Бюджет заказа — сумма за всю работу.
export function formatBudget(value) {
  const sum = clean(value);
  return sum ? `${money(sum)} сом` : 'По договорённости';
}

// DAY или MONTH — для schema.org (см. VacancyDetail.jsx).
export function salaryUnit(min, max) {
  const top = Math.max(clean(min) || 0, clean(max) || 0);
  return top && top <= DAILY_UP_TO ? 'DAY' : 'MONTH';
}

export function formatSalary(rawMin, rawMax) {
  const min = clean(rawMin);
  const max = clean(rawMax);
  if (!min && !max) return 'По договорённости';
  const unit = salaryUnit(min, max) === 'DAY' ? ' в день' : '';
  if (min && max) return `${money(min)}–${money(max)} сом${unit}`;
  if (min) return `от ${money(min)} сом${unit}`;
  return `до ${money(max)} сом${unit}`;
}

// Для строки списка: сумма крупно, под ней мелко — в чём она; edge — «от» или «до» перед числом. Месяц не пишем: в объявлении
// он сказан не всегда. Длинный диапазон — в тысячах, но только если так точно.
export function salaryParts(rawMin, rawMax) {
  const min = clean(rawMin);
  const max = clean(rawMax);
  if (!min && !max) return { sum: '', unit: 'договорная' };
  const unit = salaryUnit(min, max) === 'DAY' ? 'сом в день' : 'сом';
  if (min && max && min !== max) {
    if (min >= 10000 && min % 1000 === 0 && max % 1000 === 0) return { sum: `${min / 1000}–${max / 1000}`, unit: 'тысяч сом' };
    return { sum: `${money(min)}–${money(max)}`, unit };
  }
  return { edge: min === max ? '' : min ? 'от' : 'до', sum: money(min || max), unit };
}

export function budgetParts(value) {
  const sum = clean(value);
  return sum ? { sum: money(sum), unit: 'сом' } : { sum: '', unit: 'договорная' };
}
