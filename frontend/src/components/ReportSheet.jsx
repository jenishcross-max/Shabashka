import { useCallback, useEffect, useState } from 'react';
import { kindsFor, reportNote } from '../reportKinds';
import Icon from './Icon';
import Sheet from './Sheet';

const WHAT = { vacancy: 'вакансией', order: 'заказом', ad: 'объявлением', task: 'задачей' };

// «Пожаловаться»: причина в одно касание, текст — по желанию (владелец, 23 декабря 2026: «чтобы люди
// могли пожаловаться на вакансию: это их номер, уже давно нашли работников»). Раньше здесь был
// window.prompt — встроенный браузер Threads и Instagram его может и не показать.
//
// send({ kind, reason }) — запрос; ответ closed: true — сервер закрыл объявление сам (reportsRepo.js),
// тогда зовём onClosed.
export default function ReportSheet({ open, onClose, type, item, send, onClosed }) {
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [step, setStep] = useState('ask'); // ask, sending, sent, closed
  const [error, setError] = useState('');
  const close = useCallback(() => onClose(), [onClose]);

  useEffect(() => {
    if (!open) return;
    setKind('');
    setText('');
    setStep('ask');
    setError('');
  }, [open]);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setStep('sending');
    try {
      const { closed } = await send({ kind, reason: text.trim() });
      setStep(closed ? 'closed' : 'sent');
      if (closed) onClosed?.();
    } catch (err) {
      setError(err.message);
      setStep('ask');
    }
  }

  const done = step === 'sent' || step === 'closed';
  const canWrite = kind === 'scam' || kind === 'other';
  return (
    <Sheet open={open} onClose={close} title={done ? 'Спасибо, что сказали' : `Что не так с ${WHAT[type]}?`}>
      {done ? (
        <div className="report-done" role="status">
          <p>
            {step === 'closed'
              ? 'Закрыли. Номера на сайте больше нет, откликнуться нельзя. Посты в соцсетях ведут сюда же, на закрытое объявление.'
              : 'Жалоба у нас. Проверим и, если так и есть, закроем объявление.'}
          </p>
          <button type="button" className="submit-btn" onClick={close}>
            Готово
          </button>
        </div>
      ) : (
        <form className="report-form" onSubmit={submit}>
          {kindsFor(type).map(({ key, label }) => (
            <label key={key} className={`report-kind${kind === key ? ' active' : ''}`}>
              <input type="radio" name="report-kind" value={key} checked={kind === key} onChange={() => setKind(key)} />
              {label}
            </label>
          ))}
          {kind && <p className="report-note">{reportNote(kind, type, item)}</p>}
          {canWrite && (
            <textarea
              rows={3}
              maxLength={1000}
              aria-label="Что случилось"
              placeholder={kind === 'scam' ? 'Например: просят 500 сом за оформление' : 'Что не так'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
          {error && <p className="status-msg error">{error}</p>}
          <button
            type="submit"
            className="submit-btn"
            disabled={!kind || step === 'sending' || (kind === 'other' && !text.trim())}
          >
            {step === 'sending' ? 'Отправляем…' : 'Отправить'}
          </button>
        </form>
      )}
    </Sheet>
  );
}

// Строка сразу под кнопками связи: хозяин номера и тот, кто дозвонился зря, смотрят именно туда.
export function ReportLine({ question = 'Это ваш номер или место уже занято?', onClick }) {
  return (
    <button type="button" className="report-line" onClick={onClick}>
      <Icon name="flag" size={18} />
      <span>
        {question} <u>Сообщите</u>
      </span>
    </button>
  );
}
