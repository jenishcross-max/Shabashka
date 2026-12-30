import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { trackPageview } from '../analytics';
import screen from '../assets/igra-ekran.jpg';
import icon from '../assets/igra-icon.png';
import { FORM, IGRA_META, IGRA_URL, STEPS, TEXTS, deviceOf, inChrome } from '../igra';
import { useMeta, useNoIndex } from '../useMeta';

const SEEN = 'shabashka:igra';
const readSeen = () => {
  try {
    return Number(localStorage.getItem(SEEN)) || 0;
  } catch {
    return 0;
  }
};

// Набор тестировщиков игры (см. igra.js). Сначала игра, потом анкета: просить почту и номер у человека, который
// ещё не видел, на что соглашается, — верный способ его потерять. Нажатую кнопку помним: человек уходит к Google и
// возвращается, следующая должна быть видна сразу. Каждый шаг Метрика видит отдельной страницей.
export default function Igra() {
  const [params, setParams] = useSearchParams();
  const [seen, setSeen] = useState(readSeen);
  const lang = params.get('l') === 'ky' ? 'ky' : 'ru';
  const t = TEXTS[lang];
  const device = deviceOf(navigator.userAgent);
  const link = (url) => (device === 'in-app' ? inChrome(url) : url);

  useMeta(`${IGRA_META.title} — Шабашка`, IGRA_META.description);
  useNoIndex();

  function go(step) {
    trackPageview(`/igra/shag-${step}`);
    const next = Math.max(seen, step);
    setSeen(next);
    try {
      localStorage.setItem(SEEN, String(next));
    } catch {
      // без памяти кнопки работают, просто не подсвечиваются
    }
  }

  function speak(next) {
    const copy = new URLSearchParams(params);
    if (next === 'ky') copy.set('l', 'ky');
    else copy.delete('l');
    setParams(copy, { replace: true });
  }

  const here = `${IGRA_URL}${lang === 'ky' ? '?l=ky' : ''}`;
  const buttonClass = (step) => (step === seen + 1 && device !== 'in-app' ? 'igra-button' : 'igra-button igra-button-quiet');

  return (
    <div className="landing post-page igra" lang={lang}>
      <header className="landing-head">
        <div className="igra-lang" role="group" aria-label="Язык">
          <button type="button" aria-pressed={lang === 'ru'} onClick={() => speak('ru')}>
            По-русски
          </button>
          <button type="button" aria-pressed={lang === 'ky'} onClick={() => speak('ky')}>
            Кыргызча
          </button>
        </div>
        <h1>{t.h1}</h1>
        <p className="landing-intro">{t.intro}</p>
        <p className="igra-trust">{t.trust}</p>
      </header>

      {device === 'in-app' && (
        <section className="igra-notice">
          <p>{t.chrome.text}</p>
          <a className="igra-button" href={inChrome(here)} onClick={() => trackPageview('/igra/chrome')}>
            {t.chrome.button}
          </a>
          <p className="igra-small">{t.chrome.hint}</p>
        </section>
      )}
      {device === 'iphone' && (
        <section className="igra-notice">
          <p>{t.iphone.text}</p>
          <a className="igra-button" href={`https://wa.me/?text=${encodeURIComponent(`${t.iphone.message} ${here}`)}`}>
            {t.iphone.button}
          </a>
        </section>
      )}
      {device === 'desktop' && (
        <section className="igra-notice">
          <p>{t.desktop.text}</p>
        </section>
      )}

      <section>
        <h2>{t.stepsTitle}</h2>
        <p className="igra-small">{t.stepsNote}</p>
        <ol className="igra-steps">
          {STEPS.map(({ url, look }, i) => (
            <li key={url}>
              <h3>{t.steps[i].title}</h3>
              <p>{t.steps[i].text}</p>
              {/* Картинка — внутри ссылки: на нарисованную кнопку тоже нажмут. */}
              <a className="igra-go" href={link(url)} onClick={() => go(i + 1)}>
                <span className={buttonClass(i + 1)}>{t.steps[i].button}</span>
                <span className="igra-look">
                  <span className="igra-small">{t.look}</span>
                  <span className="igra-look-site">
                    <img src={icon} alt="" width="28" height="28" />
                    {look.site}
                  </span>
                  <span className={`igra-look-button igra-look-${look.kind}`}>{look.button}</span>
                </span>
              </a>
            </li>
          ))}
          <li>
            <h3>{t.form.title}</h3>
            <p>{t.form.text}</p>
            <a className={buttonClass(4)} href={FORM} onClick={() => go(4)}>
              {t.form.button}
            </a>
            <p className="igra-small">{t.form.terms}</p>
          </li>
        </ol>
        <p className="igra-help">{t.help}</p>
      </section>

      <section className="igra-game">
        <img src={screen} alt="" width="480" height="724" loading="lazy" />
        <div>
          <h2>{t.game.title}</h2>
          <p>{t.game.text}</p>
          <h2>{t.why.title}</h2>
          <p>{t.why.text}</p>
        </div>
      </section>
    </div>
  );
}
