import { AD_ART, artFor } from '../professions';

// Файлы легче 4 КБ, и Vite кладёт их прямо в код: карточки в списке не ждут
// восемь отдельных запросов на мобильной сети.
const FILES = import.meta.glob('../art/*.svg', { eager: true, query: '?url', import: 'default' });
// Те же рисунки без фона — для цветных плакатов на главной.
const CUT = import.meta.glob('../art/cut/*.svg', { eager: true, query: '?url', import: 'default' });

export function PosterArt({ category }) {
  return <img src={CUT[`../art/cut/${artFor(category)}.svg`]} alt="" />;
}

// Обложка объявления без фото — рисунок рубрики, обрезанный по месту (см. .ad-card-cover).
export function AdArt({ category, className }) {
  return <img className={className} src={FILES[`../art/${AD_ART[category] || AD_ART.other}.svg`]} alt="" />;
}

// Рисунок профессии. alt пустой: рядом всегда есть название, а «картинка: Общепит» перед
// каждой карточкой только мешала бы слушать список.
export default function ProfessionArt({ category, className = '' }) {
  return (
    <img
      className={`profession-art${className ? ` ${className}` : ''}`}
      src={FILES[`../art/${artFor(category)}.svg`]}
      alt=""
      width="72"
      height="72"
    />
  );
}
