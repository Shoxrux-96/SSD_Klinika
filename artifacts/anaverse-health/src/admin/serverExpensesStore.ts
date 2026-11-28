import { useEffect, useSyncExternalStore } from 'react';
import { registerRefetcher } from './realtime';

export type Currency = 'som' | 'usd' | 'rubl';
// To'lov davri: bir martalik | oylik | yillik.
export type ExpensePeriod = 'one' | 'monthly' | 'yearly';

// Server xarajati: nomi, summa + valyuta, sana (avto), davr, havola (ixtiyoriy).
export type ServerExpense = {
  id: string;
  name: string;
  amount: number;
  currency: Currency;
  link: string;
  date: string; // YYYY-MM-DD — to'lov sanasi
  period: ExpensePeriod;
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

function fromApi(r: any): ServerExpense {
  const cur = r.currency === 'usd' || r.currency === 'rubl' ? r.currency : 'som';
  const per: ExpensePeriod = r.period === 'yearly' ? 'yearly' : r.period === 'one' ? 'one' : 'monthly';
  return {
    id: r.id,
    name: r.name ?? '',
    amount: Number(r.amount) || 0,
    currency: cur,
    link: r.link ?? '',
    date: r.date ?? '',
    period: per,
    note: r.note ?? '',
    createdAt: Number(r.createdAt) || Date.now(),
  };
}

let state: ServerExpense[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

let hydrated = false;
async function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const rows = await api<any[]>('/server-expenses');
    state = (Array.isArray(rows) ? rows : []).map(fromApi).sort((a, b) => b.createdAt - a.createdAt);
    emit();
  } catch (e) { console.error('server-expenses hydrate failed', e); }
}

// Real-time: server xarajatlarini majburiy qayta yuklaymiz.
registerRefetcher(() => { hydrated = false; hydrate().catch(() => {}); });

export function useServerExpenses(enabled: boolean = true): ServerExpense[] {
  useEffect(() => { if (enabled) hydrate(); }, [enabled]);
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export async function addServerExpense(e: { name: string; amount: number; currency: Currency; period?: ExpensePeriod; link?: string; date?: string; note?: string }) {
  const body = {
    name: e.name,
    amount: Math.max(0, Math.round(e.amount || 0)),
    currency: e.currency,
    period: e.period ?? 'monthly',
    link: e.link ?? '',
    // Sana avtomatik — kiritilgan kun (agar berilmagan bo'lsa)
    date: e.date && e.date.length ? e.date : new Date().toISOString().slice(0, 10),
    note: e.note ?? '',
  };
  const row = await api<any>('/server-expenses', { method: 'POST', body: JSON.stringify(body) });
  state = [fromApi(row), ...state].sort((a, b) => b.createdAt - a.createdAt);
  emit();
}

export async function updateServerExpense(id: string, patch: Partial<Omit<ServerExpense, 'id' | 'createdAt'>>) {
  const row = await api<any>(`/server-expenses/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
  state = state.map((x) => (x.id === id ? fromApi(row) : x));
  emit();
}

export async function removeServerExpense(id: string) {
  await api(`/server-expenses/${id}`, { method: 'DELETE' });
  state = state.filter((x) => x.id !== id);
  emit();
}

// ============ To'lov muddati va eslatma (reminder) hisob-kitobi ============
const DAY = 86400000;
function startOfDay(ms: number): number { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }

// Keyingi to'lov sanasi: to'lov sanasidan boshlab davr qo'shib, bugundan katta/teng birinchi sana.
// Bir martalik (one) — null.
export function nextDueDate(e: ServerExpense, nowMs: number = Date.now()): Date | null {
  if (e.period === 'one' || !e.date) return null;
  const base = new Date(e.date + 'T00:00:00');
  if (isNaN(base.getTime())) return null;
  const today = startOfDay(nowMs);
  const due = new Date(base);
  const step = () => (e.period === 'yearly' ? due.setFullYear(due.getFullYear() + 1) : due.setMonth(due.getMonth() + 1));
  step();
  let guard = 0;
  while (startOfDay(due.getTime()) < today && guard++ < 2400) step();
  return due;
}

// Eslatma kunlari: oylik → 5 va 3 kun oldin; yillik → 10, 5, 3 kun oldin.
export function reminderOffsets(period: ExpensePeriod): number[] {
  return period === 'yearly' ? [10, 5, 3] : period === 'monthly' ? [5, 3] : [];
}

export type ExpenseReminder = {
  expense: ServerExpense;
  due: Date;
  daysUntil: number;   // bugundan keyingi to'lovgacha kun (0 = bugun)
  offsets: number[];   // shu davr uchun eslatma kunlari
};

// Eslatma oynasidagi (daysUntil ≤ eng katta offset) xarajatlar. Real-time: nowMs orqali qayta hisoblanadi.
export function computeReminders(expenses: ServerExpense[], nowMs: number = Date.now()): ExpenseReminder[] {
  const today = startOfDay(nowMs);
  const out: ExpenseReminder[] = [];
  for (const e of expenses) {
    const offsets = reminderOffsets(e.period);
    if (!offsets.length) continue;
    const due = nextDueDate(e, nowMs);
    if (!due) continue;
    const daysUntil = Math.round((startOfDay(due.getTime()) - today) / DAY);
    if (daysUntil <= Math.max(...offsets)) out.push({ expense: e, due, daysUntil, offsets });
  }
  return out.sort((a, b) => a.daysUntil - b.daysUntil);
}

export function daysUntilLabel(d: number): string {
  if (d <= 0) return 'Bugun — to\'lov kuni';
  if (d === 1) return 'Ertaga to\'lov';
  return `${d} kun qoldi`;
}
