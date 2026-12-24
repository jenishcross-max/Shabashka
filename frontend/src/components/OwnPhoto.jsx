import { useRef, useState } from 'react';
import { uploadAdPhoto } from '../api';
import { useAuth } from '../context/AuthContext';
import { shrinkPhoto } from '../shrinkPhoto';
import Avatar from './Avatar';

// Фото мастера — по желанию (владелец, 23 декабря 2026: «он будет сам публиковать свою фотку»). Говорим
// до загрузки, что его увидят все, и даём убрать в любой момент.
export default function OwnPhoto({ name, photo, onPick, onRemove, onBusyChange }) {
  const { token } = useAuth();
  const input = useRef(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function run(label, action) {
    setError('');
    setBusy(label);
    onBusyChange(true);
    try {
      await action();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
      onBusyChange(false);
    }
  }

  function pick(e) {
    const [file] = e.target.files || [];
    e.target.value = ''; // то же фото можно выбрать снова после ошибки
    if (file) run('Загружаем…', async () => onPick(await uploadAdPhoto(await shrinkPhoto(file), token)));
  }

  return (
    <div className="field">
      <span className="label">Ваше фото (по желанию)</span>
      <div className="own-photo">
        <Avatar name={name} photo={photo?.url} size={72} />
        <div className="own-photo-actions">
          <button type="button" className="admin-btn-ghost" disabled={!!busy} onClick={() => input.current.click()}>
            {busy || (photo ? 'Заменить' : 'Добавить фото')}
          </button>
          {photo && (
            <button type="button" className="admin-btn-ghost" disabled={!!busy} onClick={() => run('Убираем…', onRemove)}>
              Убрать
            </button>
          )}
        </div>
      </div>
      <p className="format-hint">Мастеру с лицом доверяют больше. Фото увидят все, убрать его можно в любой момент.</p>
      <input ref={input} type="file" accept="image/*" hidden onChange={pick} />
      {error && <p className="status-msg error">{error}</p>}
    </div>
  );
}
