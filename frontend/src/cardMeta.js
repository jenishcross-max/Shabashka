// «Бишкек, без опыта, сегодня» — строка под заголовком в списках. Что объявления взяты из чатов и авторов
// мы не проверяли, сказано один раз на список (components/ListNote.jsx) и на странице объявления.
export function whereLine({ city, terms, date }) {
  const line = [city, terms, date].filter(Boolean).join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

const EMPLOYMENT = { part_time: 'частичная занятость', shift: 'сменный график', gig: 'подработка', internship: 'стажировка' };
const EXPERIENCE = { no_experience: 'без опыта', '1-3': 'опыт от года', '3-6': 'опыт от 3\u00a0лет', '6+': 'опыт от 6\u00a0лет' };

// Полной занятости здесь нет: она у большинства, а места в строке на телефоне мало.
export const termsOf = ({ employment_type: employment, experience }) =>
  [EMPLOYMENT[employment], EXPERIENCE[experience]].filter(Boolean).join(', ');
