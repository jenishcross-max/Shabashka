// Точка входа Cloudflare Pages: имя файла значит «любой адрес». Вся работа — в cloudflare/handle.js.
import { handle } from '../cloudflare/handle.js';

export const onRequest = ({ request, next }) => handle(request, next);
