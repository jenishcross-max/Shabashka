// Зарплата в карточке вакансии (src/salary.js). Модель разбора отдаёт голое число, а
// в чатах «1500» пишут и про смену, и про месяц. Месячной зарплаты меньше 5 000 сом
// не бывает — значит, это за день. Меньше 300 — ошибка разбора («10 сом»): её не
// показываем (аудит 12 ноября 2026, см. docs/research/2026-11-audit.md). Пороги —
// те же, что у разметки для Google (backend/src/salaryUnit.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { budgetParts, formatBudget, formatSalary, salaryParts } from '../src/salary.js';

const backend = createRequire(import.meta.url)('../../backend/src/salaryUnit.js');

test('месячная зарплата — как раньше', () => {
  assert.equal(formatSalary(40000, null), 'от 40 000 сом');
  assert.equal(formatSalary(30000, 45000), '30 000–45 000 сом');
  assert.equal(formatSalary(null, 50000), 'до 50 000 сом');
  assert.equal(formatSalary(null, null), 'По договорённости');
});

test('меньше 5 000 сом — за день', () => {
  assert.equal(formatSalary(1500, null), 'от 1 500 сом в день');
  assert.equal(formatSalary(1200, 2000), '1 200–2 000 сом в день');
});

test('меньше 300 сом — ошибка разбора, не зарплата', () => {
  assert.equal(formatSalary(10, null), 'По договорённости');
  assert.equal(formatSalary(250, 1500), 'до 1 500 сом в день');
});

// У заказов из чатов попадались «10 сом» и «26 сом» (ревью 3 декабря 2026).
test('бюджет заказа: меньше 300 сом — тоже ошибка разбора', () => {
  assert.equal(formatBudget(1500), '1 500 сом');
  assert.equal(formatBudget(26), 'По договорённости');
  assert.equal(formatBudget(null), 'По договорённости');
});

test('пороги — те же, что у разметки для Google', () => {
  assert.equal(backend.JUNK_BELOW, 300);
  assert.equal(backend.DAILY_UP_TO, 4999);
});

// В строке списка сумма крупно справа, под ней мелко — в чём она (дизайн «Плакат», 23 декабря 2026).
test('сумма для строки списка: число и подпись отдельно', () => {
  assert.deepEqual(salaryParts(40000, null), { edge: 'от', sum: '40 000', unit: 'сом' });
  assert.deepEqual(salaryParts(40000, 40000), { edge: '', sum: '40 000', unit: 'сом' });
  assert.deepEqual(salaryParts(null, 50000), { edge: 'до', sum: '50 000', unit: 'сом' });
  assert.deepEqual(salaryParts(2500, 2500), { edge: '', sum: '2 500', unit: 'сом в день' });
  assert.deepEqual(salaryParts(1200, 2000), { sum: '1 200–2 000', unit: 'сом в день' });
  assert.deepEqual(budgetParts(1500), { sum: '1 500', unit: 'сом' });
});

test('длинный диапазон — в тысячах, если так точно', () => {
  assert.deepEqual(salaryParts(30000, 45000), { sum: '30–45', unit: 'тысяч сом' });
  assert.deepEqual(salaryParts(32500, 45000), { sum: '32 500–45 000', unit: 'сом' });
});

test('суммы нет или она мусорная — «договорная», крупного числа нет', () => {
  assert.deepEqual(salaryParts(null, null), { sum: '', unit: 'договорная' });
  assert.deepEqual(salaryParts(10, null), { sum: '', unit: 'договорная' });
  assert.deepEqual(budgetParts(26), { sum: '', unit: 'договорная' });
});
