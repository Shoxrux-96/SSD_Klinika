import { useMemo, useState, type ReactNode } from 'react';
import { Banknote, CalendarDays, CheckCircle2, Clock, FlaskConical, Gift, Microscope, Share2, Stethoscope, Syringe, Wallet, Wrench } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useAssignments, useEmployees, useServices, makeShareLookup } from '../store';
import { useLabTests, labTestDate, useTreatments } from '../clinicalData';
import { useStationary, stationaryDoctorEarnings, type StationaryTreatment } from '../stationaryStore';
import { useTechJobs } from '../techJobsStore';
import { useNurseJobs } from '../nurseStore';
import { usePayroll } from './AdminPayroll';
import { useAttendance, salaryInRange, INCOME_TAX } from '../attendanceStore';
import { usePagination, TablePagination } from '../components/TablePagination';
import { CalendarField } from '../../components/ui/CalendarField';
import { TechEarnings } from './TechEarnings';

type Period = 'monthly' | 'yearly' | 'daily';

const pad = (n: number) => String(n).padStart(2, '0');
function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
const isLabReady = (s: string) => s === 'tayyor' || s === 'yakunlandi';
function todayParts() {
  const d = new Date();
  return { ymd: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, ym: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, y: String(d.getFullYear()) };
}
function periodRange(period: Period, anchor: string): { from: string; to: string; label: string; months: number } {
  if (period === 'daily') return { from: anchor, to: anchor, label: anchor, months: 1 / 30 };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}`, label: anchor, months: 1 };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31`, label: anchor, months: 12 };
}

type Range = { from: string; to: string; label: string; months: number };

type ServiceRow = { date: string; service: string; price: number; pct: number; share: number; patient?: string };
type LabRow = { date: string; patient: string; test: string; status: string; laborant?: string };
type LabWorkRow = { date: string; patient: string; test: string; status: string; doctor?: string; price: number; pct: number; share: number };
type TechRow = { date: string; service: string; amount: number };
type NurseRow = { date: string; service: string; patient: string; amount: number };
type StatAttendRow = { srec: StationaryTreatment; isRef: boolean };

// Har bir jadval uchun: o'z kunlik/oylik/yillik filtri + 15/30/50 qatorlik pagination.
function PeriodTable<T>({ icon, title, head, colSpan, emptyText, compute, renderRow, defaultPeriod = 'monthly' }: {
  icon: ReactNode;
  title: string;
  head: ReactNode;
  colSpan: number;
  emptyText: string;
  compute: (range: Range) => { rows: T[]; summary: ReactNode };
  renderRow: (row: T, i: number) => ReactNode;
  defaultPeriod?: Period;
}) {
  const t = todayParts();
  const [period, setPeriod] = useState<Period>(defaultPeriod);
  const [dAnchor, setDAnchor] = useState(t.ymd);
  const [mAnchor, setMAnchor] = useState(t.ym);
  const [yAnchor, setYAnchor] = useState(t.y);
  const anchor = period === 'daily' ? dAnchor : period === 'monthly' ? mAnchor : yAnchor;
  const range = useMemo(() => periodRange(period, anchor), [period, anchor]);
  const { rows, summary } = compute(range);
  const pg = usePagination(rows, [range.from, range.to]);
  return (
    <section className="admin-card">
      <div className="admin-card-head me-sec-head">
        <div><h2>{icon} {title}</h2><small>{summary}</small></div>
        <div className="me-sec-filter">
          <div className="me-mini-tabs">
            <button className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
            <button className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
            <button className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
          </div>
          {period === 'daily' && <CalendarField className="admin-input me-mini-date" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
          {period === 'monthly' && <CalendarField className="admin-input me-mini-date" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
          {period === 'yearly' && <input className="admin-input me-mini-date" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} />}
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

// Rol bo'yicha to'g'ri daromad sahifasini tanlaydi (hooks tartibini buzmaslik uchun thin dispatcher).
export function MyEarnings() {
  const { user } = useAuth();
  // Texnik xodim — daromadi faqat bajargan texnik ishlaridan + oylik maoshdan iborat (alohida model).
  if (user?.role === 'texnik') return <TechEarnings />;
  return <StaffEarnings />;
}

function StaffEarnings() {
  const { user } = useAuth();
  // Laborant va hamshira shifokor ishlarini (xizmat ulushi, statsionar, lab yo'naltirish) bajarmaydi — ularni ko'rsatmaymiz.
  const isLaborant = user?.role === 'laborant';
  const isNurse = user?.role === 'hamshira';
  // Texnik xodim klinik/lab/statsionar/davomat ma'lumotiga kira olmaydi (RBAC) — ularni yuklamaymiz.
  const notTexnik = user?.role !== 'texnik';
  const employees = useEmployees();
  const services = useServices();
  const assignments = useAssignments();
  const treatments = useTreatments();
  const labTests = useLabTests(notTexnik);
  const stationary = useStationary(notTexnik);
  // Faqat tegishli rollar uchun yuklaymiz — aks holda RBAC 403 (console shovqini).
  const techJobs = useTechJobs(!isNurse && !isLaborant);
  const nurseJobs = useNurseJobs(isNurse);
  const payroll = usePayroll();
  useAttendance(notTexnik); // davomat yozuvlarini yuklash (salaryInRange shundan o'qiydi)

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

  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);

  const data = useMemo(() => {
    if (!me) return null;
    const base = payroll[me.id]?.baseSalary ?? 0;
    const isMedical = me.category === 'medical';

    // 1) Oylik maosh (netto, soliq ayirilgan) — hamma rol davomat asosida hisoblanadi.
    let salaryNet = 0, salaryGross = 0, salaryTax = 0, workedDays = 0;
    {
      const s = salaryInRange(me.id, base, from, to);
      salaryGross = s.gross; salaryTax = s.tax; salaryNet = s.net; workedDays = s.worked;
    }

    // 2) Xizmat ko'rsatish ulushi — FAQAT yakunlangan davolashlardan (billable birlik = davolash).
    // Qabul ("ko'rik") alohida hisoblanmaydi: bemorga faqat davolash hisoblanadi (kassa/qarz),
    // DoctorIncome va dashboard ham shundan oladi — barcha sahifa izchil.
    let shareAmount = 0;
    const shareRows: { date: string; service: string; price: number; pct: number; share: number; patient?: string }[] = [];
    for (const t of treatments) {
      if (!(t.doctor === me.fullName || t.doctor === me.id)) continue;
      if (t.date < from || t.date > to) continue;
      if (t.status !== 'yakunlandi') continue;
      const svcName = t.service ?? t.services?.[0] ?? '';
      const price = Number(t.amount) || 0;
      const pct = shareFor(me.fullName, svcName);
      const sh = (price * pct) / 100;
      shareAmount += sh;
      shareRows.push({ date: t.date, service: svcName, price, pct, share: sh, patient: t.patient });
    }

    // 3) Statsionar — olib boruvchi ulushi + yo'naltirgan bonusi (alohida)
    const stat = stationaryDoctorEarnings(stationary, from, to, me.id, me.fullName);
    const statRows = stat.records.map((srec) => {
      const isAttend = (!!me.id && srec.doctorId === me.id) || srec.doctorName === me.fullName;
      const isRef = (!!me.id && srec.referrerId === me.id) || srec.referrerName === me.fullName;
      return { srec, isAttend, isRef };
    });
    const statAttendCount = statRows.filter((r) => r.isAttend).length;
    const statRefCount = statRows.filter((r) => r.isRef).length;

    // 4) Texnik ishlar (texnik xodim bo'lsa)
    let techAmount = 0;
    const techRows: { date: string; service: string; amount: number }[] = [];
    for (const j of techJobs) {
      if (j.employeeId !== me.id || j.date < from || j.date > to) continue;
      techAmount += j.amount;
      techRows.push({ date: j.date, service: j.serviceName, amount: j.amount });
    }

    // 4b) Hamshira ishlari (statsionar g'amxo'rlik xizmatlari) — bonus (oylik ustiga)
    let nurseAmount = 0;
    const nurseRows: { date: string; service: string; patient: string; amount: number }[] = [];
    for (const j of nurseJobs) {
      if (j.employeeId !== me.id || j.date < from || j.date > to) continue;
      nurseAmount += j.amount;
      nurseRows.push({ date: j.date, service: j.serviceName, patient: j.patientName, amount: j.amount });
    }
    nurseRows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    // 5) Laboratoriyaga yo'naltirishlar — soni (har doim) va summasi (admin belgilagan bonus × soni)
    const labBonusPer = payroll[me.id]?.labBonus ?? 0;
    const labRows: { date: string; patient: string; test: string; status: string; laborant?: string }[] = [];
    for (const l of labTests) {
      const ref = l.labDoctor;
      if (!ref || (ref !== me.id && ref !== me.fullName)) continue;
      const d = labTestDate(l);
      if (!d || d < from || d > to) continue;
      labRows.push({ date: d, patient: l.patientName, test: l.testType, status: l.status, laborant: l.laborant });
    }
    labRows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const labBonus = labRows.length * labBonusPer;

    // 6) Laborant daromadi — o'zi BAJARGAN lab xizmatlari: narx × ulush% (xuddi shifokor xizmatidek)
    const labWorkRows: LabWorkRow[] = [];
    let labWork = 0;
    for (const l of labTests) {
      if (l.laborant !== me.fullName && l.laborant !== me.id) continue;
      const d = labTestDate(l);
      if (!d || d < from || d > to) continue;
      const svc = serviceByName.get(l.testType);
      const price = svc ? (svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price)) : 0;
      const pct = shareFor(me.fullName, l.testType);
      const share = price * (pct / 100);
      labWork += share;
      labWorkRows.push({ date: d, patient: l.patientName, test: l.testType, status: l.status, doctor: l.labDoctor, price, pct, share });
    }
    labWorkRows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const total = salaryNet + shareAmount + stat.total + techAmount + labBonus + labWork + nurseAmount;
    return {
      base, isMedical,
      salaryNet, salaryGross, salaryTax, workedDays,
      shareAmount, shareRows,
      stat, statRows, statAttendCount, statRefCount,
      techAmount, techRows,
      nurseAmount, nurseRows,
      labBonus, labBonusPer, labRows,
      labWork, labWorkRows,
      total,
    };
  }, [me, payroll, months, from, to, serviceByName, shareFor, stationary, techJobs, nurseJobs, labTests]);

  if (!me) {
    return (
      <div className="admin-page">
        <div className="admin-page-head"><div><h1>Mening daromadim</h1></div></div>
        <div className="admin-card" style={{ padding: 24, color: '#64748b' }}>
          Hisob ma'lumotlari topilmadi. Sizning xodim profilingiz tizimda bog'lanmagan bo'lishi mumkin — administrator bilan bog'laning.
        </div>
      </div>
    );
  }

  const d = data!;
  const refBonus = d.stat.referrerPay;
  const statAttend = d.stat.attendingNet;
  const periodLabel = period === 'daily' ? 'Bugun' : period === 'monthly' ? 'Shu oy' : 'Shu yil';

  return (
    <div className="admin-page">
      <style>{meCss}</style>
      <div className="admin-page-head">
        <div>
          <h1>Mening daromadim</h1>
          <p>{me.fullName} — {me.position || me.specialty || '—'}. Barcha ishlaringizdan keladigan daromad turlari.</p>
        </div>
        <div className="patients-tabs">
          <button className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
          <button className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
          <button className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
        </div>
      </div>

      <div className="me-period">
        <CalendarDays size={15} />
        {period === 'daily' && <CalendarField className="admin-input" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
        {period === 'monthly' && <CalendarField className="admin-input" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
        {period === 'yearly' && <input className="admin-input" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} />}
        <span className="me-period-tag">{periodLabel}</span>
      </div>

      <div className="me-cards">
        <div className="me-card">
          <div className="me-ic" style={{ background: '#eef2ff', color: '#4f46e5' }}><Wallet size={18} /></div>
          <div><small>Oylik maosh (netto)</small><strong>{som(d.salaryNet)}</strong>
            <span>{d.isMedical ? `brutto ${som(d.salaryGross)} − soliq` : `${d.workedDays} ish kuni`}</span></div>
        </div>
        {isNurse && (
          <div className="me-card">
            <div className="me-ic" style={{ background: '#fdf2f8', color: '#db2777' }}><Syringe size={18} /></div>
            <div><small>Hamshira ishlari (bonus)</small><strong>{som(d.nurseAmount)}</strong>
              <span><b>{d.nurseRows.length}</b> ta xizmat</span></div>
          </div>
        )}
        {!isLaborant && !isNurse && (<>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#ecfdf5', color: '#16a34a' }}><Stethoscope size={18} /></div>
          <div><small>Xizmat ko'rsatishlar</small><strong>{som(d.shareAmount)}</strong>
            <span><b>{d.shareRows.length}</b> ta xizmat (ko'rik va b.)</span></div>
        </div>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#fef3f2', color: '#e11d48' }}><Banknote size={18} /></div>
          <div><small>Statsionar davolashlar</small><strong>{som(statAttend)}</strong>
            <span><b>{d.statAttendCount}</b> ta — olib boruvchi sifatida</span></div>
        </div>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#fff7ed', color: '#ea580c' }}><Gift size={18} /></div>
          <div><small>Statsionarga yo'naltirishlar</small><strong>{som(refBonus)}</strong>
            <span><b>{d.statRefCount}</b> ta yo'naltirgan bemor</span></div>
        </div>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#f5f3ff', color: '#7c3aed' }}><FlaskConical size={18} /></div>
          <div><small>Laboratoriyaga yo'naltirishlar</small><strong>{som(d.labBonus)}</strong>
            <span><b>{d.labRows.length}</b> ta{d.labBonusPer > 0 ? ` × ${som(d.labBonusPer)}` : ''}</span></div>
        </div>
        </>)}
        {d.labWorkRows.length > 0 && (
          <div className="me-card">
            <div className="me-ic" style={{ background: '#ecfeff', color: '#0891b2' }}><Microscope size={18} /></div>
            <div><small>Lab ishlari (ulush)</small><strong>{som(d.labWork)}</strong>
              <span><b>{d.labWorkRows.length}</b> ta tahlil</span></div>
          </div>
        )}
        {d.techAmount > 0 && (
          <div className="me-card">
            <div className="me-ic" style={{ background: '#f0fdfa', color: '#0d9488' }}><Wrench size={18} /></div>
            <div><small>Texnik ishlar</small><strong>{som(d.techAmount)}</strong>
              <span><b>{d.techRows.length}</b> ta ish</span></div>
          </div>
        )}
        <div className="me-card me-card-total">
          <div><small>Jami daromad</small><strong>{som(d.total)}</strong>
            <span>{periodLabel} uchun</span></div>
        </div>
      </div>

      {!isLaborant && !isNurse && (<>
      {/* Xizmat ko'rsatishlar — o'z filtri + pagination */}
      <PeriodTable<ServiceRow>
        icon={<Stethoscope size={16} className="me-h-ic" />}
        title="Xizmat ko'rsatishlar"
        colSpan={6}
        emptyText="Bu davrda xizmat ko‘rsatish yo‘q"
        head={<tr><th>Sana</th><th>Xizmat</th><th>Bemor</th><th className="admin-cell-right">Narx</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Ulush</th></tr>}
        compute={({ from, to }) => {
          const rows: ServiceRow[] = [];
          let sum = 0;
          for (const t of treatments) {
            if (!(t.doctor === me.fullName || t.doctor === me.id)) continue;
            if (t.date < from || t.date > to) continue;
            if (t.status !== 'yakunlandi') continue;
            const svcName = t.service ?? t.services?.[0] ?? '';
            const price = Number(t.amount) || 0;
            const pct = shareFor(me.fullName, svcName);
            const sh = (price * pct) / 100;
            sum += sh;
            rows.push({ date: t.date, service: svcName, price, pct, share: sh, patient: t.patient });
          }
          rows.sort((x, y) => (y.date || '').localeCompare(x.date || ''));
          return { rows, summary: `${rows.length} ta · ${som(sum)}` };
        }}
        renderRow={(r: ServiceRow, i) => (
          <tr key={i}>
            <td className="admin-cell-muted">{r.date}</td>
            <td>{r.service}</td>
            <td className="admin-cell-muted">{r.patient || '—'}</td>
            <td className="admin-cell-right">{som(r.price)}</td>
            <td className="admin-cell-right">{r.pct}%</td>
            <td className="admin-cell-right"><strong>{som(r.share)}</strong></td>
          </tr>
        )}
      />

      {/* Statsionar davolashlar (olib boruvchi) — o'z filtri + pagination */}
      <PeriodTable<StatAttendRow>
        icon={<Banknote size={16} className="me-h-ic" />}
        title="Statsionar davolashlar"
        colSpan={6}
        emptyText="Bu davrda statsionar davolash yo‘q"
        head={<tr><th>Bemor</th><th>Bo'lim</th><th>Kun</th><th className="admin-cell-right">Jami</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Sizga</th></tr>}
        compute={({ from, to }) => {
          const stat = stationaryDoctorEarnings(stationary, from, to, me.id, me.fullName);
          const rows: StatAttendRow[] = stat.records
            .map((srec) => ({ srec, isRef: (!!me.id && srec.referrerId === me.id) || srec.referrerName === me.fullName }))
            .filter(({ srec }) => (!!me.id && srec.doctorId === me.id) || srec.doctorName === me.fullName);
          return { rows, summary: `${rows.length} ta · ${som(stat.attendingNet)} (olib boruvchi sifatida)` };
        }}
        renderRow={({ srec, isRef }: StatAttendRow) => {
          const totalAmt = Math.max(0, Math.round(srec.days * srec.dailyPrice));
          const gross = Math.round((totalAmt * srec.doctorSharePercent) / 100);
          const refPay = Math.min(gross, Math.max(0, Math.round(srec.referrerAmount)));
          const mine = gross - refPay;
          return (
            <tr key={srec.id}>
              <td><strong>{srec.patientName}</strong></td>
              <td className="admin-cell-muted">{srec.department || '—'}</td>
              <td>{srec.days} kun</td>
              <td className="admin-cell-right">{som(totalAmt)}</td>
              <td className="admin-cell-right">{srec.doctorSharePercent}%</td>
              <td className="admin-cell-right"><strong>{som(mine)}</strong>{isRef && <span className="me-tag-ref">yo‘naltirgan ham</span>}</td>
            </tr>
          );
        }}
      />

      {/* Statsionarga yo'naltirishlar — o'z filtri + pagination */}
      <PeriodTable<StationaryTreatment>
        icon={<Gift size={16} className="me-h-ic" />}
        title="Statsionarga yo'naltirishlar"
        colSpan={5}
        emptyText="Bu davrda siz yo‘naltirgan statsionar bemor yo‘q"
        head={<tr><th>Bemor</th><th>Bo'lim</th><th>Olib boruvchi</th><th>Kun</th><th className="admin-cell-right">Yo'naltirish bonusi</th></tr>}
        compute={({ from, to }) => {
          const stat = stationaryDoctorEarnings(stationary, from, to, me.id, me.fullName);
          const rows = stat.records.filter((srec) => (!!me.id && srec.referrerId === me.id) || srec.referrerName === me.fullName);
          return { rows, summary: `${rows.length} ta · ${som(stat.referrerPay)}` };
        }}
        renderRow={(srec: StationaryTreatment) => {
          const totalAmt = Math.max(0, Math.round(srec.days * srec.dailyPrice));
          const gross = Math.round((totalAmt * srec.doctorSharePercent) / 100);
          const refPay = Math.min(gross, Math.max(0, Math.round(srec.referrerAmount)));
          return (
            <tr key={srec.id}>
              <td><strong>{srec.patientName}</strong></td>
              <td className="admin-cell-muted">{srec.department || '—'}</td>
              <td className="admin-cell-muted">{srec.doctorName || '—'}</td>
              <td>{srec.days} kun</td>
              <td className="admin-cell-right"><strong>{som(refPay)}</strong></td>
            </tr>
          );
        }}
      />

      {/* Laboratoriyaga yo'naltirishlar — o'z filtri + pagination */}
      <PeriodTable<LabRow>
        icon={<Share2 size={16} className="me-h-ic" />}
        title="Laboratoriyaga yo'naltirishlar"
        colSpan={6}
        emptyText="Bu davrda siz yo‘naltirgan tahlil yo‘q"
        head={<tr><th>Sana</th><th>Bemor</th><th>Tahlil turi</th><th>Laborant</th><th>Holat</th><th className="admin-cell-right">Bonus</th></tr>}
        compute={({ from, to }) => {
          const rows: LabRow[] = [];
          for (const l of labTests) {
            const ref = l.labDoctor;
            if (!ref || (ref !== me.id && ref !== me.fullName)) continue;
            const dd = labTestDate(l);
            if (!dd || dd < from || dd > to) continue;
            rows.push({ date: dd, patient: l.patientName, test: l.testType, status: l.status, laborant: l.laborant });
          }
          rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
          return { rows, summary: `${rows.length} ta · ${som(rows.length * d.labBonusPer)}` };
        }}
        renderRow={(r: LabRow, i) => (
          <tr key={i}>
            <td className="admin-cell-muted">{r.date}</td>
            <td><strong>{r.patient}</strong></td>
            <td>{r.test}</td>
            <td className="admin-cell-muted">{r.laborant || '—'}</td>
            <td>
              <span className={`admin-chip ${isLabReady(r.status) ? 'chip-ok' : 'chip-wait'}`}>
                {isLabReady(r.status) ? <CheckCircle2 size={12} /> : <Clock size={12} />} {r.status}
              </span>
            </td>
            <td className="admin-cell-right"><strong>{d.labBonusPer > 0 ? som(d.labBonusPer) : '—'}</strong></td>
          </tr>
        )}
      />
      </>)}

      {/* Lab ishlari (bajarilgan) — laborant ulushi: narx × ulush%, o'z filtri + pagination */}
      {d.labWorkRows.length > 0 && (
        <PeriodTable<LabWorkRow>
          icon={<Microscope size={16} className="me-h-ic" />}
          title="Lab ishlari (bajarilgan tahlillar)"
          colSpan={7}
          emptyText="Bu davrda siz bajargan tahlil yo‘q"
          head={<tr><th>Sana</th><th>Bemor</th><th>Tahlil (xizmat)</th><th>Yo'naltirgan</th><th className="admin-cell-right">Narx</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Ulush</th></tr>}
          compute={({ from, to }) => {
            const rows: LabWorkRow[] = [];
            let sum = 0;
            for (const l of labTests) {
              if (l.laborant !== me.fullName && l.laborant !== me.id) continue;
              const dd = labTestDate(l);
              if (!dd || dd < from || dd > to) continue;
              const svc = serviceByName.get(l.testType);
              const price = svc ? (svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price)) : 0;
              const pct = shareFor(me.fullName, l.testType);
              const share = price * (pct / 100);
              sum += share;
              rows.push({ date: dd, patient: l.patientName, test: l.testType, status: l.status, doctor: l.labDoctor, price, pct, share });
            }
            rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            return { rows, summary: `${rows.length} ta · ${som(sum)}` };
          }}
          renderRow={(r: LabWorkRow, i) => (
            <tr key={i}>
              <td className="admin-cell-muted">{r.date}</td>
              <td><strong>{r.patient}</strong></td>
              <td>{r.test}</td>
              <td className="admin-cell-muted">{r.doctor || '—'}</td>
              <td className="admin-cell-right">{r.price > 0 ? som(r.price) : '—'}</td>
              <td className="admin-cell-right">{r.pct}%</td>
              <td className="admin-cell-right"><strong>{som(r.share)}</strong></td>
            </tr>
          )}
        />
      )}

      {/* Hamshira ishlari (statsionar g'amxo'rlik) — bonus, o'z filtri + pagination */}
      {(isNurse || d.nurseRows.length > 0) && (
        <PeriodTable<NurseRow>
          icon={<Syringe size={16} className="me-h-ic" />}
          title="Hamshira ishlari (statsionar g'amxo'rlik)"
          colSpan={4}
          emptyText="Bu davrda bajarilgan xizmat yo'q"
          head={<tr><th>Sana</th><th>Xizmat</th><th>Bemor</th><th className="admin-cell-right">Summa</th></tr>}
          compute={({ from, to }) => {
            const rows: NurseRow[] = [];
            let sum = 0;
            for (const j of nurseJobs) {
              if (j.employeeId !== me.id || j.date < from || j.date > to) continue;
              sum += j.amount;
              rows.push({ date: j.date, service: j.serviceName, patient: j.patientName, amount: j.amount });
            }
            rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            return { rows, summary: `${rows.length} ta · ${som(sum)}` };
          }}
          renderRow={(r: NurseRow, i) => (
            <tr key={i}>
              <td className="admin-cell-muted">{r.date}</td>
              <td>{r.service}</td>
              <td className="admin-cell-muted">{r.patient || '—'}</td>
              <td className="admin-cell-right"><strong>{som(r.amount)}</strong></td>
            </tr>
          )}
        />
      )}

      {/* Texnik ishlar — o'z filtri + pagination (faqat texnik xodim uchun ma'noli) */}
      {d.techRows.length > 0 && (
        <PeriodTable<TechRow>
          icon={<Wrench size={16} className="me-h-ic" />}
          title="Texnik ishlar"
          colSpan={3}
          emptyText="Bu davrda texnik ish yo‘q"
          head={<tr><th>Sana</th><th>Xizmat</th><th className="admin-cell-right">Summa</th></tr>}
          compute={({ from, to }) => {
            const rows: TechRow[] = [];
            let sum = 0;
            for (const j of techJobs) {
              if (j.employeeId !== me.id || j.date < from || j.date > to) continue;
              sum += j.amount;
              rows.push({ date: j.date, service: j.serviceName, amount: j.amount });
            }
            rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            return { rows, summary: `${rows.length} ta · ${som(sum)}` };
          }}
          renderRow={(r: TechRow, i) => (
            <tr key={i}><td className="admin-cell-muted">{r.date}</td><td>{r.service}</td><td className="admin-cell-right"><strong>{som(r.amount)}</strong></td></tr>
          )}
        />
      )}
    </div>
  );
}

const meCss = `
.me-period-tag { margin-left: 8px; font-size: 12px; font-weight: 600; color: #4f46e5; background: #eef2ff; padding: 4px 10px; border-radius: 999px; }
.me-h-ic { vertical-align: -3px; margin-right: 4px; opacity: .7; }
.me-card span b { color: #0f172a; font-weight: 700; }
.me-tag-ref { display: inline-block; margin-left: 6px; font-size: 10.5px; font-weight: 600; color: #ea580c; background: #fff7ed; padding: 1px 7px; border-radius: 999px; vertical-align: 1px; }
.me-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.me-sec-filter { display: inline-flex; align-items: center; gap: 8px; }
.me-mini-tabs { display: inline-flex; gap: 2px; background: #f1f5f9; padding: 3px; border-radius: 9px; }
.me-mini-tabs button { background: transparent; border: 0; padding: 5px 11px; border-radius: 6px; font-size: 12px; font-weight: 600; color: #64748b; cursor: pointer; transition: all .12s; }
.me-mini-tabs button:hover { color: #0f172a; }
.me-mini-tabs button.active { background: #fff; color: #4f46e5; box-shadow: 0 1px 4px -1px rgba(0,0,0,.15); }
.me-mini-date { height: 32px; padding: 4px 8px; font-size: 12.5px; max-width: 150px; }
`;
