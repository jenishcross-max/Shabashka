import { useEffect, useState } from 'react';
import { api } from '../api';
import { GROUPS, findWork, workOptions } from '../serviceWorks';

// «Вид работы» — выбор из групп: «Ремонт и отделка» целиком или только «Шпаклёвка» (владелец, 24 декабря 2026:
// «чтобы каждый мог по ним искать вакансии и искать самих исполнителей»). Обычный select: на телефоне это
// привычный список во весь экран.

// Сколько где открыто; null — пока не пришло. Не посчиталось — список работ просто не покажем.
export function useWorkCounts(kind, wanted = true) {
  const [counts, setCounts] = useState(null);
  useEffect(() => {
    if (wanted) api.workCounts(kind).then((data) => setCounts(data.counts)).catch(() => {});
  }, [kind, wanted]);
  return counts;
}

// counts — числа рядом с названиями, и пустых в списке нет. Без counts — все работы.
export function WorkSelect({ counts, value, onChange, all = 'Любая работа' }) {
  const groups = counts
    ? workOptions(counts, value)
    : GROUPS.map(([id, label, works]) => ({ id, label, works: works.map(([code, name]) => ({ code, label: name })) }));
  const n = (count) => (count ? ` — ${count}` : '');
  return (
    <select aria-label="Вид работы" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{all}</option>
      {groups.map(({ id, label, count, works }) =>
        works.length ? (
          <optgroup key={id} label={label}>
            <option value={id}>
              {label}: всё{n(count)}
            </option>
            {works.map((work) => (
              <option key={work.code} value={work.code}>
                {work.label}
                {n(work.count)}
              </option>
            ))}
          </optgroup>
        ) : (
          <option key={id} value={id}>
            {label}
            {n(count)}
          </option>
        )
      )}
    </select>
  );
}

// Блок в «Фильтрах» заказов и вакансий.
export function WorkFilter({ counts, value, onChange }) {
  if (!counts || !workOptions(counts, value).length) return null;
  return (
    <div className="admin-card work-filter">
      <h3 className="filter-heading">Вид работы</h3>
      <WorkSelect counts={counts} value={value} onChange={onChange} />
    </div>
  );
}

// Быстрая кнопка над списком на телефоне: выбранная работа (касание её снимает), пока не выбрана — открывает «Фильтры».
export const workChip = (value, change, openFilters) => {
  const { label } = findWork(value);
  return { label: label || 'Вид работы', active: Boolean(label), onClick: () => (label ? change({ work: '' }) : openFilters()) };
};
