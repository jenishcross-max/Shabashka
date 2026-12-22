const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');

// Ключ, которым подписан вход на сайт: кто его знает, тот входит под любым именем, и админом тоже.
// Репозиторий открытый, поэтому запасного ключа в коде нет, а слова из примера ключом не считаются.
// Переменной нет — выводим ключ из секретов, которые знает только сервер (так же, как секрет
// вебхука, см. telegram/index.js): он одинаковый у старого и нового процесса при выкладке, и
// настраивать ничего не нужно. Нет и секретов — ключ случайный, до перезапуска.
const NOT_A_SECRET = ['dev-secret-change-me', 'change-me-to-a-long-random-string'];

function jwtSecret(env = process.env) {
  const given = String(env.JWT_SECRET || '').trim();
  if (given && !NOT_A_SECRET.includes(given)) return given;
  const seed = [env.TELEGRAM_BOT_TOKEN, env.DATABASE_URL].filter(Boolean).join('\n');
  if (!seed) return crypto.randomBytes(48).toString('hex');
  return crypto.createHmac('sha256', seed).update('shabashka-site-login').digest('hex');
}

const JWT_SECRET = jwtSecret();

// v — номер входов аккаунта (users.token_version): сменили его — все выданные раньше токены
// погасли. Нужно, когда пароль сбросили или аккаунт вернулся хозяину почты (см. routes/auth.js):
// сам токен живёт тридцать дней. У токенов, выданных до 22 декабря 2026, v нет — это ноль.
function signToken(user) {
  return jwt.sign({ id: user.id, v: user.token_version || 0 }, JWT_SECRET, { expiresIn: '30d' });
}

const isCurrent = (payload, user) => (payload.v || 0) === (user.token_version || 0);

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Требуется авторизация' });

  let payload;
  try {
    // Алгоритм фиксируем: токены подписываем только HS256.
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'Недействительный или истёкший токен' });
  }

  try {
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [payload.id]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'Пользователь не найден' });
    if (!isCurrent(payload, user)) return res.status(401).json({ error: 'Войдите заново' });
    if (user.is_blocked) return res.status(403).json({ error: 'Ваш аккаунт заблокирован' });

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

// То же самое, но без обязательности: доску читают и пишут без аккаунта, а
// вошедшему всё равно нужно знать, что запись его. Любая проблема с токеном
// здесь не ошибка, а просто «гость».
async function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next();

  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [payload.id]);
    if (rows[0] && !rows[0].is_blocked && isCurrent(payload, rows[0])) req.user = rows[0];
  } catch {
    // истёкший или чужой токен — считаем, что человек не вошёл
  }
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Доступно только администраторам' });
  next();
}

module.exports = { signToken, requireAuth, optionalAuth, requireAdmin, jwtSecret };
