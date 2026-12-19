import { useEffect, useSyncExternalStore } from 'react';
import { registerRefetcher } from './realtime';
import { tokenRole, canReadNurseAssignments } from '../lib/tokenRole';

export type NurseAssignmentStatus = 'kutilmoqda' | 'bajarildi' | 'bekor';

export type NurseAssignment = {
  id: string;
  stationaryId: string;
  patientId: string | null;
  patientName: string;
  serviceId: string | null;
  serviceName: string;
  servicePrice: number;
  nurseShare: number;
  date: string; // YYYY-MM-DD
  assignedNurseId: string | null;
  status: NurseAssignmentStatus;
  completedByNurseId: string | null;
  completedAt: number | null;
  nurseJobId: string | null;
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

function fromApi(r: any): NurseAssignment {
  return {
    id: r.id,
    stationaryId: r.stationaryId ?? r.stationary_id ?? '',
    patientId: r.patientId ?? r.patient_id ?? null,
    patientName: r.patientName ?? r.patient_name ?? '',
    serviceId: r.serviceId ?? r.service_id ?? null,
    serviceName: r.serviceName ?? r.service_name ?? '',
    servicePrice: Number(r.servicePrice ?? r.service_price ?? 0) || 0,
    nurseShare: Number(r.nurseShare ?? r.nurse_share ?? 60) || 60,
    date: r.date,
    assignedNurseId: r.assignedNurseId ?? r.assigned_nurse_id ?? null,
    status: (r.status ?? 'kutilmoqda') as NurseAssignmentStatus,
    completedByNurseId: r.completedByNurseId ?? r.completed_by_nurse_id ?? null,
    completedAt: r.completedAt ?? r.completed_at ?? null,
    nurseJobId: r.nurseJobId ?? r.nurse_job_id ?? null,
    note: r.note ?? '',
    createdAt: Number(r.createdAt ?? r.created_at ?? Date.now()),
  };
}

let state: NurseAssignment[] = [];
const listeners = new Set<() => void>();
function emit() { listeners.forEach((l) => l()); }
function subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); }

let hydrated = false;
async function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  if (!canReadNurseAssignments(tokenRole())) return; // RBAC: laborant/stomatolog/texnik uchun yo'q — 403 shovqini bo'lmasin
  try {
    const rows = await api<any[]>('/nurse-assignments');
    state = (Array.isArray(rows) ? rows : []).map(fromApi);
    emit();
  } catch (e) { console.error('nurse-assignments hydrate failed', e); }
}
registerRefetcher(async () => {
  try {
    const rows = await api<any[]>('/nurse-assignments');
    state = (Array.isArray(rows) ? rows : []).map(fromApi);
    emit();
  } catch { /* ignore */ }
});

export function useNurseAssignments() {
  useEffect(() => { hydrate(); }, []);
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export async function addNurseAssignment(a: Omit<NurseAssignment, 'id' | 'createdAt' | 'status' | 'completedByNurseId' | 'completedAt' | 'nurseJobId'> & { id?: string }) {
  const row = await api<any>('/nurse-assignments', {
    method: 'POST',
    body: JSON.stringify({
      ...a,
      status: 'kutilmoqda',
      completedByNurseId: null,
      completedAt: null,
      nurseJobId: null,
    }),
  });
  state = [fromApi(row), ...state];
  emit();
  return fromApi(row);
}

export async function updateNurseAssignment(id: string, patch: Partial<Omit<NurseAssignment, 'id' | 'createdAt'>>) {
  const row = await api<any>(`/nurse-assignments/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
  const updated = fromApi(row);
  state = state.map((x) => (x.id === id ? updated : x));
  emit();
  return updated;
}

export async function removeNurseAssignment(id: string) {
  await api(`/nurse-assignments/${id}`, { method: 'DELETE' });
  state = state.filter((x) => x.id !== id);
  emit();
}
