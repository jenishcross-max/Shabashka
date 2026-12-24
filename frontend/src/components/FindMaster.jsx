import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { SERVICE_CATEGORIES } from '../services';
import { AdArt } from './ProfessionArt';
import { SocialGlyph } from './SocialLinks';

// На главной — самое частое, остальное — за «Другой работой»: восемнадцать строк подряд никто не читает.
const ON_HOME = ['repair', 'build', 'plumbing', 'electric', 'furniture', 'appliance', 'cargo', 'cleaning', 'auto'];

let asked; // один вопрос серверу на всё время, пока открыт сайт
function useBot() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    asked ||= api.masterReady().then((data) => data.ready).catch(() => false);
    asked.then(setReady);
  }, []);
  return ready;
}

// «Хочешь найти строителей — пиши на WhatsApp, там выбираешь категорию» (владелец, 23 декабря 2026). Встало
// на место биржи: регистрации нет, а мастеров спрашивает бот (backend/src/findMaster.js). Группа или работа отсюда
// уходит первым сообщением, и второй раз бот о ней не спросит. Номера у бота ещё нет — окно ведёт к мастерам на
// сайте. short — в «Услугах»: группы там свои, и без бота такое окно не нужно.
export default function FindMaster({ short = false, work = '' }) {
  const bot = useBot();
  if (short && !bot) return null;
  const link = (value) => ({ href: api.masterUrl('site', value), target: '_blank', rel: 'noopener noreferrer' });
  return (
    <section className={`find-master${short ? ' find-master-short' : ''}`}>
      <div>
        <h2>Нужен мастер?</h2>
        <p>
          {bot
            ? 'Напишите в WhatsApp, что сделать и где. Спросим мастеров, кто свободен, и ответим в течение 10 минут. Цену и фото работ увидите до того, как выбрать.'
            : 'Выберите, какая нужна работа. У мастеров указаны цены и показаны фото работ, писать им можно сразу в WhatsApp.'}
        </p>
        {!short && (bot ? <Go {...link(work)} /> : <Browse />)}
      </div>
      {short ? (
        <Go {...link(work)} />
      ) : (
        <ul className="find-master-list" aria-label="Какая работа нужна">
          {[...SERVICE_CATEGORIES.filter(([id]) => ON_HOME.includes(id)), ['', 'Другая работа']].map(([value, label]) => {
            const inside = (
              <>
                <AdArt category={value} />
                {label}
              </>
            );
            return <li key={value}>{bot ? <a {...link(value)}>{inside}</a> : <Link to={value ? `/uslugi?work=${value}` : '/uslugi'}>{inside}</Link>}</li>;
          })}
        </ul>
      )}
    </section>
  );
}

const NOTE = 'Мы только сводим с мастером, за работу не отвечаем:';
const Go = (props) => (
  <div className="find-master-act">
    <a {...props} className="find-master-go">
      <SocialGlyph id="whatsapp" size={22} /> Написать в WhatsApp
    </a>
    <small>
      Бесплатно и без регистрации, пока в тестовом режиме. {NOTE} <Link to="/terms">условия</Link>
    </small>
  </div>
);
const Browse = () => (
  <div className="find-master-act">
    <Link to="/uslugi" className="find-master-go">
      Все услуги с ценами
    </Link>
    <small>
      Бесплатно, пока в тестовом режиме. {NOTE} <Link to="/terms">условия</Link>
    </small>
  </div>
);
