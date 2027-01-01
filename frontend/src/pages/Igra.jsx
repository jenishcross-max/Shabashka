import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { trackPageview } from '../analytics';
import screen from '../assets/igra-ekran.jpg';
import icon from '../assets/igra-icon.png';
import { FORM, IGRA_META, IGRA_URL, STEPS, TEXTS, deviceOf, hasSteps, inChrome } from '../igra';
import { useMeta, useNoIndex } from '../useMeta';

const SEEN = 'shabashka:igra-shag';
const readSeen = () => {
  try {
    return Number(localStorage.getItem(SEEN)) || 0;
  } catch {
    return 0;
  }
};

// Набор тестировщиков игры (см. igra.js). Сначала игра, потом анкета: просить почту и номер у человека, который
// ещё не видел, на что соглашается, — верный способ его потерять. Кнопка одна — та, что нужна сейчас: пока видны
// были все, вторую не нажал никто, а третью нажали без второй (30.12.2026). Google открываем соседней вкладкой,
// вернувшийся попадает на следующий шаг. Каждый шаг Метрика видит отдельной страницей.
export default function Igra() {
  const [params, setParams] = useSearchParams();
  const [seen, setSeen] = useState(readSeen);
  const lang = params.get('l') === 'ky' ? 'ky' : 'ru';
  const t = TEXTS[lang];
  const device = deviceOf(navigator.userAgent, window);
  const steps = hasSteps(device);
  const left = steps && seen > 0 ? t.left[seen - 1] : '';

  useMeta(`${IGRA_META.title} — Шабашка`, IGRA_META.description);
  useNoIndex();

  function go(step) {
    trackPageview(`/igra/shag-${step}`);
    try {
      localStorage.setItem(SEEN, String(Math.max(seen, step)));
    } catch {
      // без памяти шаги работают, пока вкладка открыта
    }
    // Следующий шаг показываем, когда страница скрылась: иначе он подменил бы кнопку под пальцем, пока Google грузится.
    let timer = 0;
    const next = () => {
      document.removeEventListener('visibilitychange', next);
      clearTimeout(timer);
      setSeen((now) => Math.max(now, step));
      window.scrollTo(0, 0);
    };
    document.addEventListener('visibilitychange', next);
    timer = setTimeout(next, 4000);
  }

  function speak(next) {
    const copy = new URLSearchParams(params);
    if (next === 'ky') copy.set('l', 'ky');
    else copy.delete('l');
    setParams(copy, { replace: true });
  }

  const here = `${IGRA_URL}${lang === 'ky' ? '?l=ky' : ''}`;
  const open = (step) => ({ target: '_blank', rel: 'noreferrer', onClick: () => go(step) });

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
        <p className="landing-intro" aria-live="polite">
          {left || t.intro}
        </p>
        {!left && <p className="igra-trust">{t.trust}</p>}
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
          <a
            className="igra-button"
            onClick={() => trackPageview('/igra/pereslat')}
            href={`https://wa.me/?text=${encodeURIComponent(`${t.iphone.message} ${here}`)}`}
          >
            {t.iphone.button}
          </a>
        </section>
      )}
      {device === 'desktop' && (
        <section className="igra-notice">
          <p>{t.desktop.text}</p>
        </section>
      )}

      {steps && (
        <section>
          <h2>{t.stepsTitle}</h2>
          <ol className="igra-steps">
            {[...STEPS, { url: FORM }].map(({ url, look }, i) => {
              const step = i + 1;
              const { title, text, button } = t.steps[i] ?? t.form;
              if (step === seen + 1) {
                return (
                  <li key={url} aria-current="step">
                    <h3>{title}</h3>
                    <p>{text}</p>
                    {/* Картинка — внутри ссылки: на нарисованную кнопку тоже нажмут. */}
                    <a className="igra-go" href={url} {...open(step)}>
                      <span className="igra-button">{button}</span>
                      {look && (
                        <span className="igra-look">
                          <span className="igra-small">{t.look}</span>
                          <span className="igra-look-site">
                            <img src={icon} alt="" width="28" height="28" />
                            {look.site}
                          </span>
                          <span className={`igra-look-button igra-look-${look.kind}`}>{look.button}</span>
                        </span>
                      )}
                    </a>
                    {step < 4 && <p className="igra-small igra-back">{t.stepsNote}</p>}
                    {(step === 2 || step === 3) && <p className="igra-small">{t.help}</p>}
                    {/* Приложение могло выдать себя за обычный Chrome: выход в настоящий нужен и здесь. */}
                    {device === 'android' && step < 4 && (
                      <p className="igra-small igra-stuck">
                        {t.chrome.stuck}{' '}
                        <a href={inChrome(here)} onClick={() => trackPageview('/igra/chrome')}>
                          {t.chrome.button}
                        </a>
                      </p>
                    )}
                  </li>
                );
              }
              return (
                <li key={url} className={step <= seen ? 'igra-done' : 'igra-later'}>
                  <h3>{title}</h3>
                  {step <= seen && (
                    <a href={url} {...open(step)}>
                      {t.again}
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="igra-small igra-terms">{t.form.terms}</p>
        </section>
      )}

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
