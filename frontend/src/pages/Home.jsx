import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '../api';
import DigestList from '../components/DigestList';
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
import ProfessionArt from '../components/ProfessionArt';
import heroArt from '../art/hero.svg';
import { useFavorites } from '../context/FavoritesContext';
import { followerWord, orderWord, vacancyWord } from '../plural';
import { digestTitle } from '../day';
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

// «За сутки +14 вакансий и +8 заказов» под заголовком. Нулевые части пропускаем, а если
// за сутки не добавилось ничего — строки нет вовсе: «+0 заказов» говорит о заброшенном
// сайте, а не о живом.
function freshLine(counts) {
  if (!counts) return '';
  const parts = [];
  if (counts.today_vacancies > 0) parts.push(`+${counts.today_vacancies} ${vacancyWord(counts.today_vacancies)}`);
  if (counts.today_orders > 0) parts.push(`+${counts.today_orders} ${orderWord(counts.today_orders)}`);
  return parts.length ? ` За сутки ${parts.join(' и ')}.` : '';
}

// Остальные разделы — строкой ссылок под профессиями. Вакансий в ней нет: они и есть
// профессии над ней. Число — только когда есть чем похвалиться: «1 задача» выглядит
// заброшенным разделом, а не живым.
const SECTION_MIN = 10;
const SECTIONS = [
  { to: '/orders', label: 'Подработка', count: 'orders' },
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
  const [digest, setDigest] = useState(null);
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
        setDigest(data.digest || null);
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
      <section className="home-hero">
        <img className="home-hero-art" src={heroArt} alt="" />
        <div className="home-hero-text">
          {/* «Работа» и «Бишкек» в H1 — под запросы «работа бишкек», «работа в
              Кыргызстане» (поиск 24 ноября 2026). */}
          <h1>Работа в Бишкеке и Кыргызстане</h1>
          {/* Место под вторую строку есть сразу (см. CSS): когда придут числа, поиск не
              съедет из-под пальца. */}
          <p>Без посредников и комиссии.{freshLine(counts)}</p>
        </div>
        <form className="home-search" onSubmit={submitSearch}>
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
      </section>

      {/* Последний выпуск из Threads строка в строку: человек видел пост, набрал шабашка.com и ищет
          то самое объявление (владелец, 21 декабря 2026). Место держим, пока грузится. */}
      {(loading || digest) && (
        <section className="section home-day">
          <div className="section-head">
            <h2>Вакансии дня</h2>
            <Link to="/day">Все из постов</Link>
          </div>
          {digest ? (
            <>
              <p className="home-day-title">{digestTitle(digest.title)}</p>
              <DigestList rows={digest.rows} />
            </>
          ) : (
            <div className="digest-skeleton skeleton-box" aria-hidden="true" />
          )}
        </section>
      )}

      <section className="section home-professions">
        <div className="section-head">
          <h2>Профессии</h2>
          <Link to="/vacancies">{counts ? `Все ${counts.vacancies} ${vacancyWord(counts.vacancies)}` : 'Все вакансии'}</Link>
        </div>
        <nav className="profession-grid" aria-label="Вакансии по профессиям">
          {HOME_PROFESSIONS.map(({ category, label }) => (
            <Link key={category} to={`/vacancies?category=${encodeURIComponent(category)}`} className="profession-tile">
              <ProfessionArt category={category} />
              <span>{label}</span>
              <small>{categoryCounts[category] || '\u00a0'}</small>
            </Link>
          ))}
        </nav>
        <nav className="quick-filters home-sections" aria-label="Другие разделы">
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
      </section>

      {/* Вакансий на сайте в десять раз больше, чем заказов, а начинались они на
          шестом экране — ниже заказов, биржи и объявлений. Подписка стояла на
          девятом. Теперь — первым разделом, и подписка сразу под ними (аудит
          12 ноября 2026, см. docs/research). */}
      {loading && (
        <section className="section">
          <div className="section-head">
            <h2>Свежие вакансии</h2>
          </div>
          <div className="order-grid">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonOrderCard key={i} />
            ))}
          </div>
        </section>
      )}

      {vacancies.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Свежие вакансии</h2>
            <Link to="/vacancies">Все вакансии</Link>
          </div>
          {/* Чем сайт лучше самих чатов: фильтр. Без этой строки «из чатов» на карточках
              читалось как «то же самое, что у вас в группе». */}
          <p className="home-trust">
            <Icon name="shield" size={20} />
            <span>
              Объявления из чатов проходят фильтр: без сетевого маркетинга, вербовки за границу и схем с чужими
              документами.
            </span>
          </p>
          {/* Подписка — во втором экране, а не после всей ленты: кто пролистал
              вакансии, уже ушёл (как над списком на странице вакансий). */}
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
          <div className="order-grid">
            {vacancies.map((v) => (
              <VacancyCard key={v.id} vacancy={v} />
            ))}
          </div>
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
