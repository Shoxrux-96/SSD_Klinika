import { useEffect, useMemo, useState } from 'react';
import {
  Activity, Calculator, Package, PackageOpen, Users, ClipboardList, CalendarCheck,
  TrendingUp, TrendingDown, DollarSign, PiggyBank, AlertCircle,
} from 'lucide-react';
import {
  BarChart, LineChart, PeriodTabs, StatTile, bucketize, dashboardCss, fmtSom, fmtNumber,
  TopList, type TopRow,
} from '../components/DashboardCharts';
import { useTechJobs } from '../techJobsStore';
import { useTechProducts } from '../techStore';
import { useEmployees } from '../store';
import { useAuth } from '../../auth/AuthContext';

function periodWindow(period: 'day' | 'month' | 'year'): { from: number } {
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  if (period === 'day') return { from: now - 7 * DAY };
  if (period === 'month') return { from: now - 365 * DAY };
  return { from: now - 5 * 365 * DAY };
}

export function TechDashboard() {
  const { user } = useAuth();
  const allEmployees = useEmployees();
  const technicians = useMemo(
    () => allEmployees.filter((e) => !e.archived && (e.role === 'texnik' || e.position === 'Texnik xodim')),
    [allEmployees],
  );

  const [period, setPeriod] = useState<'day' | 'month' | 'year'>('month');

  useEffect(() => {
    // Tech dashboard loads tech-specific data on mount
  }, [period]);

  const periodFrom = period === 'day' ? Date.now() - 7 * 24 * 60 * 60 * 1000
    : period === 'month' ? Date.now() - 365 * 24 * 60 * 60 * 1000
    : Date.now() - 5 * 365 * 24 * 60 * 60 * 1000;

  // --- Tech jobs stats ---
  const techJobs = useTechJobs();
  const activeTechJobs = techJobs.filter((j) => new Date(j.date).getTime() >= periodFrom).length;
  const totalTechJobs = techJobs.length;

  // --- Tech products/inventory ---
  const techProducts = useTechProducts();

  // --- Technician performance ---
  const techPerformance = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    for (const j of techJobs) {
      const techId = j.employeeId;
      const cur = map.get(techId) ?? { count: 0, total: 0 };
      cur.count += 1;
      cur.total += j.amount;
      map.set(techId, cur);
    }
    return map;
  }, [techJobs]);

  // --- Top technicians by work volume ---
  const topTechs = useMemo<TopRow[]>(() => {
    const arr = Array.from(techPerformance.entries()).map(([techId, v]) => {
      const emp = allEmployees.find((e) => e.id === techId);
      const name = emp ? emp.fullName : 'Noma\'lum';
      return { label: name, value: v.total, sub: `${v.count} ta xizmat` };
    });
    return arr
      .sort((a, b) => b.value - a.value)
      .slice(0, 5)
      .map(({ label, value, sub }) => ({ label, value, sub }));
  }, [techPerformance, allEmployees]);

  // --- Period stats ---
  const periodLabel = period === 'day' ? 'oxirgi 7 kun' : period === 'month' ? 'oxirgi 12 oy' : 'oxirgi 5 yil';

  return (
    <section className="admin-page">
      <style>{dashboardCss}</style>
      <div className="admin-page-head">
        <div>
          <h1>Texnik xodimlar panel</h1>
          <p>Texnik xodimlar aktivligi va bajarilgan xizmatlar</p>
        </div>
      </div>

      <div className="dc-tiles">
        <StatTile tone="primary" icon={<Calculator size={16} />} label="Jami xizmatlar" value={fmtNumber(totalTechJobs)} hint="barchasi" />
        <StatTile tone="ok" icon={<TrendingUp size={16} />} label="Faol xizmatlar" value={fmtNumber(activeTechJobs)} hint="avvalgi 7 kun" />
        <StatTile tone="rose" icon={<TrendingDown size={16} />} label="Keyingi navbat" value={fmtNumber(totalTechJobs - activeTechJobs)} hint="qolganlari" />
        <StatTile tone="violet" icon={<Package size={16} />} label="Texnik mahsulotlar" value={fmtNumber(techProducts.length)} hint="qoldig'i turi" />
      </div>

      <div className="dc-grid">
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Package size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Eng faol texniklar</h4>
            <small>{topTechs.length} ta</small>
          </div>
          <TopList rows={topTechs} color="#10b981" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Calculator size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Xizmatlar bo'yicha yillarlik</h4>
            <small>{periodLabel}</small>
          </div>
          <LineChart data={useMemo(() => bucketize(techJobs, (j) => new Date(j.date).getTime(), () => 1, period), [techJobs])} color="#10b981" format={fmtSom} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Users size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Texnik xodimlar soni</h4>
            <small>{technicians.length} ta</small>
          </div>
          <LineChart data={useMemo(() => {
            const map = new Map<string, { label: string; value: number }>();
            technicians.forEach((t) => map.set(t.id, { label: t.fullName, value: 1 }));
            return Array.from(map.values());
          }, [technicians])} color="#4f46e5" />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><AlertCircle size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Jami xizmatlar</h4>
            <small>{totalTechJobs} ta</small>
          </div>
          <BarChart data={useMemo(() => bucketize(techJobs, (j) => new Date(j.date).getTime(), () => 1, period), [techJobs])} color="#059669" />
        </div>
      </div>

      <div className="dc-period-head" style={{ marginTop: 28 }}>
        <div>
          <h3>Davriy ko‘rsatkichlar</h3>
          <p>Kunlik — oxirgi 7 kun · Oylik — oxirgi 12 oy · Yillik — oxirgi 5 yil</p>
        </div>
        <PeriodTabs value={period} onChange={setPeriod} />
      </div>

      <div className="dc-top-grid">
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><PackageOpen size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Texnik xodimlar ro‘yxati</h4>
            <small>{technicians.length} ta</small>
          </div>
          <TopList rows={technicians.map((t) => ({ label: t.fullName, value: t.id.length, sub: t.position }))} color="#6b7280" format={(v) => String(v || '—')} />
        </div>

        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><DollarSign size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Xizmatlar yiliyligi</h4>
            <small>{periodLabel}</small>
          </div>
          <LineChart data={useMemo(() => bucketize(techJobs, (j) => new Date(j.date).getTime(), (j) => j.amount || 0, period), [techJobs])} color="#d97706" format={fmtSom} />
        </div>

        <div className="dc-panel dc-top-full">
          <div className="dc-panel-head">
            <h4><PiggyBank size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Xizmatlar yig'indisi</h4>
            <small>{fmtSom(techJobs.reduce((s, j) => s + j.amount, 0))}</small>
          </div>
        </div>
      </div>

      <style>{`
        .dc-top-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
        .dc-top-full { grid-column: 1 / -1; }
        @media (max-width: 900px) { .dc-top-grid { grid-template-columns: 1fr; } }
      `}</style>
    </section>
  );
}