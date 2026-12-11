// ===========================================================================
// XODIM DAROMADI — YAGONA HISOBLASH MANBASI
// ===========================================================================
// Oldin har bir sahifa daromadni o'zicha hisoblardi va natijalar bir-biriga
// mos kelmasdi (bir shifokor ikki sahifada turli summa ko'rardi). Shu modul
// barcha formulalarni bitta joyga yig'adi. YANGI daromad sahifasi yozilsa
// ham hisoblash shu yerdan olinishi kerak — formulani ko'chirib yozmaslik.
//
// Qabul qilingan qoidalar:
//   * Davolash ulushi  -> KASSA TO'LOVI asosida (real tushgan pul).
//   * Statsionar        -> /stationary/earnings (to'lovga mutanosib),
//                          attributeStationaryEarnings() orqali.
//   * Texnik            -> tech_works: yakunlangan VA to'langan ishlar.
//   * Laborant lab ishi -> KASSA TO'LOVI × ulush % (yagona kassa).
//   * Hamshira          -> nurse_jobs summasi.
//   * Maosh             -> salaryInRange() (davomatga bog'langan).
// ===========================================================================
import type { Payment } from './paymentsStore';
import type { ServiceAssignment } from './store';
import { paymentYmd } from './paymentsStore';
import { labTestDate, type LabTestRecord } from './clinicalData';

export type ShareFn = (name: string | null | undefined, serviceName: string) => number;

/** Xizmat narxini so'mda beradi (valyuta maydonlarini hisobga olib). */
// Admin har bir shifokor/stomatolog uchun labBonusni alohida belgilashi mumkin.
// Agar belgilanmagan bo'lsa standart 50 000 so'm ishlatiladi (admin istalgan
// vaqt AdminPayroll modalida tahrirlab 0 ga ham o'zgartirishi mumkin).
export const DEFAULT_LAB_BONUS = 50000;

export function servicePriceSom(svc: { currency?: string; price?: number; somValue?: number } | undefined): number {
  if (!svc) return 0;
  return svc.currency === 'som' ? (svc.price ?? 0) : (svc.somValue ?? svc.price ?? 0);
}

function inRange(d: string | null | undefined, from: string, to: string): boolean {
  return !!d && d >= from && d <= to;
}

function isMe(id: string | null | undefined, name: string | null | undefined, empId: string, empName: string): boolean {
  if (empId && id && id === empId) return true;
  if (empName && name && name === empName) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* 1) DAVOLASH ULUSHI — kassa to'lovlaridan                            */
/* ------------------------------------------------------------------ */

export type TreatShareRow = {
  paymentId: string;
  date: string;
  patientName: string;
  serviceName: string;
  paid: number;
  pct: number;
  share: number;
};

/**
 * Xodimning davolash ulushi — FAQAT kassaga tushgan to'lovlardan.
 *
 * `excludeTreatmentIds` — statsionar yozuvlari id'lari. Statsionar to'lovlari
 * ham /transactions ga income sifatida tushadi va doctorId bilan yoziladi,
 * shuning uchun ularni chiqarib tashlamasak statsionar IKKI MARTA hisoblanadi
 * (bir marta shu yerda, bir marta /stationary/earnings da). Hamshira guruh
 * to'lovlari ('nj:' prefiksi) ham shu sababdan chiqariladi — ular nurse_jobs
 * orqali hisoblanadi.
 */
export function treatShareFromPayments(
  payments: Payment[],
  from: string,
  to: string,
  empId: string,
  empName: string,
  shareFor: ShareFn,
  excludeTreatmentIds?: Set<string>,
): { total: number; revenue: number; count: number; rows: TreatShareRow[] } {
  let total = 0, revenue = 0;
  const rows: TreatShareRow[] = [];
  for (const p of payments) {
    if (!isMe(p.doctorId, p.doctorName, empId, empName)) continue;
    const d = paymentYmd(p.date);
    if (!inRange(d, from, to)) continue;
    const tid = p.treatmentId ?? '';
    if (tid.startsWith('nj:')) continue;
    if (tid.startsWith('lab:')) continue;
    if (tid && excludeTreatmentIds?.has(tid)) continue;
    const paid = Number(p.total) || 0;
    const pct = shareFor(empName, p.serviceName);
    const share = (paid * pct) / 100;
    revenue += paid;
    total += share;
    rows.push({
      paymentId: p.id, date: d, patientName: p.patientName,
      serviceName: p.serviceName, paid, pct, share,
    });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { total, revenue, count: rows.length, rows };
}

/* ------------------------------------------------------------------ */
/* 2) TEXNIK — xizmat biriktirish (assignments) + kassa to'lovlari      */
/* ------------------------------------------------------------------ */

export type TechShareRow = { paymentId: string; date: string; patientName: string; serviceName: string; paid: number; pct: number; share: number };

/**
 * Texnik xodim daromadi — xizmat biriktirish sahifasidan. Davolash yoki
 * texnik ish oqimi emas: har bir kassa to'lovida, agar shu xizmatga texnik
 * biriktirilgan bo'lsa (`assignments` jadvalida empId + serviceId juftligi
 * uchun `doctorShare > 0`), texnikga `paid * doctorShare%` ulush beriladi.
 * Shifokor ulushi va texnik ulushi alohida biriktirishlardan keladi, ular
 * bir-birini bloklamaydi.
 */
export function techShareFromPayments(
  payments: Payment[], services: { id: string; name: string }[], assignments: ServiceAssignment[],
  from: string, to: string, empId: string,
): { total: number; count: number; rows: TechShareRow[] } {
  const serviceIdByName = new Map(services.map((x) => [x.name, x.id]));
  const myShareByServiceId = new Map(
    assignments
      .filter((a) => a.employeeId === empId && (a.doctorShare ?? 0) > 0)
      .map((a) => [a.serviceId, a.doctorShare ?? 0]),
  );
  if (myShareByServiceId.size === 0) return { total: 0, count: 0, rows: [] };
  let total = 0;
  const rows: TechShareRow[] = [];
  for (const p of payments) {
    const d = paymentYmd(p.date);
    if (!inRange(d, from, to)) continue;
    const tid = p.treatmentId ?? '';
    if (tid.startsWith('nj:')) continue;
    if (tid.startsWith('lab:')) continue;
    const sid = serviceIdByName.get(p.serviceName);
    if (!sid) continue;
    const pct = myShareByServiceId.get(sid);
    if (!pct) continue;
    const paid = Number(p.total) || 0;
    const share = (paid * pct) / 100;
    total += share;
    rows.push({ paymentId: p.id, date: d, patientName: p.patientName, serviceName: p.serviceName, paid, pct, share });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { total, count: rows.length, rows };
}

/* ------------------------------------------------------------------ */
/* 3) LABORANT — o'zi bajargan lab tahlillari                          */
/* ------------------------------------------------------------------ */

export type LabWorkRow = {
  id: string; date: string; patientName: string; testType: string;
  status: string; price: number; pct: number; share: number;
};

/**
 * Laborant daromadi — YAGONA KASSA TO'LOVIDAN.
 *
 * Avval laborant daromadi lab testi "tayyor" bo'lishiga qarab hisoblanardi
 * (narx × ulush %). Endi yagona kassa tizimida lab testiga bemor kassada
 * to'lov qilgandagina daromad qayd etiladi. Bir lab testi qisman to'langan
 * bo'lsa (partial payment), laborant ulushi ham shunga mutanosib ko'payadi.
 *
 * Qoida:
 *   * Payment.treatmentId === "lab:<labResultId>"  -> lab to'lovi
 *   * labTests ichidan shu id orqali topamiz; laborant = empId/empName bo'lsa
 *     share = paid × shareFor(empName, testType) / 100
 *   * Sana: payment.date (kassa qabul qilgan sana)
 *
 * WebSocket (`ssd:data-changed`) ikkala `payments` va `labTests` store'larini
 * qayta yuklaydi; bu funksiya `useMemo` ichida chaqiriladi, shuning uchun
 * yangi to'lov tushganda admin va laborantning Mening daromadim sahifasida
 * avtomatik yangilanadi (sahifani qo'lda yangilash shart emas).
 */
export function labWorkEarnings(
  payments: Payment[],
  labTests: LabTestRecord[],
  _serviceByName: Map<string, any>,
  shareFor: ShareFn,
  from: string, to: string, empId: string, empName: string,
): { total: number; revenue: number; count: number; rows: LabWorkRow[] } {
  // Lab testida qayd etilgan laborant (optional) -> aniqlashtirish uchun.
  const labById = new Map<string, any>();
  for (const l of labTests as any[]) labById.set(l.id, l);

  let total = 0, revenue = 0;
  const rows: LabWorkRow[] = [];
  for (const p of payments) {
    const tid = p.treatmentId ?? '';
    if (!tid.startsWith('lab:')) continue;
    const d = paymentYmd(p.date);
    if (!inRange(d, from, to)) continue;

    const labId = tid.slice(4);
    const l = labById.get(labId);
    // Agar lab testda konkret laborant yozilgan bo'lsa (l.laborant), FAQAT
    // o'shanga daromad beramiz. Aks holda xizmat biriktirish (service_assignments)
    // orqali: xodimning shu xizmatga ulushi > 0 bo'lgan laborantga daromad beradi.
    // Bu ko'p laborantli tizimda ham to'g'ri ishlaydi — har laborantning o'z
    // biriktirilgan ulush foiziga qarab mustaqil hisoblanadi.
    if (l && l.laborant && l.laborant !== empName && l.laborant !== empId) continue;

    const testType = l?.testType ?? p.serviceName;
    const pct = shareFor(empName, testType);
    if (pct <= 0) continue;

    const paid = Number(p.total) || 0;
    const share = (paid * pct) / 100;
    revenue += paid;
    total += share;
    rows.push({
      id: p.id, date: d, patientName: l?.patientName ?? p.patientName,
      testType, status: l?.status ?? 'tayyor', price: paid, pct, share,
    });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { total, revenue, count: rows.length, rows };
}

/* ------------------------------------------------------------------ */
/* 4) LAB YO'NALTIRISH BONUSI (shifokor uchun)                         */
/* ------------------------------------------------------------------ */

export type LabRefRow = { id: string; date: string; patientName: string; testType: string; status: string; laborant?: string };

/** Shifokorning laboratoriyaga yo'naltirishlari: soni x admin belgilagan bonus. */
export function labReferralBonus(
  labTests: LabTestRecord[], from: string, to: string, empId: string, empName: string, bonusPer: number,
): { total: number; count: number; rows: LabRefRow[] } {
  const rows: LabRefRow[] = [];
  for (const l of labTests as any[]) {
    const ref = l.labDoctor;
    if (!ref || (ref !== empId && ref !== empName)) continue;
    const d = labTestDate(l);
    if (!inRange(d, from, to)) continue;
    rows.push({
      id: l.id, date: d as string, patientName: l.patientName ?? '',
      testType: l.testType, status: l.status, laborant: l.laborant,
    });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { total: rows.length * (Number(bonusPer) || 0), count: rows.length, rows };
}

/* ------------------------------------------------------------------ */
/* 5) HAMSHIRA — nurse_jobs                                            */
/* ------------------------------------------------------------------ */

export type NurseRow = { id: string; date: string; serviceName: string; patientName: string; amount: number };

/** Hamshira daromadi: bajargan nurse_jobs summalari. */
export function nurseEarnings(
  nurseJobs: any[], from: string, to: string, empId: string,
): { total: number; count: number; rows: NurseRow[] } {
  let total = 0;
  const rows: NurseRow[] = [];
  for (const j of nurseJobs) {
    if (j.employeeId !== empId) continue;
    if (!inRange(j.date, from, to)) continue;
    const amount = Number(j.amount) || 0;
    total += amount;
    rows.push({
      id: j.id, date: j.date, serviceName: j.serviceName ?? '',
      patientName: j.patientName ?? '', amount,
    });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { total, count: rows.length, rows };
}

/* ------------------------------------------------------------------ */
/* 6) DAVR ORALIG'I — kunlik / oylik / yillik                          */
/* ------------------------------------------------------------------ */

export type Period = 'daily' | 'monthly' | 'yearly';

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * Davr oralig'i — barcha sahifalar uchun YAGONA.
 * anchor: daily -> YYYY-MM-DD, monthly -> YYYY-MM, yearly -> YYYY
 */
/* ------------------------------------------------------------------ */
/* 6) SHIFOKOR → TEXNIK yo'naltirishi (davolash kartasiga techOrder)  */
/* ------------------------------------------------------------------ */

export type TechRefRow = { id: string; date: string; patientName: string; service: string };

/** Shifokorning texnikga yo'naltirishlari: davrda tech-order bor davolashlar soni × admin belgilagan bonus. */
export function techReferralBonus(
  treatments: Array<{
    id: string; patient?: string; service?: string; date?: string | number | Date; doctor?: string;
    techOrderEnabled?: boolean; techOrderItems?: Array<{ name: string; qty?: number }>;
  }>,
  from: string, to: string, empId: string, empName: string, bonusPer: number,
): { total: number; count: number; rows: TechRefRow[] } {
  const rows: TechRefRow[] = [];
  for (const t of treatments as any[]) {
    const ref = t.doctor;
    if (!ref || (ref !== empId && ref !== empName)) continue;
    if (!t.techOrderEnabled) continue;
    if (!Array.isArray(t.techOrderItems) || t.techOrderItems.length === 0) continue;
    let d = '';
    if (typeof t.date === 'number') d = new Date(t.date).toISOString().slice(0, 10);
    else if (t.date instanceof Date) d = t.date.toISOString().slice(0, 10);
    else if (typeof t.date === 'string') d = t.date.slice(0, 10);
    if (!inRange(d, from, to)) continue;
    rows.push({ id: t.id, date: d, patientName: t.patient ?? '', service: t.service ?? '' });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { total: rows.length * (Number(bonusPer) || 0), count: rows.length, rows };
}

export function periodRange(period: Period, anchor: string): { from: string; to: string; label: string; months: number } {
  if (period === 'daily') return { from: anchor, to: anchor, label: anchor, months: 1 / 30 };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad2(m)}-01`, to: `${y}-${pad2(m)}-${pad2(last)}`, label: anchor, months: 1 };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31`, label: anchor, months: 12 };
}

/** Bugungi kun uchun anchor qiymatlari. */
export function todayAnchors(): { ymd: string; ym: string; y: string } {
  const d = new Date();
  const ymd = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return { ymd, ym: ymd.slice(0, 7), y: String(d.getFullYear()) };
}
