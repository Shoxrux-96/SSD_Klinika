import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth, type Role } from './AuthContext';

export function RoleRoute({ allow, children }: { allow: Role[]; children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="auth-loading">Yuklanmoqda…</div>;
  if (!user) return <Navigate to="/" state={{ from: loc.pathname }} replace />;
  if (!allow.includes(user.role)) {
    // Ruxsat etilmagan manzil — "xato" sahifasi o'rniga foydalanuvchining o'z bosh sahifasiga jimgina qaytariladi.
    const home = user.home && user.home !== loc.pathname && !user.home.startsWith('/no-access') ? user.home : '/no-access';
    return <Navigate to={home} replace />;
  }
  return <>{children}</>;
}

export function Authenticated({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="auth-loading">Yuklanmoqda…</div>;
  if (!user) return <Navigate to="/" replace />;
  return <>{children}</>;
}
