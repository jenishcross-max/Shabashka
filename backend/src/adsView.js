const storage = require('./photoStorage');
const { worksOf } = require('./serviceWorks');

// Фото объявления в ответах API — пары «путь + ссылка». В базе лежат только
// пути: адрес хранилища может смениться, а пути — нет. Путь нужен форме правки
// (она шлёт его обратно), ссылка — показу. Отдельным модулем, потому что
// объявления отдают и /api/ads, и главная.
const withUrl = (path) => (path ? { path, url: storage.publicUrl(path) } : null);
function withPhotoUrls(ad) {
  return ad && { ...ad, photos: (ad.photos || []).map(withUrl), owner_photo: withUrl(ad.owner_photo) };
}

// Искали шпаклёвку — в списке стоит цена шпаклёвки, а не первой строки прайса. wanted — работы и группы, что
// важнее — раньше.
function workFirst(ad, wanted) {
  const prices = ad.prices || [];
  const of = (row) => worksOf(row.name).flatMap(({ code, group }) => [code, group]);
  const row = wanted.map((one) => prices.find((item) => of(item).includes(one))).find(Boolean);
  return row && row !== prices[0] ? { ...ad, price: row.price, price_unit: row.unit, prices: [row, ...prices.filter((item) => item !== row)] } : ad;
}

module.exports = { withPhotoUrls, withUrl, workFirst };
