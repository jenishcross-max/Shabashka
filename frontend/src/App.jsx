import { lazy, Suspense, useEffect, useRef } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { trackPageview } from './analytics';
import { savedList } from './listState';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import BottomNav from './components/BottomNav';
import WakingBanner from './components/WakingBanner';
import ProtectedRoute from './components/ProtectedRoute';
import MasterInvite from './components/MasterInvite';
import ProtectedAdminRoute from './components/ProtectedAdminRoute';
import Home from './pages/Home';
import AllOrders from './pages/AllOrders';
import OrderDetail from './pages/OrderDetail';
import Vacancies from './pages/Vacancies';
import VacancyDetail from './pages/VacancyDetail';
import Landing from './pages/Landing';
import Podborka from './pages/Podborka';
import Day from './pages/Day';
import NotFound from './pages/NotFound';
import { SkeletonPage } from './components/Skeleton';

// Всё, что не нужно человеку, пришедшему из поиска или соцсетей на вакансию,
// заказ или посадочную, — отдельными чанками: формы, кабинет, переписка, вход,
// услуги и объявления. Первая загрузка с телефона легче, а Google по скорости
// (Core Web Vitals) судит именно о ней.
// После выкладки старые чанки с прежними хешами исчезают, и вкладка, открытая
// до неё, не смогла бы догрузить страницу. Тогда один раз перезагружаемся —
// флаг в sessionStorage не даёт уйти в бесконечную перезагрузку.
const RELOAD_FLAG = 'shabashka_chunk_reload';
const SITE_ORIGIN = 'https://xn--80aaac0cyed.com';

function lazyPage(load) {
  return lazy(() =>
    load()
      .then((mod) => {
        sessionStorage.removeItem(RELOAD_FLAG);
        return mod;
      })
      .catch((err) => {
        if (sessionStorage.getItem(RELOAD_FLAG)) throw err;
        sessionStorage.setItem(RELOAD_FLAG, '1');
        window.location.reload();
        return new Promise(() => {});
      })
  );
}

const NewVacancy = lazyPage(() => import('./pages/NewVacancy'));
const EditVacancy = lazyPage(() => import('./pages/EditVacancy'));
const MyVacancies = lazyPage(() => import('./pages/MyVacancies'));
const Login = lazyPage(() => import('./pages/Login'));
const Register = lazyPage(() => import('./pages/Register'));
const NewOrder = lazyPage(() => import('./pages/NewOrder'));
const EditOrder = lazyPage(() => import('./pages/EditOrder'));
const MyOrders = lazyPage(() => import('./pages/MyOrders'));
const Favorites = lazyPage(() => import('./pages/Favorites'));
const Messages = lazyPage(() => import('./pages/Messages'));
const Conversation = lazyPage(() => import('./pages/Conversation'));
const Ads = lazyPage(() => import('./pages/Ads'));
const AdDetail = lazyPage(() => import('./pages/AdDetail'));
const NewAd = lazyPage(() => import('./pages/NewAd'));
const Services = lazyPage(() => import('./pages/Services'));
const Masters = lazyPage(() => import('./pages/Masters'));
const Master = lazyPage(() => import('./pages/Master'));
const NewService = lazyPage(() => import('./pages/NewService'));
const MyAds = lazyPage(() => import('./pages/MyAds'));
const Terms = lazyPage(() => import('./pages/Terms'));
const Privacy = lazyPage(() => import('./pages/Privacy'));
const Remove = lazyPage(() => import('./pages/Remove'));
const Igra = lazyPage(() => import('./pages/Igra'));
const VerifyEmail = lazyPage(() => import('./pages/VerifyEmail'));

// Код админки грузится отдельным чанком только тем, кто реально заходит в /admin —
// обычные посетители и исполнители его не скачивают.
const AdminLayout = lazyPage(() => import('./admin/AdminLayout'));
const AdminOverview = lazyPage(() => import('./admin/AdminOverview'));
const AdminUsers = lazyPage(() => import('./admin/AdminUsers'));
const AdminOrders = lazyPage(() => import('./admin/AdminOrders'));
const AdminVacancies = lazyPage(() => import('./admin/AdminVacancies'));
const AdminBoard = lazyPage(() => import('./admin/AdminBoard'));
const AdminReports = lazyPage(() => import('./admin/AdminReports'));
const AdminCategories = lazyPage(() => import('./admin/AdminCategories'));
const AdminSpam = lazyPage(() => import('./admin/AdminSpam'));

function PublicSite() {
  return (
    <>
      <Navbar />
      <WakingBanner />
      <main className="container">
        <Suspense fallback={<SkeletonPage />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            {/* «Доска» стала «Объявлениями» (октябрь 2026): ссылки из старых постов
                в соцсетях — /board#p123 — ведут в раздел, а не в пустоту. */}
            <Route path="/board" element={<Navigate to="/ads" replace />} />
            {/* Биржу убрали (владелец, 23 декабря 2026): мастера ищет бот в WhatsApp, см. FindMaster. */}
            {['/tasks/*', '/my-tasks'].map((path) => (
              <Route key={path} path={path} element={<Navigate to="/uslugi" replace />} />
            ))}
            <Route path="/ads" element={<Ads />} />
            <Route path="/ads/:id" element={<AdDetail />} />
            <Route path="/mastera" element={<Masters />} />
            <Route path="/mastera/:id" element={<Master />} />
            <Route path="/uslugi" element={<Services />} />
            <Route path="/orders" element={<AllOrders />} />
            <Route path="/orders/:id" element={<OrderDetail />} />
            <Route path="/vacancies" element={<Vacancies />} />
            <Route path="/vacancies/:id" element={<VacancyDetail />} />
            <Route path="/rabota/:slug" element={<Landing />} />
            <Route path="/podborka" element={<Podborka />} />
            <Route path="/day" element={<Day />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/favorites" element={<Favorites />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/ubrat" element={<Remove />} />
            <Route path="/igra" element={<Igra />} />
            <Route
              path="/orders/new"
              element={
                <ProtectedRoute>
                  <NewOrder />
                </ProtectedRoute>
              }
            />
            <Route
              path="/orders/:id/edit"
              element={
                <ProtectedRoute>
                  <EditOrder />
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-orders"
              element={
                <ProtectedRoute>
                  <MyOrders />
                </ProtectedRoute>
              }
            />
            <Route
              path="/vacancies/new"
              element={
                <ProtectedRoute>
                  <NewVacancy />
                </ProtectedRoute>
              }
            />
            <Route
              path="/vacancies/:id/edit"
              element={
                <ProtectedRoute>
                  <EditVacancy />
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-vacancies"
              element={
                <ProtectedRoute>
                  <MyVacancies />
                </ProtectedRoute>
              }
            />
            <Route
              path="/ads/new"
              element={
                <ProtectedRoute>
                  <NewAd />
                </ProtectedRoute>
              }
            />
            <Route
              path="/ads/:id/edit"
              element={
                <ProtectedRoute>
                  <NewAd />
                </ProtectedRoute>
              }
            />
            <Route
              path="/uslugi/new"
              element={
                <ProtectedRoute guest={<MasterInvite as="h1" title="Предложить услугу" />}>
                  <NewService />
                </ProtectedRoute>
              }
            />
            <Route
              path="/uslugi/:id/edit"
              element={
                <ProtectedRoute>
                  <NewService />
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-ads"
              element={
                <ProtectedRoute>
                  <MyAds />
                </ProtectedRoute>
              }
            />
            <Route
              path="/messages"
              element={
                <ProtectedRoute>
                  <Messages />
                </ProtectedRoute>
              }
            />
            <Route
              path="/messages/:id"
              element={
                <ProtectedRoute>
                  <Conversation />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
      <Footer />
      <BottomNav />
    </>
  );
}

function RouteTracker() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const seen = useRef(null);

  // Фильтры списка меняют адрес сами (см. useListPage.js), по букве на символ
  // поиска, — в Метрике это не просмотры.
  useEffect(() => {
    if (navigationType === 'REPLACE' && seen.current === location.pathname) return;
    seen.current = location.pathname;
    trackPageview(location.pathname + location.search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  // Новая страница — с начала. Кроме списка, в который вернулись «назад»: он сам
  // встаёт на то место, откуда ушли.
  useEffect(() => {
    if (!savedList(location, navigationType)) window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  // Канонический адрес страницы для поисковиков. Параметры фильтров намеренно
  // отбрасываем — иначе каждая комбинация фильтров попадёт в индекс как дубль.
  useEffect(() => {
    let tag = document.querySelector('link[rel="canonical"]');
    if (!tag) {
      tag = document.createElement('link');
      tag.rel = 'canonical';
      document.head.appendChild(tag);
    }
    // «/vacancies/» и «/vacancies» — одна страница: без слэша на конце, как в sitemap.
    const path = location.pathname.length > 1 ? location.pathname.replace(/\/+$/, '') : location.pathname;
    // Всегда основной домен: превью Netlify и зеркала не должны называть себя
    // каноническими.
    tag.setAttribute('href', SITE_ORIGIN + path);
  }, [location.pathname]);

  return null;
}

export default function App() {
  return (
    <Suspense fallback={<SkeletonPage />}>
      <RouteTracker />
      <Routes>
        <Route
          path="/admin/*"
          element={
            <ProtectedAdminRoute>
              <AdminLayout />
            </ProtectedAdminRoute>
          }
        >
          <Route index element={<AdminOverview />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="orders" element={<AdminOrders />} />
          <Route path="vacancies" element={<AdminVacancies />} />
          <Route path="board" element={<AdminBoard />} />
          <Route path="reports" element={<AdminReports />} />
          <Route path="categories" element={<AdminCategories />} />
          <Route path="spam" element={<AdminSpam />} />
        </Route>
        <Route path="/*" element={<PublicSite />} />
      </Routes>
    </Suspense>
  );
}
