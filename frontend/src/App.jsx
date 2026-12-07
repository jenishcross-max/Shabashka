import { lazy, Suspense, useEffect, useRef } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { trackPageview } from './analytics';
import { savedList } from './listState';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import BottomNav from './components/BottomNav';
import WakingBanner from './components/WakingBanner';
import ProtectedRoute from './components/ProtectedRoute';
import ProtectedAdminRoute from './components/ProtectedAdminRoute';
import Home from './pages/Home';
import AllOrders from './pages/AllOrders';
import OrderDetail from './pages/OrderDetail';
import Vacancies from './pages/Vacancies';
import VacancyDetail from './pages/VacancyDetail';
import NewVacancy from './pages/NewVacancy';
import EditVacancy from './pages/EditVacancy';
import MyVacancies from './pages/MyVacancies';
import Login from './pages/Login';
import Register from './pages/Register';
import NewOrder from './pages/NewOrder';
import EditOrder from './pages/EditOrder';
import MyOrders from './pages/MyOrders';
import Favorites from './pages/Favorites';
import Messages from './pages/Messages';
import Conversation from './pages/Conversation';
import Tasks from './pages/Tasks';
import TaskDetail from './pages/TaskDetail';
import NewTask from './pages/NewTask';
import MyTasks from './pages/MyTasks';
import Ads from './pages/Ads';
import AdDetail from './pages/AdDetail';
import NewAd from './pages/NewAd';
import MyAds from './pages/MyAds';
import Terms from './pages/Terms';
import Privacy from './pages/Privacy';
import VerifyEmail from './pages/VerifyEmail';
import Landing from './pages/Landing';
import NotFound from './pages/NotFound';
import { SkeletonPage } from './components/Skeleton';

// Код админки грузится отдельным чанком только тем, кто реально заходит в /admin —
// обычные посетители и исполнители его не скачивают.
const AdminLayout = lazy(() => import('./admin/AdminLayout'));
const AdminOverview = lazy(() => import('./admin/AdminOverview'));
const AdminUsers = lazy(() => import('./admin/AdminUsers'));
const AdminOrders = lazy(() => import('./admin/AdminOrders'));
const AdminVacancies = lazy(() => import('./admin/AdminVacancies'));
const AdminBoard = lazy(() => import('./admin/AdminBoard'));
const AdminReports = lazy(() => import('./admin/AdminReports'));
const AdminCategories = lazy(() => import('./admin/AdminCategories'));
const AdminSpam = lazy(() => import('./admin/AdminSpam'));

function PublicSite() {
  return (
    <>
      <Navbar />
      <WakingBanner />
      <main className="container">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          {/* «Доска» стала «Объявлениями» (октябрь 2026): ссылки из старых постов
              в соцсетях — /board#p123 — ведут в раздел, а не в пустоту. */}
          <Route path="/board" element={<Navigate to="/ads" replace />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/tasks/:id" element={<TaskDetail />} />
          <Route path="/ads" element={<Ads />} />
          <Route path="/ads/:id" element={<AdDetail />} />
          <Route path="/orders" element={<AllOrders />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/vacancies" element={<Vacancies />} />
          <Route path="/vacancies/:id" element={<VacancyDetail />} />
          <Route path="/rabota/:slug" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/favorites" element={<Favorites />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<Privacy />} />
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
            path="/tasks/new"
            element={
              <ProtectedRoute>
                <NewTask />
              </ProtectedRoute>
            }
          />
          <Route
            path="/tasks/:id/edit"
            element={
              <ProtectedRoute>
                <NewTask />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-tasks"
            element={
              <ProtectedRoute>
                <MyTasks />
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
    tag.setAttribute('href', window.location.origin + location.pathname);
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
