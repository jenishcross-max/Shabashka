import { UNIT_LABELS, unitWord } from '../services';

const money = (value) => Number(value).toLocaleString('ru-RU');

// Прайс мастера с подсчётом: вписал метры — видно, сколько выйдет, и эта сумма уходит в WhatsApp. Торг
// начинается с понятного числа, а не с «сколько стоит?» (владелец, 23 декабря 2026).
export default function PriceList({ prices, quantities, onChange, counted }) {
  const set = (i, value) => {
    const next = prices.map((_, j) => quantities[j] ?? '');
    next[i] = value;
    onChange(next);
  };

  return (
    <section className="price-list" aria-label="Цены и расчёт">
      <div className="price-list-head">
        <span>Цены мастера</span>
        <span>Сколько нужно</span>
      </div>
      {prices.map((row, i) => (
        <label key={`${row.name}${i}`} className="price-row">
          <span className="price-row-name">
            {row.name}
            <small>
              <b>{money(row.price)} сом</b> {UNIT_LABELS[row.unit]}
            </small>
          </span>
          {row.unit === 'total' ? (
            <input type="checkbox" checked={quantities[i] === '1'} onChange={(e) => set(i, e.target.checked ? '1' : '')} />
          ) : (
            <span className="price-row-qty">
              <input
                inputMode="decimal"
                maxLength={7}
                placeholder="0"
                value={quantities[i] ?? ''}
                onChange={(e) => set(i, e.target.value)}
              />
              <span>{unitWord(row.unit, 5)}</span>
            </span>
          )}
        </label>
      ))}
      <div className="price-total" aria-live="polite">
        {counted.total > 0 ? (
          <>
            <span>
              Примерно выйдет
              <small>Точную сумму мастер назовёт, когда увидит работу</small>
            </span>
            <b>{money(counted.total)} сом</b>
          </>
        ) : (
          <span>
            <small>Впишите количество, и посчитаем сумму</small>
          </span>
        )}
      </div>
    </section>
  );
}
