// Группы и виды работ: коды, названия, за что обычно цена. Копия списка с сервера без слов для поиска
// (backend/src/serviceWorks.js), сверяет test/services.test.js: там поменяли — поменяйте и здесь.
export const GROUPS = [
  ['repair', 'Ремонт и отделка', [
    ['putty', 'Шпаклёвка', 'm2'],
    ['plaster', 'Штукатурка', 'm2'],
    ['paint', 'Покраска и побелка', 'm2'],
    ['wallpaper', 'Обои', 'm2'],
    ['tile', 'Плитка и кафель', 'm2'],
    ['screed', 'Стяжка и наливной пол', 'm2'],
    ['floor', 'Ламинат и линолеум', 'm2'],
    ['drywall', 'Гипсокартон', 'm2'],
    ['ceiling', 'Натяжные потолки', 'm2'],
    ['decor', 'Декоративная отделка', 'm2'],
    ['panels', 'Стеновые панели', 'm2'],
    ['sanding', 'Шлифовка', 'm2'],
    ['bathroom', 'Ванная под ключ', 'total'],
    ['insulation', 'Утепление', 'm2'],
    ['demolition', 'Демонтаж', 'm2'],
    ['turnkey', 'Ремонт под ключ', 'm2'],
    ['interior', 'Дизайн интерьера', 'm2'],
  ]],
  ['build', 'Стройка', [
    ['masonry', 'Кладка кирпича и блоков', 'm2'],
    ['concrete', 'Бетон и фундамент', 'm2'],
    ['roof', 'Крыша', 'm2'],
    ['facade', 'Фасад', 'm2'],
    ['welding', 'Сварка', 'meter'],
    ['fence', 'Заборы, ворота, навесы', 'meter'],
    ['paving', 'Брусчатка и асфальт', 'm2'],
    ['stone', 'Гранит и камень', 'm2'],
    ['digging', 'Копка и траншеи', 'meter'],
    ['house', 'Дома под ключ', 'm2'],
    ['stove', 'Печи, очок, дымоходы', 'total'],
    ['stairs', 'Лестницы и перила', 'total'],
    ['cutting', 'Алмазная резка и сверление', 'point'],
    ['vent', 'Вентиляция и жесть', 'meter'],
    ['height', 'Высотные работы', 'day'],
    ['toolrent', 'Аренда инструмента и лесов', 'day'],
    ['helper', 'Разнорабочие', 'day'],
  ]],
  ['plumbing', 'Сантехника', [
    ['faucet', 'Смесители и раковины', 'piece'],
    ['toilet', 'Унитазы', 'piece'],
    ['bath', 'Ванны и душевые', 'piece'],
    ['pipes', 'Трубы и счётчики воды', 'point'],
    ['sewer', 'Канализация и засоры', 'total'],
    ['heating', 'Отопление и тёплый пол', 'point'],
    ['gas', 'Газ и газовые котлы', 'total'],
    ['boiler', 'Водонагреватели', 'piece'],
    ['pump', 'Насосы и скважины', 'meter'],
  ]],
  ['electric', 'Электрика', [
    ['sockets', 'Розетки и выключатели', 'point'],
    ['wiring', 'Проводка и кабель', 'meter'],
    ['lights', 'Люстры и освещение', 'piece'],
    ['panel', 'Щитки и автоматы', 'piece'],
    ['cctv', 'Видеонаблюдение', 'piece'],
    ['internet', 'Интернет и антенны', 'total'],
  ]],
  ['furniture', 'Окна, двери, мебель', [
    ['windows', 'Окна и балконы', 'piece'],
    ['doors', 'Двери и замки', 'piece'],
    ['assembly', 'Сборка мебели', 'piece'],
    ['custom', 'Мебель на заказ', 'total'],
    ['upholstery', 'Перетяжка мебели', 'piece'],
    ['handyman', 'Мелкие работы, муж на час', 'hour'],
  ]],
  ['appliance', 'Ремонт техники', [
    ['washer', 'Ремонт стиральных машин', 'piece'],
    ['fridge', 'Ремонт холодильников', 'piece'],
    ['ac', 'Кондиционеры', 'piece'],
    ['tv', 'Ремонт телевизоров', 'piece'],
    ['stoves', 'Плиты, духовки, посудомойки', 'piece'],
    ['phones', 'Ремонт телефонов', 'piece'],
    ['smalltech', 'Ремонт инструмента и мелкой техники', 'piece'],
    ['computers', 'Ремонт компьютеров и ноутбуков', 'piece'],
  ]],
  ['cargo', 'Перевозки и спецтехника', [
    ['truck', 'Грузовое такси', 'trip'],
    ['moving', 'Переезды', 'total'],
    ['loaders', 'Грузчики', 'hour'],
    ['longhaul', 'Межгород', 'trip'],
    ['delivery', 'Доставка и курьеры', 'trip'],
    ['trash', 'Вывоз мусора', 'trip'],
    ['tow', 'Эвакуатор', 'trip'],
    ['machines', 'Спецтехника', 'hour'],
    ['driver', 'Такси и трансфер', 'trip'],
  ]],
  ['cleaning', 'Уборка', [
    ['flat', 'Уборка квартир и домов', 'total'],
    ['afterbuild', 'Уборка после ремонта', 'm2'],
    ['offices', 'Уборка офисов и подъездов', 'month'],
    ['winwash', 'Мойка окон', 'piece'],
    ['drycleaning', 'Химчистка мебели', 'piece'],
    ['carpets', 'Стирка ковров и тошоков', 'm2'],
    ['laundry', 'Стирка и глажка', 'total'],
    ['pests', 'Дезинфекция', 'm2'],
  ]],
  ['auto', 'Авто', [
    ['carrepair', 'Ремонт авто', 'total'],
    ['carelectric', 'Автоэлектрик', 'total'],
    ['carbody', 'Кузов и покраска авто', 'piece'],
    ['tires', 'Шиномонтаж', 'piece'],
    ['carwash', 'Мойка и химчистка авто', 'total'],
    ['carinterior', 'Перетяжка салона', 'total'],
    ['carkeys', 'Автоключи и вскрытие', 'piece'],
    ['lpg', 'ГБО', 'total'],
    ['tint', 'Тонировка и плёнка', 'total'],
  ]],
  ['garden', 'Двор и сад', [
    ['trees', 'Спил деревьев и дрова', 'piece'],
    ['lawn', 'Газон и покос травы', 'm2'],
    ['dig', 'Вскопать огород', 'm2'],
    ['landscape', 'Посадка и ландшафт', 'total'],
    ['watering', 'Полив и арыки', 'meter'],
    ['yard', 'Уборка двора и снега', 'total'],
  ]],
  ['beauty', 'Красота и массаж', [
    ['nails', 'Маникюр и педикюр', 'total'],
    ['haircut', 'Стрижки и укладка', 'total'],
    ['haircolor', 'Окрашивание волос', 'total'],
    ['brows', 'Брови и ресницы', 'total'],
    ['makeup', 'Макияж', 'total'],
    ['epilation', 'Эпиляция', 'total'],
    ['massage', 'Массаж', 'hour'],
    ['cosmetology', 'Косметолог', 'total'],
    ['tattoo', 'Тату и перманент', 'total'],
  ]],
  ['care', 'Няни, сиделки, питомцы', [
    ['nanny', 'Няня', 'hour'],
    ['caregiver', 'Сиделка', 'day'],
    ['housekeeper', 'Домработница', 'day'],
    ['pets', 'Выгул и стрижка животных', 'total'],
  ]],
  ['lessons', 'Репетиторы и курсы', [
    ['math', 'Математика и физика', 'hour'],
    ['english', 'Английский язык', 'hour'],
    ['russian', 'Русский язык', 'hour'],
    ['kyrgyz', 'Кыргызский язык', 'hour'],
    ['languages', 'Другие языки', 'hour'],
    ['primary', 'Начальная школа', 'hour'],
    ['ort', 'Подготовка к ОРТ', 'hour'],
    ['coding', 'Компьютер и программирование', 'hour'],
    ['arts', 'Музыка, танцы, рисование', 'hour'],
    ['driving', 'Автоинструктор', 'hour'],
    ['sport', 'Фитнес и тренер', 'hour'],
  ]],
  ['events', 'Праздники и фото', [
    ['photo', 'Фотограф', 'hour'],
    ['video', 'Видеосъёмка', 'hour'],
    ['host', 'Ведущий и тамада', 'total'],
    ['animators', 'Аниматоры и Дед Мороз', 'hour'],
    ['music', 'Музыка и диджей', 'hour'],
    ['balloons', 'Шары, цветы, оформление', 'total'],
    ['cook', 'Повар на дом и банкет', 'total'],
    ['cakes', 'Торты и выпечка на заказ', 'piece'],
  ]],
  ['sewing', 'Пошив и ремонт вещей', [
    ['tailor', 'Пошив одежды', 'piece'],
    ['alter', 'Ремонт одежды', 'piece'],
    ['curtains', 'Шторы', 'piece'],
    ['shoes', 'Ремонт обуви и сумок', 'piece'],
    ['jewelry', 'Ремонт часов и украшений', 'piece'],
  ]],
  ['digital', 'Сайты, дизайн, реклама', [
    ['web', 'Сайты и боты', 'total'],
    ['design', 'Логотипы и дизайн', 'piece'],
    ['smm', 'Ведение соцсетей', 'month'],
    ['ads', 'Реклама и таргет', 'month'],
    ['videoedit', 'Монтаж видео', 'piece'],
    ['texts', 'Тексты и набор', 'piece'],
    ['print', 'Печать и вывески', 'piece'],
  ]],
  ['office', 'Документы и бизнес', [
    ['accounting', 'Бухгалтер', 'month'],
    ['legal', 'Юрист', 'hour'],
    ['translate', 'Переводчик', 'piece'],
    ['realty', 'Риелтор и оценка', 'total'],
  ]],
  ['other', 'Другое', []],
];

const BY_CODE = new Map(
  GROUPS.flatMap(([group, groupLabel, works]) => [
    [group, { group, work: '', label: groupLabel }],
    ...works.map(([work, label]) => [work, { group, work, label }]),
  ])
);
// Что стоит в адресе (?work=): группа или работа. Чужое слово — как будто ничего не выбрали.
export const findWork = (value) => BY_CODE.get(value) || { group: '', work: '', label: '' };
export const worksOf = (group) => GROUPS.find(([id]) => id === group)?.[2] || [];

// Для «Вида работы» в заказах и вакансиях: только те, где сейчас что-то есть. Выбранное остаётся в списке, даже
// если объявление успели закрыть, — иначе его не снять. counts — null, пока не пришли.
export function workOptions(counts, selected = '') {
  const shown = (code) => (counts?.[code] || 0) > 0 || code === selected;
  return GROUPS.map(([id, label, works]) => ({ id, label, count: counts?.[id] || 0, works: works.filter(([code]) => shown(code)).map(([code, name]) => ({ code, label: name, count: counts?.[code] || 0 })) }))
    .filter(({ id, works }) => shown(id) || works.length)
    .sort((a, b) => b.count - a.count);
}

// Под названием группы — что в неё входит: «Шпаклёвка, штукатурка, покраска и побелка».
export const groupHint = (works) => {
  const names = works.slice(0, 3).map(([, label]) => label).join(', ');
  return names && names[0] + names.slice(1).toLowerCase();
};
