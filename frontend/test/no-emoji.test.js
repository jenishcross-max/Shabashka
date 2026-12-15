// Эмодзи вместо иконок: на каждом телефоне они рисуются по-своему, и сайт выглядел
// собранным из чужих кусков (редизайн 15 декабря 2026, docs/plans). Иконки — в
// components/Icon.jsx. Админка — для себя, её не проверяем.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2139}\u{231A}-\u{23FF}\u{2B50}\u{2691}]/u;
const COMMENT = /^\s*(\/\/|\*|\{?\/\*)/;

test('на публичных страницах нет эмодзи', () => {
  const found = [];
  for (const name of fs.readdirSync(SRC, { recursive: true })) {
    const file = String(name).replaceAll('\\', '/');
    if (!/\.jsx?$/.test(file) || file.startsWith('admin/')) continue;
    let inComment = false;
    fs.readFileSync(SRC + file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/\{?\/\*/.test(line)) inComment = true;
        if (!inComment && !COMMENT.test(line) && EMOJI.test(line.replace(/\s\/\/ .*$/, ''))) {
          found.push(`${file}:${i + 1} ${line.trim().slice(0, 70)}`);
        }
        if (/\*\//.test(line)) inComment = false;
      });
  }
  assert.deepEqual(found, []);
});
