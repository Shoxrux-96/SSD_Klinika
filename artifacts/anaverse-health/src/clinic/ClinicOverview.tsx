import { useEffect, useMemo, useState } from 'react';
import { useDayKey } from '../admin/realtime';
import { Navigate } from 'react-router-dom';
import { useAuth, getAuthToken } from '../auth/AuthContext';
import { useTreatments, useLabTests, trServiceLabel } from '../admin/clinicalData';
import { useQueue, useServices, useEmployees, useAssignments, makeShareLookup } from '../admin/store';
import { usePayroll } from '../admin/pages/AdminPayroll';
import { usePaymentRows } from '../admin/paymentsStore';
import { useStationaryEarnings, attributeStationaryEarnings } from '../admin/stationaryStore';
import { useNurseJobs } from '../admin/nurseStore';
import { salaryInRange, useAttendance } from '../admin/attendanceStore';
import { treatShareFromPayments, labReferralBonus, labWorkEarnings, nurseEarnings, techShareFromPayments, techReferralBonus, defaultLabBonus, makeLabContext } from '../admin/earnings';
import {
  ClipboardList, Pill, FlaskConical, Users, TrendingUp, Wallet, Activity, FileText, Banknote,
} from 'lucide-react';
import {
  BarChart, LineChart, PeriodTabs, StatTile, usePeriod, bucketize, dashboardCss, fmtSom, fmtNumber,
} from '../admin/components/DashboardCharts';

const isLabService = (name?: string) => !!name && /lab|tahlil|analiz|anali[zs]/i.test(name);

// Tanlangan davr uchun vaqt oralig'i.
function periodWindow(period: 'day' | 'month' | 'year'): { from: string; label: string } {
  const now = new Date();
  const DAY = 24 * 60 * 60 * 1000;
  if (period === 'day')
    return { from: new Date(now.getTime() - 7 * DAY).toISOString().slice(0, 10), label: 'oxirgi 7 kun' };
  if (period === 'month')
    return { from: new Date(now.getTime() - 365 * DAY).toISOString().slice(0, 10), label: 'oxirgi 12 oy' };
  return { from: new Date(now.getTime() - 5 * 365 * DAY).toISOString().slice(0, 10), label: 'oxirgi 5 yil' };
}

export function ClinicOverview() {
  const { user } = useAuth();
  const treatments = useTreatments();
  const labTests = useLabTests();
  const services = useServices();
  const employees = useEmployees();
  const queue = useQueue();
  const isLaborant = user?.role === 'laborant';
  const { period, setPeriod } = usePeriod('month');
  const dayKey = useDayKey();
  const [baseSalary, setBaseSalary] = useState<number>(0);

  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || e.fullName === user?.fullName),
    [employees, user],
  );

  // Asos oylikni DB'dan olish (payrolls jadvalidan)
  useEffect(() => {
    if (!me) return;
    // Har bir xodim o'z oyligini ko'ra oladigan scoped endpoint (shifokor /payrolls'ga kira olmaydi).
    const load = () => {
      const tok = getAuthToken();
      fetch('/api/payrolls/me', { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })
        .then((r) => r.ok ? r.json() : [])
        .then((rows: any[]) => {
          const row = Array.isArray(rows) ? rows.find((r) => r.employeeId === me.id) ?? rows[0] : undefined;
          setBaseSalary(Number(row?.baseSalary ?? 0));
        })
        .catch(() => {});
    };
    load();
    window.addEventListener('ssd:data-changed', load);
    return () => window.removeEventListener('ssd:data-changed', load);
  }, [me]);

  const mine = useMemo(() => {
    if (!user) return treatments;
    if (isLaborant) return treatments.filter((t) => isLabService(t.service));
    // shifokor — o'ziniki (hozircha doctor nomi orqali — kelajakda doctorId bo'yicha)
    return treatments.filter((t) => t.doctor === user.fullName || t.doctor === user.id);
  }, [treatments, user, isLaborant]);

  const { from: periodFrom, label: periodLabel } = useMemo(() => periodWindow(period), [period, dayKey]);
  const periodMine = useMemo(() => mine.filter((t) => (t.date ?? '') >= periodFrom), [mine, periodFrom]);

  const myQueue = useMemo(() => (user ? queue.filter((q) => q.doctor === user.fullName) : []), [queue, user]);

  const today = new Date().toISOString().slice(0, 10);
  const todayCount = mine.filter((t) => t.date === today).length;
  const activeCount = mine.filter((t) => t.status === 'davolanmoqda').length;
  // Yangi: rejalashtirilgan (qabulga keldi -> avto-yaratilgan) davolashlar
  const draftCount = mine.filter((t) => t.status === 'rejalashtirildi').length;
  const doneCount = periodMine.filter((t) => t.status === 'yakunlandi').length;
  const totalAmount = periodMine.reduce((s, t) => s + (t.amount ?? 0), 0);
  // Avtomatik yaratilgan qoralama davolashlar — shifokor diqqat qaratishi uchun
  const draftList = useMemo(() => mine.filter((t) => t.status === 'rejalashtirildi').slice(0, 8), [mine]);

  // Bu oyki ulush (services.doctorShare foizi bo'yicha aniq hisoblash)
  const monthStart = today.slice(0, 7) + '-01';
  const monthEnd = today.slice(0, 7) + '-31';
  // Daromad hisobi — ../admin/earnings.ts dagi YAGONA formulalar.
  // MyEarnings, AdminPayroll, Kassa > Hisoblashish bilan AYNI son.
  const assignments = useAssignments();
  const employeesAll = useEmployees();
  const payroll = usePayroll();
  const payments = usePaymentRows();
  const statEarnRows = useStationaryEarnings();
  const nurseJobs = useNurseJobs();
  useAttendance();
  const shareFor = useMemo(
    () => makeShareLookup(employeesAll, services, assignments),
    [employeesAll, services, assignments],
  );
  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const labCtx = useMemo(() => makeLabContext(employeesAll, services, assignments, treatments as any), [employeesAll, services, assignments, treatments]);
  const stationaryIds = useMemo(() => new Set(statEarnRows.map((r: any) => r.id)), [statEarnRows]);
  const earnings = useMemo(() => {
    if (!me?.id) return { share: 0, netPay: 0 };
    const treat = treatShareFromPayments(payments, monthStart, monthEnd, me.id, me.fullName, shareFor, stationaryIds, labCtx.ownColumnIds);
    const stat = attributeStationaryEarnings(statEarnRows, monthStart, monthEnd, me.id, me.fullName);
    const labBonusPer = payroll[me.id]?.labBonus ?? defaultLabBonus(me.role);
    const labRef = labReferralBonus(labTests, monthStart, monthEnd, me.id, me.fullName, labBonusPer, { treatments: treatments as any[], payments: payments });
    const lab = labWorkEarnings(payments, labTests, serviceByName, shareFor, monthStart, monthEnd, me.id, me.fullName, labCtx);
    const nurse = nurseEarnings(nurseJobs, monthStart, monthEnd, me.id, { payments: payments, nurseIds: labCtx.nurseIds, shareFor: shareFor });
    const tech = techShareFromPayments(payments, services, assignments, monthStart, monthEnd, me.id, treatments, labCtx.texnikIds);
    const techBonusPer = payroll[me.id]?.techBonus ?? 0;
    const techRef = techReferralBonus(treatments, monthStart, monthEnd, me.id, me.fullName, techBonusPer);
    const share = treat.total + stat.total + labRef.total + lab.total + nurse.total + tech.total + techRef.total;
    const sal = salaryInRange(me.id, baseSalary, monthStart, monthEnd);
    return { share: Math.round(share), netPay: Math.round(sal.net + share) };
  }, [me, monthStart, monthEnd, baseSalary, payments, statEarnRows, nurseJobs, labTests, treatments, payroll, services, assignments, shareFor, labCtx, serviceByName, stationaryIds]);
  const monthShare = earnings.share;
  const monthTotalPay = earnings.netPay;

  // Laborant uchun — bugun yakunlangan va kutilayotgan tahlillar
  const todayLabsDone = useMemo(
    () => labTests.filter((l) => (l.docDate ?? '') === today && l.status === 'tayyor'),
    [labTests, today],
  );
  const pendingLabs = useMemo(
    () => labTests.filter((l) => l.status === 'kutilmoqda' || l.status === 'jarayonda' || l.status === 'yangi'),
    [labTests],
  );
  const myLabs = useMemo(
    () => labTests.filter((l) =>
      l.laborant === user?.fullName || l.laborant === user?.id ||
      l.labDoctor === user?.fullName || l.labDoctor === user?.id,
    ),
    [labTests, user],
  );

  const countSeries = useMemo(
    () => bucketize(periodMine, (t) => t.date, () => 1, period),
    [periodMine, period],
  );
  const amountSeries = useMemo(
    () => bucketize(periodMine, (t) => t.date, (t) => t.amount ?? 0, period),
    [periodMine, period],
  );

  // Hamshira — shifokor dashboardi o'rniga o'z ish sahifasiga yo'naltiriladi.
  if (user?.role === 'hamshira') return <Navigate to="/clinic/nurse-work" replace />;

  return (
    <section className="admin-page">
      <style>{dashboardCss}</style>
      <div className="admin-page-head">
        <div>
          <h1>Salom, {user?.fullName}</h1>
          <p>{isLaborant ? 'Laboratoriya faoliyati va ko‘rsatkichlar' : 'Sizning bugungi va davriy ko‘rsatkichlaringiz'}</p>
        </div>
      </div>

      <div className="dc-tiles">
        <StatTile tone="primary" icon={<ClipboardList size={16} />} label="Bugungi davolash" value={todayCount} hint="bugungi kun" />
        <StatTile tone="warn" icon={<Users size={16} />} label="Faol bemorlar" value={activeCount} hint="davolanmoqda" />
        <StatTile
          tone={draftCount > 0 ? 'rose' : 'cyan'}
          icon={<FileText size={16} />}
          label="Yangi qoralamalar"
          value={draftCount}
          hint="qabuldan avto"
        />
        <StatTile tone="ok" icon={<Pill size={16} />} label="Yakunlangan" value={doneCount} hint={periodLabel} />
        <StatTile tone="violet" icon={<Activity size={16} />} label="Navbatimda" value={myQueue.length} hint="hozir" />
        <StatTile tone="cyan" icon={<FlaskConical size={16} />} label="Jami ishlar" value={fmtNumber(mine.length)} hint="barchasi" />
        <StatTile tone="rose" icon={<Wallet size={16} />} label="Jami summa" value={fmtSom(totalAmount)} hint={periodLabel} />
        {!isLaborant && (
          <>
            <StatTile tone="violet" icon={<TrendingUp size={16} />} label="Bu oyki ulush" value={fmtSom(monthShare)} hint="doctorShare %" />
            <StatTile tone="ok" icon={<Banknote size={16} />} label="Jami oylik + ulush" value={fmtSom(monthTotalPay)} hint={`asos: ${fmtSom(baseSalary)}`} />
          </>
        )}
        {isLaborant && (
          <>
            <StatTile
              tone={pendingLabs.length > 0 ? 'warn' : 'cyan'}
              icon={<FlaskConical size={16} />}
              label="Kutayotgan tahlillar"
              value={pendingLabs.length}
              hint="yangi / jarayonda"
            />
            <StatTile tone="ok" icon={<Pill size={16} />} label="Bugun yakunlangan" value={todayLabsDone.length} hint={today} />
            <StatTile tone="violet" icon={<Banknote size={16} />} label="Mening tahlillarim" value={myLabs.length} hint="jami bajarilgan" />
          </>
        )}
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
            <h4><TrendingUp size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Qabullar soni</h4>
            <small>{countSeries.reduce((s, b) => s + b.value, 0)} ta</small>
          </div>
          <BarChart data={countSeries} color="#4f46e5" />
        </div>
        <div className="dc-panel">
          <div className="dc-panel-head">
            <h4><Wallet size={14} style={{ verticalAlign: '-2px', marginRight: 6 }} />Daromad</h4>
            <small>{fmtSom(amountSeries.reduce((s, b) => s + b.value, 0))}</small>
          </div>
          <LineChart data={amountSeries} color="#10b981" format={fmtSom} />
        </div>
      </div>

      {draftList.length > 0 && (
        <div className="admin-card" style={{ marginTop: 20, padding: 20 }}>
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileText size={16} />
            Yangi qoralama davolashlar
            <small style={{ fontWeight: 400, color: '#64748b', fontSize: 12 }}>
              — qabuldan avtomatik yaratilgan, davolashni to'ldirishga tayyor
            </small>
          </h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#64748b' }}>
                  <th style={{ padding: '8px 10px' }}>Sana</th>
                  <th style={{ padding: '8px 10px' }}>Bemor</th>
                  <th style={{ padding: '8px 10px' }}>Xizmat</th>
                  <th style={{ padding: '8px 10px' }}>Summa</th>
                </tr>
              </thead>
              <tbody>
                {draftList.map((t) => (
                  <tr key={t.id} style={{ borderTop: '1px solid #eef2f7' }}>
                    <td style={{ padding: '8px 10px' }}>{t.date}</td>
                    <td style={{ padding: '8px 10px', fontWeight: 600 }}>{t.patient}</td>
                    <td style={{ padding: '8px 10px' }}>{trServiceLabel(t) || '—'}</td>
                    <td style={{ padding: '8px 10px', fontVariantNumeric: 'tabular-nums' }}>
                      {t.amount ? fmtSom(t.amount) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="admin-card" style={{ marginTop: 20, padding: 20 }}>
        <h3 style={{ marginTop: 0 }}>So‘nggi davolashlar</h3>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: '#64748b' }}>
                <th style={{ padding: '8px 10px' }}>Sana</th>
                <th style={{ padding: '8px 10px' }}>Bemor</th>
                <th style={{ padding: '8px 10px' }}>Tashxis</th>
                <th style={{ padding: '8px 10px' }}>Summa</th>
                <th style={{ padding: '8px 10px' }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {mine.slice(0, 10).map((t) => (
                <tr key={t.id} style={{ borderTop: '1px solid #eef2f7' }}>
                  <td style={{ padding: '8px 10px' }}>{t.date}</td>
                  <td style={{ padding: '8px 10px', fontWeight: 600 }}>{t.patient}</td>
                  <td style={{ padding: '8px 10px' }}>{t.diagnosis}</td>
                  <td style={{ padding: '8px 10px', fontVariantNumeric: 'tabular-nums' }}>{t.amount ? fmtSom(t.amount) : '—'}</td>
                  <td style={{ padding: '8px 10px' }}>{t.status}</td>
                </tr>
              ))}
              {mine.length === 0 && (
                <tr><td colSpan={5} style={{ padding: 20, textAlign: 'center', color: '#94a3b8' }}>Hali davolash yozilmagan</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
