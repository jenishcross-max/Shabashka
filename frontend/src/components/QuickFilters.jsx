// Быстрые фильтры над списком на телефоне: самое частое — в одно касание, остальное — в
// панели «Фильтры». Лента листается вбок, чтобы карточки начинались выше.
export default function QuickFilters({ items }) {
  return (
    <div className="quick-filters" role="group" aria-label="Быстрые фильтры">
      {items.map(({ label, count, active, onClick }) => (
        <button key={label} type="button" aria-pressed={active} className={active ? 'active' : ''} onClick={onClick}>
          {label}
          {count > 0 && <span>{count}</span>}
        </button>
      ))}
    </div>
  );
}

// Город: по умолчанию предлагаем Бишкек — там почти все вакансии. Выбран другой —
// на кнопке он, и касание его снимает.
export const cityChip = (city, change) => ({
  label: city || 'Бишкек',
  active: Boolean(city),
  onClick: () => change({ city: city ? '' : 'Бишкек' }),
});
