import { Navigate } from 'react-router-dom';
import { getToken } from '../config/api';
import { getStoredUser } from '../services/authService';

export function ProtectedRoute({
  children,
  adminOnly = false,
}: {
  children: JSX.Element;
  adminOnly?: boolean;
}) {
  const token = getToken();
  const user = getStoredUser();

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }
  if (adminOnly && user.role !== 'Admin') {
    return <Navigate to="/" replace />;
  }
  return children;
}
