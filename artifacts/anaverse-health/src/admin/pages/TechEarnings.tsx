import { useMemo, useState } from 'react';
import { CalendarDays, Wallet, Package, TrendingUp } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useEmployees, useServices, useAssignments, makeShareLookup } from '../store';
import { useTreatments } from '../clinicalData';
import { usePayroll } from './AdminPayroll';
import { useAttendance, salaryInRange } from '../attendanceStore';
import { usePagination, TablePagination } from '../components/TablePagination';
import { CalendarField } from '../../components/ui/CalendarField';

type Period = 'daily' | 'monthly' | 'yearly';

const pad = (n: number) => String(n).padStart(2, '0');
function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
function todayParts() {
  const d = new Date();
  return {
    ymd: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    ym: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`,
    y: String(d.getFullYear()),
  };
}
function periodRange(period: Period, anchor: string): { from: string; to: string } {
  if (period === 'daily') return { from: anchor, to: anchor };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

type ShareRow = { date: string; service: string; count: number; price: number; pct: number; amount: number; treatmentId: string };

export function TechEarnings() {
  const { user } = useAuth();
  const employees = useEmployees();
  const payroll = usePayroll();
  useAttendance(true); // oylik maosh (salaryInRange)
  const services = useServices();
  const assignments = useAssignments();
  const treatments = useTreatments();

  const t = todayParts();
  const [period, setPeriod] = useState<Period>('monthly');
  const [dAnchor, setDAnchor] = useState(t.ymd);
  const [mAnchor, setMAnchor] = useState(t.ym);
  const [yAnchor, setYAnchor] = useState(t.y);
  const anchor = period === 'daily' ? dAnchor : period === 'monthly' ? mAnchor : yAnchor;
  const { from, to } = useMemo(() => periodRange(period, anchor), [period, anchor]);

  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || (user?.fullName && e.fullName === user.fullName)),
    [employees, user],
  );

  const data = useMemo(() => {
    if (!me) return null;
    const base = payroll[me.id]?.baseSalary ?? 0;
    const s = salaryInRange(me.id, base, from, to);

    // Yangi daromad flow: texnikga biriktirilgan xizmatlar — davolash paytida
    // shifokor xizmatni tanlasa, texnik o'sha xizmat narxidan assignment foizini oladi.
    const shareFor = makeShareLookup(employees, services, assignments);
    const serviceByName = new Map(services.map((sv) => [sv.name, sv]));

    let shareIncome = 0;
    const shareRows: ShareRow[] = [];
    for (const tr of treatments) {
      if (!tr.date || tr.date < from || tr.date > to) continue;
      const svcList = tr.services ?? (tr.service ? [tr.service] : []);
      if (!svcList.length) continue;
      const counts = new Map<string, number>();
      for (const nm of svcList) counts.set(nm, (counts.get(nm) ?? 0) + 1);
      for (const [nm, cnt] of counts) {
        const sv = serviceByName.get(nm);
        if (!sv) continue;
        const pct = shareFor(me.fullName, nm);
        if (!pct) continue;
        const price = sv.somValue ?? sv.price ?? 0;
        const amount = Math.round((price * cnt * pct) / 100);
        if (!amount) continue;
        shareIncome += amount;
        shareRows.push({ date: tr.date, service: nm, count: cnt, price, pct, amount, treatmentId: tr.id });
      }
    }
    shareRows.sort((a, b) => b.date.localeCompare(a.date));

    // Xizmat bo'yicha jamlama (table — xizmat × ta × daromad)
    const byService = new Map<string, { count: number; total: number; pct: number; unit: number }>();
    for (const r of shareRows) {
      const cur = byService.get(r.service) ?? { count: 0, total: 0, pct: r.pct, unit: r.price };
      cur.count += r.count;
      cur.total += r.amount;
      byService.set(r.service, cur);
    }
    const serviceRows = Array.from(byService.entries())
      .map(([service, v]) => ({ service, ...v }))
      .sort((a, b) => b.total - a.total);

    const total = s.net + shareIncome;
    return { base, salary: s, shareIncome, shareRows, serviceRows, total };
  }, [me, payroll, from, to, services, assignments, treatments, employees]);

  if (!me) {
    return (
      <div className="admin-page">
        <div className="admin-page-head"><div><h1>Mening daromadim</h1></div></div>
        <div className="admin-card" style={{ padding: 24, color: '#64748b' }}>
          Xodim profilingiz tizimda bog'lanmagan. Administrator bilan bog'laning.
        </div>
      </div>
    );
  }
  const d = data!;
  const periodLabel = period === 'daily' ? 'Bugun' : period === 'monthly' ? 'Shu oy' : 'Shu yil';

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h1>Mening daromadim</h1>
          <p>{me.fullName} — Texnik xodim. Daromad biriktirilgan xizmatlar ulushidan va oylik maoshingizdan shakllanadi.</p>
        </div>
        <div className="patients-tabs">
          <button className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
          <button className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
          <button className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
        </div>
      </div>

      <div className="te-period">
        <CalendarDays size={15} />
        {period === 'daily' && <CalendarField className="admin-input" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
        {period === 'monthly' && <CalendarField className="admin-input" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
        {period === 'yearly' && <input className="admin-input" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} />}
        <span className="te-period-tag">{periodLabel}</span>
      </div>

      <div className="te-cards">
        <div className="te-card">
          <div className="te-ic" style={{ background: '#eef2ff', color: '#4f46e5' }}><Wallet size={18} /></div>
          <div><small>Oylik maosh (netto)</small><strong>{som(d.salary.net)}</strong>
            <span>{d.salary.worked} ish kuni{d.salary.tax > 0 ? ` · soliq ${som(d.salary.tax)}` : ''}</span></div>
        </div>
        <div className="te-card">
          <div className="te-ic" style={{ background: '#f0fdfa', color: '#0d9488' }}><TrendingUp size={18} /></div>
          <div><small>Xizmat ulushi (davolashdan)</small><strong>{som(d.shareIncome)}</strong>
            <span><b>{d.serviceRows.length}</b> tur xizmat · {periodLabel}</span></div>
        </div>
        <div className="te-card te-card-total">
          <div><small>Jami daromad</small><strong>{som(d.total)}</strong>
            <span>oylik + xizmat ulushi · {periodLabel}</span></div>
        </div>
      </div>

      <section className="admin-card">
        <div className="admin-card-head">
          <div><h2><Package size={16} className="te-h-ic" /> Xizmatlar bo'yicha daromad</h2>
            <small>{d.serviceRows.length} ta xizmat · {som(d.shareIncome)} ({periodLabel})</small></div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Xizmat</th><th className="admin-cell-right">Narx</th><th className="admin-cell-right">Soni</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Daromad</th></tr></thead>
            <tbody>
              {d.serviceRows.length === 0 ? (
                <tr><td colSpan={5} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Bu davrda biriktirilgan xizmat davolashda ishlatilmagan</td></tr>
              ) : d.serviceRows.map((r) => (
                <tr key={r.service}>
                  <td><strong>{r.service}</strong></td>
                  <td className="admin-cell-right">{som(r.unit)}</td>
                  <td className="admin-cell-right">{r.count} ta</td>
                  <td className="admin-cell-right">{r.pct}%</td>
                  <td className="admin-cell-right"><strong>{som(r.total)}</strong></td>
                </tr>
              ))}
            </tbody>
            {d.serviceRows.length > 0 && (
              <tfoot><tr className="te-total-row"><td colSpan={4}><strong>Jami</strong></td><td className="admin-cell-right"><strong>{som(d.shareIncome)}</strong></td></tr></tfoot>
            )}
          </table>
        </div>
      </section>

      <ShareRowsTable rows={d.shareRows} periodLabel={periodLabel} />
    </div>
  );
}

function ShareRowsTable({ rows, periodLabel }: { rows: ShareRow[]; periodLabel: string }) {
  const pg = usePagination(rows, [rows.length]);
  return (
    <section className="admin-card">
      <div className="admin-card-head">
        <div><h2><Package size={16} className="te-h-ic" /> Davolashlar (xizmat ulushi)</h2>
          <small>{rows.length} ta yozuv · {som(rows.reduce((s, r) => s + r.amount, 0))} ({periodLabel})</small></div>
      </div>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr><th>Sana</th><th>Xizmat</th><th className="admin-cell-right">Narx</th><th className="admin-cell-right">Soni</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Daromad</th></tr></thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Bu davrda yozuv yo'q</td></tr>
            ) : pg.pageRows.map((r) => (
              <tr key={r.treatmentId + r.service}>
                <td>{r.date}</td>
                <td>{r.service}</td>
                <td className="admin-cell-right">{som(r.price)}</td>
                <td className="admin-cell-right">{r.count} ta</td>
                <td className="admin-cell-right">{r.pct}%</td>
                <td className="admin-cell-right"><strong>{som(r.amount)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
        <TablePagination {...pg} />
      </div>
    </section>
  );
}

const css = `
.te-period { display: inline-flex; align-items: center; gap: 8px; padding: 8px 12px; background: #f8fafc; border-radius: 8px; margin-bottom: 12px; color: #334155; font-size: 13px; }
.te-period-tag { padding: 2px 8px; background: #e0e7ff; color: #3730a3; border-radius: 10px; font-size: 11px; }
.te-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; margin-bottom: 20px; }
.te-card { display: flex; align-items: center; gap: 12px; padding: 14px; background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; }
.te-card strong { display: block; font-size: 20px; color: #0f172a; margin: 2px 0; }
.te-card small { color: #64748b; font-size: 12px; }
.te-card span { color: #64748b; font-size: 11px; }
.te-ic { width: 36px; height: 36px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; }
.te-card-total { background: linear-gradient(135deg, #0f766e, #0d9488); border-color: transparent; align-items: center; }
.te-card-total small, .te-card-total strong, .te-card-total span { color: #fff; }
.te-h-ic { vertical-align: -3px; margin-right: 4px; color: #0d9488; }
.te-total-row td { background: #f1f5f9; }
`;
