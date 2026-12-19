import { Fragment, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Banknote, Calculator, CheckCircle2, ChevronDown, ChevronRight, Edit3,
  Printer, Search, Users, Wallet, X,
} from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { useAuth } from '../../auth/AuthContext';
import { getRate, saveRate, type Rate, type RateMode } from '../referralRates';
import { registerRefetcher } from '../realtime';
import { useAssignments, useEmployees, useServices, makeShareLookup } from '../store';
import {
  useAttendance, salaryInRange, dailyRateFor, INCOME_TAX,
} from '../attendanceStore';
import { useTreatments, useLabTests, labTestDate } from '../clinicalData';
import { useStationaryEarnings, attributeStationaryEarnings } from '../stationaryStore';
import { useNurseJobs } from '../nurseStore';
import { usePaymentRows } from '../paymentsStore';
import {
  treatShareFromPayments, techShareFromPayments, labWorkEarnings, nurseEarnings, labReferralBonus, techReferralBonus, servicePriceSom, DEFAULT_LAB_BONUS, defaultLabBonus,  makeLabContext } from '../earnings';

type Period = 'daily' | 'monthly' | 'yearly';

export type PayrollEntry = {
  employeeId: string;
  baseSalary: number;
  currency: 'som' | 'rubl' | 'dollar';
  // Laboratoriyaga yo'naltirilgan har bir bemor uchun shifokorga beriladigan bonus (so'm).
  // Admin tomonidan har bir shifokorga alohida belgilanadi.
  labBonus?: number;
  techBonus?: number;
  note?: string;
};

async function payrollApi<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  if (res.status === 204) return undefined as T;
  const txt = await res.text(); return txt ? (JSON.parse(txt) as T) : (undefined as T);
}

function parseNote(s: string | null | undefined): { currency?: 'som' | 'rubl' | 'dollar'; note?: string; labBonus?: number; techBonus?: number } {
  if (!s) return {};
  try { const o = JSON.parse(s); return typeof o === 'object' ? o : { note: s }; } catch { return { note: s }; }
}

let payrollState: Record<string, PayrollEntry & { _rowId?: string }> = {};
const listeners = new Set<() => void>();
function emit() { listeners.forEach((l) => l()); }
function sub(l: () => void) { listeners.add(l); return () => listeners.delete(l); }

// JWT token payload'idan rolni o'qiydi (to'g'ri endpointni tanlash uchun). base64url'ni normallaydi.
function payrollRoleFromToken(): string | null {
  try {
    const t = typeof window !== 'undefined' ? window.localStorage?.getItem('ssd:auth:token') : null;
    if (!t) return null;
    let p = t.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!p) return null;
    while (p.length % 4) p += '=';
    return JSON.parse(atob(p))?.role ?? null;
  } catch { return null; }
}

let payrollHydrated = false;
async function hydratePayroll() {
  if (payrollHydrated || typeof window === 'undefined') return;
  payrollHydrated = true;
  try {
    // Moliya/admin — barcha yozuvlarni /payrolls'dan oladi; boshqa rollar to'g'ridan-to'g'ri
    // /payrolls/me (o'zinikini) oladi — keraksiz 403'ni oldini olish uchun.
    const role = payrollRoleFromToken();
    // /payrolls (barcha) — admin, kassir, registrator (RBAC FINANCE_PLUS_REG); boshqalar o'zinikini.
    const canAllPayrolls = role === 'admin' || role === 'kassir' || role === 'registrator';
    const rows = canAllPayrolls
      ? await payrollApi<any[]>('/payrolls').catch(() => payrollApi<any[]>('/payrolls/me'))
      : await payrollApi<any[]>('/payrolls/me').catch(() => []);
    const next: Record<string, PayrollEntry & { _rowId?: string }> = {};
    for (const r of rows) {
      const n = parseNote(r.notes);
      next[r.employeeId] = {
        employeeId: r.employeeId,
        baseSalary: r.baseSalary ?? 0,
        currency: n.currency ?? 'som',
        labBonus: n.labBonus,
        techBonus: n.techBonus,
        note: n.note,
        _rowId: r.id,
      };
    }
    payrollState = next;
    emit();
  } catch (e) { console.error('payrolls hydrate failed', e); }
}

export function usePayroll() {
  useEffect(() => { hydratePayroll(); }, []);
  return useSyncExternalStore(sub, () => payrollState, () => payrollState);
}

// Real-time: oylik yozuvlarini (base maosh/ulush sozlamalari) majburiy qayta yuklaymiz.
registerRefetcher(() => { payrollHydrated = false; hydratePayroll().catch(() => {}); });

export async function upsertEntry(e: PayrollEntry) {
  const existing = payrollState[e.employeeId];
  const body = {
    employeeId: e.employeeId,
    period: new Date().toISOString().slice(0, 7),
    baseSalary: Math.round(e.baseSalary) || 0,
    bonus: 0,
    deduction: 0,
    total: Math.round(e.baseSalary) || 0,
    status: 'kutilmoqda',
    notes: JSON.stringify({ currency: e.currency, labBonus: Math.max(0, Math.round(e.labBonus ?? 0)), techBonus: Math.max(0, Math.round(e.techBonus ?? 0)), note: e.note ?? '' }),
  };
  if (existing?._rowId) {
    await payrollApi(`/payrolls/${existing._rowId}`, { method: 'PATCH', body: JSON.stringify(body) });
    payrollState = { ...payrollState, [e.employeeId]: { ...e, _rowId: existing._rowId } };
  } else {
    const row = await payrollApi<any>('/payrolls', { method: 'POST', body: JSON.stringify(body) });
    payrollState = { ...payrollState, [e.employeeId]: { ...e, _rowId: row.id } };
  }
  emit();
}

function fmtMoney(n: number, cur: 'som' | 'rubl' | 'dollar' = 'som') {
  const sym = cur === 'som' ? "soʻm" : cur === 'rubl' ? 'rubl' : 'USD';
  return `${Math.round(n).toLocaleString('ru-RU')} ${sym}`;
}

function pad(n: number) { return String(n).padStart(2, '0'); }
function ymd(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

function periodRange(period: Period, anchor: string): { from: string; to: string; label: string } {
  // anchor format:
  // daily -> YYYY-MM-DD
  // monthly -> YYYY-MM
  // yearly -> YYYY
  if (period === 'daily') {
    return { from: anchor, to: anchor, label: anchor };
  }
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}`, label: anchor };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31`, label: anchor };
}

function monthsInRange(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

export function AdminPayroll({
  title = 'Oylik maosh va ulushlar',
  subtitle,
  allStaff = false,
}: { title?: string; subtitle?: string; allStaff?: boolean } = {}) {
  const employees = useEmployees().filter((e) => !e.archived && e.role !== 'admin');
  const services = useServices();
  const payroll = usePayroll();
  const attendance = useAttendance();
  const treatments = useTreatments();
  const statEarnRows = useStationaryEarnings();
  const labTests = useLabTests();
  const nurseJobs = useNurseJobs();
  const payments = usePaymentRows();

  const today = new Date();
  const [period, setPeriod] = useState<Period>('monthly');
  const [dailyAnchor, setDailyAnchor] = useState(ymd(today));
  const [monthlyAnchor, setMonthlyAnchor] = useState(`${today.getFullYear()}-${pad(today.getMonth() + 1)}`);
  const [yearlyAnchor, setYearlyAnchor] = useState(String(today.getFullYear()));

  const [tab, setTab] = useState<'medical' | 'service'>('medical');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<15 | 30 | 50>(15);
  const [medPage, setMedPage] = useState(1);
  useEffect(() => { setMedPage(1); }, [query, period, dailyAnchor, monthlyAnchor, yearlyAnchor, pageSize, tab]);

  const anchor = period === 'daily' ? dailyAnchor : period === 'monthly' ? monthlyAnchor : yearlyAnchor;
  const { from, to, label } = useMemo(() => periodRange(period, anchor), [period, anchor]);

  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const assignments = useAssignments();
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  const labCtx = useMemo(() => makeLabContext(employees, services, assignments, treatments as any), [employees, services, assignments, treatments]);

  // Statsionar to'lovlari /transactions da doctorId bilan yoziladi — davolash
  // ulushidan chiqarilmasa statsionar ikki marta hisoblanadi.
  const stationaryIds = useMemo(() => new Set(statEarnRows.map((r) => r.id)), [statEarnRows]);

  const medicalRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return employees
      // allStaff: tizimdagi BARCHA hodim bitta ro'yxatda — har biriga maosh va ulush birgalikda.
      .filter((e) => allStaff || e.category === 'medical' || e.role === 'laborant')
      .filter((e) => !q || e.fullName.toLowerCase().includes(q) || e.position.toLowerCase().includes(q))
      .map((e) => {
        const entry = payroll[e.id];
        const base = entry?.baseSalary ?? 0;
        const cur = entry?.currency ?? 'som';

        // ---- Barcha daromad qismlari ../earnings.ts dagi YAGONA formulalardan ----
        // Davolash ulushi — KASSA TO'LOVI asosida (real tushgan pul).
        const treat = treatShareFromPayments(payments, from, to, e.id, e.fullName, shareFor, stationaryIds, labCtx.ownColumnIds);
        const revenue = treat.revenue;
        const shareAmount = treat.total;
        // Xizmat soni — pul bilan BIR MANBADAN (oldin qabullar soni ko'rsatilardi).
        const serviceCount = treat.count;

        // Xizmat bo'yicha va kun bo'yicha taqsimot — ayni to'lov qatorlaridan.
        const breakdown: Record<string, { count: number; revenue: number; share: number }> = {};
        const byDate: Record<string, { count: number; services: string[]; revenue: number; share: number }> = {};
        for (const r of treat.rows) {
          const b = breakdown[r.serviceName] ?? { count: 0, revenue: 0, share: 0 };
          b.count += 1; b.revenue += r.paid; b.share += r.share;
          breakdown[r.serviceName] = b;
          const d = byDate[r.date] ?? { count: 0, services: [], revenue: 0, share: 0 };
          d.count += 1; d.services.push(r.serviceName); d.revenue += r.paid; d.share += r.share;
          byDate[r.date] = d;
        }

        // Statsionar — API, kassaga to'langan ulush asosida.
        const stat = attributeStationaryEarnings(statEarnRows, from, to, e.id, e.fullName);
        // Laboratoriyaga yo'naltirish bonusi.
        const labRef = labReferralBonus(labTests, from, to, e.id, e.fullName, entry?.labBonus ?? defaultLabBonus(e.role), { treatments: treatments as any[], payments: payments });
        const labBonus = labRef.total, labRefCount = labRef.count;
        // Laborant — o'zi bajargan lab tahlillari.
        const lab = labWorkEarnings(payments, labTests, serviceByName, shareFor, from, to, e.id, e.fullName, labCtx);
        const labWork = lab.total, labWorkCount = lab.count;
        // Hamshira — nurse_jobs.
        const nurse = nurseEarnings(nurseJobs, from, to, e.id, { payments: payments, nurseIds: labCtx.nurseIds, shareFor: shareFor });
        const nurseAmount = nurse.total;
        const tech = techShareFromPayments(payments, services, assignments, from, to, e.id, treatments, labCtx.texnikIds);
        const techShare = tech.total, techWorkCount = tech.count;
        const techRef = techReferralBonus(treatments, from, to, e.id, e.fullName, entry?.techBonus ?? 0);
        const techRefBonus = techRef.total, techRefCount = techRef.count;

        // Maosh — davomat asosida (barcha sahifalarda bir xil).
        const sal = salaryInRange(e.id, base, from, to);
        const baseGross = sal.gross;
        const baseTax = sal.tax;
        const baseProrated = sal.net;
        const total = baseProrated + shareAmount + stat.total + labBonus + labWork + nurseAmount + techShare + techRefBonus;

        return {
          employee: e, entry, base, cur,
          serviceCount,
          revenue, shareAmount,
          stat,
          labBonus, labRefCount,
          labWork, labWorkCount,
          nurseAmount,
          techShare, techWorkCount,
          techRefBonus, techRefCount,
          baseGross, baseTax, baseProrated, total,
          breakdown, byDate,
          stationaryRecords: stat.records,
          treatRows: treat.rows,
          techRows: tech.rows,
        };
      });
  }, [employees, payments, stationaryIds, serviceByName, shareFor, labCtx, payroll, from, to, period, query, treatments, statEarnRows, labTests, nurseJobs, allStaff, attendance]);

  const serviceRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return employees
      .filter((e) => e.category === 'service')
      .filter((e) => !q || e.fullName.toLowerCase().includes(q) || e.position.toLowerCase().includes(q))
      .map((e) => {
        const entry = payroll[e.id];
        const gross = entry?.baseSalary ?? 0;
        const cur = entry?.currency ?? 'som';
        const monthRef = period === 'daily' ? from.slice(0, 7)
                        : period === 'monthly' ? anchor
                        : `${anchor}-01`;
        const rate = dailyRateFor(gross, monthRef);
        const s = salaryInRange(e.id, gross, from, to);

        // ../earnings.ts — medicalRows bilan AYNI formulalar.
        const lab = labWorkEarnings(payments, labTests, serviceByName, shareFor, from, to, e.id, e.fullName, labCtx);
        const nurse = nurseEarnings(nurseJobs, from, to, e.id, { payments: payments, nurseIds: labCtx.nurseIds, shareFor: shareFor });
        const tech = techShareFromPayments(payments, services, assignments, from, to, e.id, treatments, labCtx.texnikIds);
        const labWork = lab.total, labWorkCount = lab.count;
        const nurseAmount = nurse.total;
        const techShare = tech.total, techWorkCount = tech.count;
        const extra = labWork + nurseAmount + techShare;
        return {
          employee: e, entry, gross, cur, rate,
          present: s.present, late: s.late, absent: s.absent,
          workedDays: s.worked,
          tax: s.tax,
          net: s.net,
          labWork, labWorkCount, nurseAmount, techShare, techWorkCount, extra,
          payTotal: s.net + extra,
        };
      });
  }, [employees, payroll, attendance, from, to, query, period, anchor, labTests, serviceByName, shareFor, labCtx, nurseJobs, payments]);

  // Har bir xodimga biriktirilgan (katalogda mavjud) xizmatlar soni.
  const assignedCount = useMemo(() => {
    const ids = new Set(services.map((x) => x.id));
    const m = new Map<string, number>();
    for (const a of assignments) if (ids.has(a.serviceId)) m.set(a.employeeId, (m.get(a.employeeId) ?? 0) + 1);
    return m;
  }, [services, assignments]);
  const medTotals = useMemo(() => medicalRows.reduce((a, r) => ({
    base: a.base + r.baseProrated,
    baseGross: a.baseGross + r.baseGross,
    baseTax: a.baseTax + r.baseTax,
    revenue: a.revenue + r.revenue,
    share: a.share + r.shareAmount + r.stat.total + r.labBonus + r.labWork + r.nurseAmount + r.techShare + (r.techRefBonus ?? 0),
    total: a.total + r.total,
    count: a.count + r.serviceCount,
    staff: a.staff + 1,
  }), { base: 0, baseGross: 0, baseTax: 0, revenue: 0, share: 0, total: 0, count: 0, staff: 0 }),
  [medicalRows]);

  const svcTotals = useMemo(() => serviceRows.reduce((a, r) => ({
    worked: a.worked + r.workedDays,
    gross: a.gross + r.gross,
    tax: a.tax + r.tax,
    net: a.net + r.net,
    extra: a.extra + r.extra,
    pay: a.pay + r.payTotal,
    staff: a.staff + 1,
  }), { worked: 0, gross: 0, tax: 0, net: 0, extra: 0, pay: 0, staff: 0 }), [serviceRows]);

  const medTotalPages = Math.max(1, Math.ceil(medicalRows.length / pageSize));
  const medPageSafe = Math.min(medPage, medTotalPages);
  const medPageRows = useMemo(
    () => (allStaff ? medicalRows.slice((medPageSafe - 1) * pageSize, medPageSafe * pageSize) : medicalRows),
    [medicalRows, medPageSafe, pageSize, allStaff]
  );

  const periodLabel =
    period === 'daily' ? `Kunlik — ${label}` :
    period === 'monthly' ? `Oylik — ${label}` :
    `Yillik — ${label}`;

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>{title}</h1>
          <p>{subtitle ?? 'Shifokorlar — xizmatlari, daromadi va ulushini boshqarish. Kunlik kassa yozuvlari Kassa sahifasida.'}</p>
        </div>
        <div className="admin-page-actions" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 4 }}>
            {(['daily','monthly','yearly'] as const).map((p) => (
              <button key={p}
                className={`admin-btn ${period === p ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
                onClick={() => setPeriod(p)}>
                {p === 'daily' ? 'Kunlik' : p === 'monthly' ? 'Oylik' : 'Yillik'}
              </button>
            ))}
          </div>
          {period === 'daily' && (
            <CalendarField className="admin-input" value={dailyAnchor}
              onChange={(v) => setDailyAnchor(v || ymd(today))} />
          )}
          {period === 'monthly' && (
            <CalendarField className="admin-input" mode="month" value={monthlyAnchor}
              onChange={(v) => setMonthlyAnchor(v || `${today.getFullYear()}-${pad(today.getMonth()+1)}`)} />
          )}
          {period === 'yearly' && (
            <input className="admin-input" type="number" min={2000} max={2100} value={yearlyAnchor}
              style={{ width: 120 }}
              onChange={(e) => setYearlyAnchor(e.target.value || String(today.getFullYear()))} />
          )}
          <button className="admin-btn admin-btn-ghost" onClick={() => window.print()}>
            <Printer size={14} /> Chop etish
          </button>
        </div>
      </div>

      <div className="admin-stat-grid">
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Users size={18} /></div>
          <div className="admin-stat-copy">
            <small>{allStaff ? 'Hodimlar' : 'Shifokorlar / Hodimlar'}</small>
            <strong>{allStaff ? medTotals.staff : `${medTotals.staff} / ${svcTotals.staff}`}</strong>
            <span className="admin-stat-trend trend-up">{periodLabel}</span>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Banknote size={18} /></div>
          <div className="admin-stat-copy">
            <small>Umumiy daromad</small><strong>{fmtMoney(medTotals.revenue)}</strong>
            <span className="admin-stat-trend trend-up">{medTotals.count} ta xizmat</span>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Calculator size={18} /></div>
          <div className="admin-stat-copy">
            <small>Umumiy toʻlov</small>
            <strong>{fmtMoney(allStaff ? medTotals.total : medTotals.total + svcTotals.pay)}</strong>
            <span className="admin-stat-trend trend-up">{allStaff ? 'barcha hodimlar' : 'shifokor + hodim'}</span>
          </div>
        </div>
      </div>

      <section className="admin-card">
        <div className="admin-card-head" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2>{allStaff ? 'Hodimlar roʻyxati' : tab === 'medical' ? 'Shifokorlar roʻyxati' : 'Hodimlar roʻyxati'}</h2>
            <small>
              {tab === 'medical' ? medicalRows.length : serviceRows.length} ta yozuv — {periodLabel}
            </small>
          </div>
          <div className="admin-search" style={{ minWidth: 240 }}>
            <Search size={14} />
            <input placeholder="Ism yoki lavozim..." value={query}
              onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>

        {tab === 'medical' ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th style={{ width: 30 }}></th>
                  <th>{allStaff ? 'Hodim' : 'Shifokor'}</th>
                  <th style={{ textAlign: 'center' }}>{allStaff ? 'Xizmatlar' : 'Xizmatlari soni'}</th>
                  <th style={{ textAlign: 'right' }}>{allStaff ? 'Daromad' : 'Daromad (ulushlar jami)'}</th>
                  {allStaff && <th style={{ textAlign: 'right' }}>Ulush</th>}
                  <th style={{ textAlign: 'right' }}>Baza brutto ({period === 'yearly' ? '×12' : period === 'daily' ? '/30' : '×1'})</th>
                  <th style={{ textAlign: 'right' }}>Soliq (12%)</th>
                  <th style={{ textAlign: 'right' }}>Baza netto</th>
                  <th style={{ textAlign: 'right' }}>Umumiy toʻlov</th>
                  <th style={{ width: 60 }}>Amallar</th>
                </tr>
              </thead>
              <tbody>
                {medicalRows.length === 0 && (
                  <tr><td colSpan={allStaff ? 10 : 9} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>
                    Natija yoʻq
                  </td></tr>
                )}
                {medPageRows.map((r) => {
                  const open = expanded === r.employee.id;
                  return (
                    <Fragment key={r.employee.id}>
                      <tr>
                        <td>
                          <button className="admin-icon-btn sm"
                            onClick={() => setExpanded(open ? null : r.employee.id)}
                            title={open ? 'Yopish' : 'Batafsil'}>
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
                            onClick={() => setExpanded(open ? null : r.employee.id)}>
                            <div className="payroll-avatar">{r.employee.fullName.charAt(0)}</div>
                            <div>
                              <strong>{r.employee.fullName}</strong>
                              <div style={{ fontSize: 12, color: '#64748b' }}>{r.employee.position}</div>
                            </div>
                          </div>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span className="admin-chip">{allStaff ? r.serviceCount : (assignedCount.get(r.employee.id) ?? 0)}</span>
                        </td>
                        {!allStaff && (() => {
                          const parts: Array<[string, number]> = [
                            ['davolash ulushi', r.shareAmount], ['statsionar', r.stat.total], ["lab yo'naltirish", r.labBonus],
                            ['lab ishi', r.labWork], ['hamshira ishi', r.nurseAmount], ['texnik ishi', r.techShare], ["texnikka yo'naltirish", r.techRefBonus ?? 0],
                          ];
                          const income = parts.reduce((x, [, v]) => x + v, 0);
                          return (
                            <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#16a34a', fontWeight: 600 }}>
                              {income > 0 ? fmtMoney(income) : <span style={{ color: '#94a3b8' }}>—</span>}
                              {parts.filter(([, v]) => v > 0).map(([k, v]) => (
                                <div key={k} style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>{k}: {fmtMoney(v)}</div>
                              ))}
                            </td>
                          );
                        })()}
                        {allStaff && (<>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {r.revenue > 0 ? fmtMoney(r.revenue) : <span style={{ color: '#94a3b8' }}>—</span>}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#16a34a', fontWeight: 600 }}>
                          {(r.shareAmount + r.stat.total + r.labBonus + r.labWork + r.nurseAmount + r.techShare + (r.techRefBonus ?? 0)) > 0 ? fmtMoney(r.shareAmount + r.stat.total + r.labBonus + r.labWork + r.nurseAmount + r.techShare + (r.techRefBonus ?? 0)) : <span style={{ color: '#94a3b8' }}>—</span>}
                          {r.stat.total > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>statsionar: {fmtMoney(r.stat.total)}</div>}
                          {r.labBonus > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>lab bonus: {fmtMoney(r.labBonus)}</div>}
                          {r.labWork > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>lab ishi: {fmtMoney(r.labWork)} ({r.labWorkCount} ta)</div>}
                          {r.nurseAmount > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>hamshira ishi: {fmtMoney(r.nurseAmount)}</div>}
                          {r.techShare > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>texnik ishi: {fmtMoney(r.techShare)}</div>}
                        </td>
                        </>)}
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {r.baseGross > 0 ? fmtMoney(r.baseGross, r.cur) : <span style={{ color: '#94a3b8' }}>belg. emas</span>}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#64748b' }}>
                          {r.baseTax > 0 ? fmtMoney(r.baseTax, r.cur) : '—'}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {r.baseProrated > 0 ? fmtMoney(r.baseProrated, r.cur) : <span style={{ color: '#94a3b8' }}>—</span>}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>
                          {fmtMoney(r.total, r.cur)}
                        </td>
                        <td>
                          <button className="admin-icon-btn sm" title="Oylik baza"
                            onClick={() => setEditing(r.employee.id)}>
                            <Edit3 size={14} />
                          </button>
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td></td>
                          <td colSpan={allStaff ? 9 : 8} style={{ background: '#f8fafc', padding: 12 }}>
                            {allStaff ? (
                              <DoctorDetail
                                byDate={r.byDate}
                                breakdown={r.breakdown}
                                stationaryRecords={r.stationaryRecords}
                                employeeName={r.employee.fullName}
                              />
                            ) : (
                              <DoctorServices employeeId={r.employee.id} employeeName={r.employee.fullName} />
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              {medicalRows.length > 0 && (
                <tfoot>
                  <tr style={{ fontWeight: 700, background: '#f1f5f9' }}>
                    <td></td>
                    <td>Jami</td>
                    <td style={{ textAlign: 'center' }}>{allStaff ? medTotals.count : medicalRows.reduce((a, r) => a + (assignedCount.get(r.employee.id) ?? 0), 0)}</td>
                    {allStaff && <td style={{ textAlign: 'right' }}>{fmtMoney(medTotals.revenue)}</td>}
                    <td style={{ textAlign: 'right', color: '#16a34a' }}>{fmtMoney(medTotals.share)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtMoney(medTotals.baseGross)}</td>
                    <td style={{ textAlign: 'right', color: '#64748b' }}>{fmtMoney(medTotals.baseTax)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtMoney(medTotals.base)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtMoney(medTotals.total)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
            {allStaff && medicalRows.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 4px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#475569' }}>
                  <span>Qatorlar:</span>
                  {([15, 30, 50] as const).map((n) => (
                    <button key={n}
                      className={`admin-btn ${pageSize === n ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
                      style={{ padding: '4px 10px' }}
                      onClick={() => setPageSize(n)}>{n}</button>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#475569' }}>
                  <span>
                    {(medPageSafe - 1) * pageSize + 1}
                    –{Math.min(medPageSafe * pageSize, medicalRows.length)} / {medicalRows.length}
                  </span>
                  <button className="admin-btn admin-btn-ghost" style={{ padding: '4px 10px' }}
                    disabled={medPageSafe <= 1}
                    onClick={() => setMedPage((p) => Math.max(1, p - 1))}>‹</button>
                  <span>{medPageSafe} / {medTotalPages}</span>
                  <button className="admin-btn admin-btn-ghost" style={{ padding: '4px 10px' }}
                    disabled={medPageSafe >= medTotalPages}
                    onClick={() => setMedPage((p) => Math.min(medTotalPages, p + 1))}>›</button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Hodim</th>
                  <th>Lavozim</th>
                  <th style={{ textAlign: 'right' }}>Oylik (brutto)</th>
                  <th style={{ textAlign: 'right' }}>Soliq (12%)</th>
                  <th style={{ textAlign: 'right' }}>Kunlik stavka</th>
                  <th style={{ textAlign: 'center' }}>Keldi</th>
                  <th style={{ textAlign: 'center' }}>Kech</th>
                  <th style={{ textAlign: 'center' }}>Kelmagan</th>
                  <th style={{ textAlign: 'right' }}>Ishga chiqqan</th>
                  <th style={{ textAlign: 'right' }}>Hisoblangan (netto)</th>
                  <th style={{ width: 60 }}></th>
                </tr>
              </thead>
              <tbody>
                {serviceRows.length === 0 && (
                  <tr><td colSpan={11} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Natija yoʻq</td></tr>
                )}
                {serviceRows.map((r) => (
                  <tr key={r.employee.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div className="payroll-avatar">{r.employee.fullName.charAt(0)}</div>
                        <strong>{r.employee.fullName}</strong>
                      </div>
                    </td>
                    <td>{r.employee.position}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {r.gross > 0 ? fmtMoney(r.gross, r.cur) : <span style={{ color: '#94a3b8' }}>belg. emas</span>}
                    </td>
                    <td style={{ textAlign: 'right', color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>
                      {r.gross > 0 ? fmtMoney(r.gross * INCOME_TAX) : '—'}
                    </td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {r.rate > 0 ? fmtMoney(r.rate) : '—'}
                    </td>
                    <td style={{ textAlign: 'center', color: '#16a34a', fontWeight: 600 }}>{r.present}</td>
                    <td style={{ textAlign: 'center', color: '#f59e0b' }}>{r.late}</td>
                    <td style={{ textAlign: 'center', color: '#dc2626' }}>{r.absent}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.workedDays} kun</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#16a34a' }}>
                      {fmtMoney(r.payTotal)}
                      {r.labWork > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>maosh {fmtMoney(r.net)} + lab ishi {fmtMoney(r.labWork)} ({r.labWorkCount} ta)</div>}
                      {r.nurseAmount > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>maosh {fmtMoney(r.net)} + hamshira ishi {fmtMoney(r.nurseAmount)}</div>}
                      {r.techShare > 0 && <div style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>maosh {fmtMoney(r.net)} + texnik ishi {fmtMoney(r.techShare)}</div>}
                    </td>
                    <td>
                      <button className="admin-icon-btn sm" title="Oylik maoshni oʻzgartirish"
                        onClick={() => setEditing(r.employee.id)}>
                        <Edit3 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              {serviceRows.length > 0 && (
                <tfoot>
                  <tr style={{ fontWeight: 700, background: '#f1f5f9' }}>
                    <td colSpan={2}>Jami</td>
                    <td style={{ textAlign: 'right' }}>{fmtMoney(svcTotals.gross)}</td>
                    <td style={{ textAlign: 'right', color: '#dc2626' }}>{fmtMoney(svcTotals.tax)}</td>
                    <td></td><td></td><td></td><td></td>
                    <td style={{ textAlign: 'right' }}>{svcTotals.worked}</td>
                    <td style={{ textAlign: 'right', color: '#16a34a' }}>{fmtMoney(svcTotals.pay)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </section>

      {editing && (() => {
        const emp = employees.find((e) => e.id === editing);
        if (!emp) return null;
        return (
          <SalaryModal
            employeeName={emp.fullName}
            isTech={emp.role === 'texnik' || emp.position === 'Texnik xodim'}
            labBonusDefault={defaultLabBonus(emp.role)}
            employeeId={emp.id}
            entry={payroll[emp.id]}
            onClose={() => setEditing(null)}
            onSave={(data) => { upsertEntry({ employeeId: emp.id, ...data }); setEditing(null); }}
          />
        );
      })()}

    </div>
  );
}

type StatDetailRow = {
  id: string;
  patientName: string;
  doctorName?: string;
  referrerName?: string;
  days: number;
  dailyPrice: number;
  doctorSharePercent: number;
  referrerAmount: number;
  admitDate: string;
  dischargeDate?: string | null;
  status?: string;
  paid?: number;
  earnedAttending?: number;
  earnedReferrer?: number;
};
/** Shifokorga biriktirilgan xizmatlar: nomi, narxi, ulushi (%) va bitta xizmatdan oladigan ulush summasi. Kassa yozuvlari bu yerda ko'rsatilmaydi. */
function DoctorServices({ employeeId, employeeName }: { employeeId: string; employeeName: string }) {
  const services = useServices();
  const assignments = useAssignments();
  const rows = useMemo(() => {
    const byId = new Map(services.map((s) => [s.id, s]));
    return assignments
      .filter((a) => a.employeeId === employeeId)
      .map((a) => {
        const svc = byId.get(a.serviceId);
        const price = servicePriceSom(svc as any);
        const pct = Number(a.doctorShare ?? 0);
        return { id: a.serviceId, name: svc?.name ?? '—', price, pct, share: Math.round((price * pct) / 100) };
      })
      .filter((r) => r.name !== '—')
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [services, assignments, employeeId]);
  const labRate = getRate(employeeId, 'lab');
  const statRate = getRate(employeeId, 'stat');
  const rateTxt = (r: Rate | undefined) => !r ? "qat'iy 50 000 so'm (standart)" : r.mode === 'percent' ? `${r.value}% (kassa to'lovidan)` : `${fmtMoney(r.value)} (qat'iy)`;
  return (
    <div>
      <div style={{ fontWeight: 700, marginBottom: 6 }}>{employeeName} — xizmatlari va ulushlari ({rows.length} ta)</div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 12, color: '#475569', marginBottom: 8 }}>
        <span>Laboratoriyaga yo'naltirish: <b>{rateTxt(labRate)}</b></span>
        <span>Statsionarga yo'naltirish: <b>{statRate ? (statRate.mode === 'percent' ? `${statRate.value}% (statsionar jami summasidan)` : `${fmtMoney(statRate.value)} (qat'iy)`) : "qat'iy 50 000 so'm (standart)"}</b></span>
      </div>
      {rows.length === 0 ? (
        <div style={{ color: '#64748b', fontSize: 13 }}>Bu shifokorga xizmat biriktirilmagan.</div>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th style={{ width: 44 }}>№</th>
              <th>Xizmat nomi</th>
              <th style={{ textAlign: 'right' }}>Narxi</th>
              <th style={{ textAlign: 'right' }}>Ulushi</th>
              <th style={{ textAlign: 'right' }}>Bitta xizmatdan oladi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td style={{ color: '#64748b' }}>{i + 1}</td>
                <td>{r.name}</td>
                <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(r.price)}</td>
                <td style={{ textAlign: 'right' }}>{r.pct}%</td>
                <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#16a34a', fontWeight: 600 }}>{fmtMoney(r.share)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function DoctorDetail({
  byDate, breakdown, stationaryRecords, employeeName,
}: {
  byDate: Record<string, { count: number; services: string[]; revenue: number; share: number }>;
  breakdown: Record<string, { count: number; revenue: number; share: number }>;
  stationaryRecords?: StatDetailRow[];
  employeeName?: string;
}) {
  const dates = Object.keys(byDate).sort();
  const svcNames = Object.keys(breakdown).sort();

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 12 }}>
      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Kunlik faoliyat</div>
        {dates.length === 0 ? <div style={{ color: '#94a3b8' }}>Hech qanday xizmat yoʻq</div> : (
          <table className="admin-table" style={{ fontSize: 13 }}>
            <thead>
              <tr><th>Sana</th><th style={{ textAlign: 'center' }}>Soni</th>
                <th style={{ textAlign: 'right' }}>Daromad</th><th style={{ textAlign: 'right' }}>Ulush</th></tr>
            </thead>
            <tbody>
              {dates.map((d) => (
                <tr key={d}>
                  <td>{d}</td>
                  <td style={{ textAlign: 'center' }}>{byDate[d].count}</td>
                  <td style={{ textAlign: 'right' }}>{fmtMoney(byDate[d].revenue)}</td>
                  <td style={{ textAlign: 'right', color: '#16a34a' }}>{fmtMoney(byDate[d].share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Xizmatlar bo'yicha</div>
        {svcNames.length === 0 ? <div style={{ color: '#94a3b8' }}>Boʻsh</div> : (
          <table className="admin-table" style={{ fontSize: 13 }}>
            <thead>
              <tr><th>Xizmat</th><th style={{ textAlign: 'center' }}>Soni</th>
                <th style={{ textAlign: 'right' }}>Daromad</th><th style={{ textAlign: 'right' }}>Ulush</th></tr>
            </thead>
            <tbody>
              {svcNames.map((n) => (
                <tr key={n}>
                  <td>{n}</td>
                  <td style={{ textAlign: 'center' }}>{breakdown[n].count}</td>
                  <td style={{ textAlign: 'right' }}>{fmtMoney(breakdown[n].revenue)}</td>
                  <td style={{ textAlign: 'right', color: '#16a34a' }}>{fmtMoney(breakdown[n].share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {stationaryRecords && stationaryRecords.length > 0 && (
        <div style={{ gridColumn: '1 / -1' }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Statsionar davolashlar</div>
          <table className="admin-table" style={{ fontSize: 13 }}>
            <thead>
              <tr>
                <th>Bemor</th>
                <th>Rol</th>
                <th>Shifokor</th>
                <th>Yo'naltirgan</th>
                <th style={{ textAlign: 'center' }}>Yotgan kuni</th>
                <th style={{ textAlign: 'right' }}>Kunlik narx</th>
                <th style={{ textAlign: 'right' }}>Jami</th>
                <th style={{ textAlign: 'right' }}>To'langan</th>
                <th style={{ textAlign: 'right' }}>Shifokor ulushi</th>
                <th>Holat</th>
              </tr>
            </thead>
            <tbody>
              {stationaryRecords.map((r) => {
                const total = Math.max(0, Math.round(r.days * r.dailyPrice));
                const paid = r.paid ?? 0;
                const ratio = total > 0 ? Math.round(100 * paid / total) : 0;
                const earned = (r.earnedAttending ?? 0) + (r.earnedReferrer ?? 0);
                const isAttend = (r.earnedAttending ?? 0) > 0;
                const isRefer = (r.earnedReferrer ?? 0) > 0;
                const role = isAttend && isRefer ? 'Olib bor. + Yo\'nalt.' : isAttend ? 'Olib boruvchi' : isRefer ? 'Yo\'naltirgan' : '—';
                return (
                  <tr key={r.id}>
                    <td><strong>{r.patientName || '—'}</strong></td>
                    <td style={{ fontSize: 11, color: '#4c1d95' }}>{role}</td>
                    <td>{r.doctorName || '—'}</td>
                    <td>{r.referrerName || '—'}</td>
                    <td style={{ textAlign: 'center' }}>{r.days} kun<div style={{ fontSize: 10, color: '#94a3b8' }}>{r.dischargeDate || r.admitDate}</div></td>
                    <td style={{ textAlign: 'right' }}>{fmtMoney(r.dailyPrice)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtMoney(total)}</td>
                    <td style={{ textAlign: 'right', color: ratio >= 100 ? '#047857' : '#b91c1c' }}>{fmtMoney(paid)}<div style={{ fontSize: 10 }}>{ratio}%</div></td>
                    <td style={{ textAlign: 'right', color: '#16a34a', fontWeight: 600 }}>
                      {fmtMoney(earned)}
                      <div style={{ fontSize: 11, color: '#64748b', fontWeight: 500 }}>
                        {r.doctorSharePercent}% · yo'nalt. {fmtMoney(r.referrerAmount)}
                      </div>
                    </td>
                    <td>{r.status || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {employeeName && (
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 6 }}>
              * Daromad faqat kassaga to'langan ulushdan mutanosib hisoblanadi ({employeeName}).
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SalaryModal({
  employeeName, employeeId, isTech = false, labBonusDefault = DEFAULT_LAB_BONUS, entry, onClose, onSave,
}: {
  employeeName: string;
  employeeId?: string;
  labBonusDefault?: number;
  isTech?: boolean;
  entry: PayrollEntry | undefined;
  onClose: () => void;
  onSave: (data: Omit<PayrollEntry, 'employeeId'>) => void;
}) {
  const [baseSalary, setBaseSalary] = useState<number>(entry?.baseSalary ?? 0);
  const [currency, setCurrency] = useState<'som' | 'rubl' | 'dollar'>(entry?.currency ?? 'som');
  const [labBonus, setLabBonus] = useState<number>(entry?.labBonus ?? labBonusDefault);
  const [techBonus, setTechBonus] = useState<number>(entry?.techBonus ?? 0);
  const [note, setNote] = useState(entry?.note ?? '');
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const rateInit = (k: 'lab' | 'stat') => { const r = employeeId ? getRate(employeeId, k) : undefined; return { mode: (r?.mode ?? '') as RateMode | '', value: r ? String(r.value) : '' }; };
  const [labRate, setLabRate] = useState(() => rateInit('lab'));
  const [statRate, setStatRate] = useState(() => rateInit('stat'));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // Yo'naltirish ulushlari — faqat admin (mode bo'sh = sozlanmagan, standart qiymat).
    if (isAdmin && employeeId) {
      const toRate = (x: { mode: RateMode | ''; value: string }): Rate | undefined => {
        const n = Number(x.value.trim().replace(',', '.'));
        return x.mode && x.value.trim() !== '' && Number.isFinite(n) && n >= 0 ? { mode: x.mode, value: x.mode === 'percent' ? Math.min(100, n) : Math.round(n) } : undefined;
      };
      void saveRate(employeeId, 'lab', toRate(labRate));
      void saveRate(employeeId, 'stat', toRate(statRate));
    }
    onSave({ baseSalary: Number(baseSalary) || 0, currency, labBonus: Number(labBonus) || 0, techBonus: Number(techBonus) || 0, note: note.trim() || undefined });
  };

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <form className="appt-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="appt-modal-head">
          <h3><Wallet size={18} /> Oylik baza</h3>
          <button type="button" className="admin-icon-btn sm" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="appt-modal-body">
          <div style={{ color: '#64748b', marginBottom: 8 }}><strong>{employeeName}</strong></div>
          <div className="appt-modal-row">
            <label>
              <span>Oylik baza</span>
              <input type="number" min={0} value={baseSalary}
                onChange={(e) => setBaseSalary(Number(e.target.value))} />
            </label>
            <label>
              <span>Valyuta</span>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as any)}>
                <option value="som">Soʻm</option>
                <option value="rubl">Rubl</option>
                <option value="dollar">USD</option>
              </select>
            </label>
          </div>
          {!isTech && isAdmin && ([
            ['Laboratoriyaga yo\'naltirish ulushi', labRate, setLabRate, 'kassa to\'lovidan'],
            ['Statsionarga yo\'naltirish ulushi', statRate, setStatRate, 'statsionar jami summasidan'],
          ] as const).map(([label, val, set, base]) => (
            <div key={label} className="appt-modal-row">
              <label>
                <span>{label}</span>
                <select value={val.mode} onChange={(e) => set({ ...val, mode: e.target.value as RateMode | '' })}>
                  <option value="">Standart (qat'iy 50 000)</option>
                  <option value="fixed">Qat'iy summa (so'm)</option>
                  <option value="percent">Foiz (%) — {base}</option>
                </select>
              </label>
              {val.mode && (
                <label style={{ maxWidth: 150 }}>
                  <span>{val.mode === 'percent' ? 'Foiz, %' : "Summa, so'm"}</span>
                  <input type="number" min={0} max={val.mode === 'percent' ? 100 : undefined} step={val.mode === 'percent' ? 0.5 : 1000}
                    value={val.value} onChange={(e) => set({ ...val, value: e.target.value })} />
                </label>
              )}
            </div>
          ))}
          {!isTech && (
            <label>
              <span>Standart lab bonus — har bir to'langan yo'naltirish uchun, so'm (yuqorida sozlanmagan bo'lsa)</span>
              <input type="number" min={0} value={labBonus} onChange={(e) => setLabBonus(Number(e.target.value))} placeholder={`Masalan: ${labBonusDefault}`} />
              {(entry?.labBonus === undefined || entry?.labBonus === null) && (
                <small style={{ color: '#b45309', fontSize: 11, display: 'block', marginTop: 4 }}>
                  ⚠️ Admin belgilamagan — tizim standart qiymatini ishlatmoqda ({labBonusDefault.toLocaleString('uz-UZ')} so'm). Aniq qiymat belgilang.
                </small>
              )}
            </label>
          )}
          {!isTech && (
            <label>
              <span>Texnikga yo'naltirish bonusi — shifokor (har bir davolash uchun, so'm)</span>
              <input type="number" min={0} value={techBonus} onChange={(e) => setTechBonus(Number(e.target.value))} placeholder="Masalan: 15000" />
            </label>
          )}
          {isTech && (
            <div style={{ color: '#64748b', fontSize: 12, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: 12 }}>
              Texnik hodim daromadi — har bir texnik xizmat uchun belgilangan <strong>aniq summa</strong> asosida.
              Xizmat summalari "Texnik ishlar → Texnik buyurtma" bo'limida ("Texnik xizmat qo'shish") kiritiladi.
            </div>
          )}
          <label>
            <span>Izoh</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Masalan: KPI bonus bilan" />
          </label>
          <div style={{ color: '#64748b', fontSize: 12, marginTop: 6 }}>
            <CheckCircle2 size={11} /> Ulush — "Xizmat biriktirish" sahifasida shifokor uchun belgilangan foizdan avtomatik hisoblanadi.
            Lab bonusi — shu shifokor laboratoriyaga yo'naltirgan har bir bemor uchun beriladi.
          </div>
        </div>
        <div className="appt-modal-foot">
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="admin-btn admin-btn-primary">Saqlash</button>
        </div>
      </form>
    </div>
  );
}

