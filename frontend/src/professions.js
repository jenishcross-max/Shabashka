// Рисунок профессии по категории объявления: файлы — src/art/<id>.svg, показывает их
// components/ProfessionArt.jsx. У каждой категории бэкенда рисунок свой (следит
// test/professions.test.js). Добавили категорию в админке — до рисунка у неё «Другое».
export const PROFESSION_ART = {
  'Общепит': 'food',
  'Продажи': 'shop',
  'Швейный цех': 'sew',
  'Стройка и разнорабочие': 'build',
  'Водители и курьеры': 'drive',
  'Уборка': 'clean',
  'Автомойка, СТО и АЗС': 'wash',
  'Склад и грузчики': 'box',
  'Охрана': 'guard',
  'Офис': 'office',
  'Красота': 'beauty',
  'Ремонт': 'repair',
  'Грузоперевозки': 'truck',
  'Репетиторы': 'study',
  'Электрика': 'electric',
  'Сантехника': 'plumbing',
  'Сад и огород': 'garden',
  'Дизайн': 'design',
  'Программирование и IT': 'code',
  'Переводы': 'translate',
  'Копирайтинг и тексты': 'text',
  'Онлайн-консультации': 'call',
  'Маркетинг и SMM': 'smm',
  'Бухгалтерия онлайн': 'calc',
  'Психология и коучинг': 'talk',
  'Другое': 'other',
};

// Объявлению без фото — рисунок его рубрики (ads.js): серое «Без фото» в каждой второй
// карточке выглядело заброшенным разделом.
export const AD_ART = {
  housing: 'house',
  rest: 'rest',
  transport: 'truck',
  tech: 'tech',
  home: 'repair',
  things: 'wear',
  animals: 'paw',
  other: 'other',
  // Рубрики услуг (services.js).
  repair: 'repair',
  build: 'build',
  plumbing: 'plumbing',
  electric: 'electric',
  cargo: 'truck',
  cleaning: 'clean',
  appliance: 'tech',
  beauty: 'beauty',
  lessons: 'study',
  digital: 'design',
  furniture: 'furniture',
  auto: 'drive',
  garden: 'garden',
  care: 'care',
  events: 'events',
  sewing: 'sew',
  office: 'calc',
};

export const artFor = (category) => PROFESSION_ART[category] || PROFESSION_ART['Другое'];

// Восемь профессий на главной — по числу открытых вакансий на 15 декабря 2026. Порядок
// постоянный: переставлять плитки, когда придут числа, — значит сдвинуть их под пальцем.
// color — фон плаката, рисунок без фона — src/art/cut (следит test/professions.test.js).
export const HOME_PROFESSIONS = [
  { category: 'Общепит', label: 'Общепит', color: '#ffb43b' },
  { category: 'Продажи', label: 'Продажи', color: '#ff8e86' },
  { category: 'Швейный цех', label: 'Швейный', color: '#b9a7f5' },
  { category: 'Стройка и разнорабочие', label: 'Стройка', color: '#ffd84a' },
  { category: 'Водители и курьеры', label: 'Водители', color: '#8cc7ff' },
  { category: 'Уборка', label: 'Уборка', color: '#86dcb0' },
  { category: 'Автомойка, СТО и АЗС', label: 'Автомойка', color: '#7fd6e6' },
  { category: 'Склад и грузчики', label: 'Склад', color: '#f0c48f' },
];
