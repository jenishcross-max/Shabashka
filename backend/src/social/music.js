const fs = require('fs');
const path = require('path');

// Музыку из библиотеки Instagram («тренды», оригинальные звуки) через API подложить нельзя:
// дорожку выбирают только вручную в приложении, а ролик по API уходит со своим звуком. Поэтому
// фонотека своя. Треки пишет tools/reel-music/make.js: 120 ударов в минуту, как и движение на
// кадре. До 24 декабря 2026 играли треки Kevin MacLeod — владелец: «звуки так себе».
const DIR = path.join(__dirname, '..', '..', 'assets', 'music');
const LICENSE = 'CC BY 4.0 — creativecommons.org/licenses/by/4.0';

let library;
function load() {
  if (library) return library;
  try {
    const credits = JSON.parse(fs.readFileSync(path.join(DIR, 'credits.json'), 'utf8'));
    library = Object.entries(credits)
      .map(([name, track]) => ({ ...track, file: path.join(DIR, name) }))
      .filter((track) => fs.existsSync(track.file));
  } catch {
    library = [];
  }
  return library;
}

const oneOf = (list) => list[Math.floor(Math.random() * list.length)];

// Обе музыки по очереди — так решил владелец. С какой начать, решает случай: бесплатный Render
// перезапускается по нескольку раз в день, и иначе после каждого запуска звучала бы одна и та же.
let last;

// { file, style, credit } либо null, если фонотека пуста (ролик уйдёт только со звуками).
//
// Файл без записи в credits.json не берём: чужую музыку без имени автора снимут по жалобе. У своей
// (own) автора называть не нужно, credit — null.
function pick() {
  const tracks = load();
  if (!tracks.length) return null;
  const styles = [...new Set(tracks.map((track) => track.style))];
  const at = styles.indexOf(last);
  last = at < 0 ? oneOf(styles) : styles[(at + 1) % styles.length];
  const { file, style, own, title, author, source } = oneOf(tracks.filter((track) => track.style === last));
  // «фрагмент» — отметка, которую требует лицензия: в ролик уходит обрезанный кусок.
  const credit = own ? null : `♪ ${title} — ${author} (${source}), фрагмент\nЛицензия ${LICENSE}`;
  return { file, style, credit };
}

module.exports = { pick };
