import { useEffect, useState } from 'react';
import { api } from '../api';
import VacancyCard from '../components/VacancyCard';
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
import SubscribeButton from '../components/SubscribeButton';
import ChannelButton from '../components/ChannelButton';
import GroupButtons, { fromWhatsapp } from '../components/GroupButtons';
import QuickFilters, { cityChip } from '../components/QuickFilters';
import { WorkFilter, useWorkCounts, workChip } from '../components/WorkFilter';
import { findWork } from '../serviceWorks';
import { PHONE, useMediaQuery } from '../useMediaQuery';

const SORTS = [
  { value: 'new', label: 'Сначала новые' },
  { value: 'salaryDesc', label: 'Зарплата: больше' },
  { value: 'salaryAsc', label: 'Зарплата: меньше' },
];

// Фильтры списка — в адресе (см. listState.js): ссылки с главной и из шапки
// ведут на готовый список, а «назад» с карточки его не сбрасывает.
const FILTERS = { q: '', city: '', work: '', category: [], employmentType: '', experience: '', students: false, sort: 'new', page: 1 };

const load = ({ students, ...filters }) =>
  api
    .vacancies({ ...filters, students: students ? 1 : '', limit: 8 })
    .then(({ vacancies, ...meta }) => ({ items: vacancies, ...meta }));

export default function Vacancies() {
  // Тот же заголовок видит робот (SECTIONS в landings.js).
  useMeta(
    'Вакансии в Бишкеке и Кыргызстане — свежие каждый день — Шабашка',
    'Все открытые вакансии Кыргызстана: официанты, продавцы, повара, швеи, водители, грузчики. Новые каждый день, фильтр по городу и профессии, отклик напрямую.'
  );
  const cities = useCities();
  const phone = useMediaQuery(PHONE);
  const { filters, change, items: vacancies, meta, loading, error } = useListPage(FILTERS, load);
  const { q, city, work: wantedWork, category: selectedCategories, employmentType, experience, students, sort, page } = filters;
  const { group, work: oneWork, label: workLabel } = findWork(wantedWork);
  const work = oneWork || group; // группа или работа из serviceWorks.js
  const [categories, setCategories] = useState([]);
  const [counts, setCounts] = useState(null);
  const [employmentTypes, setEmploymentTypes] = useState([]);
  const workCounts = useWorkCounts('vacancies');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [studentCount, setStudentCount] = useState(0);
  // Число у фильтра — вместе с подработками: с ним выходят и они (CrossResults).
  const [studentOrders, setStudentOrders] = useState(0);
  // Сколько нашлось в подработке по тому же поиску — для строки над пустым списком.
  const [crossTotal, setCrossTotal] = useState(null);

  useEffect(() => {
    // Без .catch холодный старт сервера сыпал «Uncaught (in promise)» в консоль.
    api.categories().then(({ categories }) => setCategories(categories)).catch(() => {});
    api
      .categoryCounts()
      .then(({ students }) => setStudentOrders(students || 0))
      .catch(() => {});
    api
      .employmentTypes()
      .then(({ employmentTypes }) => setEmploymentTypes(employmentTypes))
      .catch(() => {});
  }, []);

  // С «Для студентов» числа у категорий — тоже только студенческие.
  // Быстро щёлкнули фильтр туда-обратно — старый ответ не должен затереть новый.
  useEffect(() => {
    let alive = true;
    api
      .vacancyCategoryCounts(students)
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

  const activeFilters = selectedCategories.length + (work ? 1 : 0) + (employmentType ? 1 : 0) + (experience ? 1 : 0);
  const resetFilters = () => change({ work: '', category: [], employmentType: '', experience: '' });

  const query = q.trim();
  function emptyText() {
    if (!query && !students && !work) return 'Пока нет вакансий по этим фильтрам.';
    const what = `Вакансий${students ? ' для студентов' : ''}${work ? ` «${workLabel}»` : ''}${query ? ` по запросу «${query}»` : ''} сейчас нет`;
    if (crossTotal > 0) return `${what} — зато есть ${crossTotal} ${orderWord(crossTotal)} на подработку:`;
    if (crossTotal === 0) return `${what}. Попробуйте другое слово или уберите фильтры.`;
    return `${what}.`;
  }

  const studentFilter = (
    <StudentFilter
      checked={students}
      count={studentCount + studentOrders}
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
        <h1>Вакансии</h1>
        <section className="orders-search-strip">
          <Icon name="search" size={22} />
          <input
            type="search"
            aria-label="Поиск по вакансиям…"
            placeholder={phone ? 'Профессия или слово' : 'Поиск по вакансиям…'}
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
              { label: 'Студентам', count: studentCount + studentOrders, active: students, onClick: () => change({ students: !students }) },
              {
                label: 'Без опыта',
                active: experience === 'no_experience',
                onClick: () => change({ experience: experience === 'no_experience' ? '' : 'no_experience' }),
              },
              {
                label: 'Сменный график',
                active: employmentType === 'shift',
                onClick: () => change({ employmentType: employmentType === 'shift' ? '' : 'shift' }),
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
          word={vacancyWord}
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
          <CategoryFilter
            categories={categories}
            counts={counts}
            selected={selectedCategories}
            onToggle={toggleCategory}
          />
          <div className="admin-card">
            <h3 className="filter-heading">Занятость</h3>
            <div className="filter-checkbox-list">
              <label className="filter-checkbox">
                <input
                  type="radio"
                  name="employment"
                  checked={employmentType === ''}
                  onChange={() => change({ employmentType: '' })}
                />
                Любая
              </label>
              {employmentTypes.map((t) => (
                <label key={t.value} className="filter-checkbox">
                  <input
                    type="radio"
                    name="employment"
                    checked={employmentType === t.value}
                    onChange={() => change({ employmentType: t.value })}
                  />
                  {t.label}
                </label>
              ))}
            </div>
          </div>
          <div className="admin-card">
            <h3 className="filter-heading">Опыт</h3>
            <label className="filter-checkbox">
              <input
                type="checkbox"
                checked={experience === 'no_experience'}
                onChange={(e) => change({ experience: e.target.checked ? 'no_experience' : '' })}
              />
              Можно без опыта
            </label>
          </div>
        </FiltersPanel>

        <div>
          {/* «0 вакансий» крупно наверху читался как «работы нет» — при пустом
              списке вместо него строка ниже, с подсказкой, где искать. */}
          {(loading || meta.total > 0) && (
            <div className="orders-results-head">
              <span>
                {loading ? (
                  <SkeletonBox width={90} height={14} />
                ) : (
                  <>
                    <strong>{meta.total}</strong> {vacancyWord(meta.total)}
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

          {/* Сюда ведёт «Все N вакансий за сутки» из постов Threads — пусть
              новые приходят сами. Выбрана одна профессия — подписка на неё. */}
          <div className="list-subscribe">
            {fromWhatsapp() ? (
              <GroupButtons short={phone} />
            ) : (
              <>
                <SubscribeButton category={selectedCategories.length === 1 ? selectedCategories[0] : null} short={phone} />
                <ChannelButton short={phone} />
              </>
            )}
          </div>

          {error && <p className="status-msg error">{error}</p>}
          {!loading && !error && vacancies.length === 0 && <p className="status-msg">{emptyText()}</p>}

          <div className="order-grid orders-grid-2col">
            {loading && Array.from({ length: 8 }).map((_, i) => <SkeletonOrderCard key={i} />)}
            {!loading && vacancies.map((v) => <VacancyCard key={v.id} vacancy={v} />)}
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
              <button
                disabled={page >= meta.pages}
                onClick={() => goToPage(Math.min(meta.pages, page + 1))}
                aria-label="Следующая страница"
              >
                →
              </button>
            </div>
          )}

          <CrossResults
            kind="orders"
            q={q}
            city={city}
            students={students}
            work={work}
            alone={!loading && !error && vacancies.length === 0}
            onTotal={setCrossTotal}
          />
        </div>
      </div>
    </div>
  );
}
