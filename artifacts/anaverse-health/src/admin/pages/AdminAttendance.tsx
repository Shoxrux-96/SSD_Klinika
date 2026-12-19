import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { CalendarCheck, Search, Users, Clock, XCircle, Wallet } from 'lucide-react';
import { useEmployees } from '../store';
import { registerRefetcher } from '../realtime';
import { useAuth } from '../../auth/AuthContext';
import {
  useAttendance, setAttendance, salaryInRange, dailyRateFor, workingDaysInMonth,
  INCOME_TAX, getTaxConfig, setTaxConfig, type AttendanceStatus,
} from '../attendanceStore';
import { usePagination, TablePagination } from '../components/TablePagination';
import { TYPE_OPTIONS, typeKeyFor } from './EmployeeList';
import { CalendarField } from '../../components/ui/CalendarField';

// Soliq stavkasi maydoni: yozilgan son 0,6 s dan keyin (yoki Enter/blur) avtomatik saqlanadi;
// boshqa qurilmadan kelgan yangi qiymat (real-time) kiritilmayotgan paytda o'zi yangilanadi.
function TaxRateInput({ rate, disabled, onCommit }: { rate: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [txt, setTxt] = useState(String(rate));
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setTxt(String(rate)); }, [rate, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      // Bo'sh yoki noto'g'ri qiymat saqlanmaydi (tasodifan 0% bo'lib qolmasin).
      const n = Number(txt.replace(',', '.'));
      if (txt.trim() === '' || !Number.isFinite(n)) { setDirty(false); return; }
      onCommit(Math.min(50, Math.max(0, n))); setDirty(false);
    }, 600);
    return () => clearTimeout(t);
  }, [txt, dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input type="number" min={0} max={50} step={0.5} value={txt} disabled={disabled}
      onChange={(e) => { setTxt(e.target.value); setDirty(true); }}
      style={{ width: 64, padding: '4px 6px', border: '1px solid #cbd5e1', borderRadius: 6 }} />
  );
}

function fmtSom(n: number) {
  return new Intl.NumberFormat('ru-RU').format(Math.round(n)) + " soʻm";
}

function toYM(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

const UZ_MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const DOW_MON_FIRST = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
function monthLabel(ym: string) { const [y, m] = ym.split('-').map(Number); return `${UZ_MONTHS[m - 1]} ${y}`; }
function shiftMonth(ym: string, delta: number) { const [y, m] = ym.split('-').map(Number); return toYM(new Date(y, m - 1 + delta, 1)); }
function shiftYear(ym: string, delta: number) { const [y, m] = ym.split('-').map(Number); return `${y + delta}-${String(m).padStart(2, '0')}`; }

function daysInMonth(ym: string): string[] {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const out: string[] = [];
  for (let d = 1; d <= last; d++) {
    out.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

function dowShort(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return ['Ya','Du','Se','Ch','Pa','Ju','Sh'][dow];
}

const LABEL: Record<AttendanceStatus, string> = {
  keldi: '✓',
  kech: 'K',
  kelmagan: '✗',
};
const TITLE: Record<AttendanceStatus, string> = {
  keldi: 'Keldi',
  kech: 'Kech kelgan',
  kelmagan: 'Kelmagan',
};
const COLOR: Record<AttendanceStatus, string> = {
  keldi: '#10b981',
  kech: '#f59e0b',
  kelmagan: '#ef4444',
};
const SOFT: Record<AttendanceStatus, string> = {
  keldi: '#ecfdf5',
  kech: '#fffbeb',
  kelmagan: '#fef2f2',
};

// ---- Payroll mini-API ----
type PayrollEntry = {
  employeeId: string;
  baseSalary: number;
  currency: 'som' | 'rubl' | 'dollar';
  note?: string;
  _rowId?: string;
};
async function payrollApi<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  if (res.status === 204) return undefined as T;
  const txt = await res.text(); return txt ? (JSON.parse(txt) as T) : (undefined as T);
}
function parseNote(s: string | null | undefined): { currency?: 'som' | 'rubl' | 'dollar'; note?: string } {
  if (!s) return {};
  try { const o = JSON.parse(s); return typeof o === 'object' ? o : { note: s }; } catch { return { note: s }; }
}
let payrollState: Record<string, PayrollEntry> = {};
const pListeners = new Set<() => void>();
function pEmit() { pListeners.forEach((l) => l()); }
function pSub(l: () => void) { pListeners.add(l); return () => pListeners.delete(l); }
function pRoleFromToken(): string | null {
  try {
    const t = typeof window !== 'undefined' ? window.localStorage?.getItem('ssd:auth:token') : null;
    if (!t) return null;
    let p = t.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!p) return null;
    while (p.length % 4) p += '=';
    return JSON.parse(atob(p))?.role ?? null;
  } catch { return null; }
}
let hydrated = false;
async function hydrate(force = false) {
  if ((hydrated && !force) || typeof window === 'undefined') return;
  hydrated = true;
  try {
    // Moliya/admin — barcha payroll'lar; boshqa rollar to'g'ridan-to'g'ri o'zinikini (/payrolls/me).
    const role = pRoleFromToken();
    // /payrolls (barcha) — admin, kassir, registrator (RBAC FINANCE_PLUS_REG); boshqalar o'zinikini.
    const canAll = role === 'admin' || role === 'kassir' || role === 'registrator';
    const rows = canAll
      ? await payrollApi<any[]>('/payrolls').catch(() => payrollApi<any[]>('/payrolls/me'))
      : await payrollApi<any[]>('/payrolls/me').catch(() => []);
    const next: Record<string, PayrollEntry> = {};
    for (const r of rows) {
      const n = parseNote(r.notes);
      next[r.employeeId] = {
        employeeId: r.employeeId,
        baseSalary: r.baseSalary ?? 0,
        currency: n.currency ?? 'som',
        note: n.note,
        _rowId: r.id,
      };
    }
    payrollState = next; pEmit();
  } catch (e) { console.error('payrolls hydrate failed', e); }
}
function usePayroll() {
  useEffect(() => {
    hydrate();
    // Real-time: maosh/baza o'zgarganda barcha sahifalarda yangilansin.
    return registerRefetcher(() => hydrate(true));
  }, []);
  return useSyncExternalStore(pSub, () => payrollState, () => payrollState);
}
async function upsertBase(employeeId: string, baseSalary: number) {
  const existing = payrollState[employeeId];
  const body = {
    employeeId,
    period: new Date().toISOString().slice(0, 7),
    baseSalary: Math.round(baseSalary) || 0,
    bonus: 0, deduction: 0,
    total: Math.round(baseSalary) || 0,
    status: 'kutilmoqda',
    notes: JSON.stringify({ currency: existing?.currency ?? 'som', note: existing?.note ?? '' }),
  };
  if (existing?._rowId) {
    await payrollApi(`/payrolls/${existing._rowId}`, { method: 'PATCH', body: JSON.stringify(body) });
    payrollState = { ...payrollState, [employeeId]: { ...(existing as PayrollEntry), baseSalary } };
  } else {
    const row = await payrollApi<any>('/payrolls', { method: 'POST', body: JSON.stringify(body) });
    payrollState = { ...payrollState, [employeeId]: {
      employeeId, baseSalary, currency: 'som', _rowId: row.id,
    } };
  }
  pEmit();
}

// Oylik maosh ko'rinishi — HAMMA sahifada va HAMMA rol uchun bir xil qoida:
// maosh davomatga bog'liq (kunlik stavka × kelgan/kech kelgan kun). Kelmagan kun uchun maosh yozilmaydi.
function salaryView(emp: { id: string; category?: string }, gross: number, from: string, to: string) {
  return salaryInRange(emp.id, gross, from, to);
}

export function AdminAttendance({ title = 'Davomat', selfOnly = false }: { title?: string; selfOnly?: boolean } = {}) {
  const { user } = useAuth();
  // Davomatni admin, registrator va kassir belgilaydi.
  const canEdit = !selfOnly && (user?.role === 'admin' || user?.role === 'registrator' || user?.role === 'kassir');
  const canEditSalary = user?.role === 'admin'; // oylik maoshni faqat admin tahrirlaydi (RBAC: /payrolls yozish — FINANCE)
  const canViewAll = canEdit;
  const allEmployees = useEmployees().filter((e) => !e.archived && e.role !== 'admin');
  const SALARY_ROLES = new Set(['registrator', 'kassir', 'hamshira', 'hodim']);
  // Faqat o'zini ko'radigan rollar (shifokor, laborant, hamshira, texnik, ...) uchun barcha xodimlar ichidan o'zi topiladi.
  const employees = !canEdit ? allEmployees : allEmployees.filter((e) => SALARY_ROLES.has(e.role ?? ''));
  const records = useAttendance();
  const payroll = usePayroll();

  const [month, setMonth] = useState(toYM(new Date()));
  const [query, setQuery] = useState('');
  // Rol bo'yicha filtr: 'all' yoki TYPE_OPTIONS kaliti (shifokor, laborant, hamshira, kassir, ...)
  const [filter, setFilter] = useState<string>('all');
  const [localBase, setLocalBase] = useState<Record<string, string>>({});
  const [picker, setPicker] = useState<{ employeeId: string; date: string; x: number; y: number } | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!picker) return;
    const close = () => setPicker(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [picker]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const days = useMemo(() => daysInMonth(month), [month]);
  const from = days[0];
  const to = days[days.length - 1];
  const wd = workingDaysInMonth(month);

  const recMap = useMemo(() => {
    const m = new Map<string, AttendanceStatus>();
    for (const r of records) {
      if (r.date >= from && r.date <= to) m.set(`${r.employeeId}|${r.date}`, r.status);
    }
    return m;
  }, [records, from, to]);

  // Admin/registrator barcha hodimlarni ko'radi; boshqa rol (shifokor, laborant...) — faqat o'zini
  const onlyMine = !canViewAll;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return employees
      .filter((e) => (onlyMine ? (e.id === user?.id || e.fullName === user?.fullName) : true))
      .filter((e) => (onlyMine || filter === 'all') ? true : typeKeyFor(e.category, e.role) === filter)
      .filter((e) => !q || e.fullName.toLowerCase().includes(q) || e.position.toLowerCase().includes(q));
  }, [employees, filter, query, onlyMine, user]);

  const pg = usePagination(filtered, [filter, query, filtered.length]);

  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const nowLabel = `${today} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const filteredIds = useMemo(() => new Set(filtered.map((e) => e.id)), [filtered]);

  // Barcha vaqt bo'yicha (tepadagi katta raqam)
  const allTimeStats = useMemo(() => {
    let keldi = 0, kech = 0, kelmagan = 0;
    for (const r of records) {
      if (!filteredIds.has(r.employeeId)) continue;
      if (r.status === 'keldi') keldi++;
      else if (r.status === 'kech') kech++;
      else if (r.status === 'kelmagan') kelmagan++;
    }
    return { keldi, kech, kelmagan };
  }, [records, filteredIds]);


  // Oylik umumiy netto
  const monthTotal = useMemo(() => {
    let total = 0;
    for (const e of filtered) {
      const gross = payroll[e.id]?.baseSalary ?? 0;
      if (!gross) continue;
      total += salaryView(e, gross, from, to).net;
    }
    return total;
  }, [filtered, payroll, from, to, records]);

  function openPicker(e: React.MouseEvent<HTMLButtonElement>, employeeId: string, date: string) {
    e.stopPropagation();
    if (date !== today) return;
    const cur = recMap.get(`${employeeId}|${date}`);
    if (cur) return;
    const r = e.currentTarget.getBoundingClientRect();
    setPicker({ employeeId, date, x: r.left + r.width / 2, y: r.top });
  }
  function choose(status: AttendanceStatus) {
    if (!picker) return;
    setAttendance(picker.employeeId, picker.date, status);
    setPicker(null);
  }

  return (
    <div className="admin-page att-page">
      <style>{attStyles}</style>

      <div className="admin-page-head">
        <div>
          <h1>{title} {!canEdit && <small style={{ fontSize: 12, fontWeight: 500, color: '#64748b', background: '#f1f5f9', padding: '3px 10px', borderRadius: 999, marginLeft: 8, verticalAlign: 'middle' }}>Faqat koʻrish</small>}</h1>
          <p className="att-sub">
            {canEdit ? (
              <>Faqat <strong>bugungi kun</strong> uchun belgilash mumkin · <Clock size={12} style={{ verticalAlign: '-2px' }} /> {nowLabel}</>
            ) : (
              <>Davomatni <strong>admin</strong>, <strong>registrator</strong> va <strong>kassir</strong> belgilaydi. Siz faqat oʻz davomatingizni koʻrishingiz mumkin. Kelmagan kun uchun oylik yozilmaydi.</>
            )}
          </p>
        </div>
        <div className="admin-page-actions att-nav">
          <button type="button" className="att-nav-btn" title="Oldingi yil" onClick={() => setMonth(shiftYear(month, -1))}>«</button>
          <button type="button" className="att-nav-btn" title="Oldingi oy" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <CalendarField className="admin-input" mode="month" value={month}
            onChange={(v) => setMonth(v || toYM(new Date()))} />
          <button type="button" className="att-nav-btn" title="Keyingi oy" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
          <button type="button" className="att-nav-btn" title="Keyingi yil" onClick={() => setMonth(shiftYear(month, 1))}>»</button>
          <button type="button" className="att-nav-today" onClick={() => setMonth(toYM(new Date()))}>Bugun</button>
        </div>
      </div>

      {/* KPI kartochkalar */}
      <div className="att-kpis">
        <div className="att-kpi">
          <div className="att-kpi-ico" style={{ background: '#eef2ff', color: '#4f46e5' }}><Users size={16} /></div>
          <div>
            <small>Hodimlar</small>
            <strong>{filtered.length}</strong>
          </div>
        </div>
        <div className="att-kpi att-kpi-green">
          <div className="att-kpi-ico" style={{ background: SOFT.keldi, color: COLOR.keldi }}><span style={{ fontSize: 14, fontWeight: 800 }}>✓</span></div>
          <div>
            <small>Keldi (jami)</small>
            <strong>{allTimeStats.keldi}</strong>
          </div>
        </div>
        <div className="att-kpi att-kpi-amber">
          <div className="att-kpi-ico" style={{ background: SOFT.kech, color: COLOR.kech }}><span style={{ fontSize: 14, fontWeight: 800 }}>K</span></div>
          <div>
            <small>Kech kelgan (jami)</small>
            <strong>{allTimeStats.kech}</strong>
          </div>
        </div>
        <div className="att-kpi att-kpi-red">
          <div className="att-kpi-ico" style={{ background: SOFT.kelmagan, color: COLOR.kelmagan }}><XCircle size={14} /></div>
          <div>
            <small>Kelmagan (jami)</small>
            <strong>{allTimeStats.kelmagan}</strong>
          </div>
        </div>
        <div className="att-kpi">
          <div className="att-kpi-ico" style={{ background: '#f0fdf4', color: '#15803d' }}><Wallet size={16} /></div>
          <div>
            <small>Oylik netto (jami)</small>
            <strong>{fmtSom(monthTotal)}</strong>
          </div>
        </div>
      </div>

      {/* Kalendar ko'rinishi — faqat o'zini ko'radigan rollar uchun (shifokor, kassir...) */}
      {onlyMine && (() => {
        const emp = filtered[0];
        if (!emp) {
          return (
            <section className="admin-card att-cal-card">
              <div className="att-empty">Sizning xodim profilingiz topilmadi — administrator bilan bogʻlaning.</div>
            </section>
          );
        }
        const gross = payroll[emp.id]?.baseSalary ?? 0;
        const noSalary = gross <= 0; // oylik 0 (ulush asosida ishlaydi yoki belgilanmagan)
        const s = salaryView(emp, gross, from, to);
        let keldi = 0, kech = 0, kelmagan = 0;
        for (const dd of days) {
          const st = recMap.get(`${emp.id}|${dd}`);
          if (st === 'keldi') keldi++;
          else if (st === 'kech') kech++;
          else if (st === 'kelmagan') kelmagan++;
        }
        const rateNet = dailyRateFor(gross, month);
        const [yy, mm] = month.split('-').map(Number);
        const lead = (new Date(yy, mm - 1, 1).getDay() + 6) % 7; // Dushanbadan boshlab bo'sh kataklar
        return (
          <section className="admin-card att-cal-card">
            <div className="att-cal-head">
              <div className="att-cal-emp">
                <div className="att-ava">{emp.fullName.trim().charAt(0).toUpperCase()}</div>
                <div><strong className="att-emp-name">{emp.fullName}</strong><div className="att-emp-pos">{emp.position}</div></div>
              </div>
              <div className="att-cal-title">{monthLabel(month)}</div>
            </div>
            <div className="att-cal-body">
              <div className="att-cal-grid">
                {DOW_MON_FIRST.map((w) => <div key={w} className="att-cal-dow">{w}</div>)}
                {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} className="att-cal-cell is-blank" />)}
                {days.map((dd) => {
                  const st = recMap.get(`${emp.id}|${dd}`);
                  const isToday = dd === today;
                  return (
                    <div key={dd} className={`att-cal-cell ${st ? `is-${st}` : ''} ${isToday ? 'is-today' : ''}`} title={st ? `${dd} — ${TITLE[st]}` : dd}>
                      <span className="att-cal-dnum">{Number(dd.slice(8))}</span>
                      {st && <span className="att-cal-badge">{TITLE[st]}</span>}
                      {st && gross > 0 && <span className="att-cal-amt">{st === 'kelmagan' ? '0' : new Intl.NumberFormat('ru-RU').format(Math.round(rateNet))}</span>}
                    </div>
                  );
                })}
              </div>
              <aside className="att-cal-side">
                <div className="att-cal-side-title">Shu oy koʻrsatkichlari</div>
                <div className="att-cal-side-stat" style={{ background: SOFT.keldi }}>
                  <span className="att-cal-side-dot" style={{ background: COLOR.keldi }} />
                  <small>Keldi</small><strong style={{ color: COLOR.keldi }}>{keldi}</strong>
                </div>
                <div className="att-cal-side-stat" style={{ background: SOFT.kech }}>
                  <span className="att-cal-side-dot" style={{ background: COLOR.kech }} />
                  <small>Kech kelgan</small><strong style={{ color: COLOR.kech }}>{kech}</strong>
                </div>
                <div className="att-cal-side-stat" style={{ background: SOFT.kelmagan }}>
                  <span className="att-cal-side-dot" style={{ background: COLOR.kelmagan }} />
                  <small>Kelmagan</small><strong style={{ color: COLOR.kelmagan }}>{kelmagan}</strong>
                </div>
                <div className="att-cal-side-div" />
                <div className="att-cal-side-row"><small>Ishlagan kunlar</small><strong>{s.worked}{s.late > 0 ? ` (kech: ${s.late})` : ''}</strong></div>
                {noSalary && <div className="att-cal-side-note">Sizga oylik maosh belgilanmagan (ish ulushi asosida ishlaysiz) — maosh 0 so'm. Davomat faqat ma'lumot uchun.</div>}
                <div className="att-cal-side-row"><small>Kunlik stavka (netto)</small><strong>{gross > 0 ? fmtSom(rateNet) : '—'}</strong></div>
                <div className="att-cal-side-row"><small>Oylik (brutto)</small><strong>{gross > 0 ? fmtSom(gross) : '—'}</strong></div>
                <div className="att-cal-side-row"><small>Jami oylik (netto)</small><strong className="att-netto">{fmtSom(s.net)}</strong></div>
                {!noSalary && <div className="att-cal-side-note">{s.worked} kun × {gross > 0 ? fmtSom(rateNet) : '0'} = {fmtSom(s.net)}. Kelmagan {kelmagan} kun uchun oylik yozilmaydi.</div>}
              </aside>
            </div>
          </section>
        );
      })()}

      {/* Toolbar + to'liq jadval — admin/registrator (ko'p xodim, belgilash) uchun */}
      {!onlyMine && (
      <section className="admin-card att-card">
        <div className="att-toolbar">
          {!onlyMine && (
          <div className="admin-search att-search">
            <Search size={14} />
            <input placeholder="Ism yoki lavozim..." value={query}
              onChange={(e) => setQuery(e.target.value)} />
          </div>
          )}
          {!onlyMine && (
          <select className="admin-input att-role-select" value={filter}
            onChange={(e) => setFilter(e.target.value)} style={{ minWidth: 170 }}>
            <option value="all">Barcha rollar</option>
            {TYPE_OPTIONS.filter((o) => SALARY_ROLES.has(o.key)).map((o) => (
              <option key={o.key} value={o.key}>{o.label}</option>
            ))}
          </select>
          )}
        {canEditSalary && (() => {
          const tc = getTaxConfig();
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#fff', border: '1px solid #cbd5e1', borderRadius: 8, padding: '0 10px', height: 36, fontSize: 13, whiteSpace: 'nowrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 600 }}>
                <input type="checkbox" checked={tc.enabled} onChange={(e) => setTaxConfig({ ...tc, enabled: e.target.checked })} />
                Daromad solig'i
              </label>
              <TaxRateInput rate={tc.rate} disabled={!tc.enabled} onCommit={(v) => setTaxConfig({ ...tc, rate: v })} />
              <span>%</span>
              <span style={{ color: tc.enabled && tc.rate > 0 ? '#64748b' : '#16a34a' }}>{tc.enabled && tc.rate > 0 ? 'olinadi' : 'olinmaydi'}</span>
            </div>
          );
        })()}
          <div className="att-legend">
            <span className="att-legend-item"><i style={{ background: COLOR.keldi }} /> Keldi</span>
            <span className="att-legend-item"><i style={{ background: COLOR.kech }} /> Kech</span>
            <span className="att-legend-item"><i style={{ background: COLOR.kelmagan }} /> Kelmagan</span>
            <span className="att-legend-item att-legend-muted">Shu oy ish kunlari: <strong>{wd}</strong></span>
          </div>
        </div>

        <div className="att-table-wrap">
          <table className="att-table" style={{ minWidth: Math.max(1200, 440 + days.length * 38) }}>
            <thead>
              <tr>
                <th className="att-sticky-left">Hodim</th>
                <th className="att-th-num">Oylik (brutto)</th>
                <th className="att-th-num att-th-muted">Soliq ({+(INCOME_TAX * 100).toFixed(1)}%)</th>
                <th className="att-th-num">Kunlik stavka</th>
                {days.map((d) => (
                  <th key={d} className={`att-day-th ${d === today ? 'is-today' : ''}`}>
                    <div className="att-day-num">{d.slice(8)}</div>
                    <div className="att-day-dow">{dowShort(d)}</div>
                  </th>
                ))}
                <th className="att-th-num">Kelgan</th>
                <th className="att-th-num">Oylik (netto)</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr><td colSpan={days.length + 6} className="att-empty">Natija yoʻq</td></tr>
              )}
              {pg.pageRows.map((e) => {
                const entry = payroll[e.id];
                const gross = entry?.baseSalary ?? 0;
                const rate = dailyRateFor(gross, month);
                const s = salaryView(e, gross, from, to);
                const baseStr = localBase[e.id] ?? String(gross || '');
                const initial = e.fullName.trim().charAt(0).toUpperCase();
                return (
                  <tr key={e.id}>
                    <td className="att-sticky-left">
                      <div className="att-emp">
                        <div className="att-ava">{initial}</div>
                        <div>
                          <strong className="att-emp-name">{e.fullName}</strong>
                          <div className="att-emp-pos">{e.position}</div>
                        </div>
                      </div>
                    </td>
                    <td className="att-td-num">
                      {canEditSalary ? (
                        <div className="att-money-input">
                          <input
                            type="number" min={0} value={baseStr}
                            onChange={(ev) => setLocalBase((prev) => ({ ...prev, [e.id]: ev.target.value }))}
                            onBlur={() => {
                              const v = Number(baseStr) || 0;
                              if (v !== gross) upsertBase(e.id, v);
                            }}
                            placeholder="0"
                          />
                          <span>soʻm</span>
                        </div>
                      ) : (
                        <span className="att-brutto-ro">{gross > 0 ? fmtSom(gross) : <span className="att-dim">—</span>}</span>
                      )}
                    </td>
                    <td className="att-td-num att-tax">
                      {gross > 0 ? fmtSom(gross * INCOME_TAX) : <span className="att-dim">—</span>}
                    </td>
                    <td className="att-td-num att-rate">
                      {rate > 0 ? fmtSom(rate) : <span className="att-dim">—</span>}
                    </td>
                    {days.map((d) => {
                      const st = recMap.get(`${e.id}|${d}`);
                      const isToday = d === today;
                      // Hodim qo'shilgan sanadan oldingi kunlar — hisobga olinmaydi.
                      const joinD = new Date(e.addedAt);
                      const joinStr = `${joinD.getFullYear()}-${String(joinD.getMonth() + 1).padStart(2, '0')}-${String(joinD.getDate()).padStart(2, '0')}`;
                      const beforeJoin = d < joinStr;
                      const interactable = canEdit && isToday && !st && !beforeJoin;
                      const title = beforeJoin ? `${d} — hodim hali ishga qo'shilmagan (${joinStr} dan boshlab)` : st
                        ? `${d} — ${TITLE[st]} (qulflangan)`
                        : isToday
                          ? `${d} — belgilash uchun bosing`
                          : d < today ? `${d} — o'tgan kun` : `${d} — kelajak sana`;
                      return (
                        <td key={d} className={`att-day-td ${isToday ? 'is-today' : ''}`}>
                          <button
                            type="button"
                            onClick={(ev) => openPicker(ev, e.id, d)}
                            disabled={!interactable}
                            title={title}
                            className={`att-cell ${st ? `is-${st}` : ''} ${isToday && !st ? 'is-today-empty' : ''} ${!isToday && !st ? 'is-dim' : ''}`}
                          >
                            {st ? LABEL[st] : (isToday ? '+' : '')}
                          </button>
                        </td>
                      );
                    })}
                    <td className="att-td-num">
                      <span className="att-worked">{s.worked} <small>kun</small></span>
                      {s.late > 0 && <span className="att-late-bubble">K: {s.late}</span>}
                    </td>
                    <td className="att-td-num att-netto">{fmtSom(s.net)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <TablePagination {...pg} />
        </div>

        <div className="att-foot">
          <CalendarCheck size={14} />{' '}
          <span>Formula: <code>netto = brutto × (1 − {+(INCOME_TAX * 100).toFixed(1)}%)</code> · <code>kunlik stavka = netto ÷ ish kunlari</code> · <code>oylik = stavka × (keldi + kech)</code></span>
        </div>
      </section>
      )}

      {/* Status picker popover */}
      {picker && (
        <div
          onClick={(ev) => ev.stopPropagation()}
          className="att-picker"
          style={{ left: picker.x, top: picker.y - 10 }}
        >
          {(['keldi','kech','kelmagan'] as AttendanceStatus[]).map((s) => (
            <button key={s} type="button" onClick={() => choose(s)}
              className="att-picker-btn"
              style={{ background: COLOR[s] }}>
              <span className="att-picker-glyph">{LABEL[s]}</span>
              <span>{TITLE[s]}</span>
            </button>
          ))}
          <span className="att-picker-arrow" />
        </div>
      )}
    </div>
  );
}

const attStyles = `
@media (max-width: 520px) {
  .att-cal-body { gap: 12px; }
  .att-cal-grid { flex: 1 1 100%; min-width: 0; gap: 3px; }
  .att-cal-cell { min-width: 0; padding: 3px 2px; overflow: hidden; }
  .att-cal-badge { display: none; }
  .att-cal-amt { font-size: 8.5px; }
  .att-cal-card { padding-left: 10px; padding-right: 10px; }
}
.att-cal-amt { font-size: 10.5px; font-weight: 700; margin-top: 2px; opacity: .85; font-variant-numeric: tabular-nums; }
.att-cal-side-note { margin-top: 8px; font-size: 11.5px; color: #64748b; line-height: 1.4; }
.att-page { --brand: #4f46e5; }
.att-sub { color: #64748b; margin-top: 2px; }
.att-sub strong { color: #0f172a; }

/* KPI row */
.att-kpis {
  display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  margin: 12px 0 14px;
}
.att-kpi {
  display: flex; align-items: center; gap: 10px;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 12px 14px;
  box-shadow: 0 1px 2px rgba(15,23,42,.04);
}
.att-kpi small { display: block; color: #64748b; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .4px; }
.att-kpi strong { font-size: 18px; color: #0f172a; }
.att-kpi-sub { display: block; font-size: 11.5px; font-weight: 600; color: #64748b; margin-top: 1px; }
.att-kpi-ico {
  width: 34px; height: 34px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
}

/* Card */
.att-card { padding: 0; overflow: hidden; }
.att-toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 12px 14px; border-bottom: 1px solid #eef2f7; background: #fafbfc;
}
.att-search { min-width: 240px; }
.att-tabs { display: inline-flex; background: #f1f5f9; padding: 3px; border-radius: 10px; gap: 2px; }
.att-tab {
  border: none; background: transparent; padding: 6px 12px; border-radius: 8px;
  font-size: 13px; font-weight: 600; color: #475569; cursor: pointer;
}
.att-tab.is-active { background: #fff; color: #0f172a; box-shadow: 0 1px 3px rgba(15,23,42,.08); }
.att-legend { margin-left: auto; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; font-size: 12px; color: #475569; }
.att-legend-item { display: inline-flex; align-items: center; gap: 6px; }
.att-legend-item i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
.att-legend-muted { color: #94a3b8; }
.att-legend-muted strong { color: #0f172a; }

/* Table */
.att-table-wrap { overflow-x: auto; }
.att-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }
.att-table thead th {
  position: sticky; top: 0; background: #f8fafc; z-index: 3;
  text-align: left; padding: 10px 10px; font-size: 11px; font-weight: 700;
  color: #64748b; text-transform: uppercase; letter-spacing: .4px;
  border-bottom: 1px solid #e2e8f0;
}
.att-table tbody td { padding: 10px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
.att-table tbody tr:hover td { background: #fafbff; }
.att-th-num { text-align: left; }
.att-th-muted { color: #94a3b8; }
.att-td-num { text-align: left; font-variant-numeric: tabular-nums; }

/* Sticky left column */
.att-sticky-left { position: sticky; left: 0; background: #fff; z-index: 2; min-width: 220px; }
.att-table thead .att-sticky-left { z-index: 4; background: #f8fafc; }
.att-table tbody tr:hover .att-sticky-left { background: #fafbff; }

/* Day headers */
.att-day-th { text-align: center !important; padding: 6px 4px !important; min-width: 36px; }
.att-day-th.is-today { background: #eef2ff !important; color: var(--brand) !important; }
.att-day-num { font-size: 12px; font-weight: 700; color: #0f172a; }
.att-day-th.is-today .att-day-num { color: var(--brand); }
.att-day-dow { font-size: 9px; color: #94a3b8; text-transform: uppercase; letter-spacing: .3px; margin-top: 2px; }

/* Day cell */
.att-day-td { text-align: center; padding: 4px !important; }
.att-day-td.is-today { background: #f5f7ff; }
.att-cell {
  width: 30px; height: 30px; border-radius: 8px; border: 1px solid transparent;
  background: transparent; color: #cbd5e1; font-weight: 700; font-size: 12px;
  cursor: pointer; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  transition: transform .08s ease, box-shadow .12s ease;
}
.att-cell:disabled { cursor: not-allowed; }
.att-cell.is-keldi    { background: ${COLOR.keldi}; color: #fff; border-color: ${COLOR.keldi}; box-shadow: 0 1px 2px rgba(16,185,129,.35); }
.att-cell.is-kech     { background: ${COLOR.kech};  color: #fff; border-color: ${COLOR.kech};  box-shadow: 0 1px 2px rgba(245,158,11,.35); }
.att-cell.is-kelmagan { background: ${COLOR.kelmagan}; color: #fff; border-color: ${COLOR.kelmagan}; box-shadow: 0 1px 2px rgba(239,68,68,.35); }
.att-cell.is-today-empty {
  background: #fff; color: var(--brand); border: 1.5px dashed #a5b4fc;
}
.att-cell.is-today-empty:hover { transform: scale(1.06); box-shadow: 0 2px 6px rgba(79,70,229,.15); }
.att-cell.is-dim { background: #f8fafc; border-color: transparent; color: transparent; }

/* Employee display */
.att-emp { display: flex; align-items: center; gap: 10px; }
.att-ava {
  width: 32px; height: 32px; border-radius: 50%;
  background: linear-gradient(135deg, #e0e7ff, #c7d2fe);
  color: #4338ca; font-weight: 800; font-size: 13px;
  display: inline-flex; align-items: center; justify-content: center;
}
.att-emp-name { color: #0f172a; font-size: 13px; }
.att-emp-pos { color: #64748b; font-size: 11px; margin-top: 1px; }

/* Money input */
.att-money-input {
  display: inline-flex; align-items: center; gap: 4px;
  background: #fff; border: 1px solid #e2e8f0; border-radius: 8px;
  padding: 2px 8px 2px 6px;
}
.att-money-input:focus-within { border-color: var(--brand); box-shadow: 0 0 0 3px rgba(79,70,229,.12); }
.att-money-input input {
  width: 110px; border: none; outline: none; text-align: right;
  padding: 5px 2px; font-size: 13px; font-variant-numeric: tabular-nums;
  background: transparent;
}
.att-money-input span { font-size: 11px; color: #94a3b8; font-weight: 600; }

.att-brutto-ro { color: #0f172a; font-weight: 600; font-variant-numeric: tabular-nums; }

/* Oy/yil navigatsiyasi */
.att-nav { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.att-nav-btn {
  width: 32px; height: 32px; border: 1px solid #e2e8f0; background: #fff;
  border-radius: 8px; cursor: pointer; font-size: 16px; line-height: 1; color: #334155; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center;
}
.att-nav-btn:hover { background: #f8fafc; border-color: #cbd5e1; }
.att-nav-today {
  height: 32px; padding: 0 12px; border: 1px solid #e2e8f0; background: #fff;
  border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 600; color: var(--brand);
}
.att-nav-today:hover { background: #eef2ff; border-color: #c7d2fe; }

/* Kalendar ko'rinishi */
.att-cal-card { padding: 16px 18px; }
.att-cal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
.att-cal-emp { display: flex; align-items: center; gap: 10px; }
.att-cal-title { font-size: 19px; font-weight: 800; color: #0f172a; }
.att-cal-body { display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap; }
.att-cal-grid { flex: 1 1 420px; display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; max-width: 700px; }

/* Kalendar yonidagi bo'sh joydagi panel */
.att-cal-side { flex: 1 1 210px; min-width: 200px; max-width: 300px; display: flex; flex-direction: column; gap: 8px; }
.att-cal-side-title { font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: .4px; margin-bottom: 2px; }
.att-cal-side-stat { display: flex; align-items: center; gap: 9px; padding: 11px 13px; border-radius: 11px; }
.att-cal-side-stat small { flex: 1; font-size: 13px; font-weight: 600; color: #334155; }
.att-cal-side-stat strong { font-size: 20px; font-variant-numeric: tabular-nums; }
.att-cal-side-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.att-cal-side-div { height: 1px; background: #eef2f7; margin: 4px 0; }
.att-cal-side-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; color: #64748b; }
.att-cal-side-row small { font-size: 13px; }
.att-cal-side-row strong { color: #0f172a; font-variant-numeric: tabular-nums; }
.att-cal-dow { text-align: center; font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: .4px; padding-bottom: 2px; }
.att-cal-cell {
  min-height: 52px; border: 1px solid #eef2f7; border-radius: 10px; padding: 5px 6px;
  background: #fff; display: flex; flex-direction: column; gap: 3px;
}
.att-cal-cell.is-blank { border: none; background: transparent; }
.att-cal-dnum { font-size: 13px; font-weight: 700; color: #334155; line-height: 1; }
.att-cal-badge { font-size: 10.5px; font-weight: 700; align-self: flex-start; padding: 1px 7px; border-radius: 999px; white-space: nowrap; line-height: 1.5; }
.att-cal-cell.is-keldi    { background: ${SOFT.keldi};    border-color: #bbf7d0; }
.att-cal-cell.is-keldi    .att-cal-badge { background: ${COLOR.keldi};    color: #fff; }
.att-cal-cell.is-kech     { background: ${SOFT.kech};     border-color: #fde68a; }
.att-cal-cell.is-kech     .att-cal-badge { background: ${COLOR.kech};     color: #fff; }
.att-cal-cell.is-kelmagan { background: ${SOFT.kelmagan}; border-color: #fecaca; }
.att-cal-cell.is-kelmagan .att-cal-badge { background: ${COLOR.kelmagan}; color: #fff; }
.att-cal-cell.is-today { outline: 2px solid var(--brand); outline-offset: -2px; }
.att-cal-cell.is-today .att-cal-dnum { color: var(--brand); }
.att-cal-foot { display: flex; gap: 20px; flex-wrap: wrap; margin-top: 16px; padding-top: 13px; border-top: 1px solid #eef2f7; font-size: 13px; color: #475569; }
.att-cal-foot strong { color: #0f172a; }
@media (max-width: 640px) {
  .att-cal-grid { gap: 4px; max-width: 100%; }
  .att-cal-cell { min-height: 46px; padding: 4px; gap: 2px; }
  .att-cal-badge { font-size: 9px; padding: 1px 5px; }
  .att-cal-dnum { font-size: 12px; }
}

.att-tax { color: #dc2626; }
.att-rate { color: #334155; font-weight: 600; }
.att-netto { color: #15803d; font-weight: 800; font-size: 13.5px; }
.att-dim { color: #cbd5e1; }
.att-worked { font-weight: 600; color: #0f172a; }
.att-worked small { color: #94a3b8; font-weight: 500; margin-left: 2px; }
.att-late-bubble {
  display: inline-block; margin-left: 6px; font-size: 10px;
  background: ${SOFT.kech}; color: ${COLOR.kech};
  padding: 1px 6px; border-radius: 999px; font-weight: 700;
}
.att-empty { text-align: center; padding: 32px !important; color: #94a3b8; }

/* Footer */
.att-foot {
  padding: 10px 14px; border-top: 1px solid #eef2f7; background: #fafbfc;
  font-size: 12px; color: #475569; display: flex; align-items: center; gap: 8px;
}
.att-foot code { background: #eef2ff; color: #3730a3; padding: 1px 6px; border-radius: 4px; font-size: 11.5px; }

/* Picker popover */
.att-picker {
  position: fixed; transform: translate(-50%, -100%);
  background: #fff; border: 1px solid #e2e8f0; border-radius: 12px;
  padding: 6px; display: flex; gap: 6px; z-index: 1000; white-space: nowrap;
  box-shadow: 0 16px 36px rgba(15,23,42,.18);
  animation: att-pop .12s ease-out;
}
@keyframes att-pop {
  from { opacity: 0; transform: translate(-50%, -100%) translateY(4px); }
  to   { opacity: 1; transform: translate(-50%, -100%) translateY(0); }
}
.att-picker-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 12px; border-radius: 8px; border: none; color: #fff;
  font-weight: 700; font-size: 12.5px; cursor: pointer;
  transition: transform .08s ease;
}
.att-picker-btn:hover { transform: translateY(-1px); }
.att-picker-glyph { font-size: 14px; font-weight: 800; }
.att-picker-arrow {
  position: absolute; top: 100%; left: 50%; transform: translateX(-50%);
  width: 0; height: 0;
  border-left: 7px solid transparent; border-right: 7px solid transparent;
  border-top: 7px solid #fff;
  filter: drop-shadow(0 1px 0 #e2e8f0);
}
`;
