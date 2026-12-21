import { Link } from 'react-router-dom';
import { formatBudget, formatSalary } from '../salary';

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
              <span className="digest-title">{item.title}</span>
              <span className="digest-meta">
                <b>{type === 'order' ? formatBudget(item.budget) : formatSalary(item.salary_min, item.salary_max)}</b>
                {item.city && ` · ${item.city}`}
              </span>
            </Link>
          ) : (
            <span className="digest-closed">{type === 'order' ? 'Заказ уже закрыт' : 'Вакансия уже закрыта'}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
