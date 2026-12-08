import { useEffect, useSyncExternalStore , useState} from 'react';
import { registerRefetcher } from './realtime';

// Statsionar (yotib davolanish) yozuvi.
export type StationaryTreatment = {
  id: string;
  patientId: string;
  patientJshshir?: string;
  patientName: string;
  doctorId?: string;
  doctorName: string;
  referrerId?: string;
  referrerName: string;
  diagnosis: string;
  department: string;
  roomNo: string;
  admitDate: string;        // YYYY-MM-DD
  dischargeDate: string;    // '' — hali yotibdi
  days: number;
  dailyPrice: number;
  totalAmount: number;
  doctorSharePercent: number;
  referrerAmount: number;
  status: 'yotibdi' | 'chiqarildi';
  note: string;
  createdAt: number;
};

async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

// Jami va ulushlarni hisoblash (yagona manba — UI ham, saqlash ham shundan)
export function computeStationary(s: {
  days: number; dailyPrice: number; doctorSharePercent: number; referrerAmount: number;
}) {
  const total = Math.max(0, Math.round(s.days * s.dailyPrice));
  const doctorShareGross = Math.round((total * s.doctorSharePercent) / 100);
  const referrerPay = Math.min(doctorShareGross, Math.max(0, Math.round(s.referrerAmount)));
  const doctorNet = doctorShareGross - referrerPay;
  return { total, doctorShareGross, referrerPay, doctorNet };
}

// Admit → discharge oralig'idagi kun soni (ikkala chet ham hisobga olinadi)
export function daysBetween(admit: string, discharge: string): number {
  if (!admit || !discharge) return 0;
  const a = new Date(admit).getTime();
  const d = new Date(discharge).getTime();
  if (Number.isNaN(a) || Number.isNaN(d) || d < a) return 0;
  return Math.round((d - a) / 86400000) + 1;
}

// Daromad qaysi kunga tegishli: chiqarilgan bo'lsa — chiqarilgan sana, aks holda yotgan sana.
export function statEffectiveDate(s: StationaryTreatment): string {
  return s.dischargeDate || s.admitDate;
}

// Davr [from..to] ichidagi statsionar yozuvlari (sana — yuqoridagi qoida bo'yicha).
export function stationaryInRange(rows: StationaryTreatment[], from: string, to: string): StationaryTreatment[] {
  return rows.filter((s) => {
    const d = statEffectiveDate(s);
    return !!d && d >= from && d <= to;
  });
}

// Korxona bo'yicha jami: daromad (jami summa) va shifokorlarga to'lov (ulush, to'liq).
export function stationaryTotals(rows: StationaryTreatment[], from: string, to: string) {
  let revenue = 0, doctorPayout = 0;
  for (const s of stationaryInRange(rows, from, to)) {
    const c = computeStationary(s);
    revenue += c.total;
    doctorPayout += c.doctorShareGross; // = olib boruvchiga qoladi + yo'naltirganga
  }
  return { revenue, doctorPayout, clinicNet: revenue - doctorPayout };
}

// Bitta shifokorning davr ichidagi statsionar daromadi:
//  - olib boruvchi sifatida: ulushdan yo'naltirganga berilgani chegirilgan qism (doctorNet)
//  - yo'naltirgan sifatida: belgilangan summa (referrerPay)
export function stationaryDoctorEarnings(
  rows: StationaryTreatment[], from: string, to: string, empId: string, empName: string,
) {
  let attendingNet = 0, referrerPay = 0;
  const records: StationaryTreatment[] = [];
  for (const s of stationaryInRange(rows, from, to)) {
    const c = computeStationary(s);
    const isAttending = (!!empId && s.doctorId === empId) || (!!s.doctorName && s.doctorName === empName);
    const isReferrer = (!!empId && s.referrerId === empId) || (!!s.referrerName && s.referrerName === empName);
    if (isAttending) attendingNet += c.doctorNet;
    if (isReferrer) referrerPay += c.referrerPay;
    if (isAttending || isReferrer) records.push(s);
  }
  return { attendingNet, referrerPay, total: attendingNet + referrerPay, records };
}

function fromApi(r: any): StationaryTreatment {
  const days = Number(r.days) || 0;
  const dailyPrice = Number(r.dailyPrice) || 0;
  return {
    id: r.id,
    patientId: r.patientId ?? '',
    patientJshshir: r.patientJshshir ?? undefined,
    patientName: r.patientName ?? '',
    doctorId: r.doctorId ?? undefined,
    doctorName: r.doctorName ?? '',
    referrerId: r.referrerId ?? undefined,
    referrerName: r.referrerName ?? '',
    diagnosis: r.diagnosis ?? '',
    department: r.department ?? '',
    roomNo: r.roomNo ?? '',
    admitDate: r.admitDate ?? '',
    dischargeDate: r.dischargeDate ?? '',
    days,
    dailyPrice,
    totalAmount: Number(r.totalAmount) || days * dailyPrice,
    doctorSharePercent: r.doctorSharePercent ?? 40,
    referrerAmount: r.referrerAmount ?? 50000,
    status: r.status === 'chiqarildi' ? 'chiqarildi' : 'yotibdi',
    note: r.note ?? '',
    createdAt: Number(r.createdAt) || Date.now(),
  };
}

function toApi(s: Partial<StationaryTreatment>) {
  const out: Record<string, unknown> = { ...s };
  // totalAmount — doimo days×dailyPrice dan qayta hisoblanadi
  if (s.days != null || s.dailyPrice != null) {
    out.totalAmount = Math.max(0, Math.round((s.days ?? 0) * (s.dailyPrice ?? 0)));
  }
  return out;
}

let state: StationaryTreatment[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

// Yagona kunlik to'lov (admin belgilaydi, barcha bemorlar uchun bir xil).
let dailyFee = 0;

let hydrated = false;
async function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const [rows, feeRes] = await Promise.all([
      api<any[]>('/stationary'),
      api<{ fee: number }>('/stationary/daily-fee').catch(() => ({ fee: 0 })),
    ]);
    dailyFee = Number(feeRes?.fee) || 0;
    state = (Array.isArray(rows) ? rows : []).map(fromApi).sort((a, b) => b.createdAt - a.createdAt);
    emit();
  } catch (e) { console.error('stationary hydrate failed', e); }
}

export function useStationaryDailyFee(): number {
  useEffect(() => { hydrate(); }, []);
  return useSyncExternalStore(subscribe, () => dailyFee, () => dailyFee);
}

// Admin kunlik to'lovni o'zgartiradi — server barcha yozuvlarni qayta hisoblaydi.
export async function setStationaryDailyFee(fee: number) {
  const res = await api<{ fee: number }>('/stationary/daily-fee', { method: 'PUT', body: JSON.stringify({ fee }) });
  dailyFee = Number(res?.fee) || 0;
  hydrated = false;
  await hydrate();
}

// Real-time: statsionar davolashlarni majburiy qayta yuklaymiz.
registerRefetcher(() => { hydrated = false; hydrate().catch(() => {}); });

export function useStationary(enabled: boolean = true): StationaryTreatment[] {
  useEffect(() => { if (enabled) hydrate(); }, [enabled]);
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export async function addStationary(s: Omit<StationaryTreatment, 'id' | 'createdAt' | 'totalAmount'>) {
  const id = `S-${Date.now().toString(36).toUpperCase()}`;
  const row = await api<any>('/stationary', { method: 'POST', body: JSON.stringify(toApi({ ...s, id })) });
  state = [fromApi(row), ...state];
  emit();
}

export async function updateStationary(id: string, patch: Partial<StationaryTreatment>) {
  const row = await api<any>(`/stationary/${id}`, { method: 'PATCH', body: JSON.stringify(toApi(patch)) });
  state = state.map((s) => (s.id === id ? fromApi(row) : s));
  emit();
}

export async function removeStationary(id: string) {
  await api(`/stationary/${id}`, { method: 'DELETE' });
  state = state.filter((s) => s.id !== id);
  emit();
}

// === To'lov asosidagi hisob-kitob ====================================================
// Olib boruvchi va yo'naltirgan shifokorlarning statsionar daromadi — faqat
// kassaga to'lov qilingan ulushgа mutanosib ravishda. Statsionar bo'yicha paid/total
// nisbati qancha bo'lsa, shifokor ulushidan shuncha ulushi hisoblanadi.
export function stationarySharesEarned(
  s: Pick<StationaryTreatment, 'days' | 'dailyPrice' | 'doctorSharePercent' | 'referrerAmount'>,
  paid: number,
): { doctorEarned: number; referrerEarned: number; ratio: number; paid: number; total: number } {
  const c = computeStationary(s);
  if (c.total <= 0) return { doctorEarned: 0, referrerEarned: 0, ratio: 0, paid: 0, total: 0 };
  const p = Math.max(0, Math.min(c.total, Math.round(paid)));
  const ratio = p / c.total;
  return {
    doctorEarned: Math.round(c.doctorNet * ratio),
    referrerEarned: Math.round(c.referrerPay * ratio),
    ratio, paid: p, total: c.total,
  };
}

// Bitta shifokor uchun davr ichidagi to'lov asosidagi daromad.
// paidByStat — statsionar id → o'sha statsionar uchun qabul qilingan kassa summasi.
export function stationaryDoctorEarningsPaid(
  rows: StationaryTreatment[], from: string, to: string, empId: string, empName: string,
  paidByStat: Map<string, number>,
) {
  let attendingNet = 0, referrerPay = 0;
  const records: Array<StationaryTreatment & { paid: number; earnedAttending: number; earnedReferrer: number }> = [];
  for (const s of stationaryInRange(rows, from, to)) {
    const paid = paidByStat.get(s.id) ?? 0;
    const sh = stationarySharesEarned(s, paid);
    const isAttending = (!!empId && s.doctorId === empId) || (!!s.doctorName && s.doctorName === empName);
    const isReferrer  = (!!empId && s.referrerId === empId) || (!!s.referrerName && s.referrerName === empName);
    const earnedA = isAttending ? sh.doctorEarned : 0;
    const earnedR = isReferrer  ? sh.referrerEarned : 0;
    if (isAttending) attendingNet += earnedA;
    if (isReferrer)  referrerPay  += earnedR;
    if (isAttending || isReferrer) records.push({ ...s, paid, earnedAttending: earnedA, earnedReferrer: earnedR });
  }
  return { attendingNet, referrerPay, total: attendingNet + referrerPay, records };
}

// /transactions dan statsionar bo'yicha to'langan summani Map qilib qaytaradi.
// description.treatmentId === statsionar.id bo'lgan income yozuvlari jamlanadi.
export function useStationaryPaidMap(): Map<string, number> {
  const [map, setMap] = useState<Map<string, number>>(() => new Map());
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch('/api/transactions');
        if (!res.ok) return;
        const rows = await res.json();
        const m = new Map<string, number>();
        for (const r of rows) {
          if (r.type !== 'income') continue;
          let tid: string | undefined;
          try { tid = r.description ? JSON.parse(r.description).treatmentId : undefined; } catch { /* ignore */ }
          if (!tid) continue;
          m.set(tid, (m.get(tid) ?? 0) + Number(r.amount || 0));
        }
        if (!cancelled) setMap(m);
      } catch { /* ignore */ }
    };
    load();
    const onChange = () => load();
    window.addEventListener('ssd:data-changed', onChange);
    return () => { cancelled = true; window.removeEventListener('ssd:data-changed', onChange); };
  }, []);
  return map;
}

// === API orqali statsionar daromadi (/stationary/earnings) ============================
// Server kassaga to'langan ulush asosida (paid/total) olib boruvchi va yo'naltirgan
// ulushlarini hisoblab beradi. Bu — hisoblashish sahifalari uchun yagona manba.
export type StationaryEarningRow = {
  id: string;
  patientId: string | null;
  patientName: string;
  doctorId: string | null;
  doctorName: string;
  referrerId: string | null;
  referrerName: string;
  department: string | null;
  admitDate: string;
  dischargeDate: string | null;
  effectiveDate: string;
  status: string;
  days: number;
  dailyPrice: number;
  doctorSharePercent: number;
  referrerAmount: number;
  total: number;
  doctorShareGross: number;
  referrerPay: number;
  doctorNet: number;
  paid: number;
  paidRatio: number;
  earnedAttending: number;
  earnedReferrer: number;
  earned: number;
};

let statEarnState: StationaryEarningRow[] = [];
const statEarnListeners = new Set<() => void>();
function statEarnEmit() { statEarnListeners.forEach((l) => l()); }
function statEarnSub(l: () => void) { statEarnListeners.add(l); return () => statEarnListeners.delete(l); }
let statEarnLoaded = false;
async function loadStatEarnings() {
  try {
    const res = await fetch('/api/stationary/earnings');
    if (!res.ok) return;
    const data = await res.json();
    statEarnState = Array.isArray(data?.rows) ? data.rows : [];
    statEarnEmit();
  } catch { /* ignore */ }
}
export function useStationaryEarnings(): StationaryEarningRow[] {
  useEffect(() => {
    if (!statEarnLoaded) { statEarnLoaded = true; loadStatEarnings(); }
    const onChange = () => loadStatEarnings();
    window.addEventListener('ssd:data-changed', onChange);
    return () => window.removeEventListener('ssd:data-changed', onChange);
  }, []);
  return useSyncExternalStore(statEarnSub, () => statEarnState, () => statEarnState);
}

// Bitta xodim uchun davr ichidagi statsionar daromadi — server hisoblagan qiymatlardan.
// Sana — effectiveDate (chiqarilgan sana, bo'lmasa yotgan sana).
export function attributeStationaryEarnings(
  rows: StationaryEarningRow[], from: string, to: string, empId: string, empName: string,
) {
  let attendingNet = 0, referrerPay = 0;
  const records: Array<StationaryEarningRow & { role: string }> = [];
  for (const r of rows) {
    const d = r.effectiveDate;
    if (!d || d < from || d > to) continue;
    const isAttending = (!!empId && r.doctorId === empId) || (!!r.doctorName && r.doctorName === empName);
    const isReferrer  = (!!empId && r.referrerId === empId) || (!!r.referrerName && r.referrerName === empName);
    if (!isAttending && !isReferrer) continue;
    const a = isAttending ? r.earnedAttending : 0;
    const rp = isReferrer ? r.earnedReferrer : 0;
    attendingNet += a;
    referrerPay += rp;
    const role = isAttending && isReferrer ? 'both' : isAttending ? 'attending' : 'referrer';
    records.push({ ...r, role });
  }
  records.sort((a, b) => (b.effectiveDate || '').localeCompare(a.effectiveDate || ''));
  return { attendingNet, referrerPay, total: attendingNet + referrerPay, records };
}
