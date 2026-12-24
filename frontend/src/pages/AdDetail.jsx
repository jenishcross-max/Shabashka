import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { relativeDate } from '../formatDate';
import { useMeta } from '../useMeta';
import { viewWord } from '../plural';
import { shownViews } from '../views';
import { bumpHint } from '../bump';
import { CATEGORY_LABELS, KIND_LABELS, STATUS_LABELS, priceLabel, waLink } from '../ads';
import { editPath, estimate, serviceMessage } from '../services';
import FavoriteButton from '../components/FavoriteButton';
import Icon from '../components/Icon';
import MasterLink from '../components/MasterLink';
import PriceList from '../components/PriceList';
import { SocialGlyph } from '../components/SocialLinks';
import ReportSheet, { ReportLine } from '../components/ReportSheet';
import SafetyNote from '../components/SafetyNote';
import { SkeletonOrderDetail } from '../components/Skeleton';
import { copyLink } from '../share';
import LoadError from '../components/LoadError';

// Фото: большое сверху и полоска миниатюр. Листать можно и стрелками —
// на телефоне миниатюры мелкие, а пальцем по стрелке попасть проще.
function Gallery({ photos, title }) {
  const [index, setIndex] = useState(0);
  if (photos.length === 0) return null;
  const current = photos[Math.min(index, photos.length - 1)];
  const go = (step) => setIndex((i) => (i + step + photos.length) % photos.length);
  return (
    <div className="ad-gallery">
      <div className="ad-gallery-main">
        <img src={current.url} alt={title} />
        {photos.length > 1 && (
          <>
            <button type="button" className="ad-gallery-arrow prev" onClick={() => go(-1)} aria-label="Предыдущее фото">
              ‹
            </button>
            <button type="button" className="ad-gallery-arrow next" onClick={() => go(1)} aria-label="Следующее фото">
              ›
            </button>
            <span className="ad-gallery-counter">
              {index + 1} / {photos.length}
            </span>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <div className="ad-gallery-thumbs">
          {photos.map((p, i) => (
            <button
              key={p.path}
              type="button"
              className={i === index ? 'active' : ''}
              onClick={() => setIndex(i)}
              aria-label={`Фото ${i + 1}`}
            >
              <img src={p.url} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Действия автора. Удаление — через подтверждение: вместе с объявлением
// пропадают и фото, вернуть их нечем.
function OwnerPanel({ ad, onChange }) {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function step(name) {
    setBusy(true);
    setMessage('');
    try {
      const { ad: fresh } = await api.adStep(ad.id, name, token);
      onChange(fresh);
      if (name === 'bump') setMessage('Поднято — объявление снова в начале ленты');
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm('Удалить объявление вместе с фото? Вернуть его будет нельзя.')) return;
    setBusy(true);
    try {
      await api.deleteAd(ad.id, token);
      navigate('/my-ads');
    } catch (e) {
      setMessage(e.message);
      setBusy(false);
    }
  }

  if (ad.status === 'removed') {
    return (
      <div className="ad-owner-panel">
        <p className="status-msg error">
          Объявление снято модератором по жалобе и в ленте не показывается. Его можно только удалить.
        </p>
        <button type="button" className="admin-btn-ghost" disabled={busy} onClick={remove}>
          Удалить
        </button>
      </div>
    );
  }

  // Услугу до публикации смотрит владелец сайта (backend/src/telegram/serviceReview.js): мастер видит,
  // что с ней, а не гадает, почему её нет в разделе.
  const waiting = ad.status === 'pending' || ad.status === 'rejected';
  const hint = ad.status === 'open' ? bumpHint(ad) : '';
  return (
    <div className="ad-owner-panel">
      {waiting ? (
        <div className={`review-state ${ad.status}`} role="status">
          <p className="ad-owner-title">{ad.status === 'pending' ? 'Услуга на проверке' : 'Услугу не опубликовали'}</p>
          <p>
            {ad.status === 'pending'
              ? 'Мы смотрим фото, цены и описание. Пока эту страницу видите только вы. Как проверим, услуга появится в разделе.'
              : ad.review_note}
          </p>
        </div>
      ) : (
        <p className="ad-owner-title">Это ваше объявление</p>
      )}
      <div className="ad-owner-actions">
        <Link to={editPath(ad)} className="admin-btn-ghost">
          <Icon name="edit" /> {ad.status === 'rejected' ? 'Исправить и отправить снова' : 'Изменить'}
        </Link>
        {waiting ? null : ad.status === 'open' ? (
          <>
            <button type="button" className="admin-btn-ghost" disabled={busy || !!hint} title={hint} onClick={() => step('bump')}>
              Поднять
            </button>
            <button type="button" className="admin-btn-ghost" disabled={busy} onClick={() => step('close')}>
              {ad.kind === 'service' ? 'Закрыть' : 'Закрыть (продано, сдано)'}
            </button>
          </>
        ) : (
          <button type="button" className="admin-btn-ghost" disabled={busy} onClick={() => step('reopen')}>
            Открыть снова
          </button>
        )}
        <button type="button" className="admin-btn-ghost danger" disabled={busy} onClick={remove}>
          Удалить
        </button>
      </div>
      {hint && <p className="hint">{hint}</p>}
      {message && <p className="hint">{message}</p>}
    </div>
  );
}

export default function AdDetail() {
  const { id } = useParams();
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const [ad, setAd] = useState(null);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [reporting, setReporting] = useState(false);
  const closeReport = useCallback(() => setReporting(false), []);
  const [shareMsg, setShareMsg] = useState('');
  const [quantities, setQuantities] = useState([]);
  // Переход с одного объявления на другое (из избранного, по ссылке в
  // переписке) не размонтирует страницу — ответ по прежнему id не должен лечь
  // поверх нового.
  const currentId = useRef(id);

  useEffect(() => {
    currentId.current = id;
    setAd(null);
    setError(null);
    setQuantities([]);
    api
      .ad(id, token)
      .then(({ ad }) => currentId.current === id && setAd(ad))
      .catch((e) => currentId.current === id && setError(e));
  }, [id, token]);

  useMeta(
    ad && `${ad.title} — ${ad.kind === 'service' ? 'Услуги' : 'Объявления'} Шабашки`,
    ad && `${KIND_LABELS[ad.kind]} · ${ad.city} · ${priceLabel(ad)} — ${ad.description}`.slice(0, 160)
  );

  async function handleSend(e) {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    setSendError('');
    setSending(true);
    try {
      const { conversation } = await api.startAdConversation(ad.id, draft, token);
      navigate(`/messages/${conversation.id}`);
    } catch (err) {
      setSendError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function handleShare() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: ad.title, url });
      } catch {
        // отменили — ничего не делаем
      }
      return;
    }
    if (!(await copyLink(url))) return;
    setShareMsg('Ссылка скопирована');
    setTimeout(() => setShareMsg(''), 2500);
  }

  if (error) return <LoadError error={error} backTo="/ads" backLabel="Ко всем объявлениям" />;
  if (!ad) return <SkeletonOrderDetail />;

  const isOwner = user?.id === ad.user_id;
  const views = shownViews(ad, isOwner);
  // Из групп бот публикует от имени админа: имя и «Сообщения» привели бы к
  // админу, а не к автору. Остаётся WhatsApp — номер из самого поста.
  const imported = !!ad.is_imported;
  const isService = ad.kind === 'service';
  const prices = ad.prices || [];
  const counted = estimate(prices, quantities);
  // Что с услугой до публикации, мастер должен увидеть первым, а не под описанием.
  const onReview = isOwner && (ad.status === 'pending' || ad.status === 'rejected');

  return (
    <div className="order-detail-wrap">
      <Link to={isService ? '/uslugi' : '/ads'} className="back-link">
        {isService ? '← Ко всем услугам' : '← Ко всем объявлениям'}
      </Link>
      <div className="order-detail ad-detail">
        {onReview && <OwnerPanel ad={ad} onChange={setAd} />}
        <Gallery photos={ad.photos} title={ad.title} />
        <div className="badges-row">
          <span className="badge">{KIND_LABELS[ad.kind]}</span>
          <span className="badge badge-format">{CATEGORY_LABELS[ad.category]}</span>
          {ad.status !== 'open' && <span className="badge status-closed">{STATUS_LABELS[ad.status]}</span>}
          <FavoriteButton type="ad" id={ad.id} className="order-detail-fav" />
        </div>
        <h1>{ad.title}</h1>
        {prices.length > 0 ? (
          <PriceList prices={prices} quantities={quantities} onChange={setQuantities} counted={counted} />
        ) : (
          <div className="budget-box">
            <span className="label">Цена</span>
            <span className="value">{priceLabel(ad)}</span>
          </div>
        )}
        <p className="meta">
          <span>
            <Icon name="pin" /> {ad.city}
            {ad.address ? `, ${ad.address}` : ''}
          </span>
          <span><Icon name="calendar" /> {relativeDate(ad.bumped_at || ad.created_at)}</span>
          {!ad.master && <span><Icon name="user" /> {imported ? 'Из открытых чатов' : ad.owner_name}</span>}
          {/* В услугах — только мастеру: добавка из views.js там, где решают, можно ли доверять, ни к чему. */}
          {(!isService || isOwner) && (
            <span>
              <Icon name="eye" /> {views} {viewWord(views)}
            </span>
          )}
        </p>

        {ad.master && <MasterLink master={ad.master} />}

        <h3 className="desc-heading">Описание</h3>
        <p className="description">{ad.description}</p>

        {onReview ? null : isOwner ? (
          <OwnerPanel ad={ad} onChange={setAd} />
        ) : ad.status !== 'open' ? (
          <p className="status-msg">Автор закрыл это объявление — написать по нему уже нельзя.</p>
        ) : (
          <>
            {ad.whatsapp_phone && (
              <a
                className="whatsapp-btn"
                href={waLink(ad.whatsapp_phone, ad.title, isService ? serviceMessage(ad, counted) : undefined)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <SocialGlyph id="whatsapp" size={20} /> {counted.total > 0 ? 'Отправить расчёт в WhatsApp' : 'Написать в WhatsApp'}
              </a>
            )}
            {ad.whatsapp_phone && (
              <ReportLine question="Это ваш номер, а объявление не ваше?" onClick={() => setReporting(true)} />
            )}
            {imported || ad.from_bot ? (
              !ad.whatsapp_phone && (
                <p className="status-msg">Автор не оставил номера — связаться с ним не получится.</p>
              )
            ) : (
              <div className="apply-box">
                <h3>{ad.whatsapp_phone ? 'Или напишите прямо здесь' : 'Написать автору'}</h3>
                {user ? (
                  <form onSubmit={handleSend}>
                    <textarea
                      rows={3}
                      maxLength={2000}
                      placeholder="Например: здравствуйте, ещё актуально? Можно посмотреть в субботу?"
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
                    <Link to="/login" state={{ from: { pathname: `/ads/${ad.id}` } }}>
                      Войдите
                    </Link>{' '}
                    или <Link to="/register">зарегистрируйтесь</Link>, чтобы переписываться с автором на сайте.
                    {ad.whatsapp_phone ? ' Написать в WhatsApp можно и без аккаунта.' : ''}
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {isService && ad.approved_at && (
          <p className="checked-note">
            <Icon name="shield" size={20} />
            <span>
              Перед публикацией мы посмотрели фото, цены и описание.
              {ad.phone_confirmed && ' Номер мастер подтвердил через Telegram.'} Документы и качество работы не проверяем.
            </span>
          </p>
        )}
        <SafetyNote isImported={imported} testing={isService} />

        <div className="secondary-actions">
          <button type="button" onClick={handleShare}>
            <Icon name="link" /> {shareMsg || 'Поделиться'}
          </button>
          {!isOwner && (
            <button type="button" className="muted" onClick={() => setReporting(true)}>
              <Icon name="flag" /> Пожаловаться
            </button>
          )}
        </div>
      </div>

      <ReportSheet
        open={reporting}
        onClose={closeReport}
        type="ad"
        item={ad}
        send={(body) => api.reportAd(ad.id, body)}
      />
    </div>
  );
}
