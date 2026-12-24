import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { SkeletonPage } from './Skeleton';

// guest — что показать без входа вместо страницы «Войти».
export default function ProtectedRoute({ children, guest = null }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <SkeletonPage />;
  if (!user && guest) return guest;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;

  return children;
}
