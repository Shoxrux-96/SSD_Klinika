import { useAuth } from '../../auth/AuthContext';
import { AdminOverview } from './AdminOverview';
import { TechDashboard } from './TechDashboard';

// /admin bosh sahifasi: texnik xodim uchun o'z dashboardi, qolganlar uchun admin umumiy ko'rinishi.
export function AdminHome() {
  const { user } = useAuth();
  return user?.role === 'texnik' ? <TechDashboard /> : <AdminOverview />;
}
