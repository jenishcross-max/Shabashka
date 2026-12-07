import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { readFilters, remember, savedList, writeFilters } from './listState';

const EMPTY = { total: 0, page: 1, pages: 1 };
// Поиск идёт по мере набора — ждём, пока человек допечатает.
const PAUSE_MS = 250;

// Список с фильтрами в адресе (см. listState.js). load(filters) отдаёт
// { items, total, page, pages }. spec — константа модуля, не объект из рендера.
export function useListPage(spec, load) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams, spec), [searchParams, spec]);
  const key = JSON.stringify(filters);

  // Вернулись «назад» — показываем запомненный список сразу, без загрузки.
  const [back] = useState(() => savedList(location, navigationType));
  const [items, setItems] = useState(back ? back.items : []);
  const [meta, setMeta] = useState(back ? back.meta : EMPTY);
  const [loading, setLoading] = useState(!back);
  const [error, setError] = useState('');
  const ready = useRef(back ? key : null);

  useEffect(() => {
    if (ready.current === key) return undefined;
    ready.current = null;
    setLoading(true);
    setError('');
    let alive = true;
    const handle = setTimeout(() => {
      load(filters)
        .then(({ items, ...rest }) => {
          if (!alive) return;
          setItems(items);
          setMeta(rest);
        })
        .catch((e) => alive && setError(e.message))
        .finally(() => alive && setLoading(false));
    }, PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
    // key — это и есть filters; load от рендера к рендеру не меняется по смыслу.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Место прокрутки: вернулись — встаём на него, уходим — запоминаем. Layout-эффект:
  // он успевает до того, как страница перерисуется под другую.
  const latest = useRef();
  latest.current = { location, items, meta, whole: !loading && !error };
  useLayoutEffect(() => {
    if (back) window.scrollTo(0, back.scrollY);
    return () => {
      const { whole, location: from, ...list } = latest.current;
      if (whole) remember(from, { items: list.items, meta: list.meta, scrollY: window.scrollY });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // replace: фильтры не копятся в истории — «назад» уводит из списка, а не
  // отматывает буквы поиска.
  const change = (patch) => setSearchParams((prev) => writeFilters(prev, spec, patch), { replace: true });

  return { filters, change, items, meta, loading, error };
}
