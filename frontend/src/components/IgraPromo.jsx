import { Link } from 'react-router-dom';

// Число «10» из пяти фигур игры, по четыре кубика в каждой: столбец и строка, сверху вниз.
const PIECES = [
  ['red', [[1, 3], [0, 4], [1, 4], [2, 4]]],
  ['purple', [[6, 2], [6, 3], [6, 4], [5, 4]]],
  ['teal', [[4, 1], [4, 2], [4, 3], [4, 4]]],
  ['blue', [[1, 0], [0, 1], [1, 1], [1, 2]]],
  ['yellow', [[4, 0], [5, 0], [6, 0], [6, 1]]],
];

// Акция для тех, кто пришёл на сайт сам: 10 дней рекламы за тест игры (страница — pages/Igra.jsx). Набор
// закончится — убрать отовсюду вместе со страницей.
export default function IgraPromo() {
  return (
    <Link to="/igra" className="igra-promo">
      <svg viewBox="-0.5 -0.5 8 6" aria-hidden="true">
        {PIECES.map(([color, cells]) => (
          <g key={color} className={`igra-piece igra-piece-${color}`}>
            {cells.map(([x, y]) => (
              <g key={`${x}${y}`}>
                <rect x={x + 0.03} y={y + 0.03} width="0.94" height="0.94" rx="0.14" />
                <path d={`M${x + 0.16} ${y + 0.2}h.68`} />
              </g>
            ))}
          </g>
        ))}
      </svg>
      <span className="igra-promo-text">
        <b>10 дней рекламы бесплатно</b>
        <span>Поставьте на Android нашу игру и не удаляйте 14 дней. Покажем вашу услугу, магазин или «ищу работу».</span>
      </span>
      <span className="igra-promo-go">Как получить</span>
    </Link>
  );
}
