import { useState } from 'react';
import { digestTabs } from '../day';
import DigestList from './DigestList';

// Выпуски из Threads — кнопками «Вечер», «Подработка», «Утро»: с постов приходит большинство, и человек
// ищет то слово, которое видел в посте (владелец, 23 декабря 2026). Открыт самый свежий.
export default function DigestTabs({ digests }) {
  const [picked, setPicked] = useState(null);
  const tabs = digestTabs(digests);
  const active = tabs.find((tab) => tab.key === picked) || tabs[0];
  if (!active) return null;
  return (
    <>
      {tabs.length > 1 && (
        <div className="digest-tabs" role="group" aria-label="Выпуски">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={tab === active ? 'active' : ''}
              aria-pressed={tab === active}
              onClick={() => setPicked(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <p className="digest-name">
        <b>{active.name}</b> <span>вышло {active.when}</span>
      </p>
      <DigestList rows={active.rows} />
    </>
  );
}
