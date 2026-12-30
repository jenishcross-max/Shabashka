import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import ChannelButton from '../components/ChannelButton';
import { ChatButton } from '../components/GroupButtons';
import DigestTabs from '../components/DigestTabs';
import Icon from '../components/Icon';
import IgraPromo from '../components/IgraPromo';
import OrderCard from '../components/OrderCard';
import { SkeletonOrderCard } from '../components/Skeleton';
import SubscribeButton from '../components/SubscribeButton';
import VacancyCard from '../components/VacancyCard';
import { DAY_META, allPosts, findPosts, groupByDay } from '../day';
import { useMeta, useNoIndex } from '../useMeta';

// «Вакансии дня»: человек видел пост в Threads или ролик в Instagram и ищет то самое объявление
// (см. day.js). Сверху — выпуски строка в строку, ниже — всё, что вышло вчера и сегодня.
export default function Day() {
  const [feed, setFeed] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useMeta(`${DAY_META.title} — Шабашка`, DAY_META.description);
  useNoIndex();

  useEffect(() => {
    let alive = true;
    api
      .day()
      .then((data) => alive && setFeed(data))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, []);

  const posts = useMemo(() => (feed ? allPosts(feed) : []), [feed]);
  const found = findPosts(posts, query);
  const searching = query.trim() !== '';
  const digests = searching ? [] : feed?.digests || [];
  const days = groupByDay(found);

  return (
    <div className="landing post-page">
      <header className="landing-head">
        <h1>{DAY_META.h1}</h1>
        <p className="landing-intro">{DAY_META.intro}</p>
        <label className="search-field">
          <Icon name="search" size={22} />
          <input
            type="search"
            aria-label="Что было в посте"
            placeholder="Что было в посте? Например: повар"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <p className="remove-line">
          Объявление ваше, а вы его не давали? <Link to="/ubrat">Как убрать</Link>
        </p>
      </header>

      {error && <p className="status-msg error">{error}</p>}
      {!feed && !error && (
        <div className="post-list">
          {Array.from({ length: 4 }, (_, i) => <SkeletonOrderCard key={i} />)}
        </div>
      )}

      {(digests.length > 0 || days.length > 0) && (
        <div className="day-columns">
          {digests.length > 0 && (
            <section className="day-section day-digest">
              <DigestTabs digests={digests} />
            </section>
          )}
          {days.length > 0 && (
            <div>
              {!searching && <IgraPromo />}
              {days.map(({ label, posts: list }) => (
                <section key={label} className="day-section">
                  <h2>
                    {label} <span className="section-count">{list.length}</span>
                  </h2>
                  <div className="post-list">
                    {list.map((post) => <Posted key={`${post.type}:${post.item.id}`} {...post} />)}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {feed && !found.length && (
        <p className="status-msg">
          {searching
            ? 'Среди вчерашних и сегодняшних такого нет. Поищите во всех открытых.'
            : 'Сегодня постов ещё не было. Все открытые — в общем списке.'}
        </p>
      )}

      <div className="landing-more">
        <Link to={searching ? `/vacancies?q=${encodeURIComponent(query.trim())}` : '/vacancies'} className="cta">
          {searching ? 'Искать во всех вакансиях' : 'Все вакансии'}
        </Link>
      </div>
      <div className="detail-subscribe">
        <SubscribeButton />
        <ChannelButton />
        <ChatButton />
      </div>
    </div>
  );
}

function Posted({ type, item }) {
  const order = type === 'order';
  if (item.status !== 'open') {
    return (
      <p className="post-item post-item-closed">
        <Link to={`/${order ? 'orders' : 'vacancies'}/${item.id}`}>{item.title}</Link> —{' '}
        {order ? 'заказ закрыт' : 'вакансия закрыта'}.
      </p>
    );
  }
  return <div className="post-item">{order ? <OrderCard order={item} /> : <VacancyCard vacancy={item} />}</div>;
}
