import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Wallet, Package, Users, TrendingUp, CalendarCheck, ClipboardList, Banknote, Clock } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useTreatments } from '../clinicalData';
import { useAssignments, useServices, usePatients } from '../store';
import { usePaymentRows } from '../paymentsStore';
import { techShareFromPayments } from '../earnings';
import { useAttendance, salaryInRange } from '../attendanceStore';
import { usePayroll } from './AdminPayroll';
import {
  LineChart, PeriodTabs, StatTile, usePeriod, bucketize, dashboardCss, fmtSom, fmtNumber,
  DonutChart, TopList,
} from '../components/DashboardCharts';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Texnik xodim dashboardi: faqat o'z sahifalaridagi ma'lumotlar (buyurtmalar, daromad/ulush, davomat)
// + butun klinika bemorlar oqimi va bemor qidiruvi. Barcha grafiklar — chiziqli (line) ko'rinishda.
export function TechDashboard() {
  const { user } = useAuth();
  const meId = user?.id ?? '';
  const treatments = useTreatments();
  const services = useServices();
  const assignments = useAssignments();
  const payments = usePaymentRows();
  const patients = usePatients();
  const attendance = useAttendance();
  const payroll = usePayroll();
  const { period, setPeriod } = usePeriod('month');

  const now = new Date();
  const today = ymd(now);
  const monthFrom = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthTo = ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0));

  // Mening buyurtmalarim (techOrder.techId === men)
  const orders = useMemo(() => (treatments as any[])
    .filter((t) => t.techOrder?.enabled && t.techOrder.techId === meId)
    .map((t) => ({
      id: t.id as string,
      patient: (patients.find((p) => p.id === t.patient || p.id === t.patientId)?.fullName ?? t.patient ?? '') as string,
      patientId: (t.patientId ?? t.patient) as string,
      date: String(t.date ?? '').slice(0, 10),
      status: (t.techOrder.status ?? 'yangi') as 'yangi' | 'bajarilmoqda' | 'tayyor',
      rows: (t.techOrder.rows ?? []) as Array<{ serviceName: string; count: number; techAmount: number; lineTotal: number }>,
      techAmount: (t.techOrder.rows ?? []).reduce((s: number, r: any) => s + (Number(r.techAmount) || 0), 0),
    })), [treatments, meId, patients]);

  // Kassaga to'langan ishlardan keladigan ulush (barcha davr)
  const share = useMemo(
    () => techShareFromPayments(payments, services, assignments, '2000-01-01', '2100-12-31', meId, treatments as any, new Set([meId])),
    [payments, services, assignments, meId, treatments],
  );

  const incomeSeries = useMemo(() => bucketize(share.rows, (r) => r.date, (r) => r.share, period), [share, period]);
  const revenueSeries = useMemo(() => bucketize(share.rows, (r) => r.date, (r) => r.paid, period), [share, period]);
  const ordersSeries = useMemo(() => bucketize(orders, (o) => o.date, () => 1, period), [orders, period]);
  const myPatientsSeries = useMemo(() => {
    // Har bir kunda noyob bemorlar (men xizmat ko'rsatgan)
    const seen = new Set<string>();
    const uniq = orders.filter((o) => { const k = `${o.date}|${o.patientId}`; if (seen.has(k)) return false; seen.add(k); return true; });
    return bucketize(uniq, (o) => o.date, () => 1, period);
  }, [orders, period]);
  const clinicPatientsSeries = useMemo(
    () => bucketize(patients.filter((p) => !p.archived), (p) => p.addedAt, () => 1, period),
    [patients, period],
  );

  // Bu oy ko'rsatkichlari
  const monthShare = share.rows.filter((r) => r.date >= monthFrom && r.date <= monthTo).reduce((s, r) => s + r.share, 0);
  const monthOrders = orders.filter((o) => o.date >= monthFrom && o.date <= monthTo);
  const todayOrders = orders.filter((o) => o.date === today);
  const totalPatients = new Set(orders.map((o) => o.patientId)).size;

  const statusRows = [
    { label: 'Yangi', value: orders.filter((o) => o.status === 'yangi').length },
    { label: 'Bajarilmoqda', value: orders.filter((o) => o.status === 'bajarilmoqda').length },
    { label: 'Tayyor', value: orders.filter((o) => o.status === 'tayyor').length },
  ].filter((r) => r.value > 0);

  const topServices = useMemo(() => {
    const m = new Map<string, { n: number; sum: number }>();
    for (const o of orders) for (const r of o.rows) {
      const cur = m.get(r.serviceName) ?? { n: 0, sum: 0 };
      cur.n += Number(r.count) || 1; cur.sum += Number(r.techAmount) || 0; m.set(r.serviceName, cur);
    }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6)
      .map(([label, v]) => ({ label, sub: `${fmtSom(v.sum)} ulush`, value: v.n }));
  }, [orders]);

  // Davomat (bu oy)
  const att = useMemo(() => {
    const mine = attendance.filter((a) => a.employeeId === meId && a.date >= monthFrom && a.date <= monthTo);
    const c = { keldi: 0, kech: 0, kelmagan: 0 };
    for (const a of mine) c[a.status]++;
    const marked = c.keldi + c.kech + c.kelmagan;
    return { ...c, pct: marked ? Math.round(((c.keldi + c.kech) / marked) * 100) : 0 };
  }, [attendance, meId, monthFrom, monthTo]);
  // Kunma-kun davomat chizig'i (bu oy): kelgan=1, kech=0.5, kelmagan=0
  const attSeries = useMemo(() => {
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const map = new Map(attendance.filter((a) => a.employeeId === meId).map((a) => [a.date, a.status]));
    let run = 0;
    return Array.from({ length: days }, (_, i) => {
      const d = `${monthFrom.slice(0, 8)}${pad(i + 1)}`;
      const st = map.get(d);
      if (st === 'keldi' || st === 'kech') run += 1;
      return { label: String(i + 1), value: run };
    });
  }, [attendance, meId, monthFrom]);
  const base = payroll[meId]?.baseSalary ?? 0;
  const salary = salaryInRange(meId, base, monthFrom, monthTo);

  const recent = [...orders].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const STATUS_LABEL = { yangi: 'Yangi', bajarilmoqda: 'Bajarilmoqda', tayyor: 'Tayyor' } as const;

  return (
    <section className="admin-page">
      <style>{dashboardCss}{`
        .td-search { margin: 4px 0 16px; max-width: 640px; }
        .td-search .admin-search { width: 100%; }
        .td-grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 14px; margin-bottom: 14px; }
        .td-recent { width: 100%; border-collapse: collapse; font-size: 13px; }
        .td-recent th { text-align: left; color: #64748b; font-weight: 600; font-size: 11.5px; text-transform: uppercase; padding: 6px 8px; }
        .td-recent td { padding: 8px; border-top: 1px solid #eef2f7; }
      `}</style>

      <div className="admin-page-head">
        <div>
          <h1>Salom, {user?.fullName}</h1>
          <p>Texnik xodim — buyurtmalar, daromad va bemorlar oqimi</p>
        </div>
      </div>

      <div className="dc-tiles">
        <StatTile tone="primary" icon={<Package size={16} />} label="Bugungi buyurtmalar" value={todayOrders.length} hint={today} />
        <StatTile tone="violet" icon={<ClipboardList size={16} />} label="Bu oy buyurtmalar" value={monthOrders.length} hint="jami" />
        <StatTile tone="ok" icon={<Banknote size={16} />} label="Bu oy ulush" value={fmtSom(monthShare)} hint="kassaga to'langanidan" />
        <StatTile tone="cyan" icon={<Wallet size={16} />} label="Jami ulush" value={fmtSom(share.total)} hint="barcha vaqt" />
        <StatTile tone="warn" icon={<Users size={16} />} label="Xizmat ko'rsatilgan bemorlar" value={fmtNumber(totalPatients)} hint="noyob" />
        <StatTile tone="rose" icon={<Users size={16} />} label="Klinika bemorlari" value={fmtNumber(patients.filter((p) => !p.archived).length)} hint="bazada" />
        <StatTile tone="ok" icon={<CalendarCheck size={16} />} label="Davomat (bu oy)" value={`${att.pct}%`} hint={`${att.keldi} keldi · ${att.kech} kech · ${att.kelmagan} kelmagan`} />
        <StatTile tone="violet" icon={<Clock size={16} />} label="Oylik maosh (bu oy)" value={base > 0 ? fmtSom(salary.net) : '0 so\'m'} hint={base > 0 ? `${salary.worked} ish kuni` : 'ish ulushi asosida'} />
      </div>

      <div className="dc-period-head">
        <div>
          <h3>Davriy ko‘rsatkichlar</h3>
          <p>Kunlik — oxirgi 7 kun · Oylik — oxirgi 12 oy · Yillik — oxirgi 5 yil</p>
        </div>
        <PeriodTabs value={period} onChange={setPeriod} />
      </div>

      <div className="dc-grid">
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Wallet size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Daromad (ulush)</h4>
            <small>{fmtSom(incomeSeries.reduce((s, b) => s + b.value, 0))}</small>
          </div>
          <LineChart data={incomeSeries} color="#10b981" format={fmtSom} />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><TrendingUp size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Kassaga tushgan to‘lovlar</h4>
            <small>{fmtSom(revenueSeries.reduce((s, b) => s + b.value, 0))}</small>
          </div>
          <LineChart data={revenueSeries} color="#4f46e5" format={fmtSom} />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Package size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Buyurtmalar soni</h4>
            <small>{ordersSeries.reduce((s, b) => s + b.value, 0)} ta</small>
          </div>
          <LineChart data={ordersSeries} color="#f59e0b" />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Users size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Men xizmat ko‘rsatgan bemorlar</h4>
            <small>{myPatientsSeries.reduce((s, b) => s + b.value, 0)} ta</small>
          </div>
          <LineChart data={myPatientsSeries} color="#06b6d4" />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Users size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Klinikaga yangi bemorlar oqimi</h4>
            <small>{clinicPatientsSeries.reduce((s, b) => s + b.value, 0)} ta</small>
          </div>
          <LineChart data={clinicPatientsSeries} color="#ec4899" />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><CalendarCheck size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Davomat — ish kunlari (bu oy, jamlanma)</h4>
            <small>{att.keldi + att.kech} kun</small>
          </div>
          <LineChart data={attSeries} color="#8b5cf6" format={() => ''} />
        </div>
      </div>

      <div className="td-grid2">
        <div className="dc-panel">
          <div className="dc-panel-head"><h4>Buyurtmalar holati</h4><small>{orders.length} ta</small></div>
          <DonutChart rows={statusRows} colors={['#f59e0b', '#06b6d4', '#10b981']} />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head"><h4>Top xizmatlar</h4><small>soni bo‘yicha</small></div>
          <TopList rows={topServices} color="#4f46e5" />
        </div>
      </div>

      <div className="dc-panel">
        <div className="dc-panel-head">
          <h4>Oxirgi buyurtmalar</h4>
          <Link to="/admin/tech-work" className="admin-btn admin-btn-ghost">Barchasi</Link>
        </div>
        {recent.length === 0 ? <div className="dc-empty">Buyurtma yo‘q</div> : (
          <table className="td-recent">
            <thead><tr><th>Sana</th><th>Bemor</th><th>Xizmatlar</th><th>Holat</th><th style={{ textAlign: 'right' }}>Ulush</th></tr></thead>
            <tbody>
              {recent.map((o) => (
                <tr key={o.id}>
                  <td>{o.date}</td><td>{o.patient}</td>
                  <td>{o.rows.map((r) => r.serviceName).join(', ')}</td>
                  <td>{STATUS_LABEL[o.status]}</td>
                  <td style={{ textAlign: 'right' }}>{fmtSom(o.techAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
