import { useEffect, useMemo, useState } from 'react';
import { useDayKey } from '../realtime';
import {
  Activity, CalendarCheck, DollarSign, Stethoscope, Users, TrendingUp, TrendingDown,
  Receipt, ClipboardList, FlaskConical, PiggyBank, AlertCircle,
} from 'lucide-react';
import {
  BarChart, LineChart, PeriodTabs, StatTile, usePeriod, bucketize, dashboardCss, fmtSom, fmtNumber,
  TopList, DonutChart, type TopRow,
} from '../components/DashboardCharts';
import { Award, Microscope, PackageOpen, Crown, HeartPulse, Wrench, Layers, Building2 } from 'lucide-react';
import {
  useStatsDeps, computeStaffStats, computeServiceStats, computeDirectionStats,
  roleStats, topStaff, topServicesBy,
} from '../analytics';
import {
  useAppointments, usePatients, useQueue, useEmployees, useServices,
} from '../store';
import { useTreatments } from '../clinicalData';
import { usePatientDebts } from '../patientDebts';

type Txn = { id: string; type: 'income' | 'expense' | string; amount: number; createdAt: number };

// Tanlangan davr uchun vaqt oralig'i (ms). day → oxirgi 7 kun; month → oxirgi 12 oy; year → oxirgi 5 yil.
function periodWindow(period: 'day' | 'month' | 'year'): { from: number } {
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  if (period === 'day')   return { from: now - 7 * DAY };
  if (period === 'month') return { from: now - 365 * DAY };
  return { from: now - 5 * 365 * DAY };
}
function parseDate(d?: string | number): number {
  if (typeof d === 'number') return d;
  if (!d) return 0;
  return new Date(d).getTime();
}

export function AdminOverview() {
  const appts = useAppointments();
  const patients = usePatients();
  const queue = useQueue();
  const employees = useEmployees();
  const services = useServices();
  const treatments = useTreatments();
  const debtSummary = usePatientDebts();
  const [txns, setTxns] = useState<Txn[]>([]);
  const { period, setPeriod } = usePeriod('month');
  const dayKey = useDayKey();

  useEffect(() => {
    // Real-time: server o'zgarishi haqida signal kelganda (ssd:data-changed) qayta yuklaymiz.
    const load = () => fetch('/api/transactions')
      .then((r) => (r.ok ? r.json() : null))
      .then((rows: any) => { if (Array.isArray(rows)) setTxns(rows); })
      .catch(() => { /* eski ma'lumot saqlanadi */ });
    load();
    window.addEventListener('ssd:data-changed', load);
    return () => window.removeEventListener('ssd:data-changed', load);
  }, []);

  const { from: periodFrom } = useMemo(() => periodWindow(period), [period, dayKey]);

  // Reyting bloklari — YAGONA analitika manbasidan (admin/analytics.ts), ya'ni
  // AdminPayroll va "Mening daromadim" bilan bir xil formulalar.
  const rangeFrom = useMemo(() => new Date(periodFrom).toISOString().slice(0, 10), [periodFrom]);
  const rangeTo = useMemo(() => new Date().toISOString().slice(0, 10), [dayKey]);
  const statsDeps = useStatsDeps();
  const staffStats = useMemo(() => computeStaffStats(statsDeps, rangeFrom, rangeTo), [statsDeps, rangeFrom, rangeTo]);
  const svcStats = useMemo(() => computeServiceStats(statsDeps, rangeFrom, rangeTo), [statsDeps, rangeFrom, rangeTo]);
  const dirStats = useMemo(() => computeDirectionStats(statsDeps, rangeFrom, rangeTo), [statsDeps, rangeFrom, rangeTo]);
  const roleRows = useMemo(() => roleStats(staffStats), [staffStats]);

  // Davrga mos tranzaksiyalar/davolashlar (tile'lar davr bo'yicha filtr qilinsin)
  const incomes = useMemo(
    () => txns.filter((t) => t.type === 'income' && t.createdAt >= periodFrom),
    [txns, periodFrom],
  );
  const expenses = useMemo(
    () => txns.filter((t) => t.type === 'expense' && t.createdAt >= periodFrom),
    [txns, periodFrom],
  );
  const periodTreatments = useMemo(
    () => treatments.filter((t) => parseDate(t.date) >= periodFrom),
    [treatments, periodFrom],
  );

  const periodLabel = period === 'day' ? 'oxirgi 7 kun' : period === 'month' ? 'oxirgi 12 oy' : 'oxirgi 5 yil';
  const today = new Date().toISOString().slice(0, 10);
  const todayAppts = appts.filter((a) => a.date === today).length;
  const activeDoctors = employees.filter((e) => e.category === 'medical' && !e.archived).length;
  const totalIncome = incomes.reduce((s, t) => s + t.amount, 0);
  const totalExpense = expenses.reduce((s, t) => s + t.amount, 0);
  const profit = totalIncome - totalExpense;
  const doneTreatments = periodTreatments.filter((t) => t.status === 'yakunlandi').length;

  // Qarzdorlar paneli — ochiq qarzlar, umumiy summa
  const openDebts = debtSummary.list;
  const debtTotal = debtSummary.total;

  const apptSeries = useMemo(() => bucketize(appts, (a) => a.date, () => 1, period), [appts, period]);
  const patientSeries = useMemo(() => bucketize(patients, (p) => p.addedAt, () => 1, period), [patients, period]);
  const incomeSeries = useMemo(() => bucketize(incomes, (t) => t.createdAt, (t) => t.amount || 0, period), [incomes, period]);
  const expenseSeries = useMemo(() => bucketize(expenses, (t) => t.createdAt, (t) => t.amount || 0, period), [expenses, period]);
  const treatmentSeries = useMemo(() => bucketize(treatments, (t) => t.date, () => 1, period), [treatments, period]);
  const treatmentAmtSeries = useMemo(() => bucketize(treatments, (t) => t.date, (t) => t.amount ?? 0, period), [treatments, period]);

  const topServices = useMemo(() => topServicesBy(svcStats, 'revenue'), [svcStats]);
  const topServicesByCount = useMemo(() => topServicesBy(svcStats, 'count'), [svcStats]);
  const topDoctors = useMemo(() => topStaff(staffStats, ['shifokor'], 'share'), [staffStats]);
  const topDentists = useMemo(() => topStaff(staffStats, ['stomatolog'], 'share'), [staffStats]);
  const topLaborants = useMemo(() => topStaff(staffStats, ['laborant'], 'share'), [staffStats]);
  const topNurses = useMemo(() => topStaff(staffStats, ['hamshira'], 'share'), [staffStats]);
  const topTechs = useMemo(() => topStaff(staffStats, ['texnik'], 'share'), [staffStats]);
  const topEarners = useMemo(() => topStaff(staffStats, null, 'total'), [staffStats]);

  // Xizmatlar bo'yicha tushum ulushi (top 9 + qolganlari)
  const serviceDonut = useMemo<TopRow[]>(() => {
    if (!topServices.length) return [];
    if (topServices.length <= 10) return topServices;
    const rest = topServices.slice(9).reduce((s2, r) => s2 + r.value, 0);
    return [...topServices.slice(0, 9), { label: 'Boshqalar', value: rest }];
  }, [topServices]);

  const roleDonut = useMemo<TopRow[]>(
    () => roleRows.filter((r) => r.total > 0).map((r) => ({ label: r.label, value: Math.round(r.total) })),
    [roleRows],
  );
  const dirDonut = useMemo<TopRow[]>(
    () => dirStats.map((d) => ({ label: d.name, value: Math.round(d.revenue), sub: `${d.count} marta` })),
    [dirStats],
  );
  const staffTotals = useMemo(() => staffStats.reduce(
    (a, r) => ({ work: a.work + r.workCount, share: a.share + r.share, salary: a.salary + r.salary }),
    { work: 0, share: 0, salary: 0 },
  ), [staffStats]);

  return (
    <section className="admin-page">
      <style>{dashboardCss}</style>
      <div className="admin-page-head">
        <div>
          <h1>Boshqaruv paneli</h1>
          <p>Klinikaning real vaqtdagi ko‘rsatkichlari</p>
        </div>
      </div>

      <div className="dc-tiles">
        <StatTile tone="primary" icon={<CalendarCheck size={16} />} label="Bugungi qabullar" value={todayAppts} hint={today} />
        <StatTile tone="violet" icon={<Users size={16} />} label="Jami bemorlar" value={fmtNumber(patients.length)} hint="bazada" />
        <StatTile tone="cyan" icon={<Stethoscope size={16} />} label="Faol shifokorlar" value={activeDoctors} hint="tibbiy hodim" />
        <StatTile tone="ok" icon={<DollarSign size={16} />} label="Daromad" value={fmtSom(totalIncome)} hint={periodLabel} />
        <StatTile tone="rose" icon={<TrendingDown size={16} />} label="Xarajat" value={fmtSom(totalExpense)} hint={periodLabel} />
        <StatTile tone="warn" icon={<PiggyBank size={16} />} label="Sof foyda" value={fmtSom(profit)} hint={profit >= 0 ? 'ijobiy' : 'salbiy'} />
        <StatTile tone="primary" icon={<ClipboardList size={16} />} label="Yakunlangan davolash" value={fmtNumber(doneTreatments)} hint={periodLabel} />
        <StatTile tone="rose" icon={<Activity size={16} />} label="Faol navbat" value={queue.length} hint="hozir" />
        <StatTile tone="violet" icon={<FlaskConical size={16} />} label="Xizmatlar" value={services.filter((s) => !s.archived).length} hint="faol" />
        <StatTile
          tone={openDebts.length > 0 ? 'warn' : 'cyan'}
          icon={<AlertCircle size={16} />}
          label="Ochiq qarzlar"
          value={`${openDebts.length} ta`}
          hint={debtTotal > 0 ? fmtSom(debtTotal) : "qarz yo'q"}
        />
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
            <h4><TrendingUp size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Daromad</h4>
            <small>{fmtSom(incomeSeries.reduce((s, b) => s + b.value, 0))}</small>
          </div>
          <LineChart data={incomeSeries} color="#10b981" format={fmtSom} />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><TrendingDown size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Xarajat</h4>
            <small>{fmtSom(expenseSeries.reduce((s, b) => s + b.value, 0))}</small>
          </div>
          <BarChart data={expenseSeries} color="#db2777" format={fmtSom} />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><CalendarCheck size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Qabullar</h4>
            <small>{apptSeries.reduce((s, b) => s + b.value, 0)} ta</small>
          </div>
          <BarChart data={apptSeries} color="#4f46e5" />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Users size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Yangi bemorlar</h4>
            <small>{patientSeries.reduce((s, b) => s + b.value, 0)} ta</small>
          </div>
          <LineChart data={patientSeries} color="#0891b2" />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><ClipboardList size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Davolash soni</h4>
            <small>{treatmentSeries.reduce((s, b) => s + b.value, 0)} ta</small>
          </div>
          <BarChart data={treatmentSeries} color="#7c3aed" />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><DollarSign size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Davolash daromadi</h4>
            <small>{fmtSom(treatmentAmtSeries.reduce((s, b) => s + b.value, 0))}</small>
          </div>
          <LineChart data={treatmentAmtSeries} color="#d97706" format={fmtSom} />
        </div>
      </div>

      <div className="dc-period-head" style={{ marginTop: 28 }}>
        <div>
          <h3>Top ko‘rsatkichlar</h3>
          <p>Xizmatlar, shifokorlar, stomatologlar, laborantlar, hamshiralar, texnik xodimlar va rollar bo'yicha reyting — daromad hisobi bilan bir manbadan</p>
        </div>
      </div>

      <div className="dc-top-grid dc-top-pair">
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><PackageOpen size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top xizmatlar — daromad</h4>
            <small>{topServices.length} ta</small>
          </div>
          <TopList rows={topServices} color="#4f46e5" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Receipt size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top xizmatlar — soni</h4>
            <small>{topServicesByCount.reduce((s, r) => s + r.value, 0)} ta</small>
          </div>
          <TopList rows={topServicesByCount} color="#7c3aed" format={(v) => `${v} marta`} />
        </div>
      </div>

      <div className="dc-top-grid" style={{ marginTop: 16 }}>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Award size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top shifokorlar</h4>
            <small>{topDoctors.length} ta</small>
          </div>
          <TopList rows={topDoctors} color="#10b981" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Microscope size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top laborantlar</h4>
            <small>{topLaborants.length} ta</small>
          </div>
          <TopList rows={topLaborants} color="#0891b2" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Award size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top stomatologlar</h4>
            <small>{topDentists.length} ta</small>
          </div>
          <TopList rows={topDentists} color="#0d9488" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><HeartPulse size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top hamshiralar</h4>
            <small>{topNurses.length} ta</small>
          </div>
          <TopList rows={topNurses} color="#db2777" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Wrench size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top texnik xodimlar</h4>
            <small>{topTechs.length} ta</small>
          </div>
          <TopList rows={topTechs} color="#ea580c" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Crown size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Top daromadli xodimlar</h4>
            <small>ulush + maosh</small>
          </div>
          <TopList rows={topEarners} color="#10b981" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Layers size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Yo'nalishlar bo'yicha tushum</h4>
            <small>{fmtSom(dirDonut.reduce((s2, r) => s2 + r.value, 0))}</small>
          </div>
          <TopList rows={dirDonut} color="#6366f1" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Building2 size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Rollar bo'yicha daromad</h4>
            <small>{fmtSom(roleDonut.reduce((s2, r) => s2 + r.value, 0))}</small>
          </div>
          <DonutChart rows={roleDonut} format={fmtSom} />
        </div>

        <div className="dc-panel dc-top-full">
          <div className="dc-panel-head">
            <h4><DollarSign size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Xizmatlar bo‘yicha daromad ulushi</h4>
            <small>{fmtSom(serviceDonut.reduce((s, r) => s + r.value, 0))}</small>
          </div>
          <DonutChart rows={serviceDonut} format={fmtSom} />
        </div>
      </div>

      <div className="dc-panel" style={{ marginTop: 16 }}>
        <div className="dc-panel-head">
          <h4><Users size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Rollar bo'yicha hisobot</h4>
          <small>{periodLabel} · {fmtNumber(staffTotals.work)} ta xizmat</small>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr>
              <th>Rol</th><th className="admin-cell-right">Xodim</th><th className="admin-cell-right">Xizmat soni</th>
              <th className="admin-cell-right">Tushum</th><th className="admin-cell-right">Ulush</th>
              <th className="admin-cell-right">Maosh</th><th className="admin-cell-right">Jami</th>
            </tr></thead>
            <tbody>
              {roleRows.map((r) => (
                <tr key={r.role}>
                  <td><strong>{r.label}</strong></td>
                  <td className="admin-cell-right">{r.people}</td>
                  <td className="admin-cell-right">{fmtNumber(r.workCount)}</td>
                  <td className="admin-cell-right">{fmtSom(r.revenue)}</td>
                  <td className="admin-cell-right">{fmtSom(r.share)}</td>
                  <td className="admin-cell-right">{fmtSom(r.salary)}</td>
                  <td className="admin-cell-right"><strong>{fmtSom(r.total)}</strong></td>
                </tr>
              ))}
              {roleRows.length === 0 && <tr><td colSpan={7} className="admin-empty">Ma'lumot yo'q</td></tr>}
            </tbody>
            <tfoot><tr>
              <th>Jami</th><th className="admin-cell-right">{staffStats.length}</th>
              <th className="admin-cell-right">{fmtNumber(staffTotals.work)}</th>
              <th className="admin-cell-right">—</th>
              <th className="admin-cell-right">{fmtSom(staffTotals.share)}</th>
              <th className="admin-cell-right">{fmtSom(staffTotals.salary)}</th>
              <th className="admin-cell-right">{fmtSom(staffTotals.share + staffTotals.salary)}</th>
            </tr></tfoot>
          </table>
        </div>
      </div>

      <style>{`
        .dc-top-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
        .dc-top-full { grid-column: 1 / -1; }
        @media (max-width: 900px) { .dc-top-grid { grid-template-columns: 1fr; } }
        .dc-top-pair, .dc-top-pair.dc-top-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; align-items: start; }
        .dc-top-pair .dc-top-head strong { white-space: normal; overflow: visible; text-overflow: clip; word-break: break-word; min-width: 0; }
        @media (max-width: 560px) { .dc-top-pair.dc-top-grid { grid-template-columns: 1fr !important; } }
      `}</style>
    </section>
  );
}
