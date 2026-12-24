import { Link } from 'react-router-dom';
import { whereLine } from '../cardMeta';
import FavoriteButton from './FavoriteButton';
import FormatIcon from './FormatIcon';
import Icon from './Icon';
import ProfessionArt from './ProfessionArt';
import { StudentBadge } from './StudentField';

const IMPORTED_HINT =
  'Взято из открытых чатов и прошло фильтр на сетевой маркетинг и мошенничество. Автора мы не проверяли';

// Строка списка — одна для заказа, вакансии и задачи биржи: рисунок профессии, заголовок с
// «где и когда» и сумма крупно справа, чтобы список пробегали глазами по ней (дизайн «Плакат»,
// 23 декабря 2026, docs/plans). Описания здесь нет, оно на странице объявления.
//
// art — своя картинка вместо рисунка профессии: у услуги это фото работы (ServiceCard.jsx).
export default function ListingCard({ to, category, art, city, terms, date, favorite, title, detail, pay, imported, flags }) {
  return (
    <div className="order-card">
      {art || <ProfessionArt category={category} />}
      <div className="order-card-body">
        {/* Ссылка растянута на всю строку (см. CSS): звёздочка лежит рядом с ней, а не
            внутри — кнопка в ссылке сбивает с толку чтецов с экрана. */}
        <h3>
          <Link to={to} className="order-card-link">
            {title}
          </Link>
        </h3>
        <span className="order-card-meta" title={imported ? IMPORTED_HINT : undefined}>
          {whereLine({ city, terms, date })}
        </span>
        {detail && <span className="order-card-meta">{detail}</span>}
        <CardFlags {...flags} />
      </div>
      <Pay {...pay} />
      {favorite && <FavoriteButton type={favorite.type} id={favorite.id} className="order-card-fav" />}
    </div>
  );
}

// Сумма строки: число крупно, под ним — в чём она (salaryParts и budgetParts в salary.js).
export function Pay({ edge, sum, unit }) {
  return (
    <span className={`pay${sum.length > 9 ? ' pay-long' : ''}`}>
      {sum && (
        <b>
          {edge && <i>{edge} </i>}
          {sum}
        </b>
      )}
      <small>{unit}</small>
    </span>
  );
}

// Значки карточки — только по делу: «офлайн» не показываем, так работает большинство.
// online, students, pinned, example, imported, phoneOk — булевы. «Проверено» не пишем: личность мы не
// проверяем, а такая метка читается как ручательство.
export function CardFlags({ online, students, pinned, example, imported, phoneOk } = {}) {
  if (!online && !students && !pinned && !example && !imported && !phoneOk) return null;
  return (
    <span className="order-card-flags">
      {pinned && <TopBadge />}
      {students && <StudentBadge />}
      {online && (
        <span className="card-flag">
          <FormatIcon name="online" size={14} /> Онлайн
        </span>
      )}
      {phoneOk && (
        <span className="card-flag card-flag-ok">
          <Icon name="phone" size={14} /> Номер подтверждён
        </span>
      )}
      {imported && (
        <span className="card-flag" title={IMPORTED_HINT}>
          Из чатов
        </span>
      )}
      {example && <span className="badge badge-example">Пример</span>}
    </span>
  );
}

export function TopBadge() {
  return (
    <span className="badge pinned">
      <Icon name="flame" size={14} /> Топ
    </span>
  );
}
