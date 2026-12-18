import { useEffect, useSyncExternalStore } from 'react';
import { tokenRole, canReadAllTransactions } from '../lib/tokenRole';
import { registerRefetcher } from './realtime';

/* ---------- shared helpers ---------- */
async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    // Server tushuntirgan xabar (masalan "to'langan xizmatni olib tashlab bo'lmaydi") foydalanuvchiga yetsin.
    let msg = `API ${path} failed: ${res.status}`;
    try { const j = await res.clone().json(); if (j && typeof j.error === 'string') msg = j.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

/* ---------------- Treatments ---------------- */
export type TreatmentStatus = 'rejalashtirildi' | 'davolanmoqda' | 'yakunlandi';
export type TechOrderItem = { name: string; qty: number; note?: string };
// Texnik buyurtma — texnik xodim va uning xizmati (summasi bilan)
export type TechStaffItem = { employeeId: string; technician: string; service: string; amount: number };
export type AdmissionTests = {
  rw?: boolean; oits?: boolean; feces?: boolean; pediculosis?: boolean; other?: string;
};

// --- Davolashning texnik qismi (bemor to'laydigan) — YAGONA manba ---
// Texnik mahsulot: soni × sotuv narxi (salePrice).  Texnik buyurtma: hodim xizmati summasi.
export function treatmentTechAmount(
  t: { techOrderEnabled?: boolean; techOrderItems?: TechOrderItem[]; techStaffItems?: TechStaffItem[] } | null | undefined,
  salePriceByName: Map<string, number>,
): number {
  // Bemor to'lovidagi texnik qism — mahsulotlar (toj, keramika).
  // Yangi davolashlarda texnik xodim summasi bemor to'loviga qo'shilmaydi: texnik
  // daromadi techOrder ulushi sifatida kassa to'lovidan keladi. ESKI yozuvlarda
  // (techStaffItems) esa texnik ish narxi bemordan olingan — uni qarzdan tashlab
  // yuborsak, to'langan davolash "ortiqcha to'langan" bo'lib ko'rinadi. Shuning
  // uchun eski techStaffItems summasi ham bemor to'loviga kiradi (yangi kod uni yozmaydi).
  if (!t || !t.techOrderEnabled) return 0;
  const products = (t.techOrderItems ?? []).reduce((s, it) => s + (Number(it.qty) || 0) * (salePriceByName.get(it.name) ?? 0), 0);
  const legacyStaff = (t.techStaffItems ?? []).reduce((s, it) => s + (Number(it.amount) || 0), 0);
  return products + legacyStaff;
}

// Bemorning QARZI (to'lashi kerak bo'lgan qolgan summa): jami − laboratoriyada allaqachon to'langan qism.
// Qarz hisobining yagona manbasi — kassa va bemor qarzlari shundan foydalanadi.
export function treatmentPayable(
  t: { amount?: number; labCredit?: number; techOrderEnabled?: boolean; techOrderItems?: TechOrderItem[]; techStaffItems?: TechStaffItem[] },
  salePriceByName: Map<string, number>,
): number {
  return Math.max(0, treatmentGrandTotal(t, salePriceByName) - (Number(t.labCredit) || 0));
}

// Bemor to'laydigan jami = xizmatlar (amount) + texnik qism. Kassa, Davolash jadvali va chek shundan oladi.
export function treatmentGrandTotal(
  t: { amount?: number; techOrderEnabled?: boolean; techOrderItems?: TechOrderItem[]; techStaffItems?: TechStaffItem[] },
  salePriceByName: Map<string, number>,
): number {
  return (Number(t.amount) || 0) + treatmentTechAmount(t, salePriceByName);
}
export type Treatment = {
  id: string;
  // Server hisoblaydi: shu davolash xizmatlari uchun allaqachon to'langan laboratoriya summasi (ikki marta to'lamaslik)
  labCredit?: number;
  // Asosiy identifikator: patients.id (UUID). Eski yozuvlar uchun ism-familya bo'lishi mumkin.
  patientId?: string;
  // Qo'shimcha identifikator (xavfsizlik/legacy fallback)
  patientJshshir?: string;
  // Ko'rsatish uchun ism (hamma UI shu yerdan oladi)
  patient: string;
  diagnosis: string;
  service?: string;
  // Server qo'shadi: ID bo'yicha topilgan to'liq ism/nom (ko'rsatish uchun; saqlanmaydi).
  doctorName?: string;
  serviceName?: string;
  services?: string[];
  amount?: number;
  teeth?: string[];        // stomatolog: tanlangan tishlar (FDI) — notes JSON ichida saqlanadi
  complaints?: string;
  methods?: string;
  advice?: string;
  examPlan?: string;
  treatmentPlan?: string;
  doctorNote?: string;
  techOrderEnabled?: boolean;
  techOrderItems?: TechOrderItem[];
  techStaffItems?: TechStaffItem[];
  // Navbat orqali kelgan lab tahlilini kabinetga chaqirgan laborant (notes ichida).
  laborant?: string;
  laborantId?: string;
  // Oqim maydonlari (notes ichida):
  serviceIds?: string[];
  appointmentId?: string;      // bog'langan navbat/qabul id
  servicePrices?: Record<string, number>; // xizmat id → yozilgan paytdagi narx (kassa qatorlari)
  serviceCounts?: Record<string, number>;
  kind?: 'lab_referral' | 'referral'; // yo'naltirish yozuvi (lab yoki boshqa xodim)
  referredBy?: string;         // yo'naltirgan shifokor (ism)
  referredById?: string;
  parentTreatmentId?: string;
  labReferralIds?: string[];   // shu davolashdan yaratilgan lab yozuvlari
  cancelled?: boolean;
  doctor: string;
  date: string;
  status: TreatmentStatus;
  admissionTime?: string; dischargeDate?: string; dischargeTime?: string;
  department?: string; roomNo?: string; stayDays?: string;
  bloodGroup?: string; rh?: string; drugAllergy?: string;
  height?: string; weight?: string; temperature?: string;
  workplace?: string; transport?: string; timeSinceOnset?: string;
  disabilityType?: string; warVeteran?: string;
  complication?: string; comorbidity?: string;
  admissionCount?: 'first' | 'repeat'; totalAdmissions?: string;
  anesthesia?: string; sickLeave?: string;
  treatmentResult?: string; workCapacity?: string; expertiseConclusion?: string;
  specialMarks?: string; admissionTests?: AdmissionTests;
  headOfDepartment?: string; receptionNote?: string;
  pathologyConclusion?: string; pathDxMain?: string;
  pathDxComplication?: string; pathDxComorbid?: string;
  pathologistName?: string;
};

// API row shape → frontend Treatment
// `patient_id` DB maydoni endi UUID'ni ushlaydi; eski yozuvlar uchun esa ism qolishi mumkin.
// Ism-familya alohida `notes.patientName` ichida saqlanadi (UI uchun).
function trFromApi(row: any): Treatment {
  const extra = row.notes ? safeJson(row.notes) : {};
  return {
    id: row.id,
    labCredit: Number(row.labCredit) || 0,
    patientId: row.patientId ?? undefined,
    patientJshshir: row.patientJshshir ?? extra.patientJshshir,
    // Asl saqlangan ism/nom birinchi; server topgan to'liq ism faqat ID chiqib qolganda ishlatiladi.
    patient: extra.patientName ?? row.patientName ?? row.patientId ?? '', // ko'rsatish uchun
    doctor: row.doctorId ?? '',
    doctorName: row.doctorName ?? undefined,
    // Davolashda xizmatlar matni (notes.service) bo'lsa — o'sha aslidek ko'rsatiladi, katalog nomi qo'llanmaydi.
    serviceName: extra.service ? undefined : (row.serviceName ?? undefined),
    diagnosis: row.diagnosis ?? '',
    service: row.serviceId ?? undefined,
    amount: row.price ?? 0,
    date: row.date,
    status: (row.status ?? 'rejalashtirildi') as TreatmentStatus,
    methods: row.procedure ?? undefined,
    ...extra,
  };
}
function trToApi(t: Partial<Treatment>) {
  const {
    id, patient, patientId, patientJshshir, doctor, diagnosis, service, amount, date, status, methods,
    doctorName: _dn, serviceName: _sn, labCredit: _lc,
    ...rest
  } = t as any;
  // Agar yangi yozuv UUID bilan kelgan bo'lsa, ism `notes.patientName` ga ketadi
  const mergedExtra = { ...rest, ...(patient !== undefined ? { patientName: patient } : {}) };
  return {
    ...(id ? { id } : {}),
    ...(patientId !== undefined ? { patientId } : (patient !== undefined ? { patientId: patient } : {})),
    ...(patientJshshir !== undefined ? { patientJshshir } : {}),
    ...(doctor !== undefined ? { doctorId: doctor } : {}),
    ...(diagnosis !== undefined ? { diagnosis } : {}),
    ...(service !== undefined ? { serviceId: service || null } : {}),
    ...(amount !== undefined ? { price: Number(amount) || 0 } : {}),
    ...(date !== undefined ? { date } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(methods !== undefined ? { procedure: methods } : {}),
    notes: Object.keys(mergedExtra).length ? JSON.stringify(mergedExtra) : null,
  };
}
/** Jadvallarda ko'rsatish uchun: ID emas, to'liq ism/nom. */
export const trDoctorLabel = (t: { doctor?: string; doctorName?: string }) => t.doctorName || t.doctor || '';
/** Davolashdagi xizmatlar: yozuvda saqlangan haqiqiy ro'yxat (notes.services) aslidek; bo'lmasa katalog nomi; oxirida saqlangan qiymat. */
export const trServiceLabel = (t: { service?: string; serviceName?: string; services?: string[]; diagnosis?: string }) => {
  const list = Array.isArray(t.services) ? t.services.filter(Boolean) : [];
  if (list.length) return list.join(', ');
  return t.serviceName || t.service || t.diagnosis || '';
};
function safeJson(s: string): any { try { return JSON.parse(s); } catch { return {}; } }

let trState: Treatment[] = [];
const trListeners = new Set<() => void>();
function emitTr() { trListeners.forEach((l) => l()); }
function subTr(l: () => void) { trListeners.add(l); return () => trListeners.delete(l); }

let trHydrated = false;
async function hydrateTr() {
  if (trHydrated || typeof window === 'undefined') return;
  trHydrated = true;
  try {
    const rows = await api<any[]>('/treatments');
    trState = rows.map(trFromApi).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    emitTr();
  } catch (e) { console.error('treatments hydrate failed', e); }
}

// Tashqaridan (masalan navbat oqimi) yangi davolash yozuvi qo'shilганда —
// ro'yxatni darhol yangilash uchun.
export async function refreshTreatments() {
  if (typeof window === 'undefined') return;
  try {
    const rows = await api<any[]>('/treatments');
    trState = rows.map(trFromApi).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    trHydrated = true;
    emitTr();
  } catch (e) { console.error('treatments refresh failed', e); }
}

// Real-time: davolash yozuvlari va laboratoriya natijalarini qayta yuklaymiz.
registerRefetcher(() => { refreshTreatments().catch(() => {}); hydrateLab().catch(() => {}); });

export function useTreatments(): Treatment[] {
  useEffect(() => { hydrateTr(); }, []);
  return useSyncExternalStore(subTr, () => trState, () => trState);
}

export async function addTreatment(t: Omit<Treatment, 'id'>) {
  const created = await api<any>('/treatments', {
    method: 'POST',
    body: JSON.stringify(trToApi({ ...t, id: ((t as any).id ?? `T-${Date.now().toString(36).toUpperCase()}`) as any })),
  });
  const row = trFromApi(created);
  trState = [row, ...trState];
  emitTr();
  return row;
}
export async function updateTreatment(id: string, patch: Partial<Treatment>) {
  const updated = await api<any>(`/treatments/${id}`, {
    method: 'PATCH', body: JSON.stringify(trToApi(patch)),
  });
  const before = trState.find((t) => t.id === id);
  const after = trFromApi(updated);
  trState = trState.map((t) => (t.id === id ? after : t));
  emitTr();

  // Oqim avtomatizatsiyasi: davolash "yakunlandi" bo'lsa va to'lov hali qilinmagan bo'lsa,
  // qarz daftariga avtomatik qo'shamiz. Kassir uni ko'rib to'lovni amalga oshiradi.
  const becameDone =
    patch.status === 'yakunlandi' && before && before.status !== 'yakunlandi';
  if (becameDone && (after.amount ?? 0) > 0) {
    try { await autoDeferIfUnpaid(after); } catch (e) { console.warn('auto-defer failed', e); }
  }
}

async function autoDeferIfUnpaid(t: Treatment) {
  // Transaction mavjudmi (shu treatment uchun to'lov qilinganmi)?
  let txns: any[] = [];
  if (!canReadAllTransactions(tokenRole())) return; // shifokor /transactions o'qiy olmaydi
  try { txns = await api<any[]>('/transactions'); } catch { return; }
  const paid = txns.some((x) => {
    if (x.type !== 'income') return false;
    try {
      const desc = typeof x.description === 'string' ? JSON.parse(x.description) : x.description;
      return desc?.treatmentId === t.id;
    } catch { return false; }
  });
  if (paid) return;

  // Qarz jadvalida allaqachon bor-yo'qligini tekshirib qo'shamiz.
  let debts: any[] = [];
  try { debts = await api<any[]>('/debts'); } catch { return; }
  if (debts.some((d) => d.treatmentId === t.id && d.status === 'ochiq')) return;

  const body = {
    id: `D-${Date.now().toString(36).toUpperCase()}`,
    treatmentId: t.id,
    patientId: t.patientId ?? null,
    patientJshshir: t.patientJshshir ?? null,
    patient: t.patient,
    doctor: t.doctor,
    services: t.service ?? (t.services?.[0] ?? ''),
    amount: t.amount ?? 0,
    date: t.date,
    note: "Davolash yakunlangan — to'lov kutilmoqda",
    status: 'ochiq',
    deferredAt: Date.now(),
  };
  await api('/debts', { method: 'POST', body: JSON.stringify(body) });
}
export async function removeTreatment(id: string) {
  await api(`/treatments/${id}`, { method: 'DELETE' });
  trState = trState.filter((t) => t.id !== id);
  emitTr();
}

/* ---------------- Prescriptions ---------------- */
export type Prescription = {
  id: string;
  patientId?: string;      // UUID (yangi yozuvlar)
  patientJshshir?: string; // qo'shimcha identifikator
  patient: string;          // ko'rsatish uchun ism
  doctor: string;
  meds: string;
  date: string;
};

function rxFromApi(row: any): Prescription {
  const meds = Array.isArray(row.medications)
    ? row.medications.map((m: any) => (typeof m === 'string' ? m : m?.name ?? '')).join(', ')
    : row.notes ?? '';
  const extra = row.notes && !Array.isArray(row.medications) ? {} : safeJson(row.notes ?? '{}');
  return {
    id: row.id,
    patientId: row.patientId ?? undefined,
    patientJshshir: row.patientJshshir ?? extra.patientJshshir,
    patient: extra.patientName ?? row.patientId ?? '',
    doctor: row.doctorId ?? '',
    meds,
    date: row.date,
  };
}
function rxToApi(p: Partial<Prescription>) {
  const { id, patient, patientId, patientJshshir, doctor, meds, date } = p as any;
  return {
    ...(id ? { id } : {}),
    ...(patientId !== undefined ? { patientId } : (patient !== undefined ? { patientId: patient } : {})),
    ...(patientJshshir !== undefined ? { patientJshshir } : {}),
    ...(doctor !== undefined ? { doctorId: doctor } : {}),
    ...(date !== undefined ? { date } : {}),
    ...(meds !== undefined ? { medications: String(meds).split(/\s*,\s*/).filter(Boolean) } : {}),
    ...(patient !== undefined ? { notes: JSON.stringify({ patientName: patient }) } : {}),
  };
}

let rxState: Prescription[] = [];
const rxListeners = new Set<() => void>();
function emitRx() { rxListeners.forEach((l) => l()); }
function subRx(l: () => void) { rxListeners.add(l); return () => rxListeners.delete(l); }

let rxHydrated = false;
// Retseptlar moduli va /prescriptions jadvali olib tashlandi — doim bo'sh ro'yxat.
async function hydrateRx() {
  if (rxHydrated || typeof window === 'undefined') return;
  rxHydrated = true;
  rxState = [];
  emitRx();
}

export function usePrescriptions(): Prescription[] {
  useEffect(() => { hydrateRx(); }, []);
  return useSyncExternalStore(subRx, () => rxState, () => rxState);
}
// Retsept yozish funksiyalari olib tashlangan — /prescriptions endpointi yo'q (modul deprecated).

/* ---------------- Lab tests (read-only here; writes happen in Laboratory page) ---------------- */
export type LabTestRecord = {
  id: string;
  patientId?: string;       // UUID
  patientJshshir?: string; // qo'shimcha identifikator
  patientName: string;      // ko'rsatish uchun
  // Davolashga bog'lanish (ixtiyoriy) — Form003 ichida ko'rsatiladi
  treatmentId?: string;
  testType: string;
  templateId?: string;
  status: string;
  createdAt: number;
  readyAt?: number;
  docDate?: string;
  results?: Record<string, string>;
  labDoctor?: string;
  laborant?: string;
  // To'lov ma'lumotlari (avtomatik hisoblaganda foydalaniladi)
  price: number;            // Lab narxi (som)
  paymentStatus: string;    // unpaid | paid | partial
};

function labFromApi(row: any): LabTestRecord {
  const extra = row.result ? safeJson(row.result) : {};
  return {
    id: row.id,
    patientId: row.patientId ?? undefined,
    patientJshshir: row.patientJshshir ?? extra.patientJshshir,
    patientName: extra.patientName ?? row.patientId ?? '',
    treatmentId: row.treatmentId ?? extra.treatmentId ?? undefined,
    testType: row.testName,
    status: row.status,
    createdAt: Number(row.createdAt) || Date.now(),
    readyAt: extra.readyAt,
    docDate: row.date,
    results: extra.results,
    labDoctor: row.doctorId ?? extra.labDoctor,
    laborant: extra.laborant,
    templateId: extra.templateId,
    // To'lov ma'lumotlari - yangi sanda bazada borishiga ANOQALI
    price: row.price ?? 0,
    paymentStatus: row.paymentStatus ?? "unpaid",
  };
}

let labState: LabTestRecord[] = [];
const labListeners = new Set<() => void>();
function emitLab() { labListeners.forEach((l) => l()); }
function subLab(l: () => void) { labListeners.add(l); return () => labListeners.delete(l); }

let labHydrated = false;
export async function hydrateLab() {
  if (typeof window === 'undefined') return;
  try {
    const rows = await api<any[]>('/lab-results');
    labState = rows.map(labFromApi).sort((a, b) => b.createdAt - a.createdAt);
    labHydrated = true;
    emitLab();
  } catch (e) { console.error('lab hydrate failed', e); }
}

export function useLabTests(enabled: boolean = true): LabTestRecord[] {
  useEffect(() => { if (enabled && !labHydrated) hydrateLab(); }, [enabled]);
  return useSyncExternalStore(subLab, () => labState, () => labState);
}

export async function addLabTest(t: Omit<LabTestRecord, 'id' | 'createdAt'> & { id?: string }) {
  const body = {
    id: t.id ?? `LAB-${Date.now().toString(36).toUpperCase()}`,
    patientId: t.patientId ?? t.patientName, // UUID bo'lsa UUID, aks holda ism (legacy)
    patientJshshir: t.patientJshshir,
    doctorId: t.labDoctor ?? null,
    treatmentId: t.treatmentId ?? null,
    testName: t.testType,
    status: t.status ?? 'yangi',
    date: t.docDate ?? new Date().toISOString().slice(0, 10),
    price: t.price ?? 0, // Narx (agar kiritilganda avtomatik transaction yaradaladi)
    paymentStatus: t.paymentStatus ?? "unpaid", // To'lov holati
    result: JSON.stringify({
      patientName: t.patientName,
      patientJshshir: t.patientJshshir,
      treatmentId: t.treatmentId,
      readyAt: t.readyAt, results: t.results,
      laborant: t.laborant, templateId: t.templateId,
    }),
  };
  const created = await api<any>('/lab-results', { method: 'POST', body: JSON.stringify(body) });
  labState = [labFromApi(created), ...labState];
  emitLab();
  return created.id as string;
}
export async function updateLabTest(id: string, patch: Partial<LabTestRecord>) {
  const existing = labState.find((x) => x.id === id);
  const merged = { ...existing, ...patch } as LabTestRecord;
  const body: any = {};
  if (patch.patientId !== undefined) body.patientId = patch.patientId;
  else if (patch.patientName !== undefined && !merged.patientId) body.patientId = patch.patientName;
  if (patch.patientJshshir !== undefined) body.patientJshshir = patch.patientJshshir;
  if (patch.labDoctor !== undefined) body.doctorId = patch.labDoctor;
  if (patch.treatmentId !== undefined) body.treatmentId = patch.treatmentId;
  if (patch.testType !== undefined) body.testName = patch.testType;
  if (patch.status !== undefined) body.status = patch.status;
  if (patch.docDate !== undefined) body.date = patch.docDate;
  if (patch.price !== undefined) body.price = patch.price;
  if (patch.paymentStatus !== undefined) body.paymentStatus = patch.paymentStatus;
  body.result = JSON.stringify({
    patientName: merged.patientName,
    patientJshshir: merged.patientJshshir,
    treatmentId: merged.treatmentId,
    readyAt: merged.readyAt, results: merged.results,
    laborant: merged.laborant, templateId: merged.templateId,
  });
  const updated = await api<any>(`/lab-results/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  labState = labState.map((x) => (x.id === id ? labFromApi(updated) : x));
  emitLab();
}
export async function removeLabTest(id: string) {
  await api(`/lab-results/${id}`, { method: 'DELETE' });
  labState = labState.filter((x) => x.id !== id);
  emitLab();
}

export function labTestDate(t: LabTestRecord): string {
  if (t.docDate) return t.docDate;
  const ms = t.readyAt ?? t.createdAt;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
