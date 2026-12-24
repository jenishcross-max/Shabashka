import { useEffect, useState } from 'react';
import { api } from '../api';
import OrderCard from '../components/OrderCard';
import FormatIcon from '../components/FormatIcon';
import CityAutocomplete from '../components/CityAutocomplete';
import { useCities } from '../useCities';
import { useListPage } from '../useListPage';
import { pageList } from '../pagination';
import { SkeletonBox, SkeletonOrderCard } from '../components/Skeleton';
import { useMeta } from '../useMeta';
import { orderWord, vacancyWord } from '../plural';
import { StudentFilter } from '../components/StudentField';
import CrossResults from '../components/CrossResults';
import { CategoryFilter, FiltersButton, FiltersPanel } from '../components/ListFilters';
import Icon from '../components/Icon';
import ListNote from '../components/ListNote';
import WorkSwitcher from '../components/WorkSwitcher';
import QuickFilters, { cityChip } from '../components/QuickFilters';
import { WorkFilter, useWorkCounts, workChip } from '../components/WorkFilter';
import { findWork } from '../serviceWorks';
import { PHONE, useMediaQuery } from '../useMediaQuery';

const SORTS = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'priceDesc', label: 'Дороже' },
  { value: 'priceAsc', label: 'Дешевле' },
];

// Фильтры списка — в адресе (см. listState.js): ссылки с главной и из шапки
// («Онлайн» / «Офлайн») ведут на готовый список, а «назад» с карточки его не
// сбрасывает.
const FILTERS = {
  q: '',
  city: '',
  work: '', // группа или работа из serviceWorks.js
  category: [],
  budgetMin: '',
  budgetMax: '',
  hasBudget: false,
  workFormat: '',
  students: false,
  sort: 'new',
  page: 1,
};

const load = ({ students, ...filters }) =>
  api
    .orders({ ...filters, students: students ? 1 : '', limit: 8 })
    .then(({ orders, ...meta }) => ({ items: orders, ...meta }));

export default function AllOrders() {
  // Тот же заголовок видит робот (SECTIONS в landings.js).
  useMeta(
    'Подработка и разовые заказы в Кыргызстане — Шабашка',
    'Разовые заказы и подработка в Бишкеке и регионах: разнорабочие, грузчики, уборка, ремонт, помощь по дому. Звоните заказчику напрямую, без комиссии.'
  );
  const cities = useCities();
  const phone = useMediaQuery(PHONE);
  const { filters, change, items: orders, meta, loading, error } = useListPage(FILTERS, load);
  const { q, city, work: wantedWork, category: selectedCategories, budgetMin, budgetMax, hasBudget, workFormat, students, sort, page } =
    filters;
  const { group, work: oneWork, label: workLabel } = findWork(wantedWork);
  const work = oneWork || group;
  const [categories, setCategories] = useState([]);
  const [counts, setCounts] = useState(null);
  const workCounts = useWorkCounts('orders');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [studentCount, setStudentCount] = useState(0);
  // Рядом с фильтром — сколько всего для студентов: с ним выходят и вакансии
  // (см. CrossResults), а ноль у одних подработок читали как «работы нет».
  const [studentVacancies, setStudentVacancies] = useState(0);
  // Сколько нашлось в вакансиях по тому же поиску — для строки над пустым списком.
  const [crossTotal, setCrossTotal] = useState(null);

  const setWorkFormat = (value) => change({ workFormat: value });

  useEffect(() => {
    // Без .catch холодный старт сервера сыпал «Uncaught (in promise)» в консоль.
    api.categories().then(({ categories }) => setCategories(categories)).catch(() => {});
    api
      .vacancyCategoryCounts()
      .then(({ students }) => setStudentVacancies(students || 0))
      .catch(() => {});
  }, []);

  // С «Для студентов» числа у категорий — тоже только студенческие.
  // Быстро щёлкнули фильтр туда-обратно — старый ответ не должен затереть новый.
  useEffect(() => {
    let alive = true;
    api
      .categoryCounts(students)
      .then(({ counts, students: n }) => {
        if (!alive) return;
        setCounts(counts);
        setStudentCount(n || 0);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [students]);

  function toggleCategory(c) {
    const has = selectedCategories.includes(c);
    change({ category: has ? selectedCategories.filter((x) => x !== c) : [...selectedCategories, c] });
  }

  function goToPage(p) {
    document.activeElement?.blur();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    change({ page: p });
  }

  const activeFilters =
    selectedCategories.length + (work ? 1 : 0) + (workFormat ? 1 : 0) + (budgetMin || budgetMax ? 1 : 0) + (hasBudget ? 1 : 0);
  const resetFilters = () => change({ work: '', category: [], budgetMin: '', budgetMax: '', hasBudget: false, workFormat: '' });

  const query = q.trim();
  function emptyText() {
    if (!query && !students && !work) return 'Пока нет заказов по этим фильтрам.';
    const what = `Подработок${students ? ' для студентов' : ''}${work ? ` «${workLabel}»` : ''}${query ? ` по запросу «${query}»` : ''} сейчас нет`;
    if (crossTotal > 0) return `${what} — зато есть ${crossTotal} ${vacancyWord(crossTotal)}:`;
    if (crossTotal === 0) return `${what}. Попробуйте другое слово или уберите фильтры.`;
    return `${what}.`;
  }

  const studentFilter = (
    <StudentFilter
      checked={students}
      count={studentCount + studentVacancies}
      onChange={(v) => change({ students: v })}
    />
  );

  // На телефоне город — в панели «Фильтры», а над списком — быстрая кнопка с ним.
  const cityField = (
    <CityAutocomplete placeholder="Город" cities={cities} value={city} onChange={(v) => change({ city: v })} />
  );

  return (
    <div>
      <header className="list-top">
        <WorkSwitcher />
        <h1>Подработка</h1>
        <section className="orders-search-strip">
          <Icon name="search" size={22} />
          <input
            type="search"
            aria-label="Поиск по заказам…"
            placeholder={phone ? 'Что умеете делать?' : 'Поиск по заказам…'}
            value={q}
            onChange={(e) => change({ q: e.target.value })}
          />
          {phone ? (
            <FiltersButton active={activeFilters} onClick={() => setFiltersOpen(true)} />
          ) : (
            <>
              {cityField}
              <button type="button" onClick={() => change({})}>
                Найти
              </button>
            </>
          )}
        </section>
        {phone && (
          <QuickFilters
            items={[
              cityChip(city, change),
              workChip(work, change, () => setFiltersOpen(true)),
              { label: 'Студентам', count: studentCount + studentVacancies, active: students, onClick: () => change({ students: !students }) },
              { label: 'С суммой', active: hasBudget, onClick: () => change({ hasBudget: !hasBudget }) },
              {
                label: 'Онлайн',
                active: workFormat === 'online',
                onClick: () => setWorkFormat(workFormat === 'online' ? '' : 'online'),
              },
            ]}
          />
        )}
      </header>

      <div className="orders-layout">
        <FiltersPanel
          phone={phone}
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          onReset={resetFilters}
          active={activeFilters}
          total={meta.total}
          word={orderWord}
        >
          {phone ? (
            <div className="admin-card">
              <h3 className="filter-heading">Город</h3>
              {cityField}
            </div>
          ) : (
            studentFilter
          )}
          <WorkFilter counts={workCounts} value={work} onChange={(value) => change({ work: value })} />
          <div className="admin-card">
            <h3 className="filter-heading">Формат работы</h3>
            <div className="format-toggle">
              <label className={`format-option${workFormat === '' ? ' active' : ''}`}>
                <input type="radio" name="workFormat" checked={workFormat === ''} onChange={() => setWorkFormat('')} />
                <FormatIcon name="all" />
                Все
              </label>
              <label className={`format-option${workFormat === 'offline' ? ' active' : ''}`}>
                <input
                  type="radio"
                  name="workFormat"
                  checked={workFormat === 'offline'}
                  onChange={() => setWorkFormat('offline')}
                />
                <FormatIcon name="offline" />
                Офлайн
              </label>
              <label className={`format-option${workFormat === 'online' ? ' active' : ''}`}>
                <input
                  type="radio"
                  name="workFormat"
                  checked={workFormat === 'online'}
                  onChange={() => setWorkFormat('online')}
                />
                <FormatIcon name="online" />
                Онлайн
              </label>
            </div>
          </div>
          <CategoryFilter
            categories={categories}
            counts={counts}
            selected={selectedCategories}
            onToggle={toggleCategory}
          />
          <div className="admin-card">
            <h3 className="filter-heading">Бюджет, сом</h3>
            <div className="filter-budget-row">
              <input
                placeholder="от"
                type="number"
                min="0"
                value={budgetMin}
                onChange={(e) => change({ budgetMin: e.target.value })}
              />
              <input
                placeholder="до"
                type="number"
                min="0"
                value={budgetMax}
                onChange={(e) => change({ budgetMax: e.target.value })}
              />
            </div>
            <label className="filter-checkbox">
              <input
                type="checkbox"
                checked={hasBudget}
                onChange={(e) => change({ hasBudget: e.target.checked })}
              />
              Только с бюджетом
            </label>
          </div>
        </FiltersPanel>

        <div>
          {/* «0 заказов» крупно наверху читался как «работы нет» — при пустом
              списке вместо него строка ниже, с подсказкой, где искать. */}
          {(loading || meta.total > 0) && (
            <div className="orders-results-head">
              <span>
                {loading ? (
                  <SkeletonBox width={90} height={14} />
                ) : (
                  <>
                    <strong>{meta.total}</strong> {orderWord(meta.total)}
                  </>
                )}
              </span>
              <select className="sort-select" value={sort} onChange={(e) => change({ sort: e.target.value })}>
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {error && <p className="status-msg error">{error}</p>}
          {!loading && !error && orders.length === 0 && <p className="status-msg">{emptyText()}</p>}

          <div className="order-grid orders-grid-2col">
            {loading && Array.from({ length: 8 }).map((_, i) => <SkeletonOrderCard key={i} />)}
            {!loading && orders.map((order) => <OrderCard key={order.id} order={order} />)}
          </div>

          {!loading && meta.total > 0 && <ListNote />}

          {meta.pages > 1 && (
            <div className="pagination">
              <button disabled={page <= 1} onClick={() => goToPage(Math.max(1, page - 1))} aria-label="Предыдущая страница">
                ←
              </button>
              {pageList(page, meta.pages).map((p, i) =>
                p === '…' ? (
                  <span key={`e${i}`} className="pagination-ellipsis">
                    …
                  </span>
                ) : (
                  <button key={p} className={p === page ? 'active' : ''} aria-current={p === page ? 'page' : undefined} onClick={() => goToPage(p)}>
                    {p}
                  </button>
                )
              )}
              <button disabled={page >= meta.pages} onClick={() => goToPage(Math.min(meta.pages, page + 1))} aria-label="Следующая страница">
                →
              </button>
            </div>
          )}

          <CrossResults
            kind="vacancies"
            q={q}
            city={city}
            students={students}
            work={work}
            alone={!loading && !error && orders.length === 0}
            onTotal={setCrossTotal}
          />
        </div>
      </div>
    </div>
  );
}
