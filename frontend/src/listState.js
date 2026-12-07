// Состояние списка (вакансии, подработка): фильтры и страница — в адресе, а сам
// список с местом прокрутки — в памяти вкладки. Благодаря этому «назад» с карточки
// возвращает туда, откуда ушли, а не на первую страницу без фильтров (ревью
// 3 декабря 2026: вакансий 88 страниц по 8). React здесь нет — он в useListPage.js.
//
// spec — фильтры списка со значениями по умолчанию: строка, флажок, список
// (category) или номер страницы (page). Тип берётся из значения по умолчанию.

export function readFilters(params, spec) {
  return Object.fromEntries(
    Object.entries(spec).map(([key, fallback]) => {
      if (Array.isArray(fallback)) return [key, params.getAll(key).filter(Boolean)];
      if (typeof fallback === 'boolean') return [key, params.get(key) === '1'];
      if (typeof fallback === 'number') return [key, Math.max(1, parseInt(params.get(key), 10) || fallback)];
      return [key, params.get(key) || fallback];
    })
  );
}

// Новый адрес: patch — что изменилось. Остальные параметры (метка площадки ?s=)
// остаются; значения по умолчанию в адрес не пишем — он короче и без дублей.
// Сменился фильтр — список снова с первой страницы.
export function writeFilters(params, spec, patch) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries({ page: 1, ...patch })) {
    if (!(key in spec)) continue;
    next.delete(key);
    if (Array.isArray(value)) value.forEach((v) => next.append(key, v));
    else if (value === true) next.set(key, '1');
    else if (value && value !== spec[key]) next.set(key, String(value));
  }
  return next;
}

// Старше — загружаем заново: за это время в списке появились новые.
export const SAVED_FOR_MS = 10 * 60 * 1000;
const MAX_SAVED = 20;

const saved = new Map(); // адрес списка → { items, meta, scrollY, at }
const last = new Map(); // раздел → адрес, с которого из него ушли

const urlOf = ({ pathname, search }) => pathname + search;

export function remember(location, state, now = Date.now()) {
  const url = urlOf(location);
  saved.delete(url);
  saved.set(url, { ...state, at: now });
  if (saved.size > MAX_SAVED) saved.delete(saved.keys().next().value);
  last.set(location.pathname, url);
}

// Запомненный список — только для «назад» (POP) и ссылок со state.restore
// («← Ко всем вакансиям»). По обычной ссылке человек ждёт список с начала.
export function savedList(location, navigationType, now = Date.now()) {
  if (navigationType !== 'POP' && !location.state?.restore) return null;
  const entry = saved.get(urlOf(location));
  return entry && now - entry.at <= SAVED_FOR_MS ? entry : null;
}

// Куда ведёт «← Ко всем вакансиям»: в тот же список, из которого пришли.
export const lastList = (pathname) => last.get(pathname) || pathname;
