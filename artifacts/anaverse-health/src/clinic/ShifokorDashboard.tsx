import { useEffect, useMemo, useState } from 'react';
import { ReactNode } from 'react';
import {
  Banknote, CalendarDays, Stethoscope, Wrench, Wallet, Calculator, Share2, BedDouble,
} from 'lucide-react';
import { useAuth, getAuthToken } from '../auth/AuthContext';
import { useEmployees, useServices, useAssignments, makeShareLookup, Service } from '../admin/store';
import { useTreatments } from '../admin/clinicalData';
import { useStationaryEarnings, attributeStationaryEarnings } from '../admin/stationaryStore';
import { usePaymentRows } from '../admin/paymentsStore';
import { usePayroll } from '../admin/pages/AdminPayroll';
import { useNurseJobs } from '../admin/nurseStore';
import { useLabTests } from '../admin/clinicalData';
import { treatShareFromPayments, labReferralBonus, labWorkEarnings, nurseEarnings, techShareFromPayments, techReferralBonus, defaultLabBonus, makeLabContext } from '../admin/earnings';
import { useTechOrders } from '../admin/techOrdersStore';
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
type Range = { from: string; to: string; months: number };
type ServiceCategoryMap = Map<string, Service[]>;
function periodRange(period: Period, anchor: string): Range {
  if (period === 'daily') return { from: anchor, to: anchor, months: 1 / 30 };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}`, months: 1 };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31`, months: 1 };
}

function PeriodTableAuto<T>({ icon, title, head, colSpan, emptyText, compute, renderRow }: {
  icon: ReactNode;
  title: string;
  head: ReactNode;
  colSpan: number;
  emptyText: string;
  compute: (range: Range) => { rows: T[]; summary: ReactNode };
  renderRow: (row: T, i: number) => ReactNode;
}) {
  const t = todayParts();
  const [period, setPeriod] = useState<Period>('monthly');
  const [dAnchor, setDAnchor] = useState(t.ymd);
  const [mAnchor, setMAnchor] = useState(t.ym);
  const [yAnchor, setYAnchor] = useState(t.y);
  const anchor = period === 'daily' ? dAnchor : period === 'monthly' ? mAnchor : yAnchor;
  const range = useMemo(() => periodRange(period, anchor), [period, anchor]);
  const { rows, summary } = compute(range);
  return (
    <section className="admin-card">
      <div className="admin-card-head si-sec-head">
        <div><h2>{icon} {title}</h2><small>{summary}</small></div>
        <div className="si-sec-filter">
          <div className="si-mini-tabs">
            <button className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
            <button className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
            <button className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
          </div>
          {period === 'daily' && <CalendarField className="admin-input si-mini-date" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
          {period === 'monthly' && <CalendarField className="admin-input si-mini-date" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
          {period === 'yearly' && <input className="admin-input si-mini-date" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} />}
        </div>
      </div>
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>{head}</thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={colSpan} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>{emptyText}</td></tr>
            ) : rows.map(renderRow)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Card = {
  title: string;
  som: string;
  detail: string;
  icon: ReactNode;
  bg: string;
};

export function ShifokorDashboard() {
  const { user } = useAuth();
  const employees = useEmployees();
  const services = useServices();
  const assignments = useAssignments();
  const treatments = useTreatments();
  const techOrders = useTechOrders();

  // Shifokor ma'lumotlarini topish
  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || (user?.fullName && e.fullName === user.fullName)),
    [employees, user],
  );

  if (!me) {
    return (
      <div className="admin-page">
        <div className="admin-page-head"><div><h1>Shifokor Dashboard</h1></div></div>
        <div className="admin-card" style={{ padding: 24, color: '#64748b' }}>
          Xodim profili topilmadi. Administrator bilan bog'laning.
        </div>
      </div>
    );
  }

  // Ulush lookup funksiyasi
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  const labCtx = useMemo(() => makeLabContext(employees, services, assignments, treatments as any), [employees, services, assignments, treatments]);

  // Period state
  const t = todayParts();
  const [period, setPeriod] = useState<Period>('monthly');
  const [dAnchor, setDAnchor] = useState(t.ymd);
  const [mAnchor, setMAnchor] = useState(t.ym);
  const [yAnchor, setYAnchor] = useState(t.y);
  const anchor = period === 'daily' ? dAnchor : period === 'monthly' ? mAnchor : yAnchor;
  const { from, to, months } = useMemo(() => periodRange(period, anchor), [period, anchor]);

  // --- 2) Statsionar davolash ---
  // Olib boruvchi va yo'naltirgan rollari — API (/stationary/earnings) kassaga
  // to'langan ulush asosida hisoblaydi. Davr — joriy [from..to].
  const statEarnRows = useStationaryEarnings();
  const payroll = usePayroll();
  const nurseJobs = useNurseJobs();
  const labTests = useLabTests();

  // --- 1) Davolash ulushi — KASSA TO'LOVI asosida (admin/earnings.ts).
  // DoctorIncome / AdminPayroll / Kassa bilan AYNI formula.
  const payments = usePaymentRows();
  const treat = useMemo(() => {
    const statIds = new Set(statEarnRows.map((r) => r.id));
    return treatShareFromPayments(payments, from, to, me.id, me.fullName, shareFor, statIds, labCtx.ownColumnIds);
  }, [payments, statEarnRows, from, to, me, shareFor, labCtx]);
  const treatRevenue = treat.revenue;
  const treatShare = treat.total;

  // Davolash yozuvlari — xizmat turlari bo'yicha ko'rinish uchun (daromad emas).
  const myTreatments = useMemo(() => {
    return treatments.filter(
      (tr) => (tr.doctor === me.fullName || tr.doctor === me.id) && tr.date >= from && tr.date <= to && tr.status === 'yakunlandi',
    );
  }, [me, treatments, from, to]);

  const statEarnings = useMemo(() => {
    const stat = attributeStationaryEarnings(statEarnRows, from, to, me.id, me.fullName);
    return stat.total;
  }, [statEarnRows, from, to, me]);

  // --- 3) Yo'naltirgan texnik buyurtmalar ---
  const myTech = useMemo(() => {
    return techOrders.filter((o) => o.doctorId === me.id && o.date >= from && o.date <= to);
  }, [me, techOrders, from, to]);

  const techTotal = useMemo(() => {
    return myTech.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0);
  }, [myTech]);

  // --- 3b) Qo'shimcha daromad yo'nalishlari (MyEarnings bilan bir xil) ---
  const labBonus = useMemo(() => {
    const per = payroll[me.id]?.labBonus ?? defaultLabBonus(me.role);
    return labReferralBonus(labTests, from, to, me.id, me.fullName, per, { treatments: treatments as any[], payments: payments }).total;
  }, [payroll, labTests, treatments, payments, from, to, me]);
  const labWork = useMemo(() => {
    const sbn = new Map(services.map((s) => [s.name, s]));
    return labWorkEarnings(payments, labTests, sbn as any, shareFor, from, to, me.id, me.fullName, labCtx).total;
  }, [payments, labTests, services, shareFor, labCtx, from, to, me]);
  const nurseShare = useMemo(() => nurseEarnings(nurseJobs, from, to, me.id, { payments: payments, nurseIds: labCtx.nurseIds, shareFor: shareFor }).total,
    [nurseJobs, from, to, me, payments, shareFor, labCtx]);
  const techShare = useMemo(() => techShareFromPayments(payments, services, assignments, from, to, me.id, treatments, labCtx.texnikIds).total,
    [payments, services, assignments, from, to, me, treatments]);
  const techRefBonus = useMemo(() => {
    const per = payroll[me.id]?.techBonus ?? 0;
    return techReferralBonus(treatments, from, to, me.id, me.fullName, per).total;
  }, [payroll, treatments, from, to, me]);
  // MyEarnings bilan bir xil "share" (maoshsiz jami daromad).
  const grandShare = treatShare + statEarnings + labBonus + labWork + nurseShare + techShare + techRefBonus;

  // --- 4) Xizmatlar bo'yicha tahlil (Dashboard asosiy qism) ---
  const serviceCategories = useMemo<ServiceCategoryMap>(() => {
    const catMap = new Map<string, Service[]>();
    services.forEach((svc) => {
      const catId = svc.categoryId;
      if (!catMap.has(catId)) catMap.set(catId, []);
      catMap.get(catId)!.push(svc);
    });
    return catMap;
  }, [services]);

  // Shifokorning xizmatlar share'i va daromadi
  const serviceRevenue = useMemo(() => {
    const result: Array<{
      serviceName: string;
      category: string;
      price: number;
      sharePct: number;
      doctorShare: number;
      revenue: number;
    }> = [];

    const doctorAssignments = assignments.filter(
      (a) => a.employeeId === me.id,
    );

    services.forEach((svc) => {
      // shareFor — yagona manba: biriktirma 0 bo'lsa xizmat default'iga qaytadi.
      // (Oldin assigned.doctorShare ?? sharePct yozilgani uchun 0% biriktirma
      //  KPI bilan jadval orasida farq keltirardi.)
      const docShare = shareFor(me.fullName, svc.name);

      const svcTreatments = myTreatments.filter((tr) => {
        const trSvc = tr.service ?? tr.services?.[0] ?? '';
        return trSvc === svc.name;
      });

      const totalPrice = svcTreatments.reduce((s, tr) => s + (Number(tr.amount) || 0), 0);
      const doctorRevenue = (totalPrice * docShare) / 100;

      result.push({
        serviceName: svc.name,
        category: svc.categoryId,
        price: totalPrice,
        sharePct: docShare,
        doctorShare: docShare,
        revenue: doctorRevenue,
      });
    });

    return result;
  }, [me, services, myTreatments, shareFor, labCtx, assignments]);

  // Category mapping
  const categoryNames = useMemo(() => {
    const catMap = new Map<string, string>();
    services.forEach((svc) => {
      if (!catMap.has(svc.categoryId)) {
        catMap.set(svc.categoryId, `Kategoriya ${svc.categoryId.substring(0, 8)}`);
      }
    });
    return catMap;
  }, [services]);

  // Umumiy hisoblash
  const totalRevenue = useMemo(() => {
    return serviceRevenue.reduce((s, r) => s + r.revenue, 0);
  }, [serviceRevenue]);

  // Cards
  const cards: Card[] = useMemo(() => [
    {
      title: "Jami daromad",
      som: som(grandShare),
      detail: "barcha yo'nalishlar (MyEarnings bilan bir xil)",
      icon: <Banknote size={18} />,
      bg: '#1e293b',
    },
    {
      title: "Davolash ulushi",
      som: som(treatShare),
      detail: `${myTreatments.length} ta davolash`,
      icon: <Stethoscope size={18} />,
      bg: '#0f172a',
    },
    {
      title: "Statsionar ulushi",
      som: som(statEarnings),
      detail: "Statsionar davolash asosida",
      icon: <BedDouble size={18} />,
      bg: '#374151',
    },
    {
      title: "Yo'laltirgan texnika",
      som: som(techTotal),
      detail: `${myTech.length} ta buyurtma (hajm)`,
      icon: <Wrench size={18} />,
      bg: '#64748b',
    },
  ], [grandShare, treatShare, statEarnings, techTotal]);

  const roleLabel = user?.role === 'stomatolog' ? 'Stomatolog'
    : user?.role === 'laborant' ? 'Laborant'
    : (me.specialty || 'Shifokor');

  return (
    <div className="admin-page">
      <style>{`
        .si-period { display: inline-flex; align-items: center; gap: 8px; color: #64748b; margin: 4px 0 12px; }
        .si-period-tag { margin-left: 4px; font-size: 12px; font-weight: 600; color: #4f46e5; background: #eef2ff; padding: 4px 10px; border-radius: 999px; }
        .si-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin: 10px 0 18px; }
        .si-card { background: #fff; border: 1px solid #eef2f7; border-radius: 12px; padding: 14px 16px; display: flex; gap: 12px; align-items: flex-start; }
        .si-card small { color: #64748b; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .3px; display: block; }
        .si-card strong { color: #0f172a; font-size: 20px; font-weight: 700; display: block; margin-top: 4px; font-variant-numeric: tabular-nums; }
        .si-card > div:last-child span { color: #94a3b8; font-size: 11.5px; display: block; margin-top: 2px; }
        .si-card span b { color: #0f172a; font-weight: 700; }
        .si-ic { width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; flex-shrink: 0; }
        .si-card-total { background: linear-gradient(135deg, #4f46e5, #7c3aed); color: #fff; border: 0; }
        .si-card-total small, .si-card-total strong, .si-card-total span { color: #fff !important; }
        .si-note { display: inline-flex; align-items: center; gap: 6px; color: #94a3b8; margin: -6px 0 16px; }
        .si-h-ic { vertical-align: -3px; margin-right: 4px; opacity: .7; }
        .si-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
        .si-sec-filter { display: inline-flex; align-items: center; gap: 8px; }
        .si-mini-tabs { display: inline-flex; gap: 2px; background: #f1f5f9; padding: 3px; border-radius: 9px; }
        .si-mini-tabs button { background: transparent; border: 0; padding: 5px 11px; border-radius: 6px; font-size: 12px; font-weight: 600; color: #64748b; cursor: pointer; transition: all .12s; }
        .si-mini-tabs button:hover { color: #0f172a; }
        .si-mini-tabs button.active { background: #fff; color: #4f46e5; box-shadow: 0 1px 4px -1px rgba(0,0,0,.15); }
        .si-mini-date { height: 32px; padding: 4px 8px; font-size: 12.5px; max-width: 150px; }
      `}</style>
      <div className="admin-page-head">
        <div>
          <h1>Shifokor Dashboard</h1>
          <p>{me.fullName} — {roleLabel}. Davolash, xizmatlar va texnik buyurtma hisob-kitoblari.</p>
        </div>
        <div className="patients-tabs">
          <button className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
          <button className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
          <button className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
        </div>
      </div>

      <div className="si-period">
        <CalendarDays size={15} />
        {period === 'daily' && <CalendarField className="admin-input" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
        {period === 'monthly' && <CalendarField className="admin-input" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
        {period === 'yearly' && <input className="admin-input" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} />}
        <span className="si-period-tag">{period === 'daily' ? 'Bugun' : period === 'monthly' ? 'Shu oy' : 'Shu yil'}</span>
      </div>

      <div className="si-cards">
        {cards.map((c, i) => (
          <div key={i} className="si-card" style={{ background: c.bg, color: c.bg === '#1e293b' ? '#fff' : '#0f172a' }}>
            <div className="si-ic" style={{ background: c.bg === '#1e293b' ? '#4f46e5' : c.bg === '#0f172a' ? '#1e40af' : c.bg === '#374151' ? '#6366f1' : '#a855f7', color: '#fff' }}>{c.icon}</div>
            <div>
              <small>{c.title}</small>
              <strong>{c.som}</strong>
              <span>{c.detail}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Xizmatlar bo'yicha tahlil tafsilotlari */}
      <div className="admin-card" style={{ margin: '24px 0 0' }}>
        <div className="admin-card-head si-sec-head">
          <h2><Stethoscope size={16} className="si-h-ic" /> Xizmatlar bo'yicha daromad</h2>
          <small>Oylik davolashlar bilan bog'liq hisoblash</small>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Xizmat</th>
                <th className="admin-cell-right">Jami narx</th>
                <th className="admin-cell-right">Ulush %</th>
                <th className="admin-cell-right">Shifokor daromadi</th>
              </tr>
            </thead>
            <tbody>
              {serviceRevenue.length === 0 ? (
                <tr><td colSpan={4} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Bu davrda xizmat topshiriqlari yo'q</td></tr>
              ) : serviceRevenue.map((r, i) => (
                <tr key={i}>
                  <td>{r.serviceName}</td>
                  <td className="admin-cell-right">{som(r.price)}</td>
                  <td className="admin-cell-right">{r.sharePct}%</td>
                  <td className="admin-cell-right"><strong>{som(r.revenue)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <tfoot>
          <tr>
            <td colSpan={4} className="admin-cell-right">
              <strong>Umumiy shifokor daromadi: {som(totalRevenue)}</strong>
            </td>
          </tr>
        </tfoot>
      </div>

      {/* Xizmatlar kategoriyala bo'lak */}
      <div className="admin-card" style={{ margin: '24px 0 0' }}>
        <div className="admin-card-head si-sec-head">
          <h2><Wrench size={16} className="si-h-ic" /> Xizmatlar Kategoriyalari</h2>
          <small>Xizmatlar tafsilotlari bo'yicha taqsimot</small>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Kategoriya</th>
                <th className="admin-cell-right">Xizmatlar soni</th>
                <th className="admin-cell-right">Umumiy daromad</th>
              </tr>
            </thead>
            <tbody>
              {serviceCategories.size === 0 ? (
                <tr><td colSpan={3} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Kategoriyalar topilmadi</td></tr>
              ) : [...serviceCategories.entries()].map(([catId, svcs], i) => {
                const catRevenue = serviceRevenue
                  .filter((r) => r.category === catId)
                  .reduce((s, r) => s + r.revenue, 0);
                const catTotalPrice = serviceRevenue
                  .filter((r) => r.category === catId)
                  .reduce((s, r) => s + r.price, 0);
                return (
                  <tr key={i}>
                    <td>{catId.substring(0, 8)}...</td>
                    <td>{svcs.length}</td>
                    <td className="admin-cell-right">{som(catRevenue)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}