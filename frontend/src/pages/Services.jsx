import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useCities } from '../useCities';
import { useMeta } from '../useMeta';
import { orderWord, vacancyWord } from '../plural';
import { GROUPS, findWork, groupHint, worksOf } from '../serviceWorks';
import { serviceWord } from '../services';
import CityAutocomplete from '../components/CityAutocomplete';
import FindMaster from '../components/FindMaster';
import MasterInvite from '../components/MasterInvite';
import { AdArt } from '../components/ProfessionArt';
import ServiceCard from '../components/ServiceCard';
import ServiceTabs from '../components/ServiceTabs';
import { SkeletonBox, SkeletonOrderCard } from '../components/Skeleton';
import { useWorkCounts } from '../components/WorkFilter';

const FILTER_KEYS = ['work', 'city', 'q'];
const PAGE = 24;

// Раздел «Услуги»: мастера с ценами за работу (владелец, 23 декабря 2026, docs/plans). Это объявления
// вида service, у каждого своя страница — /ads/:id. ?work= — группа («Ремонт и отделка») или работа («Шпаклёвка»).
export default function Services() {
  useMeta(
    'Услуги мастеров с ценами в Бишкеке и Кыргызстане — Шабашка',
    'Ремонт, сантехника, электрика, перевозки, уборка: цены за метр, час и выезд. Посчитайте сумму и напишите мастеру в WhatsApp.'
  );
  const { user } = useAuth();
  const cities = useCities();
  const [searchParams, setSearchParams] = useSearchParams();
  const [ads, setAds] = useState([]);
  const [meta, setMeta] = useState({ total: 0, pages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [wanted, city, q] = FILTER_KEYS.map((key) => searchParams.get(key) || '');
  const { group, work, label } = findWork(wanted);
  const picked = work || group;
  const [inputs, setInputs] = useState({ q, city });
  useEffect(() => setInputs({ q, city }), [q, city]);
  useEffect(() => setPage(1), [picked, city, q]);

  // На телефоне работы — лентой вбок: выбранная должна быть на экране, а не за его краем.
  const strip = useRef(null);
  useEffect(() => {
    const chip = strip.current?.querySelector('.active');
    if (chip) strip.current.scrollLeft = chip.offsetLeft - strip.current.offsetLeft - 90;
  }, [picked]);

  // Не посчитались — плитки работают и без чисел.
  const counts = useWorkCounts('services');

  // Ответ на прежние фильтры может прийти позже нового — его просто не берём.
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api
      .ads({ kind: 'service', work: picked, city, q, page, limit: PAGE })
      .then((data) => {
        if (!current) return;
        setAds((list) => (page > 1 ? [...list, ...data.ads] : data.ads));
        setMeta({ total: data.total, pages: data.pages });
      })
      .catch((e) => current && setError(e.message))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [picked, city, q, page]);

  function applyFilters(next) {
    const merged = { work: picked, city, q, ...next };
    setSearchParams(Object.fromEntries(FILTER_KEYS.filter((key) => merged[key]).map((key) => [key, merged[key]])));
  }

  function submit(e) {
    e.preventDefault();
    applyFilters({ q: inputs.q.trim(), city: inputs.city.trim() });
  }

  const filtered = Boolean(picked || city || q);
  const first = loading && page === 1;

  return (
    <div>
      <header className="list-top">
        <div className="tasks-head">
          <div>
            <h1>{label || 'Услуги'}</h1>
            <p className="tasks-lead">Мастера с ценами за работу. Посчитайте сумму и напишите в WhatsApp.</p>
          </div>
          <div className="tasks-head-actions">
            {user && (
              <Link to="/my-ads" className="admin-btn-ghost">
                Мои услуги
              </Link>
            )}
            <Link to="/uslugi/new" className="cta">
              + Предложить услугу
            </Link>
          </div>
        </div>

        <ServiceTabs />
        {/* Группу выбрали — в шапке её работы. Пока не выбрали, группы — плитками под шапкой. */}
        {filtered && (
          <div className="ads-kinds" role="group" aria-label="Вид работы" ref={strip}>
            <button type="button" onClick={() => setSearchParams({})}>
              ← Все группы
            </button>
            {group && (
              <button type="button" className={work ? '' : 'active'} aria-pressed={!work} onClick={() => applyFilters({ work: group })}>
                Все работы
              </button>
            )}
            {worksOf(group).map(([code, name]) => (
              <button
                key={code}
                type="button"
                className={work === code ? 'active' : ''}
                aria-pressed={work === code}
                onClick={() => applyFilters({ work: code })}
              >
                {name}
                {counts?.[code] > 0 && <span>{counts[code]}</span>}
              </button>
            ))}
          </div>
        )}

        <form className="tasks-filters service-filters" onSubmit={submit}>
          <input
            type="search"
            aria-label="Какая работа нужна"
            placeholder="Например: шпаклёвка"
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

      {!filtered && <FindMaster short />}

      {!filtered && (
        <nav className="service-groups" aria-label="Группы услуг">
          {GROUPS.map(([id, name, works]) => (
            <Link key={id} to={`/uslugi?work=${id}`} className="service-group">
              <AdArt category={id} />
              <b>
                {name}
                {counts?.[id] > 0 && <span>{counts[id]}</span>}
              </b>
              <small>{groupHint(works)}</small>
            </Link>
          ))}
        </nav>
      )}

      {(first || meta.total > 0) && (
        <div className="orders-results-head">
          <span>
            {first ? (
              <SkeletonBox width={90} height={14} />
            ) : (
              <>
                <strong>{meta.total}</strong> {serviceWord(meta.total)}
              </>
            )}
          </span>
        </div>
      )}

      {error && <p className="status-msg error">{error}</p>}
      {!loading && !error && ads.length === 0 && (
        <p className="status-msg">{label && !city && !q ? `${label}: мастеров пока нет.` : filtered ? 'По этим фильтрам услуг пока нет.' : 'Услуг пока нет. Ваша будет первой.'}</p>
      )}

      <div className="order-grid">
        {first && Array.from({ length: 6 }).map((_, i) => <SkeletonOrderCard key={i} />)}
        {!first && ads.map((ad) => <ServiceCard key={ad.id} ad={ad} />)}
      </div>

      {page < meta.pages && (
        <div className="pagination">
          <button type="button" disabled={loading} onClick={() => setPage(page + 1)}>
            {loading ? 'Загружаем…' : 'Показать ещё'}
          </button>
        </div>
      )}

      {/* Выбирал сам и не нашёл — пусть спросит бот. */}
      {filtered && <FindMaster short work={picked} />}
      {picked && <SameWork work={picked} label={label} />}
      <MasterInvite as="h2" title="Вы мастер?" />
    </div>
  );
}

// Тот, кто сам делает такую работу, ищет не мастера, а заказ. Нет ни заказов, ни вакансий — и блока нет.
function SameWork({ work, label }) {
  const orders = useWorkCounts('orders')?.[work] || 0;
  const vacancies = useWorkCounts('vacancies')?.[work] || 0;
  if (!orders && !vacancies) return null;
  return (
    <section className="same-work">
      <h2>Ищете такую работу?</h2>
      <p>{label}: кто сейчас ищет людей.</p>
      <div>
        {orders > 0 && (
          <Link to={`/orders?work=${work}`} className="admin-btn-ghost">
            {orders} {orderWord(orders)}
          </Link>
        )}
        {vacancies > 0 && (
          <Link to={`/vacancies?work=${work}`} className="admin-btn-ghost">
            {vacancies} {vacancyWord(vacancies)}
          </Link>
        )}
      </div>
    </section>
  );
}
