import { useMemo, useState } from 'react';
import { CalendarDays, Wallet, Wrench, CheckCircle2, Clock, Package, TrendingUp } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useEmployees, useServices, useAssignments, makeShareLookup } from '../store';
import { useTreatments } from '../clinicalData';
import { usePayroll } from './AdminPayroll';
import { useAttendance, salaryInRange } from '../attendanceStore';
import { useTechWorks, type TechWork } from '../techWorksStore';
import { usePagination, TablePagination } from '../components/TablePagination';
import { CalendarField } from '../../components/ui/CalendarField';

type Period = 'daily' | 'monthly' | 'yearly';

const pad = (n: number) => String(n).padStart(2, '0');
function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
function todayParts() {
  const d = new Date();
  return { ymd: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, ym: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, y: String(d.getFullYear()) };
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
// Ish qaysi sanada "topilgan" (daromad) — yakunlangan bo'lsa yakunlangan sanasi, aks holda ish sanasi.
function earnedDate(w: TechWork): string {
  if (w.completedAt) {
    const d = new Date(w.completedAt);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return w.date;
}

export function TechEarnings() {
  const { user } = useAuth();
  const employees = useEmployees();
  const payroll = usePayroll();
  useAttendance(true); // davomat (oylik maosh salaryInRange uchun)
  const works = useTechWorks();
  // Texnikga biriktirilgan xizmatlardan ulush (yangi flow: shifokor davolashiga qo'shilgan xizmat)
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
    // Faqat o'ziga tegishli ishlar
    const mine = works.filter((w) => w.employeeId === me.id);

    // Texnik hodim bitta ishdan oladigan daromad = o'sha xizmatga biriktirilgan aniq summa.
    const earn = (w: TechWork) => w.amount;

    // 1) Oylik maosh (netto) — davomat asosida
    const base = payroll[me.id]?.baseSalary ?? 0;
    const s = salaryInRange(me.id, base, from, to);

    // 2) Bajarilgan ishlar (daromad) — faqat yakunlangan ishlar, davr bo'yicha (yakunlangan sanasi)
    const doneInRange = mine.filter((w) => {
      if (w.status !== 'yakunlandi') return false;
      const d = earnedDate(w);
      return d >= from && d <= to;
    });
    const worksIncome = doneInRange.reduce((sum, w) => sum + earn(w), 0);

    // 3) Jarayondagi / kutilayotgan ishlar (kutilayotgan daromad)
    const activeAll = mine.filter((w) => w.status !== 'yakunlandi');
    const pendingIncome = activeAll.reduce((sum, w) => sum + earn(w), 0);
    const waitingCount = activeAll.filter((w) => w.status === 'kutilmoqda').length;
    const inProgressCount = activeAll.filter((w) => w.status === 'jarayonda').length;

    // 4) Xizmatlar bo'yicha (yakunlangan ishlardan) — har bir xizmat: soni + daromad
    const byService = new Map<string, { count: number; total: number }>();
    for (const w of doneInRange) {
      const cur = byService.get(w.serviceName) ?? { count: 0, total: 0 };
      cur.count += 1; cur.total += earn(w);
      byService.set(w.serviceName, cur);
    }
    const serviceRows = Array.from(byService.entries())
      .map(([service, v]) => ({ service, ...v }))
      .sort((a, b) => b.total - a.total);

    // 5) Bajarilgan ishlar ro'yxati (davr bo'yicha) — daromad bilan
    const doneRows = [...doneInRange]
      .sort((a, b) => earnedDate(b).localeCompare(earnedDate(a)))
      .map((w) => ({ work: w, earning: earn(w) }));

    // 6) Xizmatlardan ulush (yangi): texnikga biriktirilgan xizmatlar davolashga qo'shilsa,
    //    texnik o'sha xizmat narxidan assignment.doctorShare % oladi.
    const shareFor = makeShareLookup(employees, services, assignments);
    const serviceByName = new Map(services.map((sv) => [sv.name, sv]));
    let shareIncome = 0;
    const shareRows: { date: string; service: string; count: number; price: number; pct: number; amount: number; treatmentId: string }[] = [];
    for (const t of treatments) {
      if (!t.date || t.date < from || t.date > to) continue;
      const svcList = t.services ?? (t.service ? [t.service] : []);
      if (!svcList.length) continue;
      // Count each service occurrence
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
        shareRows.push({ date: t.date, service: nm, count: cnt, price, pct, amount, treatmentId: t.id });
      }
    }
    shareRows.sort((a, b) => b.date.localeCompare(a.date));

    const total = s.net + worksIncome + shareIncome;
    return {
      base, salary: s, worksIncome, pendingIncome, waitingCount, inProgressCount,
      doneCount: doneInRange.length, serviceRows, doneRows, total,
      shareIncome, shareRows,
    };
  }, [me, works, payroll, from, to, services, assignments, treatments, employees]);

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
          <p>{me.fullName} — Texnik xodim. Daromad bajargan texnik ishlaringiz va oylik maoshingizdan shakllanadi.</p>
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

      {/* Daromad modeli: oylik maosh + bajargan ishlari = jami */}
      <div className="te-cards">
        <div className="te-card">
          <div className="te-ic" style={{ background: '#eef2ff', color: '#4f46e5' }}><Wallet size={18} /></div>
          <div><small>Oylik maosh (netto)</small><strong>{som(d.salary.net)}</strong>
            <span>{d.salary.worked} ish kuni{d.salary.tax > 0 ? ` · soliq ${som(d.salary.tax)}` : ''}</span></div>
        </div>
        <div className="te-card">
          <div className="te-ic" style={{ background: '#f0fdfa', color: '#0d9488' }}><Wrench size={18} /></div>
          <div><small>Bajargan ishlari (daromad)</small><strong>{som(d.worksIncome)}</strong>
            <span><b>{d.doneCount}</b> ta yakunlangan ish</span></div>
        </div>
        <div className="te-card">
          <div className="te-ic" style={{ background: '#fff7ed', color: '#ea580c' }}><Clock size={18} /></div>
          <div><small>Kutilayotgan daromad</small><strong>{som(d.pendingIncome)}</strong>
            <span><b>{d.waitingCount}</b> to'lov kutmoqda · <b>{d.inProgressCount}</b> jarayonda</span></div>
        </div>
        <div className="te-card">
          <div><small>Xizmat ulushi (davolashdan)</small><strong>{som(d.shareIncome)}</strong>
            <span className="te-trend">Biriktirilgan xizmatlar · {periodLabel}</span>
          </div>
          <TrendingUp size={18} />
        </div>
        <div className="te-card te-card-total">
          <div><small>Jami daromad</small><strong>{som(d.total)}</strong>
            <span>oylik + bajargan ishlar · {periodLabel}</span></div>
        </div>
      </div>

      {/* Xizmatlar bo'yicha daromad — texnik o'z xizmatlaridan qancha topgani */}
      <section className="admin-card">
        <div className="admin-card-head">
          <div><h2><Package size={16} className="te-h-ic" /> Xizmatlar bo'yicha daromad</h2>
            <small>{d.serviceRows.length} ta xizmat · {som(d.worksIncome)} ({periodLabel})</small></div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Xizmat</th><th className="admin-cell-right">Soni</th><th className="admin-cell-right">Daromad</th><th className="admin-cell-right">Ulushi</th></tr></thead>
            <tbody>
              {d.serviceRows.length === 0 ? (
                <tr><td colSpan={4} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Bu davrda yakunlangan xizmat yo'q</td></tr>
              ) : d.serviceRows.map((r) => (
                <tr key={r.service}>
                  <td><strong>{r.service}</strong></td>
                  <td className="admin-cell-right">{r.count} ta</td>
                  <td className="admin-cell-right"><strong>{som(r.total)}</strong></td>
                  <td className="admin-cell-right">
                    <span className="te-share">
                      <span className="te-share-bar" style={{ width: `${d.worksIncome > 0 ? Math.round((r.total / d.worksIncome) * 100) : 0}%` }} />
                      {d.worksIncome > 0 ? Math.round((r.total / d.worksIncome) * 100) : 0}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            {d.serviceRows.length > 0 && (
              <tfoot><tr className="te-total-row"><td><strong>Jami</strong></td><td className="admin-cell-right"><strong>{d.doneCount} ta</strong></td><td className="admin-cell-right"><strong>{som(d.worksIncome)}</strong></td><td /></tr></tfoot>
            )}
          </table>
        </div>
      </section>

      {/* Bajarilgan ishlar ro'yxati */}
      <DoneWorksTable rows={d.doneRows} periodLabel={periodLabel} />
    </div>
  );
}

type DoneRow = { work: TechWork; earning: number };
function DoneWorksTable({ rows, periodLabel }: { rows: DoneRow[]; periodLabel: string }) {
  const pg = usePagination(rows, [rows.length]);
  return (
    <section className="admin-card">
      <div className="admin-card-head">
        <div><h2><CheckCircle2 size={16} className="te-h-ic" /> Bajarilgan ishlar</h2>
          <small>{rows.length} ta · {som(rows.reduce((s, r) => s + r.earning, 0))} ({periodLabel})</small></div>
      </div>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr><th>Sana</th><th>Bemor</th><th>Xizmat</th><th>Shifokor</th><th className="admin-cell-right">Daromad</th></tr></thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={5} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Bu davrda bajarilgan ish yo'q</td></tr>
            ) : pg.pageRows.map(({ work: w, earning }) => (
              <tr key={w.id}>
                <td className="admin-cell-muted">{earnedDate(w)}</td>
                <td><strong>{w.patientName || '—'}</strong></td>
                <td>{w.serviceName}</td>
                <td className="admin-cell-muted">{w.doctorName || '—'}</td>
                <td className="admin-cell-right"><strong>{som(earning)}</strong></td>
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
.te-period { display: inline-flex; align-items: center; gap: 8px; color: #64748b; margin: 4px 0 16px; }
.te-period-tag { font-size: 12px; font-weight: 600; color: #4f46e5; background: #eef2ff; padding: 4px 10px; border-radius: 999px; }
.te-h-ic { vertical-align: -3px; margin-right: 4px; opacity: .7; }

.te-cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 18px; }
.te-card { background: #fff; border: 1px solid #eef2f7; border-radius: 14px; padding: 16px; display: flex; gap: 13px; align-items: flex-start; }
.te-ic { width: 40px; height: 40px; border-radius: 11px; display: grid; place-items: center; flex: 0 0 40px; }
.te-card small { display: block; color: #64748b; font-size: 11.5px; font-weight: 600; }
.te-card strong { display: block; font-size: 20px; font-weight: 700; color: #0f172a; line-height: 1.2; font-variant-numeric: tabular-nums; margin: 1px 0 2px; }
.te-card span { font-size: 11.5px; color: #94a3b8; }
.te-card span b { color: #0f172a; font-weight: 700; }
.te-card-total { background: linear-gradient(135deg, #0f766e, #0d9488); border-color: transparent; align-items: center; }
.te-card-total small, .te-card-total span { color: rgba(255,255,255,.85); }
.te-card-total strong { color: #fff; font-size: 24px; }

.te-share { display: inline-flex; align-items: center; gap: 7px; justify-content: flex-end; font-size: 12px; color: #475569; font-weight: 600; min-width: 90px; }
.te-share-bar { display: inline-block; height: 6px; border-radius: 999px; background: #0d9488; min-width: 2px; max-width: 80px; }
.te-total-row td { background: #f8fafc; }

@media (max-width: 1000px) { .te-cards { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 560px) { .te-cards { grid-template-columns: 1fr; } }
`;
