// «Бишкек, сегодня, из чатов» — строка «где и когда» на карточке.
export function whereLine({ city, date, imported }) {
  const line = [city, date, imported && 'из чатов'].filter(Boolean).join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}
