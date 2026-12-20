// «Вакансии из поста» — /podborka?v=12,13,14 (вакансии) или ?o=… (заказы). На неё ведёт карточка
// под выпуском в Threads (backend/src/telegram/rubrics.js): ровно те объявления, что в посте, в том
// же порядке и с номерами. Владельцу «стали очень много писать: можете дать номер этой вакансии»
// (20.12.2026), а ссылка на общий список из пятисот на это не отвечала.
//
// Номера объявлений — в самом адресе, хранить ничего не нужно. Модуль без зависимостей: его читают
// и страница, и edge-функция Netlify, и тесты.
const KINDS = { v: 'vacancies', o: 'orders' };
// В посте не больше пяти; запас — на длинный выпуск, а не на выгрузку базы одним адресом.
const MAX_IDS = 10;

export function readIds(params) {
  const key = params.get('v') ? 'v' : params.get('o') ? 'o' : 'v';
  const ids = (params.get(key) || '')
    .split(',')
    .filter((part) => /^[1-9]\d{0,8}$/.test(part))
    .map(Number);
  return { kind: KINDS[key], ids: [...new Set(ids)].slice(0, MAX_IDS) };
}

// Адрес без метки площадки — для og:url.
export function podborkaPath({ kind, ids }) {
  return ids.length ? `/podborka?${kind === 'orders' ? 'o' : 'v'}=${ids.join(',')}` : '/podborka';
}

// Порядок и номера строк — как в посте. Закрытое и удалённое остаётся на своём месте пустым:
// человек ищет «третью» — пусть увидит, что её уже нет, а не чужую вакансию под её номером.
export function arrange(ids, items) {
  const open = new Map(items.filter((item) => item.status === 'open').map((item) => [item.id, item]));
  return ids.map((id, i) => ({ n: i + 1, id, item: open.get(id) || null }));
}

// «0555 123 456» — как в посте (localPhone в backend/src/phone.js). Чужой номер — как есть.
export function localPhone(phone) {
  const value = String(phone || '');
  const kg = /^\+?996(\d{3})(\d{3})(\d{3})$/.exec(value.replace(/[^\d+]/g, ''));
  return kg ? `0${kg[1]} ${kg[2]} ${kg[3]}` : value;
}

// Заголовок страницы, он же — заголовок карточки в Threads, Telegram и WhatsApp.
export function podborkaMeta(kind) {
  const orders = kind === 'orders';
  const title = `Номера и условия ${orders ? 'заказов' : 'вакансий'} из поста`;
  return {
    kind: orders ? 'orders' : 'vacancies',
    title,
    h1: orders ? 'Заказы из поста' : 'Вакансии из поста',
    description: 'Позвоните или напишите в WhatsApp напрямую — без регистрации.',
    intro: 'В том же порядке, что в посте. Номер — на кнопке, условия — по нажатию на карточку.',
  };
}
