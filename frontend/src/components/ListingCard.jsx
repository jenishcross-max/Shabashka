import { Link } from 'react-router-dom';
import { whereLine } from '../cardMeta';
import FavoriteButton from './FavoriteButton';
import FormatIcon from './FormatIcon';
import Icon from './Icon';
import ProfessionArt from './ProfessionArt';
import { StudentBadge } from './StudentField';

const IMPORTED_HINT =
  'Взято из открытых чатов и прошло фильтр на сетевой маркетинг и мошенничество. Автора мы не проверяли';

// Одна схема для заказа, вакансии и задачи биржи. Слева — рисунок профессии вместо плашки
// с её названием, сумма — сразу под заголовком: по ней и решают, открывать ли. Описания
// здесь нет, оно на странице объявления: с ним на экран телефона помещалась одна вакансия
// из 440, без него — три (редизайн 15 декабря 2026, docs/plans).
export default function ListingCard({ to, category, city, date, favorite, title, detail, price, priceMuted, imported, flags }) {
  return (
    <div className="order-card">
      <ProfessionArt category={category} />
      <div className="order-card-body">
        {/* Ссылка растянута на всю карточку (см. CSS): звёздочка лежит рядом с ней, а не
            внутри — кнопка в ссылке сбивает с толку чтецов с экрана. */}
        <h3>
          <Link to={to} className="order-card-link">
            {title}
          </Link>
        </h3>
        <span className={`budget${priceMuted ? ' muted-budget' : ''}`}>{price}</span>
        <span className="order-card-meta" title={imported ? IMPORTED_HINT : undefined}>
          {whereLine({ city, date, imported })}
        </span>
        {detail && <span className="order-card-meta">{detail}</span>}
        <CardFlags {...flags} />
      </div>
      {favorite && <FavoriteButton type={favorite.type} id={favorite.id} className="order-card-fav" />}
    </div>
  );
}

// Значки карточки — только по делу: «офлайн» не показываем, так работает большинство.
// online, students, pinned, example, imported — булевы.
export function CardFlags({ online, students, pinned, example, imported } = {}) {
  if (!online && !students && !pinned && !example && !imported) return null;
  return (
    <span className="order-card-flags">
      {pinned && <TopBadge />}
      {students && <StudentBadge />}
      {online && (
        <span className="card-flag">
          <FormatIcon name="online" size={14} /> Онлайн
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
