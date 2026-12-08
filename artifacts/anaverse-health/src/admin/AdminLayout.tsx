import { useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, type Role } from '../auth/AuthContext';
import { PatientSearch } from './components/PatientSearch';
import { ServerExpenseBell } from './components/ServerExpenseBell';
import {
  Bell,
  BookOpen,
  Briefcase,
  CalendarCheck,
  Clock,
  ChevronDown,
  ClipboardList,
  FileBarChart,
  FileText,
  Hospital,
  LayoutDashboard,
  Link2,
  ListOrdered,
  LogOut,
  Menu,
  FlaskConical,
  PhoneCall,
  Pill,
  Settings,
  Package,
  Receipt,
  Shield,
  Stethoscope,
  Syringe,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';

type NavItem = { to: string; end?: boolean; icon: typeof Users; label: string; roles?: Role[]; adminHidden?: boolean };
const ALL: Role[] = ['admin', 'shifokor', 'laborant', 'registrator', 'kassir'];
const ADMIN: Role[] = ['admin'];
const FRONTDESK: Role[] = ['admin', 'registrator', 'shifokor'];
const FINANCE_REG: Role[] = ['admin', 'kassir', 'registrator'];
const FINANCE: Role[] = ['admin', 'kassir'];
const DOCTORS: Role[] = ['admin', 'shifokor'];
const LAB: Role[] = ['admin', 'laborant', 'shifokor'];
const REPORTS: Role[] = ['admin', 'kassir', 'shifokor'];

const topItems: NavItem[] = [
  { to: '/admin', end: true, icon: LayoutDashboard, label: 'Dashboard', roles: ALL },
  { to: '/admin/finance', icon: Wallet, label: 'Moliya', roles: FINANCE_REG },
  { to: '/admin/cashier', icon: Receipt, label: 'Kassa', roles: FINANCE_REG },
  { to: '/admin/appointments', icon: CalendarCheck, label: 'Qabullar', roles: FRONTDESK },
  { to: '/admin/queue', icon: ListOrdered, label: 'Navbat', roles: FRONTDESK },
  { to: '/admin/patients', icon: Users, label: 'Bemorlar', roles: ALL },
  { to: '/admin/treatments', icon: ClipboardList, label: 'Davolash tarixi', roles: DOCTORS },
  { to: '/admin/laboratory', icon: FlaskConical, label: 'Laboratoriya', roles: LAB },
  { to: '/admin/tech-dashboard', icon: LayoutDashboard, label: 'Texnik dashboard', roles: ['texnik'], adminHidden: true },
  { to: '/admin/tech-works', icon: Package, label: 'Texnik ishlar', roles: ['admin', 'texnik'] },
  { to: '/admin/my-earnings', icon: Wallet, label: 'Mening daromadim', roles: ['texnik'], adminHidden: true },
  { to: '/admin/staff', icon: UserCog, label: 'Hodimlar', roles: ALL },
  { to: '/admin/services', icon: Briefcase, label: 'Xizmatlar', roles: ALL },
  { to: '/admin/assignments', icon: Link2, label: 'Xizmat biriktirish', roles: ADMIN },
  { to: '/admin/nurse-services', icon: Syringe, label: 'Hamshira xizmatlari', roles: ADMIN },
  { to: '/admin/attendance', icon: Clock, label: 'Davomat va oylik', roles: [...FINANCE_REG, 'texnik'] },
  { to: '/admin/call-center', icon: PhoneCall, label: 'Call markaz', roles: FRONTDESK },
  { to: '/admin/reports', icon: FileBarChart, label: 'Hisobotlar', roles: REPORTS },
  { to: '/admin/roles', icon: Shield, label: 'Rollar va huquqlar', roles: ADMIN },
  { to: '/admin/settings', icon: Settings, label: 'Sozlamalar', roles: ALL },
];

function canSee(item: NavItem, role: Role | undefined): boolean {
  if (!role) return false;
  // Admin hamma narsani ko'radi — biroq adminHidden belgilangan bo'lsa yashiramiz
  // (masalan "Mening daromadim": admin shaxsiy daromad olmaydi; Moliya/Hisobotda to'liq ma'lumot bor).
  if (role === 'admin') return !item.adminHidden;
  if (!item.roles || item.roles.length === 0) return true;
  return item.roles.includes(role);
}

export function AdminLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const roleLabels: Record<string, string> = { admin: 'Tizim admini', texnik: 'Texnik xodim', shifokor: 'Shifokor', laborant: 'Laborant', registrator: 'Registrator', kassir: 'Kassir', hamshira: 'Hamshira' };
  const displayName = user?.fullName || 'Foydalanuvchi';
  const displayRole = user?.role === 'admin' ? 'Barcha huquqlar' : (roleLabels[user?.role ?? ''] ?? 'Hodim');
  const initial = (displayName.trim()[0] || 'U').toUpperCase();
  function doLogout() { logout(); navigate('/'); }
  const role = user?.role;

  const visibleTopItems = topItems.filter((it) => canSee(it, role));
  // Texnik xodim faqat o'z daromadi va davomat sahifasini ko'radi
  const path = location.pathname.replace(/^\/+/, '/');
  const TEXNIK_PATHS = ['/admin/tech-dashboard', '/admin/tech-works', '/admin/my-earnings', '/admin/attendance'];
  if (role === 'texnik' && !TEXNIK_PATHS.some((pfx) => path.startsWith(pfx))) {
    return <Navigate to="/admin/tech-dashboard" replace />;
  }
  return (
    <div className={`admin-shell${sidebarOpen ? ' is-mobile-open' : ''}`}>
      <aside className="admin-sidebar">
        <div className="admin-sidebar-head">
          <a className="admin-brand" href="/admin">
            <span className="admin-brand-mark"><Hospital size={20} strokeWidth={2.4} /></span>
            <span className="admin-brand-name">
              <strong>SSD KLINIKA</strong>
              <small>Admin panel</small>
            </span>
          </a>
          <button className="admin-sidebar-close" type="button" onClick={() => setSidebarOpen(false)} aria-label="Yopish">
            <X size={18} />
          </button>
        </div>

        <nav className="admin-nav">
          <div className="admin-nav-top">
            {visibleTopItems.map((item, idx) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `admin-nav-link${idx === 0 ? ' admin-nav-link-top' : ''}${isActive ? ' is-active' : ''}`
                }
                onClick={() => setSidebarOpen(false)}
              >
                <item.icon size={17} />
                <span>{item.label}</span>
              </NavLink>
            ))}
          </div>
        </nav>

        <div className="admin-sidebar-foot">
          <div className="admin-user-chip">
            <span className="admin-user-avatar">{initial}</span>
            <span className="admin-user-copy">
              <strong>{displayName}</strong>
              <small>{displayRole}</small>
            </span>
          </div>
          <button type="button" className="admin-logout" onClick={doLogout} aria-label="Chiqish">
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <main className="admin-main">
        <header className="admin-topbar">
          <button className="admin-menu-toggle" type="button" onClick={() => setSidebarOpen(true)} aria-label="Menyuni ochish">
            <Menu size={20} />
          </button>
          {role !== 'texnik' && <PatientSearch />}
          <div className="admin-topbar-actions">
            {role === 'admin' ? (
              <ServerExpenseBell />
            ) : (
              <button type="button" className="admin-icon-btn" aria-label="Bildirishnomalar">
                <Bell size={18} />
                <span className="admin-badge-dot" aria-hidden="true" />
              </button>
            )}
            <button type="button" className="admin-profile" onClick={doLogout} title="Chiqish">
              <span className="admin-user-avatar sm">{initial}</span>
              <span>{displayName}</span>
              <ChevronDown size={14} />
            </button>
          </div>
        </header>

        <div className="admin-content">
          <Outlet />
        </div>
      </main>

      <div className="admin-backdrop" role="presentation" onClick={() => setSidebarOpen(false)} />
    </div>
  );
}
