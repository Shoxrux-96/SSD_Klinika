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
import type { ServiceAssignment, Employee } from './store';
import { effectiveRole } from './store';
import { paymentYmd } from './paymentsStore';
import { labTestDate, type LabTestRecord } from './clinicalData';

export type ShareFn = (name: string | null | undefined, serviceName: string, serviceId?: string | null) => number;

/** Xizmat narxini so'mda beradi (valyuta maydonlarini hisobga olib). */
// Admin har bir shifokor/stomatolog uchun labBonusni alohida belgilashi mumkin.
// Agar belgilanmagan bo'lsa standart 50 000 so'm ishlatiladi (admin istalgan
// vaqt AdminPayroll modalida tahrirlab 0 ga ham o'zgartirishi mumkin).
export const DEFAULT_LAB_BONUS = 50000;
/** Standart lab-yo'naltirish bonusi rolga qarab: stomatolog bonus OLMAYDI (klinika qoidasi) — yangi stomatologlarda ham 0. */
export const defaultLabBonus = (role?: string | null) => (role === 'stomatolog' ? 0 : DEFAULT_LAB_BONUS);

export function servicePriceSom(svc: { currency?: string; price?: number; somValue?: number } | undefined): number {
  if (!svc) return 0;
  return svc.currency === 'som' ? (svc.price ?? 0) : (svc.somValue ?? svc.price ?? 0);
}

function inRange(d: string | null | undefined, from: string, to: string): boolean {
  return !!d && d >= from && d <= to;
}

function isMe(id: string | null | undefined, name: string | null | undefined, empId: string, empName: string): boolean {
  // To'lovda xodim id si bor bo'lsa — faqat id (bir xil ismli ikki xodimga ikki marta yozilmasin).
  if (empId && id) return id === empId;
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
  ownColumnIds?: Set<string>,
): { total: number; revenue: number; count: number; rows: TreatShareRow[] } {
  let total = 0, revenue = 0;
  const rows: TreatShareRow[] = [];
  // Har rol ulushi o'z ustunida: laborant → Laboratoriya, texnik → Texnik, hamshira → Hamshira.
  if (ownColumnIds?.has(empId)) return { total, revenue, count: 0, rows };
  for (const p of payments) {
    if (!isMe(p.doctorId, p.doctorName, empId, empName)) continue;
    const d = paymentYmd(p.date);
    if (!inRange(d, from, to)) continue;
    const tid = p.treatmentId ?? '';
    if (tid.startsWith('nj:')) continue;
    if (tid.startsWith('lab:')) continue;
    if (tid && excludeTreatmentIds?.has(tid)) continue;
    const paid = Number(p.total) || 0;
    // To'lov paytida muzlatilgan foiz birinchi; bo'lmasa joriy biriktirish (serviceId bo'yicha).
    const pct = typeof p.sharePct === 'number' ? p.sharePct : shareFor(empName, p.serviceName, p.serviceId);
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

/** Xodim NOMIGA yozilgan kassa to'lovlaridan ulush (texnik va hamshira o'z ustuni uchun). */
function directShares(payments: Payment[], from: string, to: string, empId: string, shareFor?: ShareFn): TreatShareRow[] {
  const rows: TreatShareRow[] = [];
  for (const p of payments) {
    if (p.doctorId !== empId) continue;
    const d = paymentYmd(p.date);
    if (!inRange(d, from, to) || /^(nj|lab):/.test(p.treatmentId ?? '')) continue;
    const pct = typeof p.sharePct === 'number' ? p.sharePct : (shareFor?.(empId, p.serviceName, p.serviceId) ?? 0);
    const paid = Number(p.total) || 0;
    if (pct > 0) rows.push({ paymentId: p.id, date: d, patientName: p.patientName, serviceName: p.serviceName, paid, pct, share: (paid * pct) / 100 });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 2) TEXNIK — davolash kartasidagi techOrder asosida kassa to'lovlari  */
/* ------------------------------------------------------------------ */

export type TechShareRow = { paymentId: string; date: string; patientName: string; serviceName: string; paid: number; pct: number; share: number };

/**
 * Texnik xodim daromadi — faqat shifokor techOrder yaratgan davolashlardan.
 * Har bir kassa to'lovida, agar shu to'lovning treatmentId'siga tegishli
 * davolash kartasida techOrder.enabled === true va techOrder.techId === empId
 * bo'lsa, techOrder.rows'dan xizmat ulushi (sharePct) olinadi.
 */
export function techShareFromPayments(
  payments: Payment[], services: { id: string; name: string }[], assignments: ServiceAssignment[],
  from: string, to: string, empId: string,
  treatments?: Array<{ id: string; techOrder?: any; techOrderEnabled?: boolean; techStaffItems?: Array<{ employeeId: string; amount: number; service?: string }>; amount?: number }>,
  texnikIds?: Set<string>,
): { total: number; count: number; rows: TechShareRow[] } {
  const treatmentMap = new Map<string, any>();
  if (treatments) {
    for (const t of treatments) treatmentMap.set(t.id, t);
  }
  const serviceIdByName = new Map(services.map((x) => [x.name, x.id]));
  let total = 0;
  const rows: TechShareRow[] = [];
  // Eski (legacy) davolashlar: texnik xodim summasi (techStaffItems) bemor to'loviga
  // qo'shilgan edi. Texnikka shu summa kassaga tushgan pul hisobidan, davolash
  // bo'yicha jami summadan oshmagan holda (eng eski to'lovdan boshlab) yoziladi.
  const legacyPaidSoFar = new Map<string, number>();
  const chrono = [...payments].sort((a, b) => a.date - b.date);
  for (const p of chrono) {
    const tid = p.treatmentId ?? '';
    const tr = tid ? treatmentMap.get(tid) : undefined;
    if (!tr || tr.techOrder?.enabled || !tr.techOrderEnabled || !Array.isArray(tr.techStaffItems)) continue;
    const mine = tr.techStaffItems.filter((it: any) => it.employeeId === empId)
      .reduce((s2: number, it: any) => s2 + (Number(it.amount) || 0), 0);
    if (mine <= 0) continue;
    const staffTotal = tr.techStaffItems.reduce((s2: number, it: any) => s2 + (Number(it.amount) || 0), 0);
    const before = legacyPaidSoFar.get(tid) ?? 0;
    const paid = Number(p.total) || 0;
    // Bemor avval xizmat (amount) qismini, keyin texnik qismni to'lagan deb hisoblanadi.
    const svcPart = Number(tr.amount) || 0;
    const techPaidBefore = Math.max(0, before - svcPart);
    const techPaidAfter = Math.min(staffTotal, Math.max(0, before + paid - svcPart));
    legacyPaidSoFar.set(tid, before + paid);
    const gained = Math.max(0, techPaidAfter - techPaidBefore) * (mine / staffTotal);
    const d = paymentYmd(p.date);
    if (gained <= 0 || !inRange(d, from, to)) continue;
    total += gained;
    rows.push({ paymentId: p.id, date: d, patientName: p.patientName, serviceName: p.serviceName, paid, pct: paid > 0 ? Math.round((gained / paid) * 1000) / 10 : 0, share: gained });
  }
  // Davolash bitta to'lov bilan to'lanadi (bir nechta xizmat): texnik ulushi = to'lov ×
  // Σ(xizmat summasi × texnik %) / davolash summasi; davolash bo'yicha jami texnik summasidan
  // (techOrder qatorlari techAmount) oshmaydi. Eng eski to'lovdan boshlab hisoblanadi.
  const combinedShare = new Map<string, { pct: number; share: number }>();
  const capUsed = new Map<string, number>();
  for (const p of chrono) {
    if (p.line) continue;
    const tid = p.treatmentId ?? '';
    const tr = tid ? treatmentMap.get(tid) : undefined;
    const o = tr?.techOrder;
    if (!o?.enabled || o.techId !== empId || !Array.isArray(o.rows)) continue;
    const lineTotal = (r: any) => Number(r.lineTotal) || 0;
    const rowShare = (r: any) => Number(r.techAmount) || (lineTotal(r) * (Number(r.sharePct) || 0)) / 100;
    const base = Number(tr.amount) || o.rows.reduce((s2: number, r: any) => s2 + lineTotal(r), 0);
    if (base <= 0) continue;
    const cap = o.rows.reduce((s2: number, r: any) => s2 + rowShare(r), 0);
    const paid = Number(p.total) || 0;
    const used = capUsed.get(tid) ?? 0;
    const share = Math.max(0, Math.min(cap - used, (paid * cap) / base));
    capUsed.set(tid, used + share);
    combinedShare.set(p.id, { pct: paid > 0 ? Math.round((share / paid) * 1000) / 10 : 0, share });
  }
  for (const p of payments) {
    const d = paymentYmd(p.date);
    if (!inRange(d, from, to)) continue;
    const tid = p.treatmentId ?? '';
    if (tid.startsWith('nj:')) continue;
    if (tid.startsWith('lab:')) continue;
    if (!tid) continue;
    const tr = treatmentMap.get(tid);
    if (!tr) continue;
    const techOrd = tr.techOrder;
    if (!techOrd || !techOrd.enabled || techOrd.techId !== empId) continue;
    // Butun davolash uchun bitta to'lov (qatorsiz) — vaznli ulush (yuqorida hisoblangan).
    if (!p.line) {
      const c = combinedShare.get(p.id);
      if (!c || c.share <= 0) continue;
      total += c.share;
      rows.push({ paymentId: p.id, date: d, patientName: p.patientName, serviceName: p.serviceName, paid: Number(p.total) || 0, pct: c.pct, share: c.share });
      continue;
    }
    const sid = p.serviceId || serviceIdByName.get(p.serviceName);
    if (!sid) continue;
    const ordRow = Array.isArray(techOrd.rows) && (techOrd.rows.find((r: any) => r.serviceId === sid)
      ?? techOrd.rows.find((r: any) => r.serviceName === p.serviceName));
    const pct = ordRow ? Number(ordRow.sharePct) || 0 : 0;
    if (!pct) continue;
    const paid = Number(p.total) || 0;
    const share = (paid * pct) / 100;
    total += share;
    rows.push({ paymentId: p.id, date: d, patientName: p.patientName, serviceName: p.serviceName, paid, pct, share });
  }
  if (texnikIds?.has(empId)) {
    const counted = new Set(rows.map((r) => r.paymentId));
    for (const r of directShares(payments, from, to, empId)) {
      if (counted.has(r.paymentId)) continue;
      total += r.share;
      rows.push(r);
    }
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

/** Laborant daromadini aniqlash uchun kontekst (makeLabContext bilan yasaladi). */
export type LabContext = {
  /** serviceId → shu xizmatga ulushi > 0 bo'lgan LABORANT rolidagi xodimlar. */
  laborantsByService: Map<string, Array<{ id: string; name: string }>>;
  serviceIdByName: Map<string, string>;
  /** treatmentId → kabinetga chaqirgan laborant (navbat orqali kelgan lab tahlillari). */
  treatmentLaborant: Map<string, string>;
  /** Laborant rolidagi xodimlar id'lari. */
  laborantIds: Set<string>;
  texnikIds: Set<string>;
  nurseIds: Set<string>;
  /** Ulushi "Davolash"ga EMAS, o'z ustuniga yoziladiganlar (laborant, texnik, hamshira). */
  ownColumnIds: Set<string>;
};

export function makeLabContext(
  employees: Employee[],
  services: Array<{ id: string; name: string }>,
  assignments: ServiceAssignment[],
  treatments: Array<{ id: string; laborant?: string; laborantId?: string }> = [],
): LabContext {
  const labEmp = new Map(employees.filter((e) => effectiveRole(e) === 'laborant').map((e) => [e.id, e.fullName]));
  const laborantsByService = new Map<string, Array<{ id: string; name: string }>>();
  for (const a of assignments) {
    const name = labEmp.get(a.employeeId);
    if (!name || !(Number(a.doctorShare) > 0)) continue;
    const list = laborantsByService.get(a.serviceId) ?? [];
    list.push({ id: a.employeeId, name });
    laborantsByService.set(a.serviceId, list);
  }
  const idsOf = (...roles: string[]) => new Set(employees.filter((e) => roles.includes(effectiveRole(e))).map((e) => e.id));
  const treatmentLaborant = new Map<string, string>();
  for (const t of treatments) {
    const who = t.laborantId || t.laborant;
    if (who) treatmentLaborant.set(t.id, who);
  }
  return { laborantsByService, serviceIdByName: new Map(services.map((x) => [x.name, x.id])), treatmentLaborant, laborantIds: new Set(labEmp.keys()),
    texnikIds: idsOf('texnik'), nurseIds: idsOf('hamshira'), ownColumnIds: idsOf('laborant', 'texnik', 'hamshira') };
}

/**
 * Laborant daromadi — YAGONA KASSA TO'LOVIDAN.
 *
 * Ikki yo'l bilan kelgan lab to'lovlari hisoblanadi:
 *   1) Laboratoriya to'lovi: Payment.treatmentId === "lab:<labResultId>".
 *   2) Navbat → kabinet orqali kelgan tahlil: oddiy davolash to'lovi, ammo xizmat
 *      laborantga biriktirilgan (ulush > 0). Shu yo'l ilgari hisobga olinmasdi va
 *      laborant hech narsa olmasdi.
 *
 * Kim oladi — FAQAT tahlilni BAJARGAN laborant (taxmin yo'q):
 *   * lab natijasida yozilgan laborant, yoki
 *   * bemorni kabinetga chaqirgan laborant (davolash notes.laborantId).
 * Bajaruvchi qayd etilmagan to'lov uchun hech kimga laborant ulushi yozilmaydi
 * (ilgari biriktirilgan laborantlarga teng bo'lib berilardi — bajarmagan xodim ham
 * daromad olardi). Yangi oqimda yo'naltirish kassada laborant nomiga to'lanadi va
 * ulush davolash ulushida (treatShareFromPayments) hisoblanadi.
 */
export function labWorkEarnings(
  payments: Payment[],
  labTests: LabTestRecord[],
  _serviceByName: Map<string, any>,
  shareFor: ShareFn,
  from: string, to: string, empId: string, empName: string,
  ctx?: LabContext,
): { total: number; revenue: number; count: number; rows: LabWorkRow[] } {
  const labById = new Map<string, any>();
  for (const l of labTests as any[]) labById.set(l.id, l);
  const isMeRef = (who: string) => who === empId || who === empName;

  let total = 0, revenue = 0;
  const rows: LabWorkRow[] = [];
  for (const p of payments) {
    const tid = p.treatmentId ?? '';
    if (tid.startsWith('nj:')) continue;
    const d = paymentYmd(p.date);
    if (!inRange(d, from, to)) continue;

    let testType = p.serviceName;
    let recorded: string | undefined;
    let status = 'tayyor';
    let patientName = p.patientName;
    if (tid.startsWith('lab:')) {
      const l = labById.get(tid.slice(4));
      testType = l?.testType ?? p.serviceName;
      recorded = l?.laborant || undefined;
      status = l?.status ?? status;
      patientName = l?.patientName ?? patientName;
    } else {
      if (!ctx) continue; // kontekstsiz faqat lab: to'lovlari (eski xatti-harakat)
      // To'lov laborant nomiga yozilgan bo'lsa — bajaruvchi o'sha; boshqaga berilmaydi.
      if (p.doctorId && ctx.laborantIds.has(p.doctorId)) recorded = p.doctorId;
      else if (p.doctorId === empId) continue; // shifokorning o'z xizmati — davolash ulushida
      else recorded = tid ? ctx.treatmentLaborant.get(tid) : undefined;
    }

    // Bajaruvchi qayd etilmagan yoki boshqa xodim — bu xodimga ulush yo'q.
    if (!recorded || !isMeRef(recorded)) continue;
    const sid = p.serviceId || ctx?.serviceIdByName.get(testType) || '';
    // To'lovda muzlatilgan foiz birinchi (davolash ulushi bilan bir xil qoida).
    const pct = p.doctorId === empId && typeof p.sharePct === 'number' ? p.sharePct : shareFor(empName, testType, sid || undefined);
    if (pct <= 0) continue;

    const paid = Number(p.total) || 0;
    const share = (paid * pct) / 100;
    revenue += paid;
    total += share;
    rows.push({ id: p.id, date: d, patientName, testType, status, price: paid, pct, share });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return { total, revenue, count: rows.length, rows };
}

/* ------------------------------------------------------------------ */
/* 4) LAB YO'NALTIRISH BONUSI (shifokor uchun)                         */
/* ------------------------------------------------------------------ */

export type LabRefRow = { id: string; date: string; patientName: string; testType: string; status: string; laborant?: string };

/**
 * Shifokorning laboratoriyaga yo'naltirishlari: soni × admin belgilagan bonus.
 *
 * Yangi oqim (`ref` berilsa): bitta yo'naltirish = davolash yozuvidagi bitta laboratoriya
 * yozuvi (kind 'lab_referral'), necha tahlil bo'lishidan qat'i nazar BITTA bonus. Bonus
 * kassada to'langandan keyin, birinchi to'lov sanasida hisoblanadi (to'lanmagan yo'naltirish
 * uchun bonus yo'q). Eski lab natijalari (labDoctor) ham sanaladi, ammo shu bemorga shu kuni
 * yo'naltirish yozuvi bo'lsa — takror sanalmaydi.
 */
export function labReferralBonus(
  labTests: LabTestRecord[], from: string, to: string, empId: string, empName: string, bonusPer: number,
  ref?: { treatments: Array<any>; payments: Payment[] },
): { total: number; count: number; rows: LabRefRow[] } {
  const rows: LabRefRow[] = [];
  const refKeys = new Set<string>();
  if (ref) {
    const firstPaid = new Map<string, number>();
    for (const p of ref.payments) {
      if (!p.treatmentId) continue;
      const cur = firstPaid.get(p.treatmentId);
      if (cur === undefined || p.date < cur) firstPaid.set(p.treatmentId, p.date);
    }
    for (const t of ref.treatments) {
      if (t.kind !== 'lab_referral' || t.cancelled) continue;
      refKeys.add(`${t.patientId ?? t.patient}|${t.date}`);
      if (t.referredById !== empId && t.referredBy !== empName) continue;
      const paidAt = firstPaid.get(t.id);
      if (paidAt === undefined) continue;
      const d = paymentYmd(paidAt);
      if (!inRange(d, from, to)) continue;
      rows.push({
        id: t.id, date: d, patientName: t.patient ?? '',
        testType: (Array.isArray(t.services) ? t.services : [t.service]).filter(Boolean).join(', '),
        status: t.status ?? '', laborant: t.doctor,
      });
    }
  }
  const refIds = new Set((ref?.treatments ?? []).filter((t) => t.kind === 'lab_referral').map((t) => t.id));
  for (const l of labTests as any[]) {
    if (l.treatmentId && refIds.has(l.treatmentId)) continue; // yo'naltirish bonusi yuqorida sanalgan
    const who = l.labDoctor;
    if (!who || (who !== empId && who !== empName)) continue;
    const d = labTestDate(l);
    if (!inRange(d, from, to)) continue;
    if (refKeys.has(`${l.patientId ?? l.patientName}|${d}`)) continue;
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

/** Hamshiralar ulush asosida ISHLAMAYDI (faqat maosh) — daromad sahifalarida doim 0. */
export function nurseEarnings(
  _nurseJobs: any[], _from: string, _to: string, _empId: string,
  _direct?: { payments: Payment[]; nurseIds: Set<string>; shareFor?: ShareFn },
): { total: number; count: number; rows: NurseRow[] } {
  return { total: 0, count: 0, rows: [] };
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
    techOrderEnabled?: boolean; techOrderItems?: Array<{ name: string; qty?: number }>; techOrder?: any;
  }>,
  from: string, to: string, empId: string, empName: string, bonusPer: number,
): { total: number; count: number; rows: TechRefRow[] } {
  const rows: TechRefRow[] = [];
  for (const t of treatments as any[]) {
    const ref = t.doctor;
    if (!ref || (ref !== empId && ref !== empName)) continue;
    // Eski oqim: texnik mahsulotlari (techOrderItems). Yangi oqim: texnik XIZMATLARI (techOrder.rows).
    const legacy = !!t.techOrderEnabled && Array.isArray(t.techOrderItems) && t.techOrderItems.length > 0;
    const modern = !!t.techOrder?.enabled && Array.isArray(t.techOrder.rows) && t.techOrder.rows.length > 0;
    if (!legacy && !modern) continue;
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
