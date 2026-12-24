import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useCities } from '../useCities';
import { MAX_PRICES, NAME_MAX, SERVICE_CATEGORIES, UNITS } from '../services';
import { worksOf } from '../serviceWorks';
import Logo from '../components/Logo';
import BetaNote from '../components/BetaNote';
import CityAutocomplete from '../components/CityAutocomplete';
import Icon from '../components/Icon';
import OwnPhoto from '../components/OwnPhoto';
import PhotoPicker from '../components/PhotoPicker';
import { SkeletonForm } from '../components/Skeleton';

const EMPTY_ROW = { name: '', price: '', unit: 'm2' };

// Пример заголовка — под выбранную группу: сантехнику «шпаклёвка стен» ни о чём не говорит.
const EXAMPLES = {
  repair: 'шпаклёвка и покраска стен',
  build: 'кладка кирпича, бригада',
  plumbing: 'сантехник, все виды работ',
  electric: 'электрик, замена проводки',
  furniture: 'сборка и ремонт мебели',
  appliance: 'ремонт стиральных машин',
  cargo: 'перевозки на «Портере»',
  cleaning: 'уборка квартир после ремонта',
  auto: 'автоэлектрик с выездом',
  garden: 'обрезка деревьев и уборка двора',
  beauty: 'маникюр с выездом',
  care: 'няня на полдня',
  lessons: 'репетитор по математике',
  events: 'фотограф на праздник',
  sewing: 'ремонт одежды и подшив',
  digital: 'сайты и логотипы',
  office: 'бухгалтер, отчёты в налоговую',
  other: 'повесить полки и карнизы',
};

// Форма мастера: подать и изменить (см. backend/src/serviceRules.js). Услугу сначала смотрит владелец
// сайта, и форма говорит об этом до отправки, а не после.
export default function NewService() {
  const { id } = useParams();
  const editing = Boolean(id);
  const { token, user } = useAuth();
  const cities = useCities();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    category: 'repair',
    title: '',
    description: '',
    prices: [EMPTY_ROW],
    city: user?.city || '',
    address: '',
    whatsapp_phone: '',
    photos: [],
    share_ok: true,
  });
  // Своё фото — по желанию. saved — стоит на сайте или ждёт проверки, fresh — выбрано сейчас.
  const [savedPhoto, setSavedPhoto] = useState(null);
  const [freshPhoto, setFreshPhoto] = useState(null);
  const [status, setStatus] = useState('');
  const [announced, setAnnounced] = useState(false); // пост в соцсетях уже был, второго не будет
  const [loaded, setLoaded] = useState(!editing);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);

  const put = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const set = (key) => (e) => put(key, e.target.value);
  const setRow = (i, key) => (e) =>
    setForm((f) => ({ ...f, prices: f.prices.map((row, j) => (j === i ? { ...row, [key]: e.target.value } : row)) }));

  useEffect(() => {
    if (!editing) return;
    api
      .ad(id, token)
      .then(({ ad }) => {
        if (ad.user_id !== user?.id) throw new Error('Это не ваша услуга');
        if (ad.status === 'removed') throw new Error('Услугу снял модератор, её можно только удалить');
        setForm({
          category: ad.category,
          title: ad.title,
          description: ad.description,
          prices: ad.prices.length ? ad.prices.map((row) => ({ ...row, price: String(row.price) })) : [EMPTY_ROW],
          city: ad.city,
          address: ad.address || '',
          whatsapp_phone: ad.whatsapp_phone || '',
          photos: ad.photos,
          share_ok: ad.share_ok,
        });
        setAnnounced(Boolean(ad.announced_at));
        if (ad.owner_photo) setSavedPhoto(ad.owner_photo);
        setStatus(ad.status);
        setLoaded(true);
      })
      .catch((e) => setError(e.message));
  }, [editing, id, token, user?.id]);

  useEffect(() => {
    api
      .myMaster(token)
      .then(({ photo }) => photo && setSavedPhoto((now) => now || photo))
      .catch(() => {}); // без него форма работает: фото можно выбрать заново
  }, [token]);

  async function removeOwnPhoto() {
    if (freshPhoto) return setFreshPhoto(null);
    await api.deleteMyPhoto(token);
    setSavedPhoto(null);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const payload = { ...form, kind: 'service', photos: form.photos.map((p) => p.path), owner_photo: freshPhoto?.path };
      const { ad } = editing ? await api.updateAd(id, payload, token) : await api.createAd(payload, token);
      navigate(`/ads/${ad.id}`);
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  }

  if (!loaded) {
    return error ? (
      <p className="status-msg error">
        {error}. <Link to="/my-ads">К моим объявлениям</Link>
      </p>
    ) : (
      <SkeletonForm fields={6} />
    );
  }

  const works = worksOf(form.category);
  const has = (label) => form.prices.some((row) => row.name === label);
  // Нажали работу — строка с ней в прайсе, осталась цена. Нажали ещё раз — строку убрали.
  function toggleWork([, label, unit]) {
    const rows = has(label) ? form.prices.filter((row) => row.name !== label) : [...form.prices.filter((row) => row.name || row.price), { name: label, price: '', unit }];
    put('prices', rows.length ? rows : [EMPTY_ROW]);
  }
  // Опубликованную мастер правит сам, пока не меняет слова, фото и номер (needsReview на сервере).
  const live = status === 'open' || status === 'closed';

  return (
    <div className="form-card wide">
      <div className="card-header">
        <Logo size="sm" />
        <span className="who">{user?.name} · Услуги</span>
      </div>
      <div className="card-body">
        <h1>{editing ? 'Изменить услугу' : 'Предложить услугу'}</h1>
        <p className="subtitle">Напишите, что делаете и сколько это стоит. Заказчик посчитает сумму и напишет вам в WhatsApp.</p>
        <BetaNote />

        <form onSubmit={handleSubmit}>
          <label className="field">
            <span className="label">Раздел</span>
            <select value={form.category} onChange={set('category')}>
              {SERVICE_CATEGORIES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">Что вы делаете</span>
            <input required maxLength={100} placeholder={`Например: ${EXAMPLES[form.category]}`} value={form.title} onChange={set('title')} />
          </label>

          <fieldset className="field price-form">
            <legend className="label">Работы и цены в сомах</legend>
            {works.length > 0 && (
              <>
                <p className="price-form-hint">Нажмите на свои работы, останется вписать цены. Можно добавить работы и из другого раздела.</p>
                <div className="price-form-works">
                  {works.map((work) => (
                    <button
                      key={work[0]}
                      type="button"
                      aria-pressed={has(work[1])}
                      disabled={!has(work[1]) && form.prices.length >= MAX_PRICES}
                      onClick={() => toggleWork(work)}
                    >
                      {work[1]}
                    </button>
                  ))}
                </div>
              </>
            )}
            {form.prices.map((row, i) => (
              <div key={i} className="price-form-row">
                <input
                  aria-label={`Работа ${i + 1}`}
                  required={i === 0}
                  maxLength={NAME_MAX}
                  placeholder={i === 0 ? works[0]?.[1] || 'Работа' : 'Ещё работа'}
                  value={row.name}
                  onChange={setRow(i, 'name')}
                />
                <input
                  aria-label={`Цена ${i + 1}, сом`}
                  required={i === 0}
                  inputMode="numeric"
                  maxLength={12}
                  placeholder="Цена"
                  value={row.price}
                  onChange={setRow(i, 'price')}
                />
                <select aria-label={`За что цена ${i + 1}`} value={row.unit} onChange={setRow(i, 'unit')}>
                  {UNITS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                {form.prices.length > 1 && (
                  <button
                    type="button"
                    className="price-form-remove"
                    aria-label={`Убрать работу ${i + 1}`}
                    onClick={() => put('prices', form.prices.filter((_, j) => j !== i))}
                  >
                    <Icon name="close" size={18} />
                  </button>
                )}
              </div>
            ))}
            {form.prices.length < MAX_PRICES && (
              <button
                type="button"
                className="admin-btn-ghost"
                onClick={() => put('prices', [...form.prices, { ...EMPTY_ROW, unit: form.prices.at(-1).unit }])}
              >
                + Добавить работу
              </button>
            )}
          </fieldset>

          <PhotoPicker
            label="Фото ваших работ"
            value={form.photos}
            onChange={(photos) => put('photos', photos)}
            onBusyChange={setUploading}
          />

          <OwnPhoto
            name={user?.name}
            photo={freshPhoto || savedPhoto}
            onPick={setFreshPhoto}
            onRemove={removeOwnPhoto}
            onBusyChange={setUploading}
          />

          <label className="field">
            <span className="label">О себе и работе</span>
            <textarea
              required
              rows={5}
              maxLength={3000}
              placeholder="Сколько лет работаете, один или бригадой, чей инструмент, входят ли материалы в цену"
              value={form.description}
              onChange={set('description')}
            />
          </label>

          <div className="field-row">
            <label className="field">
              <span className="label">Город</span>
              <CityAutocomplete required cities={cities} value={form.city} onChange={(v) => put('city', v)} />
            </label>
            <label className="field">
              <span className="label">Район, где живёте или работаете</span>
              <input required maxLength={200} placeholder="Например: Асанбай" value={form.address} onChange={set('address')} />
            </label>
          </div>
          <label className="field">
            <span className="label">WhatsApp</span>
            <input required type="tel" placeholder="0700 123 456" value={form.whatsapp_phone} onChange={set('whatsapp_phone')} />
          </label>
          <p className="format-hint">Район и номер увидят все. Точный адрес не пишите.</p>

          <p className="checked-note">
            <Icon name="shield" size={20} />
            <span>
              {live
                ? 'Цены, город и район можно менять свободно. Если поменяете слова, фото или номер, мы посмотрим услугу ещё раз, и на это время она уйдёт из раздела.'
                : 'Сначала услугу посмотрим мы: фото, цены и описание. После этого она появится в разделе.'}
            </span>
          </p>

          {!announced && (
            <label className="filter-checkbox share-check">
              <input type="checkbox" checked={form.share_ok} onChange={(e) => put('share_ok', e.target.checked)} />
              <span>
                Рассказать обо мне в соцсетях Шабашки: Telegram, WhatsApp, Threads и Instagram. Напишем имя, район, работы и
                цены — без номера и без фото.
              </span>
            </label>
          )}

          {error && <p className="status-msg error">{error}</p>}
          {!live && (
            <p className="consent-line">
              Отправляя, вы соглашаетесь с <Link to="/terms">условиями</Link> и <Link to="/privacy">политикой</Link>: фото и цены
              ваши, за работу перед заказчиком отвечаете вы.
            </p>
          )}
          <button className="submit-btn" type="submit" disabled={submitting || uploading}>
            {uploading ? 'Дождитесь загрузки фото…' : submitting ? 'Отправляем…' : live ? 'Сохранить' : 'Отправить на проверку'}
          </button>
        </form>
      </div>
    </div>
  );
}
