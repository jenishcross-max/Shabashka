// Сборка сайта для Cloudflare Pages: npm run build:cloudflare. Обычная сборка Vite и два служебных файла
// Cloudflare рядом. В public/ их не кладём: Netlify тоже читает _headers и повторил бы заголовок дважды.
//
// Адрес сервера и номер счётчика Метрики не секретны (они видны в коде любой страницы), поэтому стоят
// прямо здесь: при подключении к Cloudflare не нужно вписывать ни одной переменной.
import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { BACKEND_ORIGIN } from '../netlify/lib/bots.js';

process.env.VITE_API_URL ||= `${BACKEND_ORIGIN}/api`;
process.env.VITE_YANDEX_METRIKA_ID ||= '111046761';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
await build({ root: at('..') });
cpSync(at('./static'), at('../dist'), { recursive: true });
