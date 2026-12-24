# Звуки для роликов

`hit`, `whoosh`, `pop`, `click`, `typing`, `chime` — из библиотеки HyperFrames, исходники с
[Pixabay](https://pixabay.com/sound-effects/), лицензия
[Pixabay Content License](https://pixabay.com/service/license-summary/): коммерческое использование
разрешено, автора называть не нужно.

Обрезаны так, чтобы удар приходился на начало файла (у `whoosh` — на 0,161 с, см. `LEAD` в
`backend/src/social/sound.js`), и выровнены по громкости. Формат — WAV, моно, 44,1 кГц, заголовок
44 байта: код читает их напрямую. Громкость каждого появления задаёт сценарий ролика
(`backend/src/social/poster.js`).

Самодельные звуки не подкладываем: владелец назвал их «странными и не в тему».
