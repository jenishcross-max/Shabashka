import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { relativeDate } from '../formatDate';
import { useMeta } from '../useMeta';

const KIND = { vacancy: 'Вакансия', order: 'Заказ' };
const PATH = { vacancy: 'vacancies', order: 'orders' };

// «Как убрать объявление» (владелец, 25 декабря 2026): человеку звонят по объявлению, которого он не давал, или
// работника уже нашли. Искать свою карточку среди сотен он не станет — вводит номер и закрывает здесь. Закрывает
// обычная жалоба: правила и лимиты — в backend/src/reportsRepo.js.
export default function Remove() {
  const [phone, setPhone] = useState('');
  const [listings, setListings] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');

  useMeta('Как убрать своё объявление — Шабашка', 'Звонят по объявлению, которого вы не давали? Введите свой номер и закройте объявление сами, без регистрации.');

  async function find(e) {
    e.preventDefault();
    setError('');
    setSearching(true);
    try {
      setListings((await api.findMine(phone)).listings);
    } catch (err) {
      setListings(null);
      setError(err.message);
    }
    setSearching(false);
  }

  return (
    <div className="landing post-page">
      <header className="landing-head">
        <h1>Как убрать своё объявление</h1>
        <p className="landing-intro">
          Звонят по объявлению, которого вы не давали? Или работника уже нашли? Введите свой номер, найдите объявление и
          закройте его. Регистрация не нужна.
        </p>
        <form className="remove-form" onSubmit={find}>
          <input
            type="tel"
            autoComplete="tel"
            required
            aria-label="Ваш номер телефона"
            placeholder="0700 12 34 56"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <button type="submit" disabled={searching}>
            {searching ? 'Ищем…' : 'Найти'}
          </button>
        </form>
      </header>

      <div aria-live="polite">
        {error && <p className="status-msg error">{error}</p>}
        {listings?.length === 0 && (
          <p className="remove-empty">
            <b>С этим номером на сайте ничего не открыто.</b> Если звонки идут, номер мог остаться в группе или в старом
            посте. Что тогда делать — ниже.
          </p>
        )}
        {listings?.length > 0 && (
          <ul className="remove-list">
            {listings.map((item) => (
              <Item key={`${item.type}-${item.id}`} item={item} />
            ))}
          </ul>
        )}
      </div>

      <section className="remove-help">
        <h2>Откуда у вас мой номер</h2>
        <p>
          Вакансии и подработку мы берём из открытых групп в Telegram. Кто-то написал там пост с вашим номером, и он
          попал на сайт.
        </p>
        <h2>Что будет, когда закрою</h2>
        <p>
          Номер сразу пропадёт с сайта, а наши посты в соцсетях будут вести на закрытое объявление. Если нажать «Это не
          моё», посты с этим номером из групп мы ещё 30 дней не берём.
        </p>
        <h2>Закрыли, а звонить не перестали</h2>
        <p>
          Скорее всего, номер остался в группе, где его написали. Там его удаляет только админ группы, напишите ему. Если
          номер виден в нашем старом посте, пришлите ссылку на пост:{' '}
          <a href="mailto:jeni00009sh@gmail.com">jeni00009sh@gmail.com</a>.
        </p>
      </section>
    </div>
  );
}

function Item({ item }) {
  const [step, setStep] = useState('ask'); // ask, sending, closed, sent
  const [error, setError] = useState('');

  async function close(kind) {
    setError('');
    setStep('sending');
    try {
      const { closed } = await (item.type === 'vacancy' ? api.reportVacancy : api.reportOrder)(item.id, { kind });
      setStep(closed ? 'closed' : 'sent');
    } catch (err) {
      setError(err.message);
      setStep('ask');
    }
  }

  return (
    <li>
      <p className="remove-what">
        {KIND[item.type]} · {item.city} · {relativeDate(item.created_at)}
      </p>
      <h2>
        <Link to={`/${PATH[item.type]}/${item.id}`}>{item.title}</Link>
      </h2>
      {step === 'closed' && <p className="remove-done">Закрыли. Номера на сайте больше нет.</p>}
      {step === 'sent' && <p className="remove-done">Передали на проверку. Если всё так, закроем.</p>}
      {(step === 'ask' || step === 'sending') && (
        <>
          <div className="remove-actions">
            <button type="button" disabled={step === 'sending'} onClick={() => close('mine')}>
              Это не моё
            </button>
            <button type="button" disabled={step === 'sending'} onClick={() => close('filled')}>
              Работника нашли
            </button>
          </div>
          {!item.instant && <p className="remove-what">Это объявление закроем после проверки.</p>}
          {error && <p className="status-msg error">{error}</p>}
        </>
      )}
    </li>
  );
}
