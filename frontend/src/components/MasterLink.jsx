import { Link } from 'react-router-dom';
import { ratingLine } from '../services';
import Avatar from './Avatar';
import { Stars } from './Stars';

// Кто делает работу — на странице услуги: лицо, имя, оценка и дорога к отзывам.
export default function MasterLink({ master }) {
  return (
    <Link to={`/mastera/${master.id}`} className="master-link">
      <Avatar name={master.name} photo={master.photo} />
      <span className="master-link-text">
        <b>{master.name}</b>
        <span>
          {master.reviews > 0 && <Stars value={master.rating} size={15} />} {ratingLine(master)}
        </span>
      </span>
      <span className="master-link-go">Все услуги и отзывы</span>
    </Link>
  );
}
