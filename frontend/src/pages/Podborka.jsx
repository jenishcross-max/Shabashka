import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { waLink } from '../ads';
import ChannelButton from '../components/ChannelButton';
import { ChatButton } from '../components/GroupButtons';
import Icon from '../components/Icon';
import OrderCard from '../components/OrderCard';
import { SkeletonOrderCard } from '../components/Skeleton';
import { SocialGlyph } from '../components/SocialLinks';
import { TradeInvite } from '../components/MasterInvite';
import SubscribeButton from '../components/SubscribeButton';
import VacancyCard from '../components/VacancyCard';
import { telLink, trackContact } from '../contact';
import { arrange, localPhone, podborkaMeta, readIds } from '../podborka';
import { useMeta, useNoIndex } from '../useMeta';

// Вакансии или заказы из одного поста в соцсетях, с номерами (см. podborka.js). Список берём тем же
// запросом, что «Избранное»: просмотров он не накручивает.
export default function Podborka() {
  const [params] = useSearchParams();
  const { kind, ids } = readIds(params);
  const orders = kind === 'orders';
  const key = `${kind}:${ids.join(',')}`;
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const meta = podborkaMeta(kind);

  useMeta(`${meta.title} — Шабашка`, meta.description);
  useNoIndex();

  useEffect(() => {
    let alive = true;
    setError('');
    setRows(ids.length ? null : []);
    if (!ids.length) return undefined;
    (orders ? api.ordersBatch(ids) : api.vacanciesBatch(ids))
      .then((data) => alive && setRows(arrange(ids, data[kind])))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="landing post-page">
      <header className="landing-head">
        <h1>{meta.h1}</h1>
        {rows?.length !== 0 && <p className="landing-intro">{meta.intro}</p>}
      </header>

      {error && <p className="status-msg error">{error}</p>}
      {rows?.length === 0 && (
        <p className="status-msg">В этой ссылке нет объявлений. Все открытые — в общем списке.</p>
      )}

      <ol className="post-list">
        {!rows && !error && ids.map((id) => <li key={id}><SkeletonOrderCard /></li>)}
        {rows?.map((row) => <PostRow key={row.id} row={row} orders={orders} />)}
      </ol>

      <div className="landing-more">
        <Link to={orders ? '/orders' : '/vacancies'} className="cta">
          {orders ? 'Все заказы' : 'Все вакансии'}
        </Link>
      </div>
      <div className="detail-subscribe">
        {!orders && <SubscribeButton />}
        <ChannelButton />
        <ChatButton />
      </div>
    </div>
  );
}

function PostRow({ row: { n, item }, orders }) {
  const [contacted, setContacted] = useState(false);
  if (!item) {
    return (
      <li className="post-item post-item-closed">
        {n}. {orders ? 'Заказ уже снят' : 'Вакансия уже снята'} — номера больше нет.
      </li>
    );
  }
  const numbered = { ...item, title: `${n}. ${item.title}` };
  const type = orders ? 'order' : 'vacancy';
  const phone = item.whatsapp_phone;
  const respond = (how) => {
    trackContact(type, item.id, how);
    setContacted(true);
  };
  return (
    <li className="post-item">
      {orders ? <OrderCard order={numbered} /> : <VacancyCard vacancy={numbered} />}
      {phone && (
        <div className="post-contacts">
          <a className="contact-call" href={telLink(phone)} onClick={() => respond('tel')}>
            <Icon name="phone" size={18} /> {localPhone(phone)}
          </a>
          <a
            className="whatsapp-btn"
            href={waLink(phone, item.title)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => respond('wa')}
          >
            <SocialGlyph id="whatsapp" size={18} /> WhatsApp
          </a>
        </div>
      )}
      <TradeInvite show={contacted} category={item.category} />
    </li>
  );
}
