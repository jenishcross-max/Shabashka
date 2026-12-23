import { Link } from 'react-router-dom';
import { budgetParts, salaryParts } from '../salary';
import { Pay } from './ListingCard';

// Выпуск из Threads строка в строку: тот же порядок и те же номера, что в посте. Снятое остаётся на
// своём месте — человек ищет «третью» и должен увидеть, что её нет, а не чужую под её номером.
export default function DigestList({ rows }) {
  return (
    <ol className="digest-list">
      {rows.map(({ type, id, item }, i) => (
        <li key={`${type}:${id}`}>
          <span className="digest-n">{i + 1}</span>
          {item ? (
            <Link to={type === 'order' ? `/orders/${id}` : `/vacancies/${id}`}>
              <span className="digest-title">
                {item.title}
                {item.city && <span className="digest-city">{item.city}</span>}
              </span>
              <Pay {...(type === 'order' ? budgetParts(item.budget) : salaryParts(item.salary_min, item.salary_max))} />
            </Link>
          ) : (
            <span className="digest-closed">{type === 'order' ? 'Заказ уже закрыт' : 'Вакансия уже закрыта'}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
