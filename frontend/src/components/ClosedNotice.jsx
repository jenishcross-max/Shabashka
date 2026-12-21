import { Link } from 'react-router-dom';
import Icon from './Icon';

// Первое, что видит пришедший по ссылке из старого поста: объявление закрыто, номера нет. Карточку не
// удаляем — на неё ведут ролики и треды, которые продолжают собирать просмотры (backend/src/closedView.js).
export default function ClosedNotice({ order = false, similar = false }) {
  return (
    <div className="closed-notice" role="status">
      <Icon name="info" size={22} />
      <div>
        <strong>{order ? 'Заказ закрыт' : 'Вакансия закрыта'}</strong>
        <p>
          Откликнуться уже нельзя, номер убран. Свежие — в разделе <Link to="/day">«Вакансии дня»</Link>
          {similar && ', похожие — внизу страницы'}.
        </p>
      </div>
    </div>
  );
}
