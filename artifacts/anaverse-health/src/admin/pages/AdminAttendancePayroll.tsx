import { Fragment, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Search, X } from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { useAppointments, useEmployees, useServices, type Employee } from '../store';
import { useAuth } from '../../auth/AuthContext';
import {
  useAttendance, setAttendance, clearAttendance, salaryInRange, dailyRateFor, INCOME_TAX, type AttendanceStatus,
} from '../attendanceStore';
import { usePayroll, SalaryModal, upsertEntry, type PayrollEntry } from './AdminPayroll';
import { useAssignments, makeShareLookup } from '../store';
import { useStationary, stationaryDoctorEarnings } from '../stationaryStore';
import { useLabTests, labTestDate, useTreatments } from '../clinicalData';
import { useNurseJobs } from '../nurseStore';
import { TYPE_OPTIONS, typeKeyFor } from './EmployeeList';

// Davomat va oylik: 1) Kunlik — tanlangan kun bo'yicha har bir hodimning davomati, tushumi, ulushi va kunlik daromadi;
// 2) Oy yakuni va 3) Yillik — tanlangan davr bo'yicha maosh, soliq, ulush va yakuniy jami.

type Currency = 'som' | 'rubl' | 'dollar';
type View = 'day' | 'month' | 'year';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const WEEKDAYS = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];

// Sana qismlari bo'yicha yaratilgan YYYY-MM-DD (oy kunidan oshmasin)
function clampDate(y: number, m: number, d: number): string {
  const last = new Date(y, m, 0).getDate();
  return `${y}-${pad(m)}-${pad(Math.min(d, last))}`;
}
function parts(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d };
}
function shiftDay(date: string, delta: number): string {
  const { y, m, d } = parts(date);
  return ymd(new Date(y, m - 1, d + delta));
}
function addMonths(date: string, delta: number): string {
  const { y, m, d } = parts(date);
  const t = new Date(y, m - 1 + delta, 1);
  return clampDate(t.getFullYear(), t.getMonth() + 1, d);
}
function addYears(date: string, delta: number): string {
  const { y, m, d } = parts(date);
  return clampDate(y + delta, m, d);
}
function listDays(from: string, to: string): string[] {
  const out: string[] = [];
  const { y, m, d } = parts(from);
  const end = to;
  for (let cur = new Date(y, m - 1, d); ymd(cur) <= end; cur.setDate(cur.getDate() + 1)) out.push(ymd(cur));
  return out;
}
function money(n: number, cur: Currency = 'som') {
  const sym = cur === 'som' ? 'soʻm' : cur === 'rubl' ? 'rubl' : 'USD';
  return `${Math.round(n).toLocaleString('ru-RU')} ${sym}`;
}
const STATUS: { key: AttendanceStatus; label: string; color: string }[] = [
  { key: 'keldi', label: 'Keldi', color: '#10b981' },
  { key: 'kech', label: 'Kech', color: '#f59e0b' },
  { key: 'kelmagan', label: 'Kelmadi', color: '#ef4444' },
];
const STATUS_COLOR = Object.fromEntries(STATUS.map((s) => [s.key, s.color])) as Record<AttendanceStatus, string>;
const initials = (name: string) => name.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();

// Hodimlar tartibi: shifokor, laborant, hamshira, kassir, registrator, texnik, administrator, hodim
const TYPE_ORDER = ['shifokor', 'stomatolog', 'laborant', 'hamshira', 'kassir', 'registrator', 'texnik', 'admin', 'hodim'];
const TYPE_COLOR: Record<string, string> = {
  shifokor: '#059669', stomatolog: '#0d9488', laborant: '#9333ea', hamshira: '#db2777', kassir: '#0891b2', registrator: '#ea580c',
  texnik: '#0d9488', admin: '#4f46e5', hodim: '#64748b',
};
const typeKey = (e: Employee) => typeKeyFor(e.category, e.role);
const tagStyle = (key: string): React.CSSProperties => ({ background: `${TYPE_COLOR[key] ?? '#64748b'}1f`, color: TYPE_COLOR[key] ?? '#64748b' });

// Guruh sarlavhasi: tur nomi va nechta hodim borligi
function groupRow(key: string, count: number, colSpan: number) {
  const c = TYPE_COLOR[key] ?? '#64748b';
  const label = TYPE_OPTIONS.find((o) => o.key === key)?.label ?? key;
  return (
    <tr className="sap-group">
      <td colSpan={colSpan} style={{ borderLeft: `4px solid ${c}`, background: `${c}0d`, color: c, fontWeight: 700, fontSize: 12, textTransform: 'uppercase', letterSpacing: '.4px' }}>
        {label} · {count} ta
      </td>
    </tr>
  );
}

export function AdminAttendancePayroll({
  title = 'Davomat va oylik',
  subtitle,
  incomeOnly = false,
}: { title?: string; subtitle?: string; incomeOnly?: boolean } = {}) {
  const { user } = useAuth();
  const canMark = user?.role === 'admin' || user?.role === 'registrator';
  const canPay = user?.role === 'admin' || user?.role === 'kassir';

  const employees = useEmployees().filter((e) => !e.archived);
  const services = useServices();
  const stationary = useStationary();
  const appointments = useAppointments();
  const attendance = useAttendance();
  const payroll = usePayroll();
  const labTests = useLabTests();
  const nurseJobs = useNurseJobs();
  const treatments = useTreatments();

  const today = ymd(new Date());
  // Daromad rejimida kunlik davomat belgilash ko'rinishi yo'q — oy yakunidan boshlanadi.
  const [view, setView] = useState<View>(incomeOnly ? 'month' : 'day');
  const [day, setDay] = useState(today);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [salaryFor, setSalaryFor] = useState<Employee | null>(null);

  const { y: yearNum, m: monthNum } = parts(day);
  const year = String(yearNum);
  const isFuture = day > today;

  // Davr chegaralari: kun/oy ko'rinishida tanlangan oy, yillikda butun yil
  const from = view === 'year' ? `${year}-01-01` : `${year}-${pad(monthNum)}-01`;
  const to = view === 'year' ? `${year}-12-31` : clampDate(yearNum, monthNum, 31);
  const days = useMemo(() => listDays(from, to), [from, to]);

  const statusMap = useMemo(() => {
    const m = new Map<string, AttendanceStatus>();
    for (const r of attendance) if (r.date >= from && r.date <= to) m.set(`${r.employeeId}|${r.date}`, r.status);
    return m;
  }, [attendance, from, to]);

  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const assignments = useAssignments();
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);

  // Qabul uchun narx va shifokor ulushi
  const priceOf = (doctorName: string, svcName: string) => {
    const svc = serviceByName.get(svcName);
    if (!svc) return { price: 0, share: 0 };
    const price = svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price);
    return { price, share: price * (shareFor(doctorName, svcName) / 100) };
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Korxona egasi (administrator) davomat va oylik hisobiga kirmaydi
    return employees
      .filter((e) => typeKey(e) !== 'admin')
      .filter((e) => typeFilter === 'all' || typeKeyFor(e.category, e.role) === typeFilter)
      .filter((e) => !q || e.fullName.toLowerCase().includes(q) || e.position.toLowerCase().includes(q))
      .sort((a, b) => (TYPE_ORDER.indexOf(typeKey(a)) - TYPE_ORDER.indexOf(typeKey(b))) || a.fullName.localeCompare(b.fullName));
  }, [employees, typeFilter, query]);

  const typeLabel = (e: Employee) =>
    TYPE_OPTIONS.find((o) => o.key === typeKeyFor(e.category, e.role))?.label ?? (e.category === 'medical' ? 'Shifokor' : 'Hodim');

  // ---- Kunlik ko'rinish ----
  const dayRows = useMemo(() => {
    const ym = day.slice(0, 7);
    return filtered.map((e) => {
      const entry: PayrollEntry | undefined = payroll[e.id];
      const base = entry?.baseSalary ?? 0;
      const cur: Currency = entry?.currency ?? 'som';
      const status = statusMap.get(`${e.id}|${day}`);
      const isDoctor = e.category === 'medical';
      let revenue = 0, share = 0;
      if (isDoctor) {
        for (const a of appointments) {
          if (a.doctor !== e.fullName || a.status !== 'keldi' || a.date !== day) continue;
          const p = priceOf(e.fullName, a.service);
          revenue += p.price;
          share += p.share;
        }
      }
      // Xizmat xodimi: ishlagan kuni kunlik maosh (netto). Shifokor maoshi oy yakunida hisoblanadi.
      const wage = !isDoctor && status && status !== 'kelmagan' && base ? dailyRateFor(base, ym) : 0;
      return { e, cur, status, revenue, share, wage, daily: wage + share };
    });
  }, [filtered, day, statusMap, payroll, appointments, serviceByName, shareFor]); // eslint-disable-line react-hooks/exhaustive-deps

  const dayTotals = useMemo(() => {
    const t = { keldi: 0, kech: 0, kelmagan: 0, notMarked: 0, revenue: 0, share: 0, wage: 0, daily: 0 };
    for (const r of dayRows) {
      if (r.status === 'keldi') t.keldi++;
      else if (r.status === 'kech') t.kech++;
      else if (r.status === 'kelmagan') t.kelmagan++;
      else t.notMarked++;
      if (r.cur !== 'som') continue;
      t.revenue += r.revenue; t.share += r.share; t.wage += r.wage; t.daily += r.daily;
    }
    return t;
  }, [dayRows]);

  // ---- Oy yakuni / Yillik (tanlangan davr bo'yicha) ----
  const periodRows = useMemo(() => filtered.map((e) => {
    const entry: PayrollEntry | undefined = payroll[e.id];
    const base = entry?.baseSalary ?? 0;
    const cur: Currency = entry?.currency ?? 'som';
    let keldi = 0, kech = 0, kelmagan = 0;
    for (const d of days) {
      const s = statusMap.get(`${e.id}|${d}`);
      if (s === 'keldi') keldi++;
      else if (s === 'kech') kech++;
      else if (s === 'kelmagan') kelmagan++;
    }
    if (e.category === 'medical') {
      let share = 0, visits = 0;
      for (const a of appointments) {
        if (a.doctor !== e.fullName || a.status !== 'keldi' || a.date < from || a.date > to) continue;
        share += priceOf(e.fullName, a.service).share;
        visits++;
      }
      // Yakunlangan davolashlar ulushi (AdminPayroll/MyEarnings bilan bir xil manba).
      for (const t of treatments) {
        if (!(t.doctor === e.fullName || t.doctor === e.id)) continue;
        if (t.date < from || t.date > to || t.status !== 'yakunlandi') continue;
        const svcName = t.service ?? t.services?.[0] ?? '';
        const price = Number(t.amount) || 0;
        share += (price * shareFor(e.fullName, svcName)) / 100;
      }
      // Laboratoriyaga yo'naltirish bonusi (admin har shifokorга belgilaган bonus × soni).
      const labBonusPer = payroll[e.id]?.labBonus ?? 0;
      if (labBonusPer > 0) {
        for (const l of labTests) {
          const ref = l.labDoctor;
          if (!ref || (ref !== e.id && ref !== e.fullName)) continue;
          const dd = labTestDate(l);
          if (!dd || dd < from || dd > to) continue;
          share += labBonusPer;
        }
      }
      // Statsionar daromadi (olib boruvchi + yo'naltirgan) shu davr uchun
      const stat = stationaryDoctorEarnings(stationary, from, to, e.id, e.fullName);
      share += stat.total;
      // Yillik ko'rinishda oylik har oy uchun — shu sababli base × oy soni
      const monthsCount = view === 'year' ? 12 : 1;
      const gross = base * monthsCount;
      const tax = gross * INCOME_TAX;
      return { e, cur, base: gross, keldi, kech, kelmagan, visits, tax, share, net: gross - tax + share };
    }
    const s = salaryInRange(e.id, base, from, to);
    // Service xodim qo'shimcha daromadi: laborant lab ulushi + hamshira nurse bonusi.
    let extra = 0;
    for (const l of labTests) {
      if (l.laborant !== e.fullName && l.laborant !== e.id) continue;
      const dd = labTestDate(l);
      if (!dd || dd < from || dd > to) continue;
      const svc = serviceByName.get(l.testType);
      const price = svc ? (svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price)) : 0;
      extra += price * (shareFor(e.fullName, l.testType) / 100);
    }
    for (const j of nurseJobs) {
      if (j.employeeId === e.id && j.date >= from && j.date <= to) extra += Number(j.amount) || 0;
    }
    return { e, cur, base: view === 'year' ? base * 12 : base, keldi, kech, kelmagan, visits: 0, tax: s.tax, share: extra, net: s.net + extra };
  }), [filtered, payroll, days, statusMap, appointments, from, to, serviceByName, shareFor, view, stationary, labTests, nurseJobs, treatments]); // eslint-disable-line react-hooks/exhaustive-deps

  const periodTotals = useMemo(() => {
    const t = { base: 0, tax: 0, share: 0, net: 0 };
    for (const r of periodRows) {
      if (r.cur !== 'som') continue;
      t.base += r.base; t.tax += r.tax; t.share += r.share; t.net += r.net;
    }
    return t;
  }, [periodRows]);

  function mark(employeeId: string, status: AttendanceStatus | null) {
    if (!canMark || isFuture) return;
    if (status) setAttendance(employeeId, day, status);
    else clearAttendance(employeeId, day);
  }

  // Davr navigatsiyasi: kun / oy / yil
  const prevDay = view === 'day' ? shiftDay(day, -1) : view === 'month' ? addMonths(day, -1) : addYears(day, -1);
  const nextDay = view === 'day' ? shiftDay(day, 1) : view === 'month' ? addMonths(day, 1) : addYears(day, 1);
  const periodLabel =
    view === 'day' ? `${WEEKDAYS[new Date(`${day}T00:00:00`).getDay()]}${day === today ? ' · bugun' : ''}`
    : view === 'month' ? `${MONTHS[monthNum - 1]} ${year}`
    : `${year} yil`;
  const years = useMemo(() => {
    const cur = Number(today.slice(0, 4));
    return Array.from({ length: cur + 2 - 2020 }, (_, i) => String(cur + 1 - i));
  }, [today]);

  return (
    <div className="admin-page sap-page">
      <style>{sapStyles}</style>

      <div className="admin-page-head">
        <div>
          <h1>{title}</h1>
          <p className="sap-sub">
            {subtitle ?? (canMark ? 'Har kunlik davomatni belgilang. Kelajak kunlarga belgilab bo‘lmaydi.' : 'Faqat ko‘rish rejimi.')}
          </p>
        </div>
      </div>

      <div className="sap-tabs-row">
        <div className="patients-tabs">
          {!incomeOnly && (
            <button className={view === 'day' ? 'active' : ''} onClick={() => setView('day')}>Kunlik</button>
          )}
          <button className={view === 'month' ? 'active' : ''} onClick={() => setView('month')}>Oy yakuni</button>
          <button className={view === 'year' ? 'active' : ''} onClick={() => setView('year')}>Yillik</button>
        </div>
        <div className="sap-filters">
          <select className="admin-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="all">Barcha turi / rol</option>
            {TYPE_OPTIONS.filter((o) => o.key !== 'admin').map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <div className="patients-search">
            <Search size={14} />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ism yoki lavozim…" />
          </div>
        </div>
      </div>

      <div className="sap-daybar">
        <button type="button" className="admin-icon-btn" aria-label="Oldingi" onClick={() => setDay(prevDay)}>
          <ChevronLeft size={16} />
        </button>
        {view === 'day' && (
          <CalendarField className="admin-input" value={day} onChange={(v) => v && setDay(v)} />
        )}
        <button type="button" className="admin-icon-btn" aria-label="Keyingi" onClick={() => setDay(nextDay)}>
          <ChevronRight size={16} />
        </button>
        <strong className="sap-dayname">{periodLabel}</strong>
        <label className="sap-yearpick">
          <span>Yil</span>
          <select className="admin-input" value={year} onChange={(e) => setDay(clampDate(Number(e.target.value), monthNum, parts(day).d))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        {view === 'day' && isFuture && <span className="sap-warn">Kelajak kun — belgilab bo‘lmaydi</span>}
      </div>

      {view === 'day' && (
        <>
          <div className="sap-kpis">
            <div className="sap-kpi sap-green"><small>Keldi</small><strong>{dayTotals.keldi}</strong></div>
            <div className="sap-kpi sap-amber"><small>Kech</small><strong>{dayTotals.kech}</strong></div>
            <div className="sap-kpi sap-red"><small>Kelmadi</small><strong>{dayTotals.kelmagan}</strong></div>
            <div className="sap-kpi"><small>Kunlik tushum</small><strong>{money(dayTotals.revenue)}</strong></div>
            <div className="sap-kpi"><small>Kunlik ulushlar</small><strong>{money(dayTotals.share)}</strong></div>
            <div className="sap-kpi sap-indigo"><small>Kunlik daromad jami</small><strong>{money(dayTotals.daily)}</strong></div>
          </div>

          <section className="admin-card sap-card">
            <div className="admin-table-wrap">
              <table className="admin-table sap-table">
                <thead>
                  <tr>
                    <th style={{ width: 240 }}>Hodim</th>
                    <th style={{ width: 300 }}>Davomat ({day})</th>
                    <th className="sap-num" style={{ width: 130 }}>Tushum</th>
                    <th className="sap-num" style={{ width: 130 }}>Ulush</th>
                    <th className="sap-num" style={{ width: 130 }}>Maosh (kun)</th>
                    <th className="sap-num" style={{ width: 150 }}>Kunlik daromad</th>
                  </tr>
                </thead>
                <tbody>
                  {dayRows.length === 0 && <tr><td colSpan={6} className="sap-empty">Hodim topilmadi</td></tr>}
                  {dayRows.map((r, i) => {
                    const isDoctor = r.e.category === 'medical';
                    const k = typeKey(r.e);
                    const head = i === 0 || typeKey(dayRows[i - 1].e) !== k;
                    return (
                      <Fragment key={r.e.id}>
                      {head && groupRow(k, dayRows.filter((x) => typeKey(x.e) === k).length, 6)}
                      <tr>
                        <td>
                          <div className="sap-person">
                            <span className="sap-avatar">{initials(r.e.fullName)}</span>
                            <div>
                              <strong>{r.e.fullName}</strong>
                              <div className="sap-meta">
                                <span className="sap-tag" style={tagStyle(k)}>{typeLabel(r.e)}</span>
                                {r.e.position}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="sap-mark">
                            {STATUS.map((s) => (
                              <button
                                key={s.key}
                                type="button"
                                disabled={!canMark || isFuture}
                                className={r.status === s.key ? 'is-on' : ''}
                                style={{ '--c': s.color } as React.CSSProperties}
                                onClick={() => mark(r.e.id, s.key)}
                              >
                                {s.label}
                              </button>
                            ))}
                            {canMark && r.status && !isFuture && (
                              <button type="button" className="sap-clear" title="Belgini o‘chirish" onClick={() => mark(r.e.id, null)}>
                                <X size={12} />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="sap-num">{isDoctor ? money(r.revenue, r.cur) : <span className="sap-muted">—</span>}</td>
                        <td className="sap-num">{isDoctor ? money(r.share, r.cur) : <span className="sap-muted">—</span>}</td>
                        <td className="sap-num">{r.wage ? money(r.wage, r.cur) : <span className="sap-muted">{isDoctor ? 'oylik' : '—'}</span>}</td>
                        <td className="sap-num sap-net">{money(r.daily, r.cur)}</td>
                      </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
                {dayRows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td>Jami (soʻm)</td>
                      <td className="sap-meta">keldi {dayTotals.keldi} · kech {dayTotals.kech} · kelmadi {dayTotals.kelmagan} · belgilanmagan {dayTotals.notMarked}</td>
                      <td className="sap-num">{money(dayTotals.revenue)}</td>
                      <td className="sap-num">{money(dayTotals.share)}</td>
                      <td className="sap-num">{money(dayTotals.wage)}</td>
                      <td className="sap-num sap-net">{money(dayTotals.daily)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
        </>
      )}

      {view !== 'day' && (
        <>
          <div className="sap-kpis">
            <div className="sap-kpi"><small>Oylik fond (brutto)</small><strong>{money(periodTotals.base)}</strong></div>
            <div className="sap-kpi"><small>Soliq</small><strong>{money(periodTotals.tax)}</strong></div>
            <div className="sap-kpi"><small>Ulushlar</small><strong>{money(periodTotals.share)}</strong></div>
            <div className="sap-kpi sap-indigo sap-final">
              <small>{view === 'year' ? 'Yil yakuni' : 'Oy yakuni'} — yakuniy jami</small>
              <strong>{money(periodTotals.net)}</strong>
            </div>
          </div>

          <section className="admin-card sap-card">
            <div className="admin-table-wrap">
              <table className="admin-table sap-table">
                <thead>
                  <tr>
                    <th style={{ width: 240 }}>Hodim</th>
                    {!incomeOnly && <>
                      <th className="sap-num" style={{ width: 80 }}>Keldi</th>
                      <th className="sap-num" style={{ width: 80 }}>Kech</th>
                      <th className="sap-num" style={{ width: 90 }}>Kelmadi</th>
                    </>}
                    <th className="sap-num" style={{ width: 150 }}>{view === 'year' ? 'Oylik (yil, brutto)' : 'Oylik (brutto)'}</th>
                    <th className="sap-num" style={{ width: 130 }}>Soliq</th>
                    <th className="sap-num" style={{ width: 130 }}>Ulush</th>
                    <th className="sap-num" style={{ width: 170 }}>Jami to‘lov</th>
                    <th style={{ width: 50 }} />
                  </tr>
                </thead>
                <tbody>
                  {periodRows.length === 0 && <tr><td colSpan={9} className="sap-empty">Hodim topilmadi</td></tr>}
                  {periodRows.map((r, i) => {
                    const k = typeKey(r.e);
                    const head = i === 0 || typeKey(periodRows[i - 1].e) !== k;
                    return (
                    <Fragment key={r.e.id}>
                    {head && groupRow(k, periodRows.filter((x) => typeKey(x.e) === k).length, incomeOnly ? 6 : 9)}
                    <tr>
                      <td>
                        <div className="sap-person">
                          <span className="sap-avatar">{initials(r.e.fullName)}</span>
                          <div>
                            <strong>{r.e.fullName}</strong>
                            <div className="sap-meta">
                              <span className="sap-tag" style={tagStyle(k)}>{typeLabel(r.e)}</span>
                              {r.e.position}
                            </div>
                          </div>
                        </div>
                      </td>
                      {!incomeOnly && <>
                        <td className="sap-num" style={{ color: STATUS_COLOR.keldi }}>{r.keldi}</td>
                        <td className="sap-num" style={{ color: STATUS_COLOR.kech }}>{r.kech}</td>
                        <td className="sap-num" style={{ color: STATUS_COLOR.kelmagan }}>{r.kelmagan}</td>
                      </>}
                      <td className="sap-num">{r.base ? money(r.base, r.cur) : <span className="sap-muted">belgilanmagan</span>}</td>
                      <td className="sap-num">{r.tax ? money(r.tax, r.cur) : <span className="sap-muted">—</span>}</td>
                      <td className="sap-num">{r.share > 0 ? money(r.share, r.cur) : <span className="sap-muted">—</span>}</td>
                      <td className="sap-num sap-net">{money(r.net, r.cur)}</td>
                      <td>
                        {canPay && (
                          <button type="button" className="admin-icon-btn sm" title="Oylikni o‘zgartirish" onClick={() => setSalaryFor(r.e)}>
                            <Pencil size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                    </Fragment>
                    );
                  })}
                </tbody>
                {periodRows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td>Jami (soʻm)</td>
                      {!incomeOnly && <td colSpan={3} />}
                      <td className="sap-num">{money(periodTotals.base)}</td>
                      <td className="sap-num">{money(periodTotals.tax)}</td>
                      <td className="sap-num">{money(periodTotals.share)}</td>
                      <td className="sap-num sap-net">{money(periodTotals.net)}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
          <p className="sap-note">
            Yakuniy jami: shifokorlar — (oylik − soliq) + ulush; hodimlar — ishlagan kunlar bo‘yicha netto maosh.
            Rubl/USD yozuvlar jamiga kirmaydi.
          </p>
        </>
      )}

      {salaryFor && (
        <SalaryModal
          employeeName={salaryFor.fullName}
          entry={payroll[salaryFor.id]}
          onClose={() => setSalaryFor(null)}
          onSave={(data) => { upsertEntry({ employeeId: salaryFor.id, ...data }); setSalaryFor(null); }}
        />
      )}
    </div>
  );
}

const sapStyles = `
.sap-sub { color: #64748b; font-size: 13px; margin: 4px 0 0; }
.sap-tabs-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.sap-filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.sap-daybar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
.sap-dayname { margin-left: 6px; min-width: 150px; }
.sap-yearpick { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; font-size: 12px; color: #64748b; }
.sap-warn { color: #b45309; font-size: 12px; }
.sap-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin-bottom: 12px; }
.sap-kpi { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; }
.sap-kpi small { display: block; color: #64748b; font-size: 11px; text-transform: uppercase; letter-spacing: .4px; }
.sap-kpi strong { display: block; font-size: 16px; margin-top: 2px; color: #0f172a; white-space: nowrap; }
.sap-green strong { color: #059669; } .sap-amber strong { color: #d97706; } .sap-red strong { color: #dc2626; } .sap-indigo strong { color: #4f46e5; }
.sap-final { border-color: #4f46e5; background: #eef2ff; }
.sap-card { padding: 0; }
.sap-card .admin-table-wrap { overflow-x: auto; }
.sap-table { font-size: 13px; }
.sap-table th, .sap-table td { padding: 8px 8px; vertical-align: middle; }
.sap-table th { white-space: nowrap; }
.sap-num { text-align: left; white-space: nowrap; }
.sap-net { font-weight: 700; color: #0f172a; }
.sap-muted { color: #94a3b8; }
.sap-empty { text-align: center; color: #94a3b8; padding: 24px; }
.sap-meta { font-size: 11px; color: #64748b; margin-top: 2px; display: flex; gap: 6px; align-items: center; white-space: normal; }
.sap-person { display: flex; gap: 8px; align-items: center; }
.sap-avatar { width: 30px; height: 30px; border-radius: 50%; background: #eef2ff; color: #4f46e5; display: grid; place-items: center; font-size: 11px; font-weight: 700; flex-shrink: 0; }
.sap-tag { font-size: 10px; padding: 1px 6px; border-radius: 999px; font-weight: 600; }
.sap-tag-doc { background: #ecfdf5; color: #047857; }
.sap-tag-staff { background: #eff6ff; color: #1d4ed8; }
.sap-mark { display: flex; gap: 4px; align-items: center; }
.sap-mark button { border: 1px solid #e2e8f0; background: #fff; color: #475569; font-size: 12px; font-weight: 600; padding: 4px 9px; border-radius: 7px; cursor: pointer; }
.sap-mark button:hover:not(:disabled) { border-color: var(--c); color: var(--c); }
.sap-mark button.is-on { background: var(--c); border-color: var(--c); color: #fff; }
.sap-mark button:disabled { opacity: .55; cursor: default; }
.sap-clear { border: 0 !important; padding: 3px !important; color: #94a3b8 !important; background: transparent !important; }
.sap-note { color: #64748b; font-size: 12px; margin-top: 10px; }
`;
