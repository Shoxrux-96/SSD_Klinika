// ===========================================================================
// ANALITIKA — HISOBOTLAR UCHUN YAGONA AGREGATSIYA MANBASI
// ===========================================================================
// Dashboard va Hisobotlar sahifalari ko'rsatkichlarni SHU moduldan oladi.
// Daromad formulalari ./earnings.ts da (yagona manba) — bu modul faqat
// ularni xodim / rol / xizmat / yo'nalish kesimida yig'adi. Shuning uchun
// AdminPayroll, Kassa, "Mening daromadim" va hisobotlar bir xil summa beradi.
// ===========================================================================
import { useMemo } from 'react';
import {
  useAssignments, useEmployees, useServices, useServiceCategories, makeShareLookup,
  type Employee, type EmployeeRole, type Service, type ServiceCategory, type ServiceAssignment,
} from './store';
import { useAttendance, salaryInRange } from './attendanceStore';
import { useTreatments, useLabTests, type LabTestRecord } from './clinicalData';
import { useStationaryEarnings, attributeStationaryEarnings } from './stationaryStore';
import { useNurseJobs } from './nurseStore';
import { usePaymentRows, paymentYmd, type Payment } from './paymentsStore';
import { usePayroll, type PayrollEntry } from './pages/AdminPayroll';
import {
  treatShareFromPayments, techShareFromPayments, labWorkEarnings, nurseEarnings, techReferralBonus,
  labReferralBonus, type ShareFn,
} from './earnings';

export type TopRow = { label: string; sub?: string; value: number };

/* ------------------------------------------------------------------ */
/* Rol aniqlash                                                        */
/* ------------------------------------------------------------------ */

export type RoleKey = EmployeeRole;

export const ROLE_LABEL: Record<string, string> = {
  admin: 'Administrator',
  shifokor: 'Shifokor',
  stomatolog: 'Stomatolog',
  laborant: 'Laborant',
  hamshira: 'Hamshira',
  texnik: 'Texnik xodim',
  registrator: 'Registrator',
  kassir: 'Kassir',
  hodim: 'Boshqa xodim',
};

/**
 * Xodimning roli. `role` maydoni bo'sh bo'lsa (login berilmagan xodim)
 * lavozim matnidan taxmin qilinadi — hisobotda "Boshqa" ga tushib qolmasligi uchun.
 */
export function effectiveRole(e: Employee): RoleKey {
  if (e.role) return e.role;
  const p = `${e.position ?? ''} ${e.specialty ?? ''}`.toLowerCase();
  if (/stomatolog|tish/.test(p)) return 'stomatolog';
  if (/laborant|laborator/.test(p)) return 'laborant';
  if (/hamshira|m[ie]ditsina ho?ms/.test(p)) return 'hamshira';
  if (/texnik|zubnoy|protez/.test(p)) return 'texnik';
  if (/registrat|qabul/.test(p)) return 'registrator';
  if (/kassir|kassa/.test(p)) return 'kassir';
  if (e.category === 'medical') return 'shifokor';
  return 'hodim';
}

/* ------------------------------------------------------------------ */
/* Hisoblash uchun kerakli barcha ma'lumotlar                          */
/* ------------------------------------------------------------------ */

export type StatsDeps = {
  employees: Employee[];
  services: Service[];
  categories: ServiceCategory[];
  assignments: ServiceAssignment[];
  payroll: Record<string, PayrollEntry>;
  payments: Payment[];
  labTests: LabTestRecord[];
  nurseJobs: any[];
  treatments: any[];
  statEarnRows: any[];
  shareFor: ShareFn;
  serviceByName: Map<string, Service>;
  stationaryIds: Set<string>;
  catNameById: Map<string, string>;
};

/** Barcha store'lardan ma'lumot yig'adi. Komponent ichida bir marta chaqiriladi. */
export function useStatsDeps(): StatsDeps {
  const employees = useEmployees().filter((e) => !e.archived);
  const services = useServices();
  const categories = useServiceCategories();
  const assignments = useAssignments();
  const payroll = usePayroll();
  const payments = usePaymentRows();
  const labTests = useLabTests();
  const nurseJobs = useNurseJobs();
  const treatments = useTreatments();
  const statEarnRows = useStationaryEarnings();
  useAttendance(); // salaryInRange davomat store'iga tayanadi — hydrate bo'lishi kerak

  const shareFor = useMemo(
    () => makeShareLookup(employees, services, assignments),
    [employees, services, assignments],
  );
  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const stationaryIds = useMemo(() => new Set(statEarnRows.map((r: any) => r.id)), [statEarnRows]);
  const catNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  return useMemo(() => ({
    employees, services, categories, assignments, payroll, payments, labTests, nurseJobs, treatments,
    statEarnRows, shareFor, serviceByName, stationaryIds, catNameById,
  }), [employees, services, categories, assignments, payroll, payments, labTests, nurseJobs, treatments,
    statEarnRows, shareFor, serviceByName, stationaryIds, catNameById]);
}

/* ------------------------------------------------------------------ */
/* 1) XODIM KESIMI                                                     */
/* ------------------------------------------------------------------ */

export type StaffStat = {
  id: string;
  name: string;
  role: RoleKey;
  roleLabel: string;
  position: string;
  category: 'medical' | 'service';
  /** Bajarilgan xizmatlar soni (davolash + statsionar + lab + hamshira + texnik). */
  workCount: number;
  /** Shu xodim orqali klinikaga tushgan pul. */
  revenue: number;
  /** Xodimning ish ulushi (maoshsiz). */
  share: number;
  /** Davr maoshi — soliqdan keyin (davomatga bog'langan). */
  salary: number;
  /** Ulush + maosh. */
  total: number;
  parts: {
    treat: number; stationary: number; labBonus: number;
    labWork: number; nurse: number; tech: number; techBonus: number;
  };
  counts: {
    treat: number; stationary: number; labRef: number;
    labWork: number; nurse: number; tech: number; techRef: number;
  };
};

/** Har bir xodim uchun davr ko'rsatkichlari — AdminPayroll bilan bir xil formulalar. */
export function computeStaffStats(d: StatsDeps, from: string, to: string): StaffStat[] {
  return d.employees.map((e) => {
    const entry = d.payroll[e.id];
    const base = entry?.baseSalary ?? 0;

    const treat = treatShareFromPayments(d.payments, from, to, e.id, e.fullName, d.shareFor, d.stationaryIds);
    const stat = attributeStationaryEarnings(d.statEarnRows as any, from, to, e.id, e.fullName);
    const labRef = labReferralBonus(d.labTests, from, to, e.id, e.fullName, entry?.labBonus ?? 0);
    const lab = labWorkEarnings(d.payments, d.labTests, d.serviceByName as any, d.shareFor, from, to, e.id, e.fullName);
    const nurse = nurseEarnings(d.nurseJobs as any, from, to, e.id);
    const tech = techShareFromPayments(d.payments, d.services, d.assignments, from, to, e.id);
    const techRef = techReferralBonus(d.treatments as any, from, to, e.id, e.fullName, entry?.techBonus ?? 0);
    const sal = salaryInRange(e.id, base, from, to);

    const share = treat.total + stat.total + labRef.total + lab.total + nurse.total + tech.total + techRef.total;
    const role = effectiveRole(e);

    return {
      id: e.id,
      name: e.fullName,
      role,
      roleLabel: ROLE_LABEL[role] ?? role,
      position: e.position,
      category: e.category,
      workCount: treat.count + stat.records.length + lab.count + nurse.count + tech.count,
      revenue: treat.revenue + (lab.revenue ?? 0),
      share,
      salary: sal.net,
      total: share + sal.net,
      parts: {
        treat: treat.total, stationary: stat.total, labBonus: labRef.total,
        labWork: lab.total, nurse: nurse.total, tech: tech.total, techBonus: techRef.total,
      },
      counts: {
        treat: treat.count, stationary: stat.records.length, labRef: labRef.count,
        labWork: lab.count, nurse: nurse.count, tech: tech.count, techRef: techRef.count,
      },
    };
  });
}

export function useStaffStats(from: string, to: string): StaffStat[] {
  const deps = useStatsDeps();
  return useMemo(() => computeStaffStats(deps, from, to), [deps, from, to]);
}

/* ------------------------------------------------------------------ */
/* 2) XIZMAT KESIMI                                                    */
/* ------------------------------------------------------------------ */

export type ServiceStat = {
  name: string;
  category: string;
  /** Necha marta ko'rsatilgan (to'lov qatorlari soni). */
  count: number;
  /** Tushum (kassaga tushgan pul). */
  revenue: number;
  /** Xodimlarga ketgan ulush. */
  share: number;
};

/**
 * Xizmatlar kesimi — kassa to'lovlari asosida (daromad hisobi bilan bir manba).
 * Shu sababli "eng ko'p ko'rsatilgan xizmat" soni va tushumi hamisha mos keladi.
 */
export function computeServiceStats(d: StatsDeps, from: string, to: string): ServiceStat[] {
  const map = new Map<string, ServiceStat>();
  for (const p of d.payments) {
    const day = paymentYmd(p.date);
    if (!day || day < from || day > to) continue;
    const tid = p.treatmentId ?? '';
    if (tid.startsWith('nj:')) continue;
    const name = (p.serviceName || '').trim() || '—';
    const svc = d.serviceByName.get(name);
    const category = svc ? (d.catNameById.get(svc.categoryId) ?? 'Boshqa') : 'Boshqa';
    const paid = Number(p.total) || 0;
    const pct = p.doctorName ? d.shareFor(p.doctorName, name) : 0;
    const cur = map.get(name) ?? { name, category, count: 0, revenue: 0, share: 0 };
    cur.count += 1;
    cur.revenue += paid;
    cur.share += (paid * pct) / 100;
    map.set(name, cur);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

export function useServiceStats(from: string, to: string): ServiceStat[] {
  const deps = useStatsDeps();
  return useMemo(() => computeServiceStats(deps, from, to), [deps, from, to]);
}

/* ------------------------------------------------------------------ */
/* 3) YO'NALISH (xizmat kategoriyasi) KESIMI                           */
/* ------------------------------------------------------------------ */

export type DirectionStat = {
  name: string;
  serviceCount: number;  // nechta turdagi xizmat
  count: number;         // necha marta ko'rsatilgan
  revenue: number;
  share: number;
  /** Klinikada qolgan qism (tushum − ulush). */
  net: number;
};

export function computeDirectionStats(d: StatsDeps, from: string, to: string): DirectionStat[] {
  const svcStats = computeServiceStats(d, from, to);
  const map = new Map<string, DirectionStat>();
  for (const s of svcStats) {
    const cur = map.get(s.category) ?? { name: s.category, serviceCount: 0, count: 0, revenue: 0, share: 0, net: 0 };
    cur.serviceCount += 1;
    cur.count += s.count;
    cur.revenue += s.revenue;
    cur.share += s.share;
    cur.net = cur.revenue - cur.share;
    map.set(s.category, cur);
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue);
}

/* ------------------------------------------------------------------ */
/* 4) ROL KESIMI                                                       */
/* ------------------------------------------------------------------ */

export type RoleStat = {
  role: RoleKey;
  label: string;
  people: number;
  workCount: number;
  revenue: number;
  share: number;
  salary: number;
  total: number;
};

export function roleStats(rows: StaffStat[]): RoleStat[] {
  const map = new Map<string, RoleStat>();
  for (const r of rows) {
    const cur = map.get(r.role) ?? {
      role: r.role, label: r.roleLabel, people: 0,
      workCount: 0, revenue: 0, share: 0, salary: 0, total: 0,
    };
    cur.people += 1;
    cur.workCount += r.workCount;
    cur.revenue += r.revenue;
    cur.share += r.share;
    cur.salary += r.salary;
    cur.total += r.total;
    map.set(r.role, cur);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

/* ------------------------------------------------------------------ */
/* 5) TOP ro'yxatlar                                                   */
/* ------------------------------------------------------------------ */

export type TopMetric = 'share' | 'total' | 'revenue' | 'count';

const COUNT_LABEL: Record<string, string> = {
  laborant: 'tahlil',
  hamshira: 'muolaja',
  texnik: 'ish',
};

/** Rol(lar) bo'yicha top xodimlar. `metric` — nimaga ko'ra tartiblash. */
export function topStaff(
  rows: StaffStat[], roles: RoleKey[] | null, metric: TopMetric = 'share', limit = 10,
): TopRow[] {
  const pick = roles ? rows.filter((r) => roles.includes(r.role)) : rows;
  const val = (r: StaffStat) => (metric === 'count' ? r.workCount : metric === 'revenue' ? r.revenue : metric === 'total' ? r.total : r.share);
  return pick
    .filter((r) => val(r) > 0)
    .sort((a, b) => val(b) - val(a))
    .slice(0, limit)
    .map((r) => {
      const unit = COUNT_LABEL[r.role] ?? 'xizmat';
      const sub = metric === 'count' ? r.roleLabel : `${r.workCount} ta ${unit}`;
      return { label: r.name, sub, value: val(r) };
    });
}

export function topServicesBy(
  rows: ServiceStat[], metric: 'count' | 'revenue' = 'count', limit = 10,
): TopRow[] {
  return [...rows]
    .sort((a, b) => (metric === 'count' ? b.count - a.count : b.revenue - a.revenue))
    .slice(0, limit)
    .map((s) => ({
      label: s.name,
      sub: metric === 'count' ? s.category : `${s.count} marta`,
      value: metric === 'count' ? s.count : s.revenue,
    }));
}

/* ------------------------------------------------------------------ */
/* 6) KORXONA STATISTIKASI                                             */
/* ------------------------------------------------------------------ */

export type CompanyPoint = {
  key: string;        // 2026-03 yoki 2026
  label: string;      // Mart yoki 2026
  from: string;
  to: string;
  income: number;     // kassa tushumi (income tranzaksiyalar)
  expense: number;    // xarajatlar
  payout: number;     // xodimlarga berilgan: maosh + ulush
  salary: number;     // faqat maosh
  share: number;      // faqat ulush
  workCount: number;
  profit: number;     // income − expense − payout
};

export type SimpleTxn = { type: string; amount: number; createdAt: number };

const MONTH_UZ = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const pad2 = (n: number) => String(n).padStart(2, '0');

function txnSums(txns: SimpleTxn[], from: string, to: string) {
  const fromMs = new Date(`${from}T00:00:00`).getTime();
  const toMs = new Date(`${to}T23:59:59`).getTime();
  let income = 0, expense = 0;
  for (const t of txns) {
    if (t.createdAt < fromMs || t.createdAt > toMs) continue;
    if (t.type === 'income') income += Number(t.amount) || 0;
    else if (t.type === 'expense') expense += Number(t.amount) || 0;
  }
  return { income, expense };
}

function pointFor(
  d: StatsDeps, txns: SimpleTxn[], key: string, label: string, from: string, to: string,
): CompanyPoint {
  const { income, expense } = txnSums(txns, from, to);
  const staff = computeStaffStats(d, from, to);
  let salary = 0, share = 0, workCount = 0;
  for (const s of staff) { salary += s.salary; share += s.share; workCount += s.workCount; }
  const payout = salary + share;
  return { key, label, from, to, income, expense, payout, salary, share, workCount, profit: income - expense - payout };
}

/** Tanlangan yilning 12 oyi bo'yicha korxona ko'rsatkichlari. */
export function monthlyCompanyStats(d: StatsDeps, txns: SimpleTxn[], year: number): CompanyPoint[] {
  const out: CompanyPoint[] = [];
  for (let m = 1; m <= 12; m++) {
    const last = new Date(year, m, 0).getDate();
    out.push(pointFor(
      d, txns, `${year}-${pad2(m)}`, MONTH_UZ[m - 1],
      `${year}-${pad2(m)}-01`, `${year}-${pad2(m)}-${pad2(last)}`,
    ));
  }
  return out;
}

/** Oxirgi `years` yil bo'yicha korxona ko'rsatkichlari. */
export function yearlyCompanyStats(d: StatsDeps, txns: SimpleTxn[], endYear: number, years = 5): CompanyPoint[] {
  const out: CompanyPoint[] = [];
  for (let y = endYear - years + 1; y <= endYear; y++) {
    out.push(pointFor(d, txns, String(y), String(y), `${y}-01-01`, `${y}-12-31`));
  }
  return out;
}

export function sumPoints(points: CompanyPoint[]): Omit<CompanyPoint, 'key' | 'label' | 'from' | 'to'> {
  return points.reduce((acc, p) => ({
    income: acc.income + p.income,
    expense: acc.expense + p.expense,
    payout: acc.payout + p.payout,
    salary: acc.salary + p.salary,
    share: acc.share + p.share,
    workCount: acc.workCount + p.workCount,
    profit: acc.profit + p.profit,
  }), { income: 0, expense: 0, payout: 0, salary: 0, share: 0, workCount: 0, profit: 0 });
}
