import { initial } from '../services';

// Лицо мастера: своё фото, если он его поставил, иначе первая буква имени.
export default function Avatar({ name, photo, size = 56, className = '' }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.44) };
  return photo ? (
    <img className={`avatar ${className}`} style={style} src={photo} alt="" loading="lazy" />
  ) : (
    <span className={`avatar ${className}`} style={style} aria-hidden="true">
      {initial(name)}
    </span>
  );
}
