// Texnik ish topshiriqlari — /api/tech-works jadvaliga yoziladi.
// Shifokor davolashda texnik hodimni belgilaganda yaratiladi; texnik hodim o'z sahifasida ko'radi.
// Oqim: kutilmoqda (to'lov kutilmoqda) -> (kassada to'lov) -> boshlash -> jarayonda -> natija -> yakunlandi (locked).
import { useEffect, useSyncExternalStore } from 'react';
import { registerRefetcher } from './realtime';

export type TechWorkStatus = 'kutilmoqda' | 'jarayonda' | 'yakunlandi';
export type TechWorkPayment = 'unpaid' | 'paid';

export type TechWork = {
  id: string;
  treatmentId?: string;
  patientId?: string;
  patientName?: string;
  doctorId?: string;
  doctorName?: string;
  employeeId: string;      // texnik hodim
  serviceName: string;
  amount: number;          // texnik hodim oladigan summa
  status: TechWorkStatus;
  result?: string;
  paymentStatus: TechWorkPayment;
  date: string;
  startedAt?: number;
  completedAt?: number;
  createdAt: number;
};

async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  if (res.status === 204) return undefined as T;
  const txt = await res.text();
  return (txt ? JSON.parse(txt) : (undefined as T)) as T;
}

function fromApi(row: any): TechWork {
  return {
    id: row.id,
    treatmentId: row.treatmentId ?? undefined,
    patientId: row.patientId ?? undefined,
    patientName: row.patientName ?? undefined,
    doctorId: row.doctorId ?? undefined,
    doctorName: row.doctorName ?? undefined,
    employeeId: row.employeeId ?? '',
    serviceName: row.serviceName ?? '',
    amount: Number(row.amount) || 0,
    status: (row.status ?? 'kutilmoqda') as TechWorkStatus,
    result: row.result ?? undefined,
    paymentStatus: (row.paymentStatus ?? 'unpaid') as TechWorkPayment,
    date: row.date,
    startedAt: row.startedAt != null ? Number(row.startedAt) : undefined,
    completedAt: row.completedAt != null ? Number(row.completedAt) : undefined,
    createdAt: Number(row.createdAt) || Date.now(),
  };
}

let state: TechWork[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

let hydrated = false;
async function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const rows = await api<any[]>('/tech-works');
    state = (Array.isArray(rows) ? rows : []).map(fromApi).sort((a, b) => b.createdAt - a.createdAt);
    emit();
  } catch (e) { console.error('tech-works hydrate failed', e); }
}

// Real-time: boshqa rol o'zgartirganda qayta yuklaymiz.
registerRefetcher(() => { hydrated = false; hydrate().catch(() => {}); });

export function useTechWorks() {
  useEffect(() => { hydrate(); }, []);
  return useSyncExternalStore(subscribe, () => state, () => state);
}

// Shifokor davolash saqlaganda — texnik ishni yaratadi (backend (treatmentId,employeeId,serviceName) bo'yicha upsert qiladi).
export async function addTechWork(
  w: Omit<TechWork, 'id' | 'createdAt' | 'status' | 'paymentStatus'> & { paymentStatus?: TechWorkPayment },
): Promise<TechWork | null> {
  const id = `TW-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6)}`;
  const body = { ...w, id };
  const created = await api<any>('/tech-works', { method: 'POST', body: JSON.stringify(body) });
  if (!created) return null;
  const tw = fromApi(created);
  state = [tw, ...state.filter((x) => x.id !== tw.id)].sort((a, b) => b.createdAt - a.createdAt);
  emit();
  return tw;
}

async function patch(id: string, body: Record<string, unknown>) {
  const updated = await api<any>(`/tech-works/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  state = state.map((w) => (w.id === id ? fromApi(updated) : w));
  emit();
  return state.find((w) => w.id === id);
}

// Kassir/admin — to'lovni belgilaydi (shundan keyin texnik boshlashi mumkin).
export async function markTechWorkPaid(id: string, paid: boolean) {
  return patch(id, { paymentStatus: paid ? 'paid' : 'unpaid' });
}

// Texnik — ishni boshlaydi (to'lov qilingan bo'lishi shart, backend tekshiradi).
export async function startTechWork(id: string) {
  return patch(id, { status: 'jarayonda' });
}

// Texnik — natijani saqlaydi (hali yakunlamay).
export async function saveTechWorkResult(id: string, result: string) {
  return patch(id, { result });
}

// Texnik — natija bilan yakunlaydi (yakunlangach o'zgartirib bo'lmaydi).
export async function completeTechWork(id: string, result: string) {
  return patch(id, { result, status: 'yakunlandi' });
}

export async function removeTechWork(id: string) {
  await api(`/tech-works/${id}`, { method: 'DELETE' });
  state = state.filter((w) => w.id !== id);
  emit();
}
