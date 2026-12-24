import { NavLink } from 'react-router-dom';
import BetaNote from './BetaNote';

// Два взгляда на одно: что сделают и кто сделает.
export default function ServiceTabs() {
  return (
    <>
      <BetaNote className="on-red" />
      <nav className="service-tabs" aria-label="Услуги и мастера">
        <NavLink to="/uslugi" end>
          Работы и цены
        </NavLink>
        <NavLink to="/mastera" end>
          Мастера и отзывы
        </NavLink>
      </nav>
    </>
  );
}
