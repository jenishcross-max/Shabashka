import { Link } from 'react-router-dom';
import Logo from './Logo';
import { SOCIALS, SocialIcon } from './SocialLinks';

// О новых условиях предупреждаем за месяц (docs/research/2026-12-24-zakony.md); после этой даты строка пропадёт сама.
const NEW_TERMS = '2027-01-24';

export default function Footer() {
  return (
    <footer className="site-footer">
      {Date.now() < Date.parse(NEW_TERMS) && (
        <p className="terms-notice">
          <b>Обновили условия и политику.</b> Для тех, кто зарегистрировался раньше, они действуют с 24 января 2027 года.{' '}
          <Link to="/terms">Условия</Link>, <Link to="/privacy">политика</Link>
        </p>
      )}
      <div className="site-footer-cols">
        <div>
          <div className="footer-brand">
            <Logo size="sm" />
            <span className="footer-studio">Tirek IT Studio</span>
          </div>
          <p>
            Доска объявлений для поиска подработки и мастеров в Кыргызстане. Заказчики размещают
            задачи, исполнители откликаются в WhatsApp или в сообщениях на сайте — без комиссии.
          </p>
        </div>
        <div>
          <h4>Разделы</h4>
          <ul>
            <li>
              <Link to="/day">Вакансии дня</Link>
            </li>
            <li>
              <Link to="/orders">Все заказы</Link>
            </li>
            <li>
              <Link to="/uslugi">Услуги мастеров с ценами</Link>
            </li>
            <li>
              <Link to="/ads">Объявления: сдам, продам</Link>
            </li>
            <li>
              <Link to="/register">Разместить заказ</Link>
            </li>
            <li>
              <Link to="/favorites">Избранное</Link>
            </li>
          </ul>
        </div>
        <div>
          <h4>Информация</h4>
          <ul>
            <li>
              <Link to="/ubrat">Как убрать объявление</Link>
            </li>
            <li>
              <Link to="/terms">Условия использования</Link>
            </li>
            <li>
              <Link to="/privacy">Политика конфиденциальности</Link>
            </li>
          </ul>
        </div>
        <div>
          <h4>Контакты</h4>
          <ul>
            <li>
              <a href="mailto:jeni00009sh@gmail.com">jeni00009sh@gmail.com</a>
            </li>
          </ul>
        </div>
        <div>
          <h4>Мы в соцсетях</h4>
          {/* Ссылки нужны не только людям: поисковик идёт по ним с сайта на профили
              и обратно и убеждается, что это один и тот же проект. */}
          <ul>
            {SOCIALS.map((s) => (
              <li key={s.id}>
                <a className="footer-social" href={s.url} target="_blank" rel="noopener noreferrer me">
                  <SocialIcon id={s.icon || s.id} />
                  {s.name}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="copyright">© {new Date().getFullYear()} Шабашка · Tirek IT Studio</p>
    </footer>
  );
}
