require('dotenv').config();
// Первым: срок на соединение должен действовать на все запросы (см. connection.js).
require('./connection').allowSlowConnect();
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');

const db = require('./db');
const authRoutes = require('./routes/auth');
const orderRoutes = require('./routes/orders');
const vacancyRoutes = require('./routes/vacancies');
const boardRoutes = require('./routes/board');
const homeRoutes = require('./routes/home');
const dayRoutes = require('./routes/day');
const conversationRoutes = require('./routes/conversations');
const taskRoutes = require('./routes/tasks');
const adRoutes = require('./routes/ads');
const masterRoutes = require('./routes/masters');
const worksRoutes = require('./routes/works');
const subscribeRoutes = require('./routes/subscribe');
const contactRoutes = require('./routes/contact');
const goRoutes = require('./routes/go');
const adminRoutes = require('./routes/admin');
const dmRoutes = require('./routes/dm');
const telegram = require('./telegram');
const sourceWatcher = require('./telegram/sourceWatcher');
const social = require('./social');
const metaRoutes = require('./meta');
const keepalive = require('./keepalive');
const staleListings = require('./staleListings');
const leader = require('./leader');
const indexNow = require('./indexNow');
const professions = require('./professions');
const { notifyAdmins } = require('./telegram/notify');
const { apiLimiter } = require('./rateLimit');
const onError = require('./onError');

const app = express();
const PORT = process.env.PORT || 4000;

// На Render (и других PaaS) приложение стоит за прокси, который добавляет
// X-Forwarded-For — без этого express-rate-limit падает с ERR_ERL_UNEXPECTED_X_FORWARDED_FOR.
app.set('trust proxy', 1);

// CSP выключен: это Vite SPA, тонкая настройка политики под её бандл
// потребовала бы отдельной проверки прод-сборки — остальные защиты helmet включены.
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());

// В проде разрешаем только домен фронтенда; без CORS_ORIGIN (локально) — все origin,
// чтобы не мешать разработке.
const corsOrigin = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
  : true;
app.use(cors({ origin: corsOrigin }));
// Мост к расширению директа Threads — до общего express.json: скриншот чека
// приходит картинкой и в его лимит в 100 КБ не влезает (см. routes/dm.js).
app.use('/api/dm', dmRoutes);
app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Вебхук Telegram — до apiLimiter: пачка апдейтов после простоя иначе упёрлась
// бы в общий лимит, а Telegram счёл бы это сбоем и начал слать их повторно.
app.use('/api/telegram', telegram.router);

// Тоже до apiLimiter: за роликом приходит загрузчик Instagram, и упереться
// в лимит на публикации ему нельзя — второй попытки он не делает.
app.use('/api/social', social.router);

app.use('/api', apiLimiter);
app.use('/api/home', homeRoutes);
app.use('/api/day', dayRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/vacancies', vacancyRoutes);
app.use('/api/board', boardRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/ads', adRoutes);
app.use('/api/masters', masterRoutes);
app.use('/api/works', worksRoutes);
app.use('/api/subscribe', subscribeRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/mine', require('./routes/mine'));
app.use('/api/go', goRoutes);
app.use('/api/admin', adminRoutes);
app.use(metaRoutes);

// В проде фронтенд хостится отдельно на Netlify; это на случай локального
// запуска в один процесс или альтернативного деплоя без Netlify.
const frontendDist = path.join(__dirname, '..', '..', 'frontend', 'dist');
app.use(express.static(frontendDist));
app.get(/^\/(?!api).*/, (_req, res) => {
  res.sendFile(path.join(frontendDist, 'index.html'), (err) => {
    if (err) res.status(404).json({ error: 'Not found' });
  });
});

app.use(onError);

async function bootstrap() {
  await db.init();
  // Продлённые токены Meta — из базы, до первой публикации: токен из
  // переменной окружения мог уже устареть, а продлённый лежит там
  // (см. social/tokens.js). Раз в сутки проверяем, не пора ли продлить снова.
  await social.tokens.start(notifyAdmins).catch((err) => console.error('Токены Meta:', err));
  app.listen(PORT, () => {
    console.log(`Шабашка КГ API запущен на порту ${PORT}`);
  });
  // Бот не должен ронять сервер: сайт работает и без импорта объявлений
  telegram.start().catch((err) => console.error('Telegram-бот не запустился:', err));
  // Автоимпорт из канала-источника — тоже необязательный шаг: без него всё
  // работает как раньше, просто объявления публикует только сам админ.
  //
  // Таймеры и чтение групп — только в одном процессе: при деплое старый и
  // новый живут вместе (см. leader.js, аудит 10.12, п.10).
  leader.whenLeader('источник', () =>
    sourceWatcher.start().catch((err) => console.error('Автоимпорт из канала не запустился:', err))
  );
  // Ролики выходят по расписанию, а не по наполнению очереди (см. social/index.js).
  leader.whenLeader('ролики', () => social.startReleases());
  keepalive.start();
  // Старые объявления из чатов закрываются сами (см. staleListings.js).
  leader.whenLeader('свежесть', () => staleListings.start());
  // Новые вакансии и заказы — сразу Яндексу (см. indexNow.js).
  leader.whenLeader('IndexNow', () => indexNow.start());
  leader.start().catch((err) => console.error('[главный]', err.message));
  // Старые вакансии и заказы из «Другого» — по профессиям (см. professions.js).
  professions.backfill().catch((err) => console.error('[профессии]', err.message));
}

bootstrap().catch((err) => {
  console.error('Не удалось запустить сервер:', err);
  process.exit(1);
});
