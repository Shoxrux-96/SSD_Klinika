import { useEffect, useSyncExternalStore } from 'react';
import { tokenRole, canReadNurseJobs, canReadNurseServices } from '../lib/tokenRole';
import { registerRefetcher } from './realtime';

// Hamshira xizmatlari katalogi — admin yaratadi va narx belgilaydi.
export type NurseService = {
  id: string;
  name: string;
  price: number;         // bemor to'laydigan to'liq narx
  nurseShare: number;    // hamshira ulushi (foiz)
  active: boolean;
  note: string;
  addedAt: number;
};

// Hamshira bajargan ish yozuvi: bitta hamshira × bitta xizmat × bitta summa.
export type NurseJob = {
  id: string;
  employeeId: string;
  serviceId: string | null;
  serviceName: string;
  servicePrice: number;  // bemor to'lagan to'liq narx (kassa uchun)
  nurseShare: number;    // hamshira ulushi (foiz)
  amount: number;        // hamshiraga tegadigan summa (servicePrice*share/100)
  patientId: string | null;
  patientName: string;
  stationaryId: string | null;
  assignmentId: string | null;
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

// ============ Katalog (nurse services) ============
function svcFromApi(r: any): NurseService {
  return {
    id: r.id,
    name: r.name,
    price: Number(r.price) || 0,
    nurseShare: Number(r.nurseShare ?? r.nurse_share ?? 60) || 60,
    active: r.active === 1 || r.active === true,
    note: r.note ?? '',
    addedAt: Number(r.addedAt) || Date.now(),
  };
}

let svcState: NurseService[] = [];
const svcListeners = new Set<() => void>();
function svcEmit() { svcListeners.forEach((l) => l()); }
function svcSubscribe(l: () => void) { svcListeners.add(l); return () => svcListeners.delete(l); }

let svcHydrated = false;
async function svcHydrate() {
  if (svcHydrated || typeof window === 'undefined') return;
  svcHydrated = true;
  if (!canReadNurseServices(tokenRole())) return; // RBAC: shifokor/laborant/texnik uchun yo'q
  try {
    const rows = await api<any[]>('/nurse-services');
    svcState = (Array.isArray(rows) ? rows : []).map(svcFromApi).sort((a, b) => a.name.localeCompare(b.name));
    svcEmit();
  } catch (e) { console.error('nurse-services hydrate failed', e); }
}

export function useNurseServices() {
  useEffect(() => { svcHydrate(); }, []);
  return useSyncExternalStore(svcSubscribe, () => svcState, () => svcState);
}

export async function addNurseService(s: { name: string; price: number; nurseShare?: number; active?: boolean; note?: string }) {
  const row = await api<any>('/nurse-services', {
    method: 'POST',
    body: JSON.stringify({ name: s.name, price: s.price, nurseShare: s.nurseShare ?? 60, active: s.active === false ? 0 : 1, note: s.note ?? '' }),
  });
  svcState = [...svcState, svcFromApi(row)].sort((a, b) => a.name.localeCompare(b.name));
  svcEmit();
}

export async function updateNurseService(id: string, patch: { name?: string; price?: number; nurseShare?: number; active?: boolean; note?: string }) {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.price !== undefined) body.price = patch.price;
  if (patch.nurseShare !== undefined) body.nurseShare = patch.nurseShare;
  if (patch.active !== undefined) body.active = patch.active ? 1 : 0;
  if (patch.note !== undefined) body.note = patch.note;
  const row = await api<any>(`/nurse-services/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  svcState = svcState.map((s) => (s.id === id ? svcFromApi(row) : s)).sort((a, b) => a.name.localeCompare(b.name));
  svcEmit();
}

export async function removeNurseService(id: string) {
  await api(`/nurse-services/${id}`, { method: 'DELETE' });
  svcState = svcState.filter((s) => s.id !== id);
  svcEmit();
}

// ============ Jurnal (nurse jobs) ============
function jobFromApi(r: any): NurseJob {
  return {
    id: r.id,
    employeeId: r.employeeId,
    serviceId: r.serviceId ?? null,
    serviceName: r.serviceName,
    servicePrice: Number(r.servicePrice ?? r.service_price ?? 0) || 0,
    nurseShare: Number(r.nurseShare ?? r.nurse_share ?? 60) || 60,
    amount: Number(r.amount) || 0,
    patientId: r.patientId ?? null,
    patientName: r.patientName ?? '',
    stationaryId: r.stationaryId ?? r.stationary_id ?? null,
    assignmentId: r.assignmentId ?? r.assignment_id ?? null,
    date: r.date,
    note: r.note ?? '',
    createdAt: Number(r.createdAt) || Date.now(),
  };
}

let jobState: NurseJob[] = [];
const jobListeners = new Set<() => void>();
function jobEmit() { jobListeners.forEach((l) => l()); }
function jobSubscribe(l: () => void) { jobListeners.add(l); return () => jobListeners.delete(l); }

let jobHydrated = false;
async function jobHydrate() {
  if (jobHydrated || typeof window === 'undefined') return;
  jobHydrated = true;
  if (!canReadNurseJobs(tokenRole())) return; // RBAC: shifokor/laborant/texnik uchun yo'q
  try {
    const rows = await api<any[]>('/nurse-jobs');
    jobState = (Array.isArray(rows) ? rows : []).map(jobFromApi).sort((a, b) => b.createdAt - a.createdAt);
    jobEmit();
  } catch (e) { console.error('nurse-jobs hydrate failed', e); }
}

// Real-time: hamshira xizmatlari va ishlarini majburiy qayta yuklaymiz.
registerRefetcher(() => {
  svcHydrated = false; svcHydrate().catch(() => {});
  jobHydrated = false; jobHydrate().catch(() => {});
});

export function useNurseJobs(enabled: boolean = true) {
  useEffect(() => { if (enabled) jobHydrate(); }, [enabled]);
  return useSyncExternalStore(jobSubscribe, () => jobState, () => jobState);
}

export async function addNurseJob(j: Omit<NurseJob, 'id' | 'createdAt'>) {
  const row = await api<any>('/nurse-jobs', { method: 'POST', body: JSON.stringify(j) });
  jobState = [jobFromApi(row), ...jobState];
  jobEmit();
}

export async function updateNurseJob(id: string, patch: Partial<Omit<NurseJob, 'id' | 'createdAt'>>) {
  const row = await api<any>(`/nurse-jobs/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
  jobState = jobState.map((j) => (j.id === id ? jobFromApi(row) : j));
  jobEmit();
}

export async function removeNurseJob(id: string) {
  await api(`/nurse-jobs/${id}`, { method: 'DELETE' });
  jobState = jobState.filter((j) => j.id !== id);
  jobEmit();
}
