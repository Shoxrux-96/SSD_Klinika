// Kassa to'lovlari (read-only proyeksiya) — /transactions dagi 'income' yozuvlari.
//
// AdminCashier o'zining yozish (addPayment) mantiqini saqlab qoladi, ammo
// TUR va MAPPING shu yerdan olinadi — shunda sahifalar orasida maydonlar
// farq qilib ketmaydi. Daromad FORMULALARI esa ./earnings.ts da yagona.
import { useEffect } from 'react';
import { tokenRole, canReadAllTransactions } from '../lib/tokenRole';
import { useSyncExternalStore } from 'react';

export type PayMethod = 'naqd' | 'plastik' | 'bank';

export type Payment = {
  id: string;
  date: number;
  patientId: string;
  patientName: string;
  serviceId: string;
  serviceName: string;
  doctorId?: string;
  doctorName?: string;
  amount: number;
  discount: number;
  total: number;
  method: PayMethod;
  note?: string;
  usedPromoCode?: string;
  usedPromoAmount?: number;
  treatmentId?: string;
  // To'lov paytida muzlatilgan xodim ulushi (%). Eski to'lovlarda bo'lmaydi —
  // u holda ulush joriy biriktirishdan (serviceId bo'yicha) olinadi.
  sharePct?: number;
  // Kassa qatori: serviceId | 'tech' | 'all' — to'lov davolashning qaysi qismiga (kassaLines.ts).
  line?: string;
  // Bitta kassa to'lovi bir nechta davolashga (shifokor + yo'naltirish) bo'lingan bo'lsa — umumiy chek raqami.
  receiptId?: string;
};

export const METHOD_TO_API: Record<PayMethod, string> = { naqd: 'naqd', plastik: 'karta', bank: 'transfer' };
export const METHOD_FROM_API: Record<string, PayMethod> = { naqd: 'naqd', karta: 'plastik', transfer: 'bank' };

/** /transactions qatorini Payment ga aylantiradi — YAGONA mapping. */
export function paymentFromRow(row: any): Payment {
  const extra = row.description
    ? (() => { try { return JSON.parse(row.description); } catch { return {}; } })()
    : {};
  return {
    id: row.id,
    date: Number(row.createdAt) || Date.now(),
    patientId: row.patientId ?? '',
    // Fallbacklar: avval description.extra JSON, keyin DB nom ustunlari (statsionar/lab),
    // va eng oxirida 'Noma'lum' — bo'sh maydon UI'da hech qachon ko'rinmasin.
    patientName: extra.patientName || row.patientName || row.patientId || 'Nomalum bemor',
    serviceId: row.serviceId ?? '',
    serviceName: extra.serviceName || extra.testName || row.serviceName || 'Nomalum xizmat',
    doctorId: row.employeeId ?? undefined,
    doctorName: extra.doctorName || row.doctorName || (row.employeeId ? '' : undefined),
    amount: extra.amount ?? row.amount,
    discount: extra.discount ?? 0,
    total: row.amount,
    method: METHOD_FROM_API[row.method] ?? 'naqd',
    note: extra.note,
    usedPromoCode: extra.usedPromoCode,
    usedPromoAmount: extra.usedPromoAmount,
    treatmentId: extra.treatmentId,
    sharePct: typeof extra.sharePct === 'number' ? extra.sharePct : undefined,
    line: typeof extra.line === 'string' ? extra.line : undefined,
    receiptId: typeof extra.receiptId === 'string' ? extra.receiptId : undefined,
  };
}

/** To'lov sanasi (timestamp) -> YYYY-MM-DD */
export function paymentYmd(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

let state: Payment[] = [];
const listeners = new Set<() => void>();
function emit() { listeners.forEach((l) => l()); }
function sub(l: () => void) { listeners.add(l); return () => listeners.delete(l); }

let hydrated = false;
async function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    // To'liq ro'yxat faqat moliya + qabulxona rollariga ochiq (RBAC). Shifokor /
    // stomatolog / laborant 403 oladi — ular uchun o'ziga tegishli yozuvlarni
    // qaytaradigan /transactions/mine ga tushamiz. Shunday qilib daromad hisobi
    // barcha rollarda ishlaydi, ammo begona to'lovlar oshkor bo'lmaydi.
    // Rolga qarab to'g'ri endpoint — keraksiz 403 so'rovi yuborilmaydi.
    const res = await fetch(canReadAllTransactions(tokenRole()) ? '/api/transactions' : '/api/transactions/mine');
    if (!res.ok) return;
    const rows = await res.json();
    state = (Array.isArray(rows) ? rows : [])
      .filter((r: any) => r.type === 'income')
      .map(paymentFromRow)
      .sort((a: Payment, b: Payment) => b.date - a.date);
    emit();
  } catch { /* tarmoq xatosi — bo'sh ro'yxat */ }
}

/** Faqat o'qish uchun kassa to'lovlari; real-time 'ssd:data-changed' da qayta yuklanadi. */
export function usePaymentRows(enabled: boolean = true): Payment[] {
  useEffect(() => {
    if (!enabled) return;
    hydrate();
    const onChange = () => { hydrated = false; hydrate(); };
    window.addEventListener('ssd:data-changed', onChange);
    return () => window.removeEventListener('ssd:data-changed', onChange);
  }, [enabled]);
  return useSyncExternalStore(sub, () => state, () => state);
}
