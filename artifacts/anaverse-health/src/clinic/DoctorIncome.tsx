import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Banknote, CalendarDays, Stethoscope, Wrench, Wallet, Calculator, Share2, BedDouble,
} from 'lucide-react';
import { useAuth, getAuthToken } from '../auth/AuthContext';
import { useEmployees, useServices, useAssignments, makeShareLookup } from '../admin/store';
import { useTreatments, useLabTests, labTestDate } from '../admin/clinicalData';
import { useTechOrders } from '../admin/techOrdersStore';
import { useStationary, stationaryDoctorEarnings, stationaryDoctorEarningsPaid, stationarySharesEarned, computeStationary, useStationaryPaidMap, type StationaryTreatment } from '../admin/stationaryStore';
import { useAttendance, salaryInRange, INCOME_TAX } from '../admin/attendanceStore';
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
type Range = { from: string; to: string; months: number };
function periodRange(period: Period, anchor: string): Range {
  if (period === 'daily') return { from: anchor, to: anchor, months: 1 / 30 };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}`, months: 1 };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31`, months: 12 };
}

function PeriodTable<T>({ icon, title, head, colSpan, emptyText, compute, renderRow }: {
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
  const pg = usePagination(rows, [range.from, range.to]);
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
            ) : pg.pageRows.map(renderRow)}
          </tbody>
        </table>
        <TablePagination {...pg} />
      </div>
    </section>
  );
}

type TreatRow = { date: string; patient: string; service: string; price: number; pct: number; share: number; status: string };
type TechRow = { date: string; patient: string; product: string; qty: number; unitPrice: number; totalAmount: number; status: string };
type LabRefRow = { date: string; patient: string; test: string; status: string; laborant?: string };

// Barcha shifokor rollari (shifokor, stomatolog) uchun umumiy "Mening oyligim" sahifasi.
export function DoctorIncome() {
  const { user } = useAuth();
  const employees = useEmployees();
  const services = useServices();
  const assignments = useAssignments();
  const treatments = useTreatments();
  const techOrders = useTechOrders();
  const labTests = useLabTests(true);
  const stationary = useStationary(true);
  const paidByStat = useStationaryPaidMap();
  useAttendance(true);

  const t = todayParts();
  const [period, setPeriod] = useState<Period>('monthly');
  const [dAnchor, setDAnchor] = useState(t.ymd);
  const [mAnchor, setMAnchor] = useState(t.ym);
  const [yAnchor, setYAnchor] = useState(t.y);
  const anchor = period === 'daily' ? dAnchor : period === 'monthly' ? mAnchor : yAnchor;
  const { from, to, months } = useMemo(() => periodRange(period, anchor), [period, anchor]);

  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || (user?.fullName && e.fullName === user.fullName)),
    [employees, user],
  );

  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);

  // Admin tomonidan belgilangan asos maosh (/payrolls/me)
  const [baseSalary, setBaseSalary] = useState<number>(0);
  const [labBonusPer, setLabBonusPer] = useState<number>(0);
  useEffect(() => {
    if (!me) return;
    const tok = getAuthToken();
    fetch('/api/payrolls/me', { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: any[]) => {
        const list = Array.isArray(rows) ? rows : [];
        const row = list.find((r) => r.employeeId === me.id) ?? list[0];
        setBaseSalary(Number(row?.baseSalary ?? 0));
        let parsed: any = {};
        try { parsed = row?.notes ? JSON.parse(row.notes) : {}; } catch { /* ignore */ }
        setLabBonusPer(Number(parsed?.labBonus ?? 0));
      })
      .catch(() => {});
  }, [me]);

  // Umumiy KPI hisoblash
  const kpi = useMemo(() => {
    if (!me) return null;
    // 1) Davolash (treatments) — stomatolog asosiy daromadi
    const myTreatments = treatments.filter(
      (tr) => (tr.doctor === me.fullName || tr.doctor === me.id) && tr.date >= from && tr.date <= to && tr.status === 'yakunlandi',
    );
    let treatRevenue = 0;
    let treatShare = 0;
    for (const tr of myTreatments) {
      const svcName = tr.service ?? tr.services?.[0] ?? '';
      const price = Number(tr.amount) || 0;
      const pct = shareFor(me.fullName, svcName);
      treatRevenue += price;
      treatShare += (price * pct) / 100;
    }
    // 2) Statsionar (yotib davolanish) — olib boruvchi VA yo'naltirgan rollari.
    // Daromad faqat kassaga to'langan ulushdan mutanosib ravishda hisoblanadi.
    const stat = stationaryDoctorEarningsPaid(stationary, from, to, me.id, me.fullName, paidByStat);
    const myStatRecords = stat.records;
    const statAttendCount = myStatRecords.length;
    const statRevenue = myStatRecords.reduce((s, r) => s + computeStationary(r).total, 0);
    const statEarnings = stat.total; // = attendingNet + referrerPay (to'lov asosida)
    // 3) Yo'naltirgan texnik buyurtmalar
    const myTech = techOrders.filter((o) => o.doctorId === me.id && o.date >= from && o.date <= to);
    const techTotal = myTech.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0);
    // 4) Laboratoriyaga yo'naltirishlar (bonus)
    const myLabRefs = labTests.filter((l) => {
      const ref = l.labDoctor;
      if (!ref || (ref !== me.id && ref !== me.fullName)) return false;
      const d = labTestDate(l);
      return !!d && d >= from && d <= to;
    });
    const labBonus = myLabRefs.length * labBonusPer;
    // 5) Oylik maosh — davomat asosida (MyEarnings va AdminPayroll bilan bir xil formula).
    const isMedical = me.category === 'medical';
    const s = salaryInRange(me.id, baseSalary, from, to);
    const salaryGross = s.gross, salaryTax = s.tax, salaryNet = s.net, workedDays = s.worked;
    // Texnik buyurtma mijozdan yig'iladi → shifokor daromadi emas (hajm sifatida ko'rsatiladi).
    const total = salaryNet + treatShare + statEarnings + labBonus;
    return {
      treatCount: myTreatments.length, treatRevenue, treatShare,
      statEarnings, statRevenue, statAttendCount,
      techCount: myTech.length, techTotal,
      labRefCount: myLabRefs.length, labBonus,
      salaryNet, salaryGross, salaryTax, workedDays, isMedical,
      total,
    };
  }, [me, treatments, stationary, paidByStat, techOrders, labTests, from, to, months, baseSalary, labBonusPer, shareFor]);

  if (!me) {
    return (
      <div className="admin-page">
        <div className="admin-page-head"><div><h1>Mening daromadim</h1></div></div>
        <div className="admin-card" style={{ padding: 24, color: '#64748b' }}>
          Xodim profili topilmadi. Administrator bilan bog'laning.
        </div>
      </div>
    );
  }
  const k = kpi!;
  const periodLabel = period === 'daily' ? 'Bugun' : period === 'monthly' ? 'Shu oy' : 'Shu yil';
  const roleLabel = user?.role === 'stomatolog' ? 'Stomatolog'
    : user?.role === 'laborant' ? 'Laborant'
    : (me.specialty || 'Shifokor');

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h1>Mening oyligim</h1>
          <p>{me.fullName} — {roleLabel}. Davolash, qabul, texnik buyurtma va laboratoriya yo'naltirishlari bo'yicha daromad.</p>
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
        <span className="si-period-tag">{periodLabel}</span>
      </div>

      <div className="si-cards">
        <div className="si-card">
          <div className="si-ic" style={{ background: '#eef2ff', color: '#4f46e5' }}><Wallet size={18} /></div>
          <div><small>Oylik maosh (netto)</small><strong>{som(k.salaryNet)}</strong>
            <span>{k.workedDays} ish kuni · brutto {som(k.salaryGross)} − {Math.round(INCOME_TAX * 100)}% soliq</span></div>
        </div>
        <div className="si-card">
          <div className="si-ic" style={{ background: '#ecfdf5', color: '#16a34a' }}><Stethoscope size={18} /></div>
          <div><small>Davolash ulushi</small><strong>{som(k.treatShare)}</strong>
            <span><b>{k.treatCount}</b> ta davolash · {som(k.treatRevenue)}</span></div>
        </div>
        <div className="si-card">
          <div className="si-ic" style={{ background: '#fdf2f8', color: '#db2777' }}><BedDouble size={18} /></div>
          <div><small>Statsionar davolash ulushi</small><strong>{som(k.statEarnings)}</strong>
            <span><b>{k.statAttendCount}</b> ta bemor · {som(k.statRevenue)}</span></div>
        </div>
        <div className="si-card">
          <div className="si-ic" style={{ background: '#f0fdfa', color: '#0d9488' }}><Wrench size={18} /></div>
          <div><small>Yo'naltirgan texnik buyurtmalar</small><strong>{som(k.techTotal)}</strong>
            <span><b>{k.techCount}</b> ta buyurtma (hajm)</span></div>
        </div>
        <div className="si-card">
          <div className="si-ic" style={{ background: '#f5f3ff', color: '#7c3aed' }}><Share2 size={18} /></div>
          <div><small>Laboratoriyaga yo'naltirishlar</small><strong>{som(k.labBonus)}</strong>
            <span><b>{k.labRefCount}</b> ta{labBonusPer > 0 ? ` × ${som(labBonusPer)}` : ''}</span></div>
        </div>
        <div className="si-card si-card-total">
          <div><small>Jami daromad</small><strong>{som(k.total)}</strong>
            <span>oylik + ulushlar + bonuslar</span></div>
        </div>
      </div>

      <div className="si-note">
        <Calculator size={14} />
        <small>Ulush foizi har bir xizmat uchun admin paneli (Xizmatlar → Doktor ulushi %) orqali belgilanadi. Texnik buyurtma mablag'i mijozdan yig'iladi — bu yerda yo'naltirilgan buyurtmalar hajmi ko'rsatilgan.</small>
      </div>

      {/* 1) Davolashlar */}
      <PeriodTable<TreatRow>
        icon={<Stethoscope size={16} className="si-h-ic" />}
        title="Davolashlar"
        colSpan={7}
        emptyText="Bu davrda yakunlangan davolash yo'q"
        head={<tr><th>Sana</th><th>Bemor</th><th>Xizmat</th><th className="admin-cell-right">Narx</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Ulush</th><th>Status</th></tr>}
        compute={({ from, to }) => {
          const rows: TreatRow[] = [];
          let sumRev = 0, sumShare = 0;
          for (const tr of treatments) {
            if (!(tr.doctor === me.fullName || tr.doctor === me.id)) continue;
            if (tr.date < from || tr.date > to) continue;
            if (tr.status !== 'yakunlandi') continue;
            const svc = tr.service ?? tr.services?.[0] ?? '';
            const price = Number(tr.amount) || 0;
            const pct = shareFor(me.fullName, svc);
            const sh = (price * pct) / 100;
            sumRev += price; sumShare += sh;
            rows.push({ date: tr.date, patient: tr.patient || '—', service: svc, price, pct, share: sh, status: tr.status });
          }
          rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
          return { rows, summary: `${rows.length} ta · daromad ${som(sumRev)} · ulush ${som(sumShare)}` };
        }}
        renderRow={(r, i) => (
          <tr key={i}>
            <td className="admin-cell-muted">{r.date}</td>
            <td><strong>{r.patient}</strong></td>
            <td>{r.service || '—'}</td>
            <td className="admin-cell-right">{som(r.price)}</td>
            <td className="admin-cell-right">{r.pct}%</td>
            <td className="admin-cell-right"><strong>{som(r.share)}</strong></td>
            <td><span className="admin-chip chip-ok">{r.status}</span></td>
          </tr>
        )}
      />

      {/* 2) Statsionar davolash — shifokor o'zini biriktirib davolaydi */}
      <PeriodTable<StationaryTreatment>
        icon={<BedDouble size={16} className="si-h-ic" />}
        title="Statsionar davolash"
        colSpan={6}
        emptyText="Bu davrda olib borilgan statsionar bemor yo'q"
        head={<tr><th>Bemor</th><th>Bo'lim</th><th className="admin-cell-right">Kun</th><th className="admin-cell-right">Jami</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Ulush</th></tr>}
        compute={({ from, to }) => {
          const stat = stationaryDoctorEarningsPaid(stationary, from, to, me.id, me.fullName, paidByStat);
          const rows = stat.records;
          const sumShare = stat.total;
          const sumTotal = rows.reduce((s, r) => s + computeStationary(r).total, 0);
          const sumPaid = rows.reduce((s, r) => s + (r.paid || 0), 0);
          rows.sort((a, b) => ((b.dischargeDate || b.admitDate) || '').localeCompare((a.dischargeDate || a.admitDate) || ''));
          return { rows, summary: `${rows.length} ta · daromad ${som(sumTotal)} · to'langan ${som(sumPaid)} · sizga ${som(sumShare)}` };
        }}
        renderRow={(r: StationaryTreatment & { paid?: number; earnedAttending?: number; earnedReferrer?: number }) => {
          const c = computeStationary(r);
          const paid = r.paid ?? 0;
          const earned = (r.earnedAttending ?? 0) + (r.earnedReferrer ?? 0);
          const role = (r.earnedAttending ?? 0) > 0 && (r.earnedReferrer ?? 0) > 0
            ? 'Olib bor. + Yo\'nalt.'
            : (r.earnedAttending ?? 0) > 0 ? 'Olib boruvchi'
            : (r.earnedReferrer ?? 0) > 0 ? 'Yo\'naltirgan' : '—';
          const paidRatio = c.total > 0 ? Math.round(100 * paid / c.total) : 0;
          return (
            <tr key={r.id}>
              <td><strong>{r.patientName}</strong><div style={{ fontSize: 11, color: '#64748b' }}>{role}</div></td>
              <td className="admin-cell-muted">{r.department || '—'}</td>
              <td className="admin-cell-right">{r.days} kun</td>
              <td className="admin-cell-right">{som(c.total)}<div style={{ fontSize: 11, color: paidRatio >= 100 ? '#047857' : '#b91c1c' }}>to'langan {som(paid)} ({paidRatio}%)</div></td>
              <td className="admin-cell-right">{r.doctorSharePercent}%</td>
              <td className="admin-cell-right"><strong style={{ color: '#047857' }}>{som(earned)}</strong></td>
            </tr>
          );
        }}
      />

      {/* 3) Yo'naltirgan texnik buyurtmalar */}
      <PeriodTable<TechRow>
        icon={<Wrench size={16} className="si-h-ic" />}
        title="Yo'naltirgan texnik buyurtmalar"
        colSpan={6}
        emptyText="Bu davrda yo'naltirilgan texnik buyurtma yo'q"
        head={<tr><th>Sana</th><th>Bemor</th><th>Mahsulot</th><th className="admin-cell-right">Soni</th><th className="admin-cell-right">Narx</th><th className="admin-cell-right">Jami</th></tr>}
        compute={({ from, to }) => {
          const patientName = (pid?: string) => {
            if (!pid) return '—';
            const tr = treatments.find((t) => t.patientId === pid);
            return tr?.patient || pid;
          };
          const rows: TechRow[] = [];
          let sum = 0;
          for (const o of techOrders) {
            if (o.doctorId !== me.id) continue;
            if (o.date < from || o.date > to) continue;
            sum += Number(o.totalAmount) || 0;
            rows.push({
              date: o.date,
              patient: patientName(o.patientId),
              product: o.productName,
              qty: o.qty,
              unitPrice: o.unitPrice,
              totalAmount: o.totalAmount,
              status: o.status || 'buyurtmada',
            });
          }
          rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
          return { rows, summary: `${rows.length} ta · jami ${som(sum)}` };
        }}
        renderRow={(r, i) => (
          <tr key={i}>
            <td className="admin-cell-muted">{r.date}</td>
            <td><strong>{r.patient}</strong></td>
            <td>{r.product} <span className="admin-cell-muted" style={{ fontSize: 11 }}>· {r.status}</span></td>
            <td className="admin-cell-right">{r.qty}</td>
            <td className="admin-cell-right">{som(r.unitPrice)}</td>
            <td className="admin-cell-right"><strong>{som(r.totalAmount)}</strong></td>
          </tr>
        )}
      />

      {/* 4) Laboratoriyaga yo'naltirishlar */}
      <PeriodTable<LabRefRow>
        icon={<Share2 size={16} className="si-h-ic" />}
        title="Laboratoriyaga yo'naltirishlar"
        colSpan={6}
        emptyText="Bu davrda siz yo'naltirgan tahlil yo'q"
        head={<tr><th>Sana</th><th>Bemor</th><th>Tahlil turi</th><th>Laborant</th><th>Holat</th><th className="admin-cell-right">Bonus</th></tr>}
        compute={({ from, to }) => {
          const rows: LabRefRow[] = [];
          for (const l of labTests) {
            const ref = l.labDoctor;
            if (!ref || (ref !== me.id && ref !== me.fullName)) continue;
            const d = labTestDate(l);
            if (!d || d < from || d > to) continue;
            rows.push({ date: d, patient: l.patientName, test: l.testType, status: l.status, laborant: l.laborant });
          }
          rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
          return { rows, summary: `${rows.length} ta · bonus ${som(rows.length * labBonusPer)}` };
        }}
        renderRow={(r, i) => (
          <tr key={i}>
            <td className="admin-cell-muted">{r.date}</td>
            <td><strong>{r.patient}</strong></td>
            <td>{r.test}</td>
            <td className="admin-cell-muted">{r.laborant || '—'}</td>
            <td><span className={`admin-chip ${r.status === 'tayyor' || r.status === 'yakunlandi' ? 'chip-ok' : 'chip-wait'}`}>{r.status}</span></td>
            <td className="admin-cell-right"><strong>{labBonusPer > 0 ? som(labBonusPer) : '—'}</strong></td>
          </tr>
        )}
      />
    </div>
  );
}

const css = `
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
`;
