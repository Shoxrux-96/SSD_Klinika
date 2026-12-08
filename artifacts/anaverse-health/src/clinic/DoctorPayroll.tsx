import { useEffect, useMemo, useState } from 'react';
import { Banknote, Calculator, Wallet, TrendingUp, Calendar } from 'lucide-react';
import { useAuth, getAuthToken } from '../auth/AuthContext';
import { useEmployees, useServices, useAssignments, makeShareLookup } from '../admin/store';
import { useLabTests } from '../admin/clinicalData';
import { labWorkEarnings, periodRange, todayAnchors, type Period } from '../admin/earnings';
import { CalendarField } from '../components/ui/CalendarField';
import { salaryInRange, INCOME_TAX } from '../admin/attendanceStore';
import { DoctorIncome } from './DoctorIncome';
import { NurseIncome } from './NurseIncome';

function fmtSom(n: number) {
  return new Intl.NumberFormat('ru-RU').format(Math.round(n)) + " soʻm";
}
function toYM(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function monthRange(ym: string): [string, string] {
  const [y, m] = ym.split('-').map(Number);
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(y, m, 0);
  return [first, `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`];
}

export function DoctorPayroll() {
  const { user } = useAuth();
  // Shifokor va stomatolog — to'liq daromad sahifasi (xizmatlar + yo'naltirishlar + maosh).
  if (user?.role === 'shifokor' || user?.role === 'stomatolog') return <DoctorIncome />;
  if (user?.role === 'hamshira') return <NurseIncome />;
  return <DoctorPayrollInner />;
}

function DoctorPayrollInner() {
  const { user } = useAuth();
  const employees = useEmployees();
  const labTests = useLabTests();
  const services = useServices();
  const assignments = useAssignments();
  const isLaborant = user?.role === 'laborant';
  // Kunlik / Oylik / Yillik — boshqa barcha daromad sahifalari bilan bir xil.
  const t0 = todayAnchors();
  const [period, setPeriod] = useState<Period>('monthly');
  const [dAnchor, setDAnchor] = useState(t0.ymd);
  const [mAnchor, setMAnchor] = useState(t0.ym);
  const [yAnchor, setYAnchor] = useState(t0.y);
  const anchor = period === 'daily' ? dAnchor : period === 'monthly' ? mAnchor : yAnchor;
  const [baseSalary, setBaseSalary] = useState<number>(0);

  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || e.fullName === user?.fullName),
    [employees, user],
  );

  // Ulush foizi — assignment → services.doctorShare fallback (makeShareLookup).
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);

  // Payroll config'ni DB'dan olib kelamiz (admin belgilagan).
  // Shifokor/stomatolog /payrolls ga kira olmaydi (moliya roli) — o'z-scoped /payrolls/me.
  useEffect(() => {
    if (!me) return;
    const tok = getAuthToken();
    fetch('/api/payrolls/me', { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })
      .then((r) => r.ok ? r.json() : [])
      .then((rows: any[]) => {
        const list = Array.isArray(rows) ? rows : [];
        const row = list.find((r) => r.employeeId === me.id) ?? list[0];
        setBaseSalary(Number(row?.baseSalary ?? 0));
      })
      .catch(() => {});
  }, [me]);

  const { from, to } = useMemo(() => periodRange(period, anchor), [period, anchor]);
  const salary = useMemo(
    () => me ? salaryInRange(me.id, baseSalary, from, to) : { gross: 0, net: 0, workedDays: 0 } as any,
    [me, baseSalary, from, to],
  );

  // Laborant daromadi — ../admin/earnings.ts dagi YAGONA formula:
  // o'zi bajargan lab tahlillari, narx xizmat katalogidan, sana = labTestDate.
  // Admin (Hodimlar daromadi), Kassa va Davomat sahifalari ayni shu hisobdan.
  const lab = useMemo(
    () => me
      ? labWorkEarnings(labTests, serviceByName, shareFor, from, to, me.id, me.fullName)
      : { total: 0, revenue: 0, count: 0, rows: [] },
    [me, labTests, serviceByName, shareFor, from, to],
  );

  const revenue = lab.revenue;
  const share = lab.total;
  const effectivePct = revenue > 0 ? ((share / revenue) * 100).toFixed(1) : '0';
  const total = (salary?.net ?? 0) + share;
  const workCount = lab.count;

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h1>Mening daromadim</h1>
          <p>{user?.fullName} · {anchor}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="admin-seg">
            <button type="button" className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
            <button type="button" className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
            <button type="button" className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
          </div>
          {period === 'daily' && <CalendarField className="admin-input" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
          {period === 'monthly' && <CalendarField className="admin-input" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
          {period === 'yearly' && <input className="admin-input" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} style={{ width: 110 }} />}
        </div>
      </div>

      <div className="dp-stat-grid">
        <div className="dp-stat dp-emerald">
          <div className="dp-ico"><Banknote size={20} /></div>
          <small>Asos oylik (brutto)</small>
          <strong>{fmtSom(baseSalary)}</strong>
        </div>
        <div className="dp-stat dp-blue">
          <div className="dp-ico"><Calculator size={20} /></div>
          <small>Hisoblangan (net)</small>
          <strong>{fmtSom(salary?.net ?? 0)}</strong>
          <span>{salary?.workedDays ?? 0} ish kuni</span>
        </div>
        <div className="dp-stat dp-violet">
          <div className="dp-ico"><TrendingUp size={20} /></div>
          <small>Tahlil ulushi ({effectivePct}%)</small>
          <strong>{fmtSom(share)}</strong>
          <span>{workCount} ta ish · daromad: {fmtSom(revenue)}</span>
        </div>
        <div className="dp-stat dp-amber">
          <div className="dp-ico"><Wallet size={20} /></div>
          <small>Jami olish</small>
          <strong>{fmtSom(total)}</strong>
          <span>net + ulush</span>
        </div>
      </div>

      <section className="admin-card">
        <div className="admin-card-head">
          <div>
            <h2>Bajarilgan tahlillar</h2>
            <small>Jami {workCount} ta, umumiy daromad {fmtSom(revenue)}</small>
          </div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Sana</th><th>Bemor</th><th>Tahlil</th><th>Status</th><th className="admin-cell-right">Narx</th></tr></thead>
            <tbody>
              {workCount === 0 ? (
                <tr><td colSpan={5} className="admin-cell-muted" style={{ textAlign: 'center', padding: 24 }}>Bu davrda ish yo‘q</td></tr>
              ) : lab.rows.map((r) => (
                <tr key={r.id}>
                  <td className="admin-cell-time">{r.date || '—'}</td>
                  <td><strong>{r.patientName}</strong></td>
                  <td className="admin-cell-muted">{r.testType}</td>
                  <td>{r.status}</td>
                  <td className="admin-cell-right"><strong>{fmtSom(r.price)}</strong></td>
                </tr>
              ))}
            </tbody>
            {workCount > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={4} className="admin-cell-muted" style={{ textAlign: 'right', fontWeight: 600 }}>Jami:</td>
                  <td className="admin-cell-right"><strong style={{ color: '#047857' }}>{fmtSom(revenue)}</strong></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <div className="dp-note">
        <Calendar size={14} />
        <small>Daromad solig‘i {Math.round(INCOME_TAX * 100)}% ushlab qolindi. Ulush foizi har bir xizmat uchun admin paneli (Xizmatlar → Doktor ulushi %) orqali belgilangan qiymatdan olinadi.</small>
      </div>
    </div>
  );
}

const css = `
.dp-stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin: 16px 0 20px; }
.dp-stat { background: #fff; border: 1px solid #eef2f7; padding: 18px; border-radius: 12px; }
.dp-stat small { color: #64748b; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .3px; display: block; margin-top: 10px; }
.dp-stat strong { color: #0f172a; font-size: 22px; font-weight: 700; display: block; font-variant-numeric: tabular-nums; }
.dp-stat > span:last-child { color: #94a3b8; font-size: 11.5px; }
.dp-ico { width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; }
.dp-emerald .dp-ico { background: #dcfce7; color: #047857; }
.dp-blue    .dp-ico { background: #dbeafe; color: #2563eb; }
.dp-violet  .dp-ico { background: #ede9fe; color: #7c3aed; }
.dp-amber   .dp-ico { background: #fef3c7; color: #d97706; }

.dp-note { display: inline-flex; align-items: center; gap: 6px; margin-top: 12px; color: #94a3b8; }
@media (max-width: 900px) { .dp-stat-grid { grid-template-columns: repeat(2, 1fr); } }
`;
