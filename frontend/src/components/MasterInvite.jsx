import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { TRADES } from '../services';
import { SocialGlyph } from './SocialLinks';

// Зовём мастера выложить свои услуги. Из 15 заказов, которые люди подали сами, девять оказались от мастеров:
// «Кафель, гипсокартон», «Сантехник» (замер 23 декабря 2026) — они уже здесь, но не знали, куда идти.
// Главная дорога — бот: там без регистрации (backend/src/telegram/serviceForm.js).
export default function MasterInvite({ as: Heading = 'h3', title = 'Работаете на себя?' }) {
  const { user } = useAuth();
  const site = user ? { to: '/uslugi/new' } : { to: '/login', state: { from: { pathname: '/uslugi/new' } } };
  return (
    <section className="master-invite">
      <Heading>{title}</Heading>
      <p>
        Выложите свои услуги с ценами бесплатно. Заказчик увидит, что вы делаете и сколько это стоит, и сможет написать
        вам в WhatsApp.
      </p>
      <div className="master-invite-actions">
        <a href={api.subscribeUrl('usluga')} target="_blank" rel="noopener noreferrer" className="cta">
          <SocialGlyph id="telegram" size={20} /> В Telegram, без регистрации
        </a>
        <Link {...site} className="admin-btn-ghost">
          {user ? 'На сайте' : 'На сайте, со входом'}
        </Link>
      </div>
    </section>
  );
}

// Под кнопками «Позвонить» и WhatsApp: откликнулся на такую работу — значит, мастер.
export const TradeInvite = ({ show, category }) => (show && TRADES.has(category) ? <MasterInvite /> : null);
