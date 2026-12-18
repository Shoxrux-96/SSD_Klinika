import { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';

import { initRealtime } from './admin/realtime';
import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';
import { AuthProvider } from './auth/AuthContext';
import { RoleRoute } from './auth/RoleRoute';
import { NoAccess } from './auth/NoAccess';
import { lazyRetry } from './lib/lazyRetry';

// ---------------------------------------------------------------------------
// Route-level code splitting — har bir sahifa alohida chunk.
// Birinchi yuklanishda faqat login (App) + router keladi; admin / clinic /
// reception / cashier sahifalari faqat ochilganda yuklab olinadi.
// lazyRetry: yangi deploydan keyin eski chunk 404 bersa bir marta reload qiladi.
// ---------------------------------------------------------------------------
const AdminLayout = lazyRetry(() => import('./admin/AdminLayout').then((m) => ({ default: m.AdminLayout })));
const AdminOverview = lazyRetry(() => import('./admin/pages/AdminOverview').then((m) => ({ default: m.AdminOverview })));
const AdminStaff = lazyRetry(() => import('./admin/pages/AdminStaff').then((m) => ({ default: m.AdminStaff })));
const AdminPatients = lazyRetry(() => import('./admin/pages/AdminPatients').then((m) => ({ default: m.AdminPatients })));
const AdminPatientPage = lazyRetry(() => import('./admin/pages/AdminPatientPage').then((m) => ({ default: m.AdminPatientPage })));
const NurseWork = lazyRetry(() => import('./clinic/NurseWork').then((m) => ({ default: m.NurseWork })));
const ReceptionMyEarnings = lazyRetry(() => import('./reception/ReceptionMyEarnings').then((m) => ({ default: m.ReceptionMyEarnings })));
const AdminAppointments = lazyRetry(() => import('./admin/pages/AdminAppointments').then((m) => ({ default: m.AdminAppointments })));
const AdminServices = lazyRetry(() => import('./admin/pages/AdminServices').then((m) => ({ default: m.AdminServices })));

const AdminWorkers = lazyRetry(() => import('./admin/pages/AdminWorkers').then((m) => ({ default: m.AdminWorkers })));
const AdminRoles = lazyRetry(() => import('./admin/pages/AdminRoles').then((m) => ({ default: m.AdminRoles })));
const AdminFinance = lazyRetry(() => import('./admin/pages/AdminFinance').then((m) => ({ default: m.AdminFinance })));
const AdminCashier = lazyRetry(() => import('./admin/pages/AdminCashier').then((m) => ({ default: m.AdminCashier })));
const AdminCallCenter = lazyRetry(() => import('./admin/pages/AdminCallCenter').then((m) => ({ default: m.AdminCallCenter })));
const AdminReports = lazyRetry(() => import('./admin/pages/AdminReports').then((m) => ({ default: m.AdminReports })));
const AdminSettings = lazyRetry(() => import('./admin/pages/AdminSettings').then((m) => ({ default: m.AdminSettings })));
const AdminQueue = lazyRetry(() => import('./admin/pages/AdminQueue').then((m) => ({ default: m.AdminQueue })));
const AdminTreatments = lazyRetry(() => import('./admin/pages/AdminTreatments').then((m) => ({ default: m.AdminTreatments })));
const StationaryPage = lazyRetry(() => import('./admin/pages/StationaryPage').then((m) => ({ default: m.StationaryPage })));
const AdminLaboratory = lazyRetry(() => import('./admin/pages/AdminLaboratory').then((m) => ({ default: m.AdminLaboratory })));
const AdminAudit = lazyRetry(() => import('./admin/pages/AdminAudit').then((m) => ({ default: m.AdminAudit })));
const AdminPayroll = lazyRetry(() => import('./admin/pages/AdminPayroll').then((m) => ({ default: m.AdminPayroll })));
const AdminAssignments = lazyRetry(() => import('./admin/pages/AdminAssignments').then((m) => ({ default: m.AdminAssignments })));
const AdminHome = lazyRetry(() => import('./admin/pages/AdminHome').then((m) => ({ default: m.AdminHome })));
const AdminAttendance = lazyRetry(() => import('./admin/pages/AdminAttendance').then((m) => ({ default: m.AdminAttendance })));
const MyEarnings = lazyRetry(() => import('./admin/pages/MyEarnings').then((m) => ({ default: m.MyEarnings })));
const TechWorkPanel = lazyRetry(() => import('./admin/pages/TechWorkPanel').then((m) => ({ default: m.TechWorkPanel })));

const ClinicLayout = lazyRetry(() => import('./clinic/ClinicLayout').then((m) => ({ default: m.ClinicLayout })));
const ClinicOverview = lazyRetry(() => import('./clinic/ClinicOverview').then((m) => ({ default: m.ClinicOverview })));
const DoctorQueue = lazyRetry(() => import('./clinic/DoctorQueue').then((m) => ({ default: m.DoctorQueue })));
const DoctorTreatments = lazyRetry(() => import('./clinic/DoctorTreatments').then((m) => ({ default: m.DoctorTreatments })));
const NewTreatment = lazyRetry(() => import('./clinic/NewTreatment').then((m) => ({ default: m.NewTreatment })));
// Laboratoriya sahifasi — admin va laborant bir xil manba (lab_results jadvali)
const LaborantLab = AdminLaboratory;

const ReceptionLayout = lazyRetry(() => import('./reception/ReceptionLayout').then((m) => ({ default: m.ReceptionLayout })));
const ReceptionOverview = lazyRetry(() => import('./reception/ReceptionOverview').then((m) => ({ default: m.ReceptionOverview })));
const CashierLayout = lazyRetry(() => import('./cashier/CashierLayout').then((m) => ({ default: m.CashierLayout })));
const CashierOverview = lazyRetry(() => import('./cashier/CashierOverview').then((m) => ({ default: m.CashierOverview })));

import './index.css';
import './admin/admin.css';

// --- Dev overlay shovqinini bartaraf etish ---
// @replit/vite-plugin-runtime-error-modal har qanday window "error" hodisasini ushlaydi va
// serializatsiya qilib bo'lmaydigan hodisalarni (evt.error == null — masalan three.js/3D
// jadvallar keltirib chiqaradigan "ResizeObserver loop" yoki cross-origin "Script error.")
// "(unknown runtime error)" sifatida ko'rsatadi. Bular zararsiz — plagin handleri bubble
// fazada, shuning uchun capture fazada ushlab, unga yetib bormasligi uchun to'xtatamiz.
// Haqiqiy xatolar (evt.error — Error obyekti) tegilmaydi, o'z overlay'ini oladi.
(() => {
  if (typeof window === 'undefined' || (window as any).__ssdErrFilter) return;
  (window as any).__ssdErrFilter = true;
  window.addEventListener('error', (evt) => {
    const msg = String((evt as ErrorEvent).message ?? '');
    if (!(evt as ErrorEvent).error || /ResizeObserver loop/i.test(msg)) {
      evt.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener('unhandledrejection', (evt) => {
    if ((evt as PromiseRejectionEvent).reason == null) evt.stopImmediatePropagation();
  }, true);
})();

// Barcha same-origin /api/* fetch so'rovlariga localStorage'dagi JWT ni qo'shamiz.
// 401 kelsa — sessiya revoke/expired → lokal tokenni tozalash + login sahifasiga.
(() => {
  if (typeof window === 'undefined' || (window as any).__ssdFetchPatched) return;
  (window as any).__ssdFetchPatched = true;
  const TOKEN_KEY = 'ssd:auth:token';
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let response: Response;
    try {
      const url = typeof input === 'string' ? input : (input instanceof URL ? input.toString() : input.url);
      const isSameOriginApi = url.startsWith('/api') || url.startsWith(`${location.origin}/api`);
      if (isSameOriginApi) {
        const token = localStorage.getItem(TOKEN_KEY);
        if (token) {
          const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
          if (!headers.has('authorization') && !headers.has('x-api-key')) {
            headers.set('authorization', `Bearer ${token}`);
          }
          response = await originalFetch(input, { ...(init ?? {}), headers });
        } else {
          response = await originalFetch(input, init);
        }
        // Server tomonidan sessiya bekor qilingan / muddati o'tgan
        if (response.status === 401 && !url.includes('/api/auth/login')) {
          localStorage.removeItem(TOKEN_KEY);
          const normalizedPathname = location.pathname.replace(/^\/+/, '/');
  if (!normalizedPathname.startsWith('/no-access') && normalizedPathname !== '/') {
            setTimeout(() => { location.href = '/'; }, 50);
          }
        }
        return response;
      }
    } catch { /* no-op */ }
    return originalFetch(input, init);
  };
})();

// Real-time sinxronizatsiya — WebSocket ulanishini ishga tushiramiz (barcha rollar uchun).
initRealtime();

// Sahifa chunk'i yuklanayotganda ko'rsatiladigan yengil fallback.
function RouteFallback() {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      minHeight: '60vh', width: '100%', color: '#0ea5a3',
    }}>
      <div style={{
        width: 36, height: 36, borderRadius: '50%',
        border: '3px solid #cbd5e1', borderTopColor: '#0ea5a3',
        animation: 'ssd-spin .7s linear infinite',
      }} />
      <style>{'@keyframes ssd-spin{to{transform:rotate(360deg)}}'}</style>
    </div>
  );
}

createRoot(document.getElementById('root')!, {
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <ErrorBoundary>
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/no-access" element={<NoAccess />} />

          {/* ADMIN — admin + texnik (texnik faqat my-earnings/attendance ko'radi, AdminLayout cheklaydi) */}
          <Route path="/admin" element={
            <RoleRoute allow={['admin', 'texnik']}><AdminLayout /></RoleRoute>
          }>
            <Route index element={<AdminHome />} />
            <Route path="queue" element={<AdminQueue />} />
            <Route path="appointments" element={<AdminAppointments />} />
            <Route path="patients" element={<AdminPatients />} />
            <Route path="patients/:id" element={<AdminPatientPage />} />
            <Route path="staff" element={<AdminStaff />} />
            <Route path="workers" element={<AdminWorkers />} />
            <Route path="payroll" element={<AdminPayroll />} />
            <Route path="attendance" element={<AdminAttendance />} />
            <Route path="roles" element={<AdminRoles />} />
            <Route path="services" element={<AdminServices />} />
            <Route path="assignments" element={<AdminAssignments />} />
            <Route path="finance" element={<AdminFinance />} />
            <Route path="cashier" element={<AdminCashier />} />
            <Route path="debts" element={<Navigate to="/admin/cashier" replace />} />
            <Route path="call-center" element={<AdminCallCenter />} />
            <Route path="reports" element={<AdminReports />} />
            <Route path="treatments" element={<AdminTreatments />} />
            <Route path="treatments/new" element={<NewTreatment basePath="/admin/treatments" selfDoctor={false} />} />
            <Route path="laboratory" element={<AdminLaboratory />} />
            <Route path="audit" element={<AdminAudit />} />
            <Route path="my-earnings" element={<MyEarnings />} />
            {/* Eski tech-ishlar URL'lari — brauzer tarixi va keshi uchun redirect */}
            <Route path="tech-work" element={<TechWorkPanel />} />
            <Route path="referrals" element={<Navigate to="/admin/cashier" replace />} />
            <Route path="tech-works" element={<Navigate to="/admin/tech-work" replace />} />
            <Route path="tech-dashboard" element={<Navigate to="/admin/tech-work" replace />} />
            <Route path="tech-jobs" element={<Navigate to="/admin/staff" replace />} />
            <Route path="nurse-services" element={<Navigate to="/admin/services" replace />} />
            {/* Texnik ish oqimi: shifokor topshiradi -> kassa to'lov -> texnik bajaradi */}
            <Route path="settings" element={<AdminSettings />} />
          </Route>

          {/* CLINIC — shifokor, stomatolog, laborant, hamshira */}
          <Route path="/clinic" element={
            <RoleRoute allow={['shifokor', 'stomatolog', 'laborant', 'hamshira']}><ClinicLayout /></RoleRoute>
          }>
            <Route index element={<ClinicOverview />} />
            <Route path="queue" element={<DoctorQueue />} />
            <Route path="patients" element={<AdminPatients />} />
            <Route path="patients/:id" element={<AdminPatientPage />} />
            <Route path="nurse-work" element={<NurseWork />} />
            <Route path="treatments" element={<DoctorTreatments />} />
            <Route path="treatments/new" element={<RoleRoute allow={["shifokor", "stomatolog"]}><NewTreatment /></RoleRoute>} />
            <Route path="stationary" element={<StationaryPage self title="Statsionar" subtitle="Siz davolagan yoki yo'naltirgan statsionar bemorlar va sizning ulushingiz." />} />
            <Route path="referrals" element={<Navigate to="/clinic/treatments" replace />} />
            <Route path="laboratory" element={<LaborantLab />} />
            <Route path="attendance" element={<AdminAttendance />} />
            <Route path="payroll" element={<MyEarnings />} />
          </Route>

          {/* RECEPTION — registrator */}
          <Route path="/reception" element={
            <RoleRoute allow={['registrator']}><ReceptionLayout /></RoleRoute>
          }>
            <Route index element={<ReceptionOverview />} />
            <Route path="stationary" element={<StationaryPage readOnly title="Statsionar to'lovlari" subtitle="Barcha statsionar bemorlar va kunlik to'lovlar (faqat ko'rish)." />} />
            <Route path="my-earnings" element={<ReceptionMyEarnings />} />
            <Route path="appointments" element={<AdminAppointments />} />
            <Route path="queue" element={<AdminQueue />} />
            <Route path="patients" element={<AdminPatients />} />
            <Route path="patients/:id" element={<AdminPatientPage />} />
            <Route path="call-center" element={<AdminCallCenter />} />
            <Route path="cashier" element={<AdminCashier />} />
            <Route path="attendance" element={<AdminAttendance />} />
            <Route path="my-attendance" element={<AdminAttendance selfOnly title="Mening davomatim" />} />
            <Route path="payroll" element={<AdminPayroll allStaff title="Hodimlar daromadi" subtitle="Tizimdagi barcha hodimlar — oylik maosh va ulushlari bilan." />} />
            {/* Admin bergan qo'shimcha ruxsatlar: hodimlar, rollar, sozlamalar */}
            <Route path="staff" element={<AdminStaff />} />
            <Route path="roles" element={<AdminRoles />} />
            <Route path="settings" element={<AdminSettings />} />
          </Route>

          {/* CASHIER — kassir (to'liq moliya roli); admin kabi, faqat Davolash va Xizmatlarsiz */}
          <Route path="/cashier" element={
            <RoleRoute allow={['kassir']}><CashierLayout /></RoleRoute>
          }>
            <Route index element={<CashierOverview />} />
            <Route path="kassa" element={<AdminCashier />} />
            <Route path="stationary" element={<StationaryPage readOnly title="Statsionar to'lovlari" subtitle="Barcha statsionar bemorlar va kunlik to'lovlar (faqat ko'rish)." />} />
            <Route path="finance" element={<AdminFinance />} />
            <Route path="call-center" element={<AdminCallCenter />} />
            <Route path="appointments" element={<AdminAppointments />} />
            <Route path="queue" element={<AdminQueue />} />
            <Route path="patients" element={<AdminPatients />} />
            <Route path="patients/:id" element={<AdminPatientPage />} />
            <Route path="staff" element={<AdminStaff />} />
            <Route path="workers" element={<AdminWorkers />} />
            <Route path="payroll" element={<AdminPayroll allStaff title="Hodimlar daromadi" subtitle="Tizimdagi barcha hodimlar — oylik maosh va ulushlari bilan (shifokorlar, laborantlar, hamshiralar, registratorlar va boshqalar)." />} />
            <Route path="attendance" element={<AdminAttendance title="Hodimlar davomati" />} />
            <Route path="my-attendance" element={<AdminAttendance selfOnly title="Mening davomatim" />} />
            {/* Noma'lum /cashier/* (masalan eski my-earnings) — dashboardga qaytariladi */}
            <Route path="*" element={<Navigate to="/cashier" replace />} />
          </Route>
        </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  </ErrorBoundary>,
);
