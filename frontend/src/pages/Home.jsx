import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '../api';
import DigestTabs from '../components/DigestTabs';
import ListNote from '../components/ListNote';
import OrderCard from '../components/OrderCard';
import VacancyCard from '../components/VacancyCard';
import SubscribeButton from '../components/SubscribeButton';
import ChannelButton from '../components/ChannelButton';
import GroupButtons, { fromWhatsapp } from '../components/GroupButtons';
import LandingLinks from '../components/LandingLinks';
import TaskCard from '../components/TaskCard';
import AdCard from '../components/AdCard';
import CityAutocomplete from '../components/CityAutocomplete';
import Icon from '../components/Icon';
import { PosterArt } from '../components/ProfessionArt';
import { useFavorites } from '../context/FavoritesContext';
import { followerWord, vacancyWord } from '../plural';
import { HOME_PROFESSIONS } from '../professions';
import { PHONE, useMediaQuery } from '../useMediaQuery';
import { SkeletonOrderCard, SkeletonCityPills } from '../components/Skeleton';
import { SOCIALS, SocialGlyph, SocialIcon } from '../components/SocialLinks';

// Поиск с главной — в вакансии, а разовая подработка по тому же слову выходит
// под ними (см. CrossResults). Раньше он вёл только в заказы, а их вдевятеро
// меньше: «продавец» — 0 заказов при 154 вакансиях, и человек уходил.
const searchPath = (q, city = '') => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (city) params.set('city', city);
  return `/vacancies${params.toString() ? `?${params}` : ''}`;
};

// Остальные разделы и частые запросы — кнопками под поиском. Число — только когда есть чем похвалиться:
// «1 задача» выглядит заброшенным разделом, а не живым.
const SECTION_MIN = 10;
const SECTIONS = [
  { to: '/orders', label: 'Подработка', count: 'orders' },
  { to: '/vacancies?experience=no_experience', label: 'Без опыта' },
  { to: '/vacancies?students=1', label: 'Студентам' },
  { to: '/tasks', label: 'Биржа услуг', count: 'tasks' },
  { to: '/ads', label: 'Объявления', count: 'ads' },
];

export default function Home() {
  const navigate = useNavigate();
  const phone = useMediaQuery(PHONE);
  const { keys: favoriteKeys } = useFavorites();
  const [cities, setCities] = useState([]);
  const [orders, setOrders] = useState([]);
  const [vacancies, setVacancies] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [ads, setAds] = useState([]);
  const [digests, setDigests] = useState([]);
  const [counts, setCounts] = useState(null);
  const [categoryCounts, setCategoryCounts] = useState({});
  const [cityCounts, setCityCounts] = useState([]);
  const [instagramFollowers, setInstagramFollowers] = useState(null);
  const [qInput, setQInput] = useState('');
  const [cityInput, setCityInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Всё содержимое главной приходит одним запросом: база далеко, и семь
  // параллельных запросов заметно задерживали первую отрисовку.
  useEffect(() => {
    api
      .home()
      .then((data) => {
        setCityCounts(data.cityCounts);
        setInstagramFollowers(data.instagramFollowers);
        setOrders(data.orders);
        setVacancies(data.vacancies);
        setTasks(data.tasks || []);
        setAds(data.ads || []);
        // digest — ответ сервера до 23 декабря 2026: только последний выпуск.
        setDigests(data.digests || (data.digest ? [data.digest] : []));
        setCounts(data.counts || null);
        setCategoryCounts(data.categoryCounts || {});
        setCities(data.cities);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  function submitSearch(e) {
    e.preventDefault();
    navigate(searchPath(qInput.trim(), cityInput));
  }

  return (
    <div>
      {/* Плакат: сверху — заголовок и поиск, сразу за ними — выпуски из Threads: оттуда приходит
          большинство, и человек ищет то самое объявление из поста (владелец, 21 и 23 декабря 2026). На
          компьютере они стоят рядом. */}
      <section className={`hero${loading || digests.length ? '' : ' hero-alone'}`}>
        <div className="hero-main">
          {/* «Работа» и «Бишкек» в H1 — под запросы «работа бишкек», «работа в
              Кыргызстане» (поиск 24 ноября 2026). */}
          <h1>Работа в&nbsp;Бишкеке и&nbsp;Кыргызстане</h1>
          <form className="home-search" onSubmit={submitSearch}>
            <Icon name="search" size={22} />
            <input
              className="home-search-q"
              type="search"
              aria-label="Профессия или ключевое слово"
              placeholder="Кем хотите работать?"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
            />
            <CityAutocomplete
              className="home-search-city"
              placeholder="Весь Кыргызстан"
              ariaLabel="Город"
              cities={cities}
              value={cityInput}
              onChange={setCityInput}
            />
            <button type="submit">Найти</button>
          </form>
          <nav className="chips" aria-label="Разделы">
            {SECTIONS.map(({ to, label, count }) => (
              <Link key={to} to={to}>
                {label}
                {counts?.[count] >= SECTION_MIN && <span>{counts[count]}</span>}
              </Link>
            ))}
            {favoriteKeys.length > 0 && (
              <Link to="/favorites">
                Избранное<span>{favoriteKeys.length}</span>
              </Link>
            )}
          </nav>
        </div>
        {(loading || digests.length > 0) && (
          <section className="hero-day" aria-labelledby="day-title">
            <div className="section-head">
              <h2 id="day-title">Вакансии дня</h2>
              <Link to="/day">Все из постов</Link>
            </div>
            {digests.length > 0 ? (
              <DigestTabs digests={digests} />
            ) : (
              <div className="digest-skeleton skeleton-box" aria-hidden="true" />
            )}
          </section>
        )}
      </section>

      <nav className="posters" aria-label="Вакансии по профессиям">
        {HOME_PROFESSIONS.map(({ category, label, color }) => (
          <Link
            key={category}
            to={`/vacancies?category=${encodeURIComponent(category)}`}
            className="poster"
            style={{ background: color }}
          >
            <b>{categoryCounts[category] || '\u00a0'}</b>
            <span>{label}</span>
            <PosterArt category={category} />
          </Link>
        ))}
      </nav>

      {/* Вакансий на сайте в десять раз больше, чем заказов, а начинались они на
          шестом экране — ниже заказов, биржи и объявлений (аудит 12 ноября 2026, см. docs/research). */}
      {(loading || vacancies.length > 0) && (
        <section className="section">
          <div className="section-head">
            {/* За сутки ничего не добавилось — числа нет: «0 вакансий» говорит о заброшенном сайте. */}
            <h2>
              {counts?.today_vacancies > 0
                ? `${counts.today_vacancies} ${vacancyWord(counts.today_vacancies)} за сутки`
                : 'Свежие вакансии'}
            </h2>
            <Link to="/vacancies" aria-label="Все вакансии">
              {counts ? `Все ${counts.vacancies}` : 'Все вакансии'}
            </Link>
          </div>
          <div className="order-grid">
            {loading && Array.from({ length: 6 }).map((_, i) => <SkeletonOrderCard key={i} />)}
            {vacancies.map((v) => (
              <VacancyCard key={v.id} vacancy={v} />
            ))}
          </div>
          <div className="list-subscribe">
            {fromWhatsapp() ? (
              <GroupButtons short={phone} />
            ) : (
              <>
                <SubscribeButton short={phone} />
                <ChannelButton short={phone} />
              </>
            )}
          </div>
          <ListNote />
        </section>
      )}

      {/* Раньше здесь было «заходите почаще» — а повода зайти снова не было.
          Подписка в боте и есть этот повод (см. SubscribeButton). */}
      <section className="cta-banner">
        <h2>Не пропустите новую работу</h2>
        <p>
          Бот в Telegram пришлёт свежие вакансии по вашей профессии: раз в час днём и только когда есть новые. В
          WhatsApp-канале — подборки пять раз в день. Без регистрации.
        </p>
        <div className="cta-banner-actions">
          <a href={api.subscribeUrl()} target="_blank" rel="noopener noreferrer">
            <SocialGlyph id="telegram" size={20} /> Подписаться в Telegram
          </a>
          <a href={api.channelUrl('site')} target="_blank" rel="noopener noreferrer">
            <SocialGlyph id="whatsapp" size={20} /> Канал в WhatsApp
          </a>
          <Link to="/vacancies" className="cta-banner-ghost">
            Смотреть все вакансии
          </Link>
        </div>
      </section>
      <section className="section">
        <div className="section-head">
          <h2>Свежие заказы</h2>
          <Link to="/orders">Все заказы</Link>
        </div>

        {error && <p className="status-msg error">{error}</p>}
        {!loading && !error && orders.length === 0 && <p className="status-msg">Пока нет заказов.</p>}

        <div className="order-grid">
          {loading && Array.from({ length: 8 }).map((_, i) => <SkeletonOrderCard key={i} />)}
          {orders.map((order) => (
            <OrderCard key={order.id} order={order} />
          ))}
        </div>
      </section>

      {/* Биржа — компактной полосой: заказчику она нужна как действие («разместить
          задачу»), а не как ещё одна лента. Пустую сетку не рисуем. */}
      <section className="section exchange-promo">
        <div className="exchange-promo-head">
          <div>
            <h2>Биржа услуг</h2>
            <p>Опишите задачу — исполнители сами предложат цену и срок, а вы выберете лучшего.</p>
          </div>
          <div className="exchange-promo-actions">
            <Link to="/tasks/new" className="cta">
              + Разместить задачу
            </Link>
            <Link to="/tasks" className="exchange-promo-all">
              Все задачи
            </Link>
          </div>
        </div>
        {tasks.length > 0 && (
          <div className="order-grid">
            {tasks.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
          </div>
        )}
      </section>

      {/* Объявления — только когда они есть: пустой блок с одной кнопкой на
          главной выглядел бы заброшенным разделом. */}
      {ads.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Свежие объявления</h2>
            <Link to="/ads" aria-label="Все объявления">
              {counts?.ads ? `Все ${counts.ads}` : 'Все объявления'}
            </Link>
          </div>
          <div className="ad-grid">
            {ads.map((ad) => (
              <AdCard key={ad.id} ad={ad} />
            ))}
          </div>
        </section>
      )}

      <LandingLinks />

      {loading && (
        <section className="section">
          <div className="section-head">
            <h2>Заказы по городам</h2>
          </div>
          <SkeletonCityPills />
        </section>
      )}

      {cityCounts.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Заказы по городам</h2>
          </div>
          <div className="city-pills">
            {cityCounts.map((c) => (
              <Link key={c.city} to={`/orders?city=${encodeURIComponent(c.city)}`} className="city-pill">
                {c.city} <span className="count">{c.count}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Соцсети — внизу, а не на первом экране: на сайт приходят искать работу,
          а не подписываться. Ссылки нужны и поисковику (см. Footer.jsx). */}
      <section className="section home-social">
        <h2>Свежие объявления каждый день в наших соцсетях</h2>
        <div className="hero-social">
          {SOCIALS.map((s) => (
            <a key={s.id} href={s.url} target="_blank" rel="noopener noreferrer me" className="hero-social-link">
              <SocialIcon id={s.icon || s.id} />
              {s.name}
              {s.id === 'instagram' && instagramFollowers != null && (
                <span className="hero-social-count">
                  {instagramFollowers.toLocaleString('ru')} {followerWord(instagramFollowers)}
                </span>
              )}
            </a>
          ))}
        </div>
      </section>

    </div>
  );
}
