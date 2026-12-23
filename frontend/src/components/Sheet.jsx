import { useEffect, useRef } from 'react';

// Панель, выезжающая снизу, — для меню на телефоне: до пунктов дотягивается
// большой палец, а под ней видно, откуда её открыли. Закрывается по подложке,
// по Esc и сама, когда родитель меняет open (например, после перехода).
export default function Sheet({ open, onClose, title, children }) {
  const panel = useRef(null);

  // Чтец с экрана и клавиатура — сразу в панели, а после закрытия — там, откуда её открыли.
  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    // Пока панель открыта, страница под ней не должна прокручиваться пальцем.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={panel}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" aria-hidden="true" />
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
