import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { relativeDate } from '../formatDate';
import { useMeta } from '../useMeta';
import { ratingText, reviewWord } from '../services';
import Avatar from '../components/Avatar';
import BetaNote from '../components/BetaNote';
import Icon from '../components/Icon';
import LoadError from '../components/LoadError';
import ServiceCard from '../components/ServiceCard';
import { SkeletonOrderDetail } from '../components/Skeleton';
import { Stars, StarsInput } from '../components/Stars';

const since = (date) => new Date(date).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', '');

// Страница мастера: можно ли ему доверять (владелец, 23 декабря 2026). Пишем только то, что правда
// проверено; отзывы оставляют люди с аккаунтом, мастер может ответить.
export default function Master() {
  const { id } = useParams();
  const { user, token } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(
    () =>
      api
        .master(id, token)
        .then(setData)
        .catch(setError),
    [id, token]
  );
  useEffect(() => {
    setData(null);
    setError(null);
    load();
  }, [load]);

  useMeta(
    data && `${data.master.name}: услуги, цены и отзывы — Шабашка`,
    data && `${data.master.name}, ${data.master.city || 'Кыргызстан'}. Услуги с ценами, фото работ и отзывы заказчиков.`
  );

  if (error) return <LoadError error={error} backTo="/mastera" backLabel="Ко всем мастерам" />;
  if (!data) return <SkeletonOrderDetail />;

  const { master, ads, reviews, mine, can_review: canReview } = data;
  const isMe = user?.id === master.id;

  return (
    <div className="order-detail-wrap">
      <Link to="/mastera" className="back-link">
        ← Ко всем мастерам
      </Link>
      <div className="order-detail master-page">
        <div className="master-head">
          <Avatar name={master.name} photo={master.photo} size={112} />
          <div>
            <h1>{master.name}</h1>
            <p className="meta">
              {master.city && (
                <span>
                  <Icon name="pin" /> {[master.city, master.address].filter(Boolean).join(', ')}
                </span>
              )}
              <span>
                <Icon name="calendar" /> На Шабашке: {since(master.created_at)}
              </span>
            </p>
          </div>
        </div>

        <BetaNote />
        {master.reviews > 0 && (
          <a href="#reviews" className="master-score">
            <b>{ratingText(master.rating)}</b>
            <span>
              <Stars value={master.rating} size={22} />
              {master.reviews} {reviewWord(master.reviews)}
            </span>
          </a>
        )}

        <ul className="trust-list">
          <li>
            <Icon name="shield" /> Фото работ, цены и описание мы посмотрели до публикации
          </li>
          <li>
            <Icon name="phone" /> Номер закреплён за этим мастером: второй аккаунт мастера с ним не завести
          </li>
          <li className="trust-no">
            <Icon name="info" /> Документы и качество не проверяем, за работу отвечает мастер. Договоритесь о сумме и сроке до начала
          </li>
        </ul>

        <h2>Услуги и цены</h2>
        {ads.length ? (
          <div className="master-services">
            {ads.map((ad) => (
              <ServiceCard key={ad.id} ad={ad} />
            ))}
          </div>
        ) : (
          <p className="status-msg">Сейчас открытых услуг нет.</p>
        )}

        <h2 id="reviews">Отзывы</h2>
        {canReview && <ReviewForm key={mine?.id || 'new'} masterId={master.id} mine={mine} onSaved={load} />}
        {!user && (
          <p className="apply-login-hint">
            <Link to="/login" state={{ from: { pathname: `/mastera/${master.id}` } }}>
              Войдите
            </Link>
            , чтобы оставить отзыв.
          </p>
        )}
        {reviews.length === 0 && <p className="status-msg">Отзывов пока нет.</p>}
        {reviews.map((review) => (
          <article key={review.id} className="review">
            <header>
              <b>{review.author_name}</b>
              <Stars value={review.rating} size={16} />
              <time>{relativeDate(review.created_at)}</time>
            </header>
            <p>{review.text}</p>
            {review.reply && (
              <div className="review-reply">
                <b>Ответ мастера</b>
                <p>{review.reply}</p>
              </div>
            )}
            {isMe && <ReplyForm masterId={master.id} review={review} onSaved={load} />}
          </article>
        ))}
      </div>
    </div>
  );
}

function ReviewForm({ masterId, mine, onSaved }) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(mine?.rating || 0);
  const [text, setText] = useState(mine?.text || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action) {
    setError('');
    setBusy(true);
    try {
      await action();
      setOpen(false);
      await onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="admin-btn-ghost review-open" onClick={() => setOpen(true)}>
        {mine ? 'Изменить свой отзыв' : 'Оставить отзыв'}
      </button>
    );
  }
  return (
    <form
      className="review-form"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => api.saveReview(masterId, { rating, text }, token));
      }}
    >
      <StarsInput value={rating} onChange={setRating} />
      <label className="field">
        <span className="label">Что делал мастер и как получилось</span>
        <textarea required rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="format-hint">Имя и отзыв увидят все. Пишите, только если мастер у вас работал.</p>
      {error && <p className="status-msg error">{error}</p>}
      <div className="review-form-actions">
        <button className="submit-btn" type="submit" disabled={busy || !rating || !text.trim()}>
          {busy ? 'Сохраняем…' : 'Опубликовать'}
        </button>
        {mine && (
          <button type="button" className="admin-btn-ghost" disabled={busy} onClick={() => run(() => api.deleteReview(masterId, token))}>
            Удалить отзыв
          </button>
        )}
      </div>
    </form>
  );
}

function ReplyForm({ masterId, review, onSaved }) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(review.reply || '');
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    try {
      await api.replyReview(masterId, review.id, text, token);
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!open) {
    return (
      <button type="button" className="admin-btn-ghost" onClick={() => setOpen(true)}>
        {review.reply ? 'Изменить ответ' : 'Ответить'}
      </button>
    );
  }
  return (
    <form className="review-form" onSubmit={save}>
      <label className="field">
        <span className="label">Ваш ответ увидят все</span>
        <textarea rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {error && <p className="status-msg error">{error}</p>}
      <button className="submit-btn" type="submit">
        Сохранить ответ
      </button>
    </form>
  );
}
