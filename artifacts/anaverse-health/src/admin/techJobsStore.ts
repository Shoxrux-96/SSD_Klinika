import { useEffect, useSyncExternalStore } from 'react';
import { registerRefetcher } from './realtime';

// Texnik ish yozuvi: bitta texnik xodim × bitta xizmat × bitta summa.
export type TechJob = {
  id: string;
  employeeId: string;
  serviceName: string;
  amount: number;
  date: string; // YYYY-MM-DD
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

function fromApi(r: any): TechJob {
  return {
    id: r.id,
    employeeId: r.employeeId,
    serviceName: r.serviceName,
    amount: Number(r.amount) || 0,
    date: r.date,
    note: r.note ?? '',
    createdAt: Number(r.createdAt) || Date.now(),
  };
}

let state: TechJob[] = [];
const listeners = new Set<() => void>();
function emit() { listeners.forEach((l) => l()); }
function subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); }

let hydrated = false;
async function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const rows = await api<any[]>('/tech-jobs');
    state = (Array.isArray(rows) ? rows : []).map(fromApi).sort((a, b) => b.createdAt - a.createdAt);
    emit();
  } catch (e) { console.error('tech-jobs hydrate failed', e); }
}

// Real-time: texnik ishlarni majburiy qayta yuklaymiz.
registerRefetcher(() => { hydrated = false; hydrate().catch(() => {}); });

export function useTechJobs(enabled: boolean = true) {
  useEffect(() => { if (enabled) hydrate(); }, [enabled]);
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export async function addTechJob(j: Omit<TechJob, 'id' | 'createdAt'>) {
  const row = await api<any>('/tech-jobs', { method: 'POST', body: JSON.stringify(j) });
  state = [fromApi(row), ...state];
  emit();
}

export async function updateTechJob(id: string, patch: Partial<Omit<TechJob, 'id' | 'createdAt'>>) {
  const row = await api<any>(`/tech-jobs/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
  state = state.map((j) => (j.id === id ? fromApi(row) : j));
  emit();
}

export async function removeTechJob(id: string) {
  await api(`/tech-jobs/${id}`, { method: 'DELETE' });
  state = state.filter((j) => j.id !== id);
  emit();
}
