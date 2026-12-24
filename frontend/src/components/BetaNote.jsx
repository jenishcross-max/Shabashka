import { Link } from 'react-router-dom';

// Услуги, мастера и «Нужен мастер» — проба (владелец, 24 декабря 2026: «написать, что это тестирование»). От
// ответственности пометка сама по себе не избавляет, но честно говорит, чего ждать. То же — в условиях (Terms.jsx) и
// в ботах (findMaster.js, telegram/serviceForm.js).
export default function BetaNote({ className = '' }) {
  return (
    <p className={`beta-note ${className}`.trim()}>
      <b>Тестовый режим.</b> Раздел новый, возможны ошибки. Мастера и цену проверяйте сами. <Link to="/terms">Условия</Link>
    </p>
  );
}
