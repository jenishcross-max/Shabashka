import { termsOf } from '../cardMeta';
import { relativeDate } from '../formatDate';
import { formatSalary, salaryParts } from '../salary';
import ListingCard from './ListingCard';

// Формат зарплаты живёт в salary.js (там же «в день» и отсев мусорных сумм);
// отсюда его по-прежнему берут карточки, админка и «Мои вакансии».
export { formatSalary };

export default function VacancyCard({ vacancy }) {
  return (
    <ListingCard
      to={`/vacancies/${vacancy.id}`}
      category={vacancy.category}
      city={vacancy.city}
      terms={termsOf(vacancy)}
      date={relativeDate(vacancy.created_at)}
      favorite={{ type: 'vacancy', id: vacancy.id }}
      title={vacancy.title}
      pay={salaryParts(vacancy.salary_min, vacancy.salary_max)}
      imported={!!vacancy.is_imported}
      flags={{
        online: vacancy.work_format === 'online',
        students: !!vacancy.for_students,
        pinned: !!vacancy.pinned,
        example: !!vacancy.is_example,
      }}
    />
  );
}
