const { phonesIn, contactPhone, normalizePhone, localPhone } = require('../phone');

// Номер карточки — только тот, что стоит в самом объявлении.
//
// Объявление пересказывает модель, и номер до 21 декабря 2026 брали из её пересказа, не сверяя с
// текстом. Владелец: «люди часто пишут, что номера неправильные». Ошибались мы трижды: цифра
// потеряна при переписывании, из «звонить… ватсап…» взят номер без WhatsApp (а кнопка в карточке —
// WhatsApp), и номер, которого нет вовсе: автор не дописал его, а бот склеил с соседними цифрами.

// Сколько цифр надо поправить, чтобы из одного номера вышел другой: замена, пропуск, лишняя.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

// Опечатка модели: номер из текста, до которого одна-две цифры, и такой один.
function nearest(phone, phones) {
  const close = phones.filter((p) => distance(p, phone) <= 2);
  return close.length === 1 ? close[0] : null;
}

const digitsOf = (value) => String(value ?? '').replace(/\D/g, '');

// Второй номер — в описание: не ответят по первому, человек позвонит по другому. «Тел.» понятно и
// по-русски, и по-кыргызски.
function withOthers(description, others) {
  const there = new Set(phonesIn(description, { foreign: true }));
  const missing = others.filter((phone) => !there.has(phone));
  return missing.length ? `${description || ''}\nТел.: ${missing.map(localPhone).join(', ')}`.trim() : description;
}

// listings — разобранные объявления из одного сообщения, text — само сообщение.
// foreign — реклама: годится и номер +7 (см. normalizePhone).
function settlePhones(listings, text, { foreign = false } = {}) {
  const phones = phonesIn(text, { foreign });
  const real = listings.filter((l) => l.is_listing).length;
  const settle = (l) => {
    if (!l.is_listing) return l;
    // Номер на всё сообщение один — он у каждого объявления в нём: работодатель перечисляет три
    // вакансии и ставит «Ватсап: 0500…» в самом конце.
    if (phones.length === 1) return { ...l, phone: phones[0] };
    // Записан так, что мы его не узнали, а модель узнала, — верим, если эти цифры в тексте есть.
    if (!phones.length) {
      const said = normalizePhone(l.phone, { foreign });
      return { ...l, phone: said && digitsOf(text).includes(said.slice(-9)) ? said : null };
    }
    if (real === 1) {
      const said = l.phone && (phones.includes(l.phone) ? l.phone : nearest(l.phone, phones));
      const phone = contactPhone(text, { foreign, prefer: said });
      return { ...l, phone, description: withOthers(l.description, phones.filter((p) => p !== phone)) };
    }
    // Объявлений и номеров несколько: какой чей, знает только модель. Не назвала — не гадаем.
    if (!l.phone || phones.includes(l.phone)) return l;
    return { ...l, phone: nearest(l.phone, phones) };
  };
  return listings.map(settle);
}

module.exports = { settlePhones };
