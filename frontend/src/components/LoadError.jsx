import { Link } from 'react-router-dom';
import NotFound from '../pages/NotFound';
import { useNoIndex } from '../useMeta';

// Страница объявления не загрузилась. Если объявления нет (404) — честная
// страница «не найдено» с noindex: раньше вместо неё был красный текст под
// заголовком главной, и Google мог проиндексировать его как обычную страницу
// (мягкая 404 в Search Console). Если сервер просто не ответил — тоже noindex
// и кнопка «ещё раз»: Render после простоя просыпается до минуты.
function TemporaryError({ error, backTo, backLabel }) {
  useNoIndex();
  return (
    <div className="status-msg error">
      <p>{error.message}</p>
      <p>
        <button type="button" className="admin-btn-ghost" onClick={() => window.location.reload()}>
          Попробовать ещё раз
        </button>
        {backTo && (
          <>
            {' '}
            <Link to={backTo}>{backLabel}</Link>
          </>
        )}
      </p>
    </div>
  );
}

export default function LoadError({ error, backTo, backLabel }) {
  if (error?.status === 404) return <NotFound />;
  return <TemporaryError error={error} backTo={backTo} backLabel={backLabel} />;
}
