import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useCities } from '../useCities';
import { useMeta } from '../useMeta';
import { findWork } from '../serviceWorks';
import { ratingLine, serviceWord } from '../services';
import { CATEGORY_LABELS } from '../ads';
import { plural } from '../plural';
import Avatar from '../components/Avatar';
import CityAutocomplete from '../components/CityAutocomplete';
import ServiceTabs from '../components/ServiceTabs';
import { SkeletonBox, SkeletonOrderCard } from '../components/Skeleton';
import { Stars } from '../components/Stars';
import { WorkSelect } from '../components/WorkFilter';

const FILTER_KEYS = ['work', 'city', 'q'];

// База мастеров: лицо, имя, оценка и чем занимается (backend/src/mastersRepo.js).
export default function Masters() {
  useMeta(
    'Мастера Бишкека и Кыргызстана с отзывами и ценами — Шабашка',
    'Строители, сантехники, электрики, грузчики: фото работ, цены и отзывы заказчиков на странице каждого мастера.'
  );
  const cities = useCities();
  const [searchParams, setSearchParams] = useSearchParams();
  const [masters, setMasters] = useState([]);
  const [meta, setMeta] = useState({ total: 0, pages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [wanted, city, q] = FILTER_KEYS.map((key) => searchParams.get(key) || '');
  const { group, work: only, label } = findWork(wanted);
  const work = only || group;
  const [inputs, setInputs] = useState({ q, city });
  useEffect(() => setInputs({ q, city }), [q, city]);
  useEffect(() => setPage(1), [work, city, q]);

  // Ответ на прежние фильтры может прийти позже нового — его просто не берём.
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api
      .masters({ work, city, q, page })
      .then((data) => {
        if (!current) return;
        setMasters((list) => (page > 1 ? [...list, ...data.masters] : data.masters));
        setMeta({ total: data.total, pages: data.pages });
      })
      .catch((e) => current && setError(e.message))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [work, city, q, page]);

  function applyFilters(next) {
    const merged = { work, city, q, ...next };
    setSearchParams(Object.fromEntries(FILTER_KEYS.filter((key) => merged[key]).map((key) => [key, merged[key]])));
  }

  function submit(e) {
    e.preventDefault();
    applyFilters({ q: inputs.q.trim(), city: inputs.city.trim() });
  }

  const first = loading && page === 1;

  return (
    <div>
      <header className="list-top">
        <div className="tasks-head">
          <div>
            <h1>Мастера</h1>
            <p className="tasks-lead">Смотрите работы, цены и отзывы, прежде чем звать человека домой.</p>
          </div>
          <div className="tasks-head-actions">
            <Link to="/uslugi/new" className="cta">
              + Стать мастером
            </Link>
          </div>
        </div>
        <ServiceTabs />
        <form className="tasks-filters service-filters master-filters" onSubmit={submit}>
          <WorkSelect value={work} onChange={(value) => applyFilters({ work: value })} />
          <input
            type="search"
            aria-label="Имя мастера или работа"
            placeholder="Имя или работа"
            value={inputs.q}
            onChange={(e) => setInputs((f) => ({ ...f, q: e.target.value }))}
          />
          <CityAutocomplete
            placeholder="Город"
            cities={cities}
            value={inputs.city}
            onChange={(v) => setInputs((f) => ({ ...f, city: v }))}
          />
          <button type="submit">Найти</button>
        </form>
      </header>

      {(first || meta.total > 0) && (
        <div className="orders-results-head">
          <span>
            {first ? (
              <SkeletonBox width={90} height={14} />
            ) : (
              <>
                <strong>{meta.total}</strong> {plural(meta.total, 'мастер', 'мастера', 'мастеров')}
              </>
            )}
          </span>
        </div>
      )}
      {error && <p className="status-msg error">{error}</p>}
      {!loading && !error && masters.length === 0 && (
        <p className="status-msg">
          {label ? `${label}: мастеров пока нет.` : city || q ? 'По этим фильтрам мастеров пока нет.' : 'Мастеров пока нет. Станьте первым.'}
        </p>
      )}

      <div className="order-grid">
        {first && Array.from({ length: 6 }).map((_, i) => <SkeletonOrderCard key={i} />)}
        {!first &&
          masters.map((master) => (
            <div key={master.id} className="order-card">
              <Avatar name={master.name} photo={master.photo} size={64} />
              <div className="order-card-body">
                <h3>
                  <Link to={`/mastera/${master.id}`} className="order-card-link">
                    {master.name}
                  </Link>
                </h3>
                <span className="order-card-meta master-rating">
                  {master.reviews > 0 && <Stars value={master.rating} size={15} />} {ratingLine(master)}
                </span>
                <span className="order-card-meta">{master.categories.map((id) => CATEGORY_LABELS[id]).join(', ')}</span>
                <span className="order-card-meta">
                  {[master.city, master.address].filter(Boolean).join(', ')}, {master.services} {serviceWord(master.services)}
                </span>
              </div>
            </div>
          ))}
      </div>
      {page < meta.pages && (
        <div className="pagination">
          <button type="button" disabled={loading} onClick={() => setPage(page + 1)}>
            {loading ? 'Загружаем…' : 'Показать ещё'}
          </button>
        </div>
      )}
    </div>
  );
}
