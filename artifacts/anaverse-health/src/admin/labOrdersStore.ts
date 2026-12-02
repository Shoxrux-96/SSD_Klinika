import { useEffect, useState } from 'react';
import { registerRefetcher } from './realtime';

// Laboratoriya buyurtmalari (to'lov oqimi): laborant xizmat tanlaydi → kassa to'laydi → laborant boshlaydi.

export type LabOrderRow = {
  id: string;
  patientId: string;
  testName: string;
  result: string | null;
  status: string;
  price: number;
  paymentStatus: string;   // unpaid | partial | paid | included
  paidAmount?: number;     // shu ana qadar to'langan jami (tranzaksiyalar yig'indisi)
  createdAt: number;
  date: string;
};

async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let msg = `Xatolik (${res.status})`;
    try { const j = await res.json(); if (j?.error) msg = j.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export function patientNameOf(row: LabOrderRow): string {
  try { return JSON.parse(row.result ?? '{}')?.patientName ?? ''; } catch { return ''; }
}

export async function createLabOrder(input: { patientId?: string; patientName: string; serviceId: string }) {
  return api<LabOrderRow>('/lab-results/order', { method: 'POST', body: JSON.stringify(input) });
}

// Qisman yoki to'liq to'lov. amount berilmasa — qoldiqning hammasi.
export async function payLabOrder(labResultId: string, method: 'naqd' | 'karta' | 'transfer' = 'naqd', amount?: number) {
  return api<{ lab: LabOrderRow; transactionId: string; paid: number; remaining: number }>('/lab-payments', {
    method: 'POST',
    body: JSON.stringify({ labResultId, method, ...(amount !== undefined ? { amount } : {}) }),
  });
}

// Buyurtmaning qoldig'i (narx − to'langan). Faqat qoldig'i bor buyurtmalar kassada chiqadi.
export function labRemaining(r: LabOrderRow): number {
  return Math.max(0, (r.price || 0) - (r.paidAmount || 0));
}

// To'lash kutilayotgan (narxli, to'lanmagan) laboratoriya buyurtmalari — kassa uchun.
export function useUnpaidLabOrders(enabled: boolean = true): LabOrderRow[] {
  const [rows, setRows] = useState<LabOrderRow[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => api<LabOrderRow[]>('/lab-results')
      .then((all) => {
        if (!alive) return;
        // Narxli, hali to'lanmagan (kutilmoqda, jarayonda yoki tayyor) — barchasi kassaga tushadi.
        setRows(all.filter((r) => r.price > 0 && r.paymentStatus !== 'paid' && r.paymentStatus !== 'included' && labRemaining(r) > 0)
          .sort((a, b) => b.createdAt - a.createdAt));
      })
      .catch(() => {});
    load();
    const unsub = registerRefetcher(load);
    return () => { alive = false; if (typeof unsub === 'function') (unsub as () => void)(); };
  }, [enabled]);
  return rows;
}
