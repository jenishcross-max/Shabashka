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
};

export const artFor = (category) => PROFESSION_ART[category] || PROFESSION_ART['Другое'];

// Восемь профессий на главной — по числу открытых вакансий на 15 декабря 2026. Порядок
// постоянный: переставлять плитки, когда придут числа, — значит сдвинуть их под пальцем.
export const HOME_PROFESSIONS = [
  { category: 'Общепит', label: 'Общепит' },
  { category: 'Продажи', label: 'Продажи' },
  { category: 'Швейный цех', label: 'Швейный' },
  { category: 'Стройка и разнорабочие', label: 'Стройка' },
  { category: 'Водители и курьеры', label: 'Водители' },
  { category: 'Уборка', label: 'Уборка' },
  { category: 'Автомойка, СТО и АЗС', label: 'Автомойка' },
  { category: 'Склад и грузчики', label: 'Склад' },
];
