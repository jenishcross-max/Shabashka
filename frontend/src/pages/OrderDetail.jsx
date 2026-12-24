import { useCallback, useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { relativeDate } from '../formatDate';
import { useAuth } from '../context/AuthContext';
import FavoriteButton from '../components/FavoriteButton';
import OrderCard from '../components/OrderCard';
import Icon from '../components/Icon';
import ProfessionArt from '../components/ProfessionArt';
import { TopBadge } from '../components/ListingCard';
import ReportSheet, { ReportLine } from '../components/ReportSheet';
import { SocialGlyph } from '../components/SocialLinks';
import SafetyNote from '../components/SafetyNote';
import ClosedNotice from '../components/ClosedNotice';
import GroupButtons, { ChatButton, GROUPS_HINT, fromWhatsapp } from '../components/GroupButtons';
import { SkeletonOrderDetail } from '../components/Skeleton';
import { useMeta } from '../useMeta';
import { viewWord } from '../plural';
import { shownViews } from '../views';
import { StudentBadge } from '../components/StudentField';
import { formatBudget, JUNK_BELOW } from '../salary';
import { trackContact, telLink } from '../contact';
import { TradeInvite } from '../components/MasterInvite';
import { lastList } from '../listState';
import { copyLink } from '../share';
import LoadError from '../components/LoadError';

function waLink(phone, title) {
  const digits = phone.replace(/[^\d]/g, '');
  const text = encodeURIComponent(`Здравствуйте! Пишу по заказу «${title}» на Шабашка.`);
  return `https://wa.me/${digits}?text=${text}`;
}

export default function OrderDetail() {
  const { id } = useParams();
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const [order, setOrder] = useState(null);
  const [similar, setSimilar] = useState([]);
  const [error, setError] = useState(null);
  const [shareMsg, setShareMsg] = useState('');
  const [reporting, setReporting] = useState(false);
  // Откликнулся: номер объявления, а не «да» — на соседнем приглашать ещё рано.
  const [contacted, setContacted] = useState(null);
  const closeReport = useCallback(() => setReporting(false), []);
  const [closeError, setCloseError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  // Переход на соседний заказ из «Похожих» не размонтирует страницу: сбрасываем
  // прежний и не даём запоздавшему ответу про старый id лечь поверх нового.
  useEffect(() => {
    let alive = true;
    setOrder(null);
    setError(null);
    setSimilar([]);
    api
      .order(id, token)
      .then(({ order }) => alive && setOrder(order))
      .catch((e) => alive && setError(e));
    api
      .similarOrders(id)
      .then(({ orders }) => alive && setSimilar(orders))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // Вход известен с первого кадра (AuthContext), а повтор запроса накрутил бы просмотры.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function respond(how) {
    trackContact('order', order.id, how);
    setContacted(order.id);
  }

  async function handleShare() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: order.title, url });
      } catch {
        // пользователь отменил — ничего не делаем
      }
      return;
    }
    if (!(await copyLink(url))) return;
    setShareMsg('Ссылка скопирована');
    setTimeout(() => setShareMsg(''), 2500);
  }

  // Закрыт по жалобе — показываем закрытым сразу (как вакансию, см. VacancyDetail.jsx).
  function handleClosedByReport() {
    setOrder((shown) => ({ ...shown, status: 'closed', whatsapp_phone: null }));
    window.scrollTo(0, 0);
    api
      .ordersBatch([order.id])
      .then(({ orders: [row] }) => row && setOrder((shown) => (shown?.id === row.id ? { ...shown, ...row } : shown)))
      .catch(() => {});
  }

  // «Уберите объявление» — закрываем, а не удаляем: пост или ролик с этой ссылкой остаётся.
  async function handleClose() {
    if (!window.confirm('Закрыть заказ? Номер пропадёт с сайта, карточка и посты останутся.')) return;
    try {
      const data = await api.setOrderStatus(order.id, 'closed', token);
      setOrder(data.order);
      window.scrollTo(0, 0);
    } catch (err) {
      setCloseError(err.message);
    }
  }

  async function handleSendMessage(e) {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    setSendError('');
    setSending(true);
    try {
      const { conversation } = await api.startOrderConversation(order.id, draft, token);
      navigate(`/messages/${conversation.id}`);
    } catch (err) {
      setSendError(err.message);
    } finally {
      setSending(false);
    }
  }

  useMeta(
    order && `${order.title} — Шабашка`,
    order &&
      `${order.category} · ${order.city}${order.budget >= JUNK_BELOW ? ` · ${formatBudget(order.budget)}` : ''} — ${order.description}`.slice(
        0,
        160
      )
  );

  if (error) return <LoadError error={error} backTo={lastList('/orders')} backLabel="Ко всем заказам" />;
  if (!order) return <SkeletonOrderDetail />;

  const isOwner = user?.id === order.user_id;
  const closed = order.status === 'closed';
  const canClose = !closed && !order.is_example && (isOwner || user?.role === 'admin');
  const views = shownViews(order, isOwner);
  // Как у вакансии: заказ из чата публикует бот от имени админа, и переписка на
  // сайте ушла бы ему. Есть номер — остаются звонок и WhatsApp.
  const chatHere = !(order.is_imported && order.whatsapp_phone);

  return (
    <div className="order-detail-wrap">
      <Link to={lastList('/orders')} state={{ restore: true }} className="back-link">
        ← Ко всем заказам
      </Link>
      <div className="order-detail">
        {closed && !order.is_example && <ClosedNotice order similar={similar.length > 0} />}
        <div className="badges-row">
          <ProfessionArt category={order.category} />
          <div className="badges-list">
            <span className="badge">{order.category}</span>
            {order.status !== 'open' && <span className="badge status-closed">Закрыт</span>}
            {!!order.for_students && <StudentBadge />}
            {!!order.pinned && <TopBadge />}
            {!!order.is_example && <span className="badge badge-example">Пример</span>}
          </div>
          <FavoriteButton type="order" id={order.id} className="order-detail-fav" />
        </div>
        <h1>{order.title}</h1>
        <p className="meta">
          <span><Icon name="pin" /> {order.city}{order.address ? `, ${order.address}` : ''}</span>
          {order.work_format === 'online' && <span><Icon name="globe" /> Онлайн</span>}
          <span><Icon name="calendar" /> Опубликован {relativeDate(order.created_at)}</span>
          {order.is_imported ? (
            <span><Icon name="shield" /> Из чата, прошёл фильтр Шабашки</span>
          ) : (
            <span><Icon name="user" /> Заказчик: {order.owner_name}</span>
          )}
          <span>
            <Icon name="eye" /> {views} {viewWord(views)}
          </span>
        </p>

        <div className="budget-box">
          <span className="label">Бюджет</span>
          <span className="value">{formatBudget(order.budget)}</span>
        </div>

        <h3 className="desc-heading">Описание задачи</h3>
        <p className="description">{order.description}</p>

        {order.is_example ? (
          <p className="status-msg">
            Это пример объявления — он показывает, как выглядит реальный заказ. Написать по нему
            нельзя, откликов на него никто не увидит.
          </p>
        ) : closed ? null : (
          <>
            {order.whatsapp_phone && (
              // Прилипает к низу экрана, как у вакансии (см. VacancyDetail.jsx).
              <div className="contact-bar">
                <a
                  className="contact-call"
                  href={telLink(order.whatsapp_phone)}
                  onClick={() => respond('tel')}
                >
                  <Icon name="phone" size={20} /> Позвонить
                </a>
                <a
                  className="whatsapp-btn"
                  href={waLink(order.whatsapp_phone, order.title)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => respond('wa')}
                >
                  <SocialGlyph id="whatsapp" size={20} /> WhatsApp
                </a>
              </div>
            )}

            <TradeInvite show={!isOwner && contacted === order.id} category={order.category} />
            {!isOwner && <ReportLine onClick={() => setReporting(true)} />}

            {!isOwner && chatHere && (
              <div className="apply-box">
                <h3>Или напишите прямо здесь</h3>
                {user ? (
                  <form onSubmit={handleSendMessage}>
                    <textarea
                      rows={3}
                      maxLength={2000}
                      placeholder="Расскажите коротко, чем можете помочь — заказчик ответит в этой переписке."
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                    />
                    {sendError && <p className="status-msg error">{sendError}</p>}
                    <button className="submit-btn" type="submit" disabled={sending || !draft.trim()}>
                      {sending ? 'Отправляем…' : 'Отправить сообщение'}
                    </button>
                  </form>
                ) : (
                  <p className="apply-login-hint">
                    <Link to="/login" state={{ from: { pathname: `/orders/${order.id}` } }}>
                      Войдите
                    </Link>{' '}
                    или <Link to="/register">зарегистрируйтесь</Link>, чтобы переписываться с
                    заказчиком на сайте.
                    {order.whatsapp_phone ? ' Написать в WhatsApp можно и без аккаунта.' : ''}
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {!order.is_example && (
          <div className="detail-subscribe">
            {fromWhatsapp() ? <GroupButtons /> : <ChatButton />}
            <span>{fromWhatsapp() ? GROUPS_HINT : 'В группе можно спросить, посоветоваться и поискать напарника.'}</span>
          </div>
        )}

        {!order.is_example && !closed && <SafetyNote isImported={order.is_imported} />}

        <div className="secondary-actions">
          <button type="button" onClick={handleShare}>
            <Icon name="link" /> {shareMsg || 'Поделиться'}
          </button>
          {isOwner ? (
            <Link to={`/orders/${order.id}/edit`} className="admin-btn-ghost secondary-link">
              <Icon name="edit" /> Изменить заказ
            </Link>
          ) : (
            !order.is_example && (
              <button type="button" className="muted" onClick={() => setReporting(true)}>
                <Icon name="flag" /> Пожаловаться
              </button>
            )
          )}
        </div>

        {canClose && (
          <button type="button" className="close-listing" onClick={handleClose}>
            {closeError || 'Закрыть заказ'}
          </button>
        )}

        {!order.is_example && !closed && (
          <p className="hint">
            {!chatHere
              ? 'Звоните или пишите в WhatsApp — регистрация не нужна.'
              : order.whatsapp_phone
              ? 'В WhatsApp можно написать без регистрации. Переписка на сайте — для тех, кто вошёл в аккаунт.'
              : 'Заказчик не указал WhatsApp — написать можно только через переписку на сайте, для этого нужен аккаунт.'}
          </p>
        )}
      </div>

      {similar.length > 0 && (
        <div className="similar-orders">
          <h2>Похожие заказы</h2>
          <div className="order-grid">
            {similar.map((o) => (
              <OrderCard key={o.id} order={o} />
            ))}
          </div>
        </div>
      )}

      <ReportSheet
        open={reporting}
        onClose={closeReport}
        type="order"
        item={order}
        send={(body) => api.reportOrder(order.id, body)}
        onClosed={handleClosedByReport}
      />
    </div>
  );
}
