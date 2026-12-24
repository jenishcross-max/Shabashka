import Icon from './Icon';

const FIVE = [1, 2, 3, 4, 5];

// Оценка звёздами, залитыми ровно на неё: 4,5 — это четыре с половиной, а не пять. Число рядом пишет
// тот, кто зовёт: звёзды без числа различить трудно.
export function Stars({ value, size = 18 }) {
  const row = FIVE.map((n) => <Icon key={n} name="star" size={size} filled />);
  return (
    <span className="stars" role="img" aria-label={`Оценка ${value} из 5`}>
      {row}
      <span className="stars-on" style={{ width: `${(value / 5) * 100}%` }}>
        {row}
      </span>
    </span>
  );
}

// Выбор оценки — обычные радиокнопки: стрелки и чтецы с экрана работают сами.
export function StarsInput({ value, onChange }) {
  return (
    <fieldset className="stars-input">
      <legend className="label">Ваша оценка</legend>
      {FIVE.map((n) => (
        <label key={n} className={n <= value ? 'on' : ''}>
          <input type="radio" name="rating" value={n} checked={value === n} onChange={() => onChange(n)} aria-label={`${n} из 5`} />
          <Icon name="star" size={30} filled={n <= value} />
        </label>
      ))}
    </fieldset>
  );
}
