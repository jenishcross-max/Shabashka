// На что можно пожаловаться (владелец, 23 декабря 2026: «это их номер, уже давно нашли работников»).
// Те же ключи и подписи — в backend/src/reportsRepo.js, следит test/report-kinds.test.js.
export const REPORT_KINDS = [
  { key: 'mine', label: 'Это мой номер, а объявление не моё' },
  { key: 'filled', label: 'Объявление моё, работника уже нашли' },
  { key: 'taken', label: 'Место уже занято' },
  { key: 'wrong', label: 'Номер неправильный или не отвечает' },
  { key: 'scam', label: 'Просят деньги вперёд или обманывают' },
  { key: 'other', label: 'Другое' },
];

const ONLY = { ad: ['mine', 'wrong', 'scam', 'other'], task: ['scam', 'other'] };
export const kindsFor = (type) => REPORT_KINDS.filter(({ key }) => !ONLY[type] || ONLY[type].includes(key));

export const labelOf = (key) => REPORT_KINDS.find((kind) => kind.key === key)?.label || '';

// Что будет после жалобы. «Закроем сразу» обещаем там, где сервер закрывает без админа: объявление из
// чата, не закреплённое, и говорит хозяин номера.
export function reportNote(key, type, item) {
  if (key === 'mine' || key === 'filled') {
    if (['vacancy', 'order'].includes(type) && item.is_imported && !item.pinned) {
      return 'Закроем сразу: номер пропадёт с сайта.';
    }
    return 'Проверим и закроем.';
  }
  if (key === 'taken') return 'Проверим. Скажет ещё кто-то — закроем.';
  if (key === 'wrong') return 'Проверим номер. Если он чужой, объявление закроем.';
  if (key === 'scam') return 'Расскажите, что случилось: так разберёмся быстрее. Писать не обязательно.';
  return 'Напишите в двух словах, что не так.';
}
