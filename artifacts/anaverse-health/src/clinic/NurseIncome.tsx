import { useEffect, useMemo, useState } from 'react';
import { Banknote, CalendarDays, Syringe, Wallet, Calculator } from 'lucide-react';
import { useAuth, getAuthToken } from '../auth/AuthContext';
import { useEmployees } from '../admin/store';
import { useNurseJobs } from '../admin/nurseStore';
import { useAttendance, salaryInRange, INCOME_TAX } from '../admin/attendanceStore';
import { nurseEarnings } from '../admin/earnings';
import { usePagination, TablePagination } from '../admin/components/TablePagination';
import { CalendarField } from '../components/ui/CalendarField';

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
function periodRange(period: Period, anchor: string) {
  if (period === 'daily') return { from: anchor, to: anchor };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

type JobRow = { date: string; service: string; patient: string; amount: number };

export function NurseIncome() {
  const { user } = useAuth();
  const employees = useEmployees();
  const nurseJobs = useNurseJobs(true);
  useAttendance(true);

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

  const [baseSalary, setBaseSalary] = useState<number>(0);
  useEffect(() => {
    if (!me) return;
    const tok = getAuthToken();
    fetch('/api/payrolls/me', { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: any[]) => {
        const list = Array.isArray(rows) ? rows : [];
        const row = list.find((r) => r.employeeId === me.id) ?? list[0];
        setBaseSalary(Number(row?.baseSalary ?? 0));
      })
      .catch(() => {});
  }, [me]);

  const data = useMemo(() => {
    if (!me) return null;
    // ../admin/earnings.ts — admin (Hodimlar daromadi), Kassa va Davomat
    // sahifalari bilan AYNI formula.
    const ne = nurseEarnings(nurseJobs, from, to, me.id);
    const mine = ne.rows;
    const total = ne.total;
    // Xizmat bo'yicha guruhlash — har bir xizmat necha marta va umumiy summa
    type Agg = { name: string; count: number; amount: number };
    const byService = new Map<string, Agg>();
    for (const j of mine) {
      const key = j.serviceName || 'Nomsiz xizmat';
      const a = byService.get(key) ?? { name: key, count: 0, amount: 0 };
      a.count += 1;
      a.amount += Number(j.amount) || 0;
      byService.set(key, a);
    }
    const summary = Array.from(byService.values()).sort((a, b) => b.amount - a.amount);
    const rows: JobRow[] = mine
      .map((j) => ({ date: j.date, service: j.serviceName, patient: j.patientName, amount: Number(j.amount) || 0 }))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const sal = salaryInRange(me.id, baseSalary, from, to);
    const grand = sal.net + total;
    return { mine, rows, summary, total, sal, grand };
  }, [me, nurseJobs, from, to, baseSalary]);

  const pg = usePagination(data?.rows ?? [], [from, to]);

  if (!me) {
    return (
      <div className="admin-page">
        <div className="admin-page-head"><div><h1>Mening daromadim</h1></div></div>
        <div className="admin-card" style={{ padding: 24, color: '#64748b' }}>Xodim profili topilmadi.</div>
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
          <p>{me.fullName} — Hamshira. Davomat + bajargan xizmatlar yig'indisi.</p>
        </div>
        <div className="patients-tabs">
          <button className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
          <button className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
          <button className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
        </div>
      </div>

      <div className="ni-period">
        <CalendarDays size={15} />
        {period === 'daily' && <CalendarField className="admin-input" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
        {period === 'monthly' && <CalendarField className="admin-input" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
        {period === 'yearly' && <input className="admin-input" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} />}
        <span className="ni-period-tag">{periodLabel}</span>
      </div>

      <div className="ni-cards">
        <div className="ni-card">
          <div className="ni-ic" style={{ background: '#eef2ff', color: '#4f46e5' }}><Wallet size={18} /></div>
          <div><small>Oylik maosh (netto)</small><strong>{som(d.sal.net)}</strong>
            <span>{d.sal.worked} ish kuni · brutto {som(d.sal.gross)} − {Math.round(INCOME_TAX * 100)}% soliq</span></div>
        </div>
        <div className="ni-card">
          <div className="ni-ic" style={{ background: '#fdf2f8', color: '#db2777' }}><Syringe size={18} /></div>
          <div><small>Bajargan xizmatlar</small><strong>{som(d.total)}</strong>
            <span><b>{d.mine.length}</b> ta ish · {d.summary.length} xizmat turi</span></div>
        </div>
        <div className="ni-card ni-card-total">
          <div><small>Jami daromad</small><strong>{som(d.grand)}</strong>
            <span>oylik + xizmatlar</span></div>
        </div>
      </div>

      <div className="ni-note">
        <Calculator size={14} />
        <small>Formula: <b>oylik (davomat asosida, {Math.round(INCOME_TAX * 100)}% soliq)</b> + <b>har bir bajargan xizmat summasi</b>. Xizmat narxi — admin/registrator hamshira xizmatlari katalogidan.</small>
      </div>

      {/* Xizmat bo'yicha yig'ma: qaysi xizmat necha marta, summasi */}
      <section className="admin-card">
        <div className="admin-card-head"><div><h2>Xizmatlar bo'yicha yig'ma</h2><small>{d.summary.length} xizmat turi · jami {som(d.total)}</small></div></div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Xizmat</th><th className="admin-cell-right">Marta</th><th className="admin-cell-right">Umumiy summa</th></tr></thead>
            <tbody>
              {d.summary.length === 0 ? (
                <tr><td colSpan={3} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Bu davrda bajarilgan xizmat yo'q</td></tr>
              ) : d.summary.map((s) => (
                <tr key={s.name}>
                  <td><strong>{s.name}</strong></td>
                  <td className="admin-cell-right">{s.count} marta</td>
                  <td className="admin-cell-right"><strong>{som(s.amount)}</strong></td>
                </tr>
              ))}
            </tbody>
            {d.summary.length > 0 && (
              <tfoot>
                <tr>
                  <td className="admin-cell-muted" style={{ textAlign: 'right', fontWeight: 600 }}>Jami:</td>
                  <td className="admin-cell-right"><strong>{d.mine.length}</strong></td>
                  <td className="admin-cell-right"><strong style={{ color: '#047857' }}>{som(d.total)}</strong></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* To'liq ish ro'yxati */}
      <section className="admin-card">
        <div className="admin-card-head"><div><h2>Bajarilgan ishlar ro'yxati</h2><small>{d.rows.length} ta yozuv</small></div></div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Sana</th><th>Xizmat</th><th>Bemor</th><th className="admin-cell-right">Summa</th></tr></thead>
            <tbody>
              {d.rows.length === 0 ? (
                <tr><td colSpan={4} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Bu davrda ish yo'q</td></tr>
              ) : pg.pageRows.map((r, i) => (
                <tr key={i}>
                  <td className="admin-cell-muted">{r.date}</td>
                  <td>{r.service}</td>
                  <td className="admin-cell-muted">{r.patient || '—'}</td>
                  <td className="admin-cell-right"><strong>{som(r.amount)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
          <TablePagination {...pg} />
        </div>
      </section>
    </div>
  );
}

const css = `
.ni-period { display: inline-flex; align-items: center; gap: 8px; color: #64748b; margin: 4px 0 12px; }
.ni-period-tag { margin-left: 4px; font-size: 12px; font-weight: 600; color: #4f46e5; background: #eef2ff; padding: 4px 10px; border-radius: 999px; }
.ni-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; margin: 10px 0 18px; }
.ni-card { background: #fff; border: 1px solid #eef2f7; border-radius: 12px; padding: 14px 16px; display: flex; gap: 12px; align-items: flex-start; }
.ni-card small { color: #64748b; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .3px; display: block; }
.ni-card strong { color: #0f172a; font-size: 22px; font-weight: 700; display: block; margin-top: 4px; font-variant-numeric: tabular-nums; }
.ni-card > div:last-child span { color: #94a3b8; font-size: 11.5px; display: block; margin-top: 2px; }
.ni-card span b { color: #0f172a; font-weight: 700; }
.ni-ic { width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; flex-shrink: 0; }
.ni-card-total { background: linear-gradient(135deg, #db2777, #7c3aed); color: #fff; border: 0; }
.ni-card-total small, .ni-card-total strong, .ni-card-total span { color: #fff !important; }
.ni-note { display: inline-flex; align-items: center; gap: 6px; color: #94a3b8; margin: -6px 0 16px; }
`;
