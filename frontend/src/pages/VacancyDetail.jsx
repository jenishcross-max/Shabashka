import { useCallback, useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { relativeDate } from '../formatDate';
import { useAuth } from '../context/AuthContext';
import { employmentLabel } from '../employmentTypes';
import { experienceLabel } from '../experienceLevels';
import VacancyCard, { formatSalary } from '../components/VacancyCard';
import FavoriteButton from '../components/FavoriteButton';
import Icon from '../components/Icon';
import IgraPromo from '../components/IgraPromo';
import ProfessionArt from '../components/ProfessionArt';
import { TopBadge } from '../components/ListingCard';
import ReportSheet, { ReportLine } from '../components/ReportSheet';
import { SocialGlyph } from '../components/SocialLinks';
import SafetyNote from '../components/SafetyNote';
import ClosedNotice from '../components/ClosedNotice';
import SubscribeButton from '../components/SubscribeButton';
import ChannelButton from '../components/ChannelButton';
import GroupButtons, { ChatButton, GROUPS_HINT, fromWhatsapp } from '../components/GroupButtons';
import { SkeletonOrderDetail } from '../components/Skeleton';
import { useMeta, useJsonLd } from '../useMeta';
import { viewWord } from '../plural';
import { shownViews } from '../views';
import { landingForCategory, landingPath } from '../landings';
import { StudentBadge } from '../components/StudentField';
import { salaryUnit, JUNK_BELOW } from '../salary';
import { trackContact, telLink } from '../contact';
import { TradeInvite } from '../components/MasterInvite';
import { lastList } from '../listState';
import { copyLink } from '../share';
import LoadError from '../components/LoadError';

// schema.org JobPosting ожидает свои значения employmentType, а не наши внутренние коды.
const SCHEMA_EMPLOYMENT_TYPE = {
  full_time: 'FULL_TIME',
  part_time: 'PART_TIME',
  shift: 'OTHER',
  // Разовая работа — временная (как в backend/src/meta.js).
  gig: 'TEMPORARY',
  internship: 'INTERN',
};

// Вакансию из чата бот публикует от имени админа: его имя у всех них было
// «работодателем» — и на карточке, и для Google. Настоящего имени у нас нет
// (аудит 12 ноября 2026, см. docs/research) — пишем честно, как в meta.js.
const IMPORTED_EMPLOYER = 'Частный работодатель';
const salaryOf = (value) => (Number(value) >= JUNK_BELOW ? Number(value) : null);

// Столько живёт вакансия из чата: как VACANCY_DAYS в backend/src/staleListings.js.
const IMPORTED_DAYS = 14;
const expiresAt = (vacancy) =>
  new Date(new Date(vacancy.bumped_at || vacancy.created_at).getTime() + IMPORTED_DAYS * 24 * 3600 * 1000).toISOString();

function waLink(phone, title) {
  const digits = phone.replace(/[^\d]/g, '');
  const text = encodeURIComponent(`Здравствуйте! Пишу по вакансии «${title}» на Шабашка.`);
  return `https://wa.me/${digits}?text=${text}`;
}

export default function VacancyDetail() {
  const { id } = useParams();
  const { user, token } = useAuth();
  const navigate = useNavigate();
  const [vacancy, setVacancy] = useState(null);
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

  // Переход на соседнюю вакансию из «Похожих» не размонтирует страницу:
  // сбрасываем прежнюю и не даём запоздавшему ответу лечь поверх новой.
  useEffect(() => {
    let alive = true;
    setVacancy(null);
    setError(null);
    setSimilar([]);
    api
      .vacancy(id, token)
      .then(({ vacancy }) => alive && setVacancy(vacancy))
      .catch((e) => alive && setError(e));
    // С одной вакансии раньше некуда было идти дальше — человек уходил с сайта.
    api
      .similarVacancies(id)
      .then(({ vacancies }) => alive && setSimilar(vacancies))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // Вход известен с первого кадра (AuthContext), а повтор запроса накрутил бы просмотры.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function respond(how) {
    trackContact('vacancy', vacancy.id, how);
    setContacted(vacancy.id);
  }

  async function handleShare() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: vacancy.title, url });
      } catch {
        // пользователь отменил
      }
      return;
    }
    if (!(await copyLink(url))) return;
    setShareMsg('Ссылка скопирована');
    setTimeout(() => setShareMsg(''), 2500);
  }

  // Сервер закрыл вакансию по жалобе: показываем её закрытой сразу. Текст без номеров берём из списка по
  // id — он, в отличие от самой страницы, просмотров не считает.
  function handleClosedByReport() {
    setVacancy((shown) => ({ ...shown, status: 'closed', whatsapp_phone: null }));
    window.scrollTo(0, 0);
    api
      .vacanciesBatch([vacancy.id])
      .then(({ vacancies: [row] }) => row && setVacancy((shown) => (shown?.id === row.id ? { ...shown, ...row } : shown)))
      .catch(() => {});
  }

  // «Уберите объявление» — закрываем, а не удаляем: пост или ролик с этой ссылкой остаётся.
  async function handleClose() {
    if (!window.confirm('Закрыть вакансию? Номер пропадёт с сайта, карточка и посты останутся.')) return;
    try {
      const data = await api.setVacancyStatus(vacancy.id, 'closed', token);
      setVacancy(data.vacancy);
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
      const { conversation } = await api.startVacancyConversation(vacancy.id, draft, token);
      navigate(`/messages/${conversation.id}`);
    } catch (err) {
      setSendError(err.message);
    } finally {
      setSending(false);
    }
  }

  useMeta(
    vacancy && `${vacancy.title} — Шабашка`,
    vacancy &&
      `${vacancy.category} · ${vacancy.city} · ${formatSalary(vacancy.salary_min, vacancy.salary_max)} — ${vacancy.description}`.slice(
        0,
        160
      )
  );

  // Разметка — только у живой вакансии: закрытую Google показал бы как открытую,
  // а примера не существует (как в backend/src/meta.js).
  useJsonLd(
    vacancy && vacancy.status === 'open' && !vacancy.is_example && {
      '@context': 'https://schema.org/',
      '@type': 'JobPosting',
      title: vacancy.title,
      description: vacancy.description,
      datePosted: vacancy.created_at,
      // Вакансию из чата бэкенд закрывает сам через две недели после выхода или
      // поднятия, кроме закреплённой (см. backend/src/staleListings.js) — Google
      // должен знать срок, иначе показывает в поиске давно занятые места.
      ...(vacancy.is_imported && !vacancy.pinned ? { validThrough: expiresAt(vacancy) } : {}),
      employmentType: SCHEMA_EMPLOYMENT_TYPE[vacancy.employment_type] || 'OTHER',
      hiringOrganization: {
        '@type': 'Organization',
        name: vacancy.is_imported ? IMPORTED_EMPLOYER : vacancy.owner_name,
      },
      jobLocation: {
        '@type': 'Place',
        address: {
          '@type': 'PostalAddress',
          addressLocality: vacancy.city,
          addressCountry: 'KG',
        },
      },
      // У удалённой работы Google требует страну, откуда можно откликаться
      // (как в backend/src/meta.js), иначе вакансия не идёт в блок вакансий.
      ...(vacancy.work_format === 'online'
        ? {
            jobLocationType: 'TELECOMMUTE',
            applicantLocationRequirements: { '@type': 'Country', name: 'Kyrgyzstan' },
          }
        : {}),
      // Меньше 5 000 сом — за день, «10 сом» — не зарплата (см. salary.js).
      ...(salaryOf(vacancy.salary_min) || salaryOf(vacancy.salary_max)
        ? {
            baseSalary: {
              '@type': 'MonetaryAmount',
              currency: 'KGS',
              value: {
                '@type': 'QuantitativeValue',
                minValue: salaryOf(vacancy.salary_min) || salaryOf(vacancy.salary_max),
                maxValue: salaryOf(vacancy.salary_max) || salaryOf(vacancy.salary_min),
                unitText: salaryUnit(vacancy.salary_min, vacancy.salary_max),
              },
            },
          }
        : {}),
    }
  );

  if (error) return <LoadError error={error} backTo={lastList('/vacancies')} backLabel="Ко всем вакансиям" />;
  if (!vacancy) return <SkeletonOrderDetail />;

  const isOwner = user?.id === vacancy.user_id;
  const closed = vacancy.status === 'closed';
  const canClose = !closed && !vacancy.is_example && (isOwner || user?.role === 'admin');
  const views = shownViews(vacancy, isOwner);
  const categoryLanding = landingForCategory(vacancy.category);
  // Вакансию из чата публикует бот от имени админа: переписка на сайте ушла бы
  // ему, а не работодателю. Есть номер — остаются звонок и WhatsApp.
  const chatHere = !(vacancy.is_imported && vacancy.whatsapp_phone);

  return (
    <div className="order-detail-wrap">
      <Link to={lastList('/vacancies')} state={{ restore: true }} className="back-link">
        ← Ко всем вакансиям
      </Link>
      <div className="order-detail">
        {closed && !vacancy.is_example && <ClosedNotice similar={similar.length > 0} />}
        <div className="badges-row">
          <ProfessionArt category={vacancy.category} />
          <div className="badges-list">
            <span className="badge">{vacancy.category}</span>
            {vacancy.status !== 'open' && <span className="badge status-closed">Закрыта</span>}
            {!!vacancy.for_students && <StudentBadge />}
            {!!vacancy.pinned && <TopBadge />}
            {!!vacancy.is_example && <span className="badge badge-example">Пример</span>}
          </div>
          <FavoriteButton type="vacancy" id={vacancy.id} className="order-detail-fav" />
        </div>
        <h1>{vacancy.title}</h1>
        <p className="meta">
          <span><Icon name="briefcase" /> {employmentLabel(vacancy.employment_type)}</span>
          {vacancy.work_format === 'online' && <span><Icon name="globe" /> Онлайн</span>}
          <span><Icon name="chart" /> Опыт: {experienceLabel(vacancy.experience)}</span>
          <span>
            <Icon name="pin" /> {vacancy.city}
            {vacancy.address ? `, ${vacancy.address}` : ''}
          </span>
          {vacancy.schedule && <span><Icon name="clock" /> {vacancy.schedule}</span>}
          {/* У вакансии из чата «работодателем» было имя админа, от чьего имени её
              публикует бот. Честнее — откуда она и что с ней сделали. */}
          {vacancy.is_imported ? (
            <span><Icon name="shield" /> Из чата, прошла фильтр Шабашки</span>
          ) : (
            <span><Icon name="user" /> Работодатель: {vacancy.owner_name}</span>
          )}
          <span>
            <Icon name="eye" /> {views} {viewWord(views)}
          </span>
        </p>

        <div className="budget-box">
          <span className="label">Зарплата</span>
          <span className="value">{formatSalary(vacancy.salary_min, vacancy.salary_max)}</span>
        </div>

        <h3 className="desc-heading">Обязанности</h3>
        <p className="description">{vacancy.description}</p>

        {vacancy.requirements && (
          <>
            <h3 className="desc-heading">Требования</h3>
            <p className="description">{vacancy.requirements}</p>
          </>
        )}

        {vacancy.conditions && (
          <>
            <h3 className="desc-heading">Условия</h3>
            <p className="description">{vacancy.conditions}</p>
          </>
        )}

        {vacancy.is_example ? (
          <p className="status-msg">
            Это пример вакансии — он показывает, как выглядит реальное объявление. Откликнуться
            нельзя, отклики на него никто не увидит.
          </p>
        ) : (
          !closed &&
          vacancy.whatsapp_phone && (
            // Панель контакта прилипает к низу экрана: кнопка WhatsApp стояла ниже
            // первого экрана (959 px при 746 видимых), а «Позвонить» не было вовсе —
            // хотя в посте номер есть и звонят оттуда в одно касание (аудит
            // 12 ноября 2026, см. docs/research).
            <div className="contact-bar">
              <a className="contact-call" href={telLink(vacancy.whatsapp_phone)} onClick={() => respond('tel')}>
                <Icon name="phone" size={20} /> Позвонить
              </a>
              <a
                className="whatsapp-btn"
                href={waLink(vacancy.whatsapp_phone, vacancy.title)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => respond('wa')}
              >
                <SocialGlyph id="whatsapp" size={20} /> WhatsApp
              </a>
            </div>
          )
        )}

        <TradeInvite show={!isOwner && contacted === vacancy.id} category={vacancy.category} />
        {!vacancy.is_example && !closed && !isOwner && <ReportLine onClick={() => setReporting(true)} />}

        {/* Повод вернуться — сразу под контактом, а не после блока «Войдите»:
            кто нажал «Позвонить», дальше уже не листает. С поста приходят на
            одну вакансию — следующие по этой профессии пусть придут сами. */}
        {!vacancy.is_example && (
          <div className="detail-subscribe">
            <SubscribeButton category={vacancy.category} />
            {fromWhatsapp() ? (
              <GroupButtons />
            ) : (
              <>
                <ChannelButton />
                <ChatButton />
              </>
            )}
            <span>
              {fromWhatsapp()
                ? GROUPS_HINT
                : 'Без регистрации. В Telegram — по вашей профессии, в канале WhatsApp — подборки пять раз в день, в группе можно писать самим.'}
            </span>
          </div>
        )}

        {!vacancy.is_example && !closed && (
          <>
            {!isOwner && chatHere && (
              <div className="apply-box">
                <h3>Или напишите прямо здесь</h3>
                {user ? (
                  <form onSubmit={handleSendMessage}>
                    <textarea
                      rows={3}
                      maxLength={2000}
                      placeholder="Расскажите коротко о себе и опыте — работодатель ответит в этой переписке."
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                    />
                    {sendError && <p className="status-msg error">{sendError}</p>}
                    <button className="submit-btn" type="submit" disabled={sending || !draft.trim()}>
                      {sending ? 'Отправляем…' : 'Отправить отклик'}
                    </button>
                  </form>
                ) : (
                  <p className="apply-login-hint">
                    <Link to="/login" state={{ from: { pathname: `/vacancies/${vacancy.id}` } }}>
                      Войдите
                    </Link>{' '}
                    или <Link to="/register">зарегистрируйтесь</Link>, чтобы переписываться с
                    работодателем на сайте. Написать в WhatsApp можно и без аккаунта.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {!vacancy.is_example && !closed && <SafetyNote isImported={vacancy.is_imported} />}

        {/* single — когда рядом с «Поделиться» никого нет: у примера вакансии
            нет ни кнопки правки, ни жалобы. */}
        <div className={`secondary-actions${!isOwner && vacancy.is_example ? ' single' : ''}`}>
          <button type="button" onClick={handleShare}>
            <Icon name="link" /> {shareMsg || 'Поделиться'}
          </button>
          {isOwner ? (
            <Link to={`/vacancies/${vacancy.id}/edit`} className="admin-btn-ghost secondary-link">
              <Icon name="edit" /> Изменить вакансию
            </Link>
          ) : (
            !vacancy.is_example && (
              <button type="button" className="muted" onClick={() => setReporting(true)}>
                <Icon name="flag" /> Пожаловаться
              </button>
            )
          )}
        </div>

        {canClose && (
          <button type="button" className="close-listing" onClick={handleClose}>
            {closeError || 'Закрыть вакансию'}
          </button>
        )}

        {!vacancy.is_example && !closed && (
          <p className="hint">
            {!chatHere
              ? 'Звоните или пишите в WhatsApp — регистрация не нужна.'
              : vacancy.whatsapp_phone
              ? 'В WhatsApp можно написать без регистрации. Переписка на сайте — для тех, кто вошёл в аккаунт.'
              : 'Работодатель не указал WhatsApp — написать можно только через переписку на сайте, для этого нужен аккаунт.'}
          </p>
        )}
      </div>

      {!closed && <IgraPromo />}

      {similar.length > 0 && (
        <div className="similar-orders">
          <div className="section-head">
            <h2>Ещё вакансии</h2>
            {/* Своя профессия — на её страницу (см. landings.js), иначе — ко всем. */}
            {categoryLanding ? (
              <Link to={landingPath(categoryLanding)}>Все: {categoryLanding.short.toLowerCase()}</Link>
            ) : (
              <Link to="/vacancies">Все вакансии</Link>
            )}
          </div>
          <div className="order-grid">
            {similar.map((v) => (
              <VacancyCard key={v.id} vacancy={v} />
            ))}
          </div>
        </div>
      )}

      <ReportSheet
        open={reporting}
        onClose={closeReport}
        type="vacancy"
        item={vacancy}
        send={(body) => api.reportVacancy(vacancy.id, body)}
        onClosed={handleClosedByReport}
      />
    </div>
  );
}
