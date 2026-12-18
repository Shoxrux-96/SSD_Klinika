import { useSyncExternalStore } from 'react';
import { refreshTreatments } from './clinicalData';
import { registerRefetcher } from './realtime';

export type Status = 'kutilmoqda' | 'keldi' | 'bekor' | 'kechikdi' | 'kelmadi';

export type Appointment = {
  id: string;
  date: string;
  time: string;
  patient: string;        // display: bemor ismi
  patientId?: string;     // patients.id (UUID)
  phone?: string;         // bemor telefon raqami (patients.phone, GET join bilan)
  doctor: string;         // display: shifokor ismi
  doctorId?: string;      // employees.id
  service: string;        // display: xizmat nomi
  serviceId?: string;     // services.id
  status: Status;
};

export type QueueItem = {
  id: string;
  number: string;
  patient: string;
  patientId?: string;
  doctor: string;
  doctorId?: string;
  service: string;
  serviceId?: string;
  addedAt: number;
  status: 'navbatda' | 'kabinetda' | 'tugatildi';
};

export type Gender = 'erkak' | 'ayol';
export type Patient = {
  id: string;
  fullName: string;
  phone: string;
  address: string;
  region?: string;
  district?: string;
  mahalla?: string;
  regionId?: string | null;
  districtId?: string | null;
  mahallaId?: string | null;
  gender?: Gender;
  birthDate?: string;
  jshshir?: string;
  addedAt: number;
  archived: boolean;
};

export type ServiceCategory = { id: string; name: string; color: string };

export type Currency = 'som' | 'rubl' | 'dollar';

export type Service = {
  id: string;
  categoryId: string;
  name: string;
  price: number;
  currency: Currency;
  somValue?: number;
  doctorShare?: number; // eski maydon — ulush endi xizmat biriktirishda (shifokor bo'yicha) belgilanadi
  archived: boolean;
};

export type EmployeeCategory = 'medical' | 'service';
export type EmployeeRole = 'admin' | 'shifokor' | 'stomatolog' | 'laborant' | 'registrator' | 'kassir' | 'hamshira' | 'texnik' | 'hodim';

export type Employee = {
  id: string;
  category: EmployeeCategory;
  photo?: string;
  fullName: string;
  phone: string;
  email: string;
  position: string;
  specialty: string;
  experience: string;
  diploma: string;
  addedAt: number;
  archived: boolean;
  // Auth maydonlari — hodim tizimga kirishi uchun
  username?: string | null;
  role?: EmployeeRole;
  // Login o'rnatilganmi (passwordHash mavjudmi)
  hasPassword?: boolean;
};

// Shifokor–xizmat biriktirish. doctorShare — shu shifokorga shu xizmatdan ulush (foizda).
export type ServiceAssignment = { employeeId: string; serviceId: string; doctorShare?: number };

// (xodim ismi yoki id, xizmat nomi, xizmat id) → ulush foizi. Hisob-kitoblar shu funksiyadan foydalanadi.
//  * serviceId berilsa va katalogda bo'lsa — FAQAT shu id bo'yicha qidiriladi (nom o'zgarsa ham to'g'ri).
//  * Aks holda nom bo'yicha: bir xil nomli bir nechta xizmat bo'lsa (masalan 3 ta "Shifokor ko'rigi"),
//    xodimga biriktirilgan ulushlarning eng kattasi olinadi — oxirgi yozuv boshqalarini yashirmaydi.
//  * Biriktirish bo'lmasa — xizmatning umumiy doctorShare qiymati (eski maydon).
export function makeShareLookup(
  employees: Employee[],
  services: Service[],
  assignments: ServiceAssignment[],
): (doctorName: string | null | undefined, serviceName: string, serviceId?: string | null) => number {
  const empIdByName = new Map(employees.map((e) => [e.fullName, e.id]));
  const empIds = new Set(employees.map((e) => e.id));
  const svcById = new Map(services.map((s) => [s.id, s]));
  const idsByName = new Map<string, string[]>();
  for (const s of services) {
    const list = idsByName.get(s.name);
    if (list) list.push(s.id); else idsByName.set(s.name, [s.id]);
  }
  const share = new Map(assignments.map((a) => [`${a.employeeId}|${a.serviceId}`, Number(a.doctorShare ?? 0)]));
  return (doctorName, serviceName, serviceId) => {
    const eid = doctorName ? (empIds.has(doctorName) ? doctorName : empIdByName.get(doctorName)) : undefined;
    const sids = serviceId && svcById.has(serviceId) ? [serviceId] : (idsByName.get(serviceName) ?? []);
    let best = 0;
    if (eid) for (const sid of sids) best = Math.max(best, share.get(`${eid}|${sid}`) ?? 0);
    if (best > 0) return best;
    let def = 0;
    for (const sid of sids) def = Math.max(def, Number(svcById.get(sid)?.doctorShare ?? 0));
    return def;
  };
}

type State = {
  appointments: Appointment[];
  queue: QueueItem[];
  patients: Patient[];
  employees: Employee[];
  serviceCategories: ServiceCategory[];
  services: Service[];
  assignments: ServiceAssignment[];
};

const EMPTY: State = {
  appointments: [], queue: [], patients: [], employees: [],
  serviceCategories: [], services: [], assignments: [],
};

let state: State = EMPTY;
const listeners = new Set<() => void>();
function emit() { listeners.forEach((l) => l()); }
function subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); }
function getState() { return state; }

// --- API helpers ---
async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    // Server bergan tushunarli xabarni (masalan dublikat) foydalanuvchiga yetkazamiz.
    let msg = `API ${path} failed: ${res.status}`;
    try { const j = await res.clone().json(); if (j && typeof j.error === 'string') msg = j.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (res.status === 204 || res.headers.get('content-length') === '0') {
    return undefined as T;
  }
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

// JWT token payload'idan rolni o'qiydi (RBAC'ga mos yuklash uchun).
// JWT base64url (`-`/`_`, padding'siz) — oddiy atob ba'zan xato beradi, shuning uchun normallash.
function roleFromToken(token: string | null | undefined): string | null {
  if (!token) return null;
  try {
    let p = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!p) return null;
    while (p.length % 4) p += '=';
    return JSON.parse(atob(p))?.role ?? null;
  } catch {
    return null;
  }
}

async function refetchAll() {
  // Public endpointlar — hamma uchun ochiq. Auth talab qiluvchi endpointlar faqat
  // login qilgan foydalanuvchilarga. Bosh sahifaga kirganda, auth kerak bo'lgan
  // endpointlar chaqirilmaydi — console'da ortiqcha 401 chiqmaydi.
  const safe = async <T>(path: string): Promise<T> => {
    try { return (await api<T>(path)) as T; } catch { return [] as unknown as T; }
  };
  const token =
    typeof window !== 'undefined' ? window.localStorage?.getItem('ssd:auth:token') : null;
  const role = roleFromToken(token);
  // /appointments, /patients, /queue — faqat ALL_STAFF rollari o'qiy oladi (RBAC).
  // Hodim/oddiy uchun chaqirmaymiz (texnik — bemorlar sahifasi uchun o'qiydi) — aks holda keraksiz 403 shovqini.
  const canStaffRead =
    !!role && ['admin', 'shifokor', 'stomatolog', 'laborant', 'registrator', 'kassir', 'hamshira', 'texnik'].includes(role);

  // Public — har doim
  const [employees, serviceCategories, services, assignments] = await Promise.all([
    safe<Employee[]>('/employees'),
    safe<ServiceCategory[]>('/service-categories'),
    safe<Service[]>('/services'),
    safe<ServiceAssignment[]>('/assignments'),
  ]);

  // Private — faqat login bo'lgan va ruxsati bor rollar
  let appointments: Appointment[] = [];
  let patients: Patient[] = [];
  let queue: QueueItem[] = [];
  if (token && canStaffRead) {
    const [a, p, q] = await Promise.all([
      safe<Appointment[]>('/appointments'),
      safe<Patient[]>('/patients'),
      safe<QueueItem[]>('/queue'),
    ]);
    if (Array.isArray(a)) appointments = a as Appointment[];
    if (Array.isArray(p)) patients = p as Patient[];
    if (Array.isArray(q)) queue = q as QueueItem[];
  }

  state = {
    employees:         Array.isArray(employees) ? employees : [],
    serviceCategories: Array.isArray(serviceCategories) ? serviceCategories : [],
    services:          Array.isArray(services) ? services : [],
    assignments:       Array.isArray(assignments) ? assignments : [],
    appointments:      Array.isArray(appointments) ? appointments : [],
    patients:          Array.isArray(patients) ? patients : [],
    queue:             Array.isArray(queue) ? queue : [],
  };
  emit();
}

// Lazy hydrate once on client
let hydrated = false;
function ensureHydrated() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  refetchAll().catch((e) => console.error('Hydration failed:', e));
}

// --- hooks ---
function useSlice<T>(sel: (s: State) => T): T {
  ensureHydrated();
  return useSyncExternalStore(subscribe, () => sel(getState()), () => sel(getState()));
}
export function useAppointments() { return useSlice((s) => s.appointments); }
export function useQueue()        { return useSlice((s) => s.queue); }
export function usePatients()     { return useSlice((s) => s.patients); }
export function useEmployees()    { return useSlice((s) => s.employees); }
export function useServiceCategories() { return useSlice((s) => s.serviceCategories); }
export function useServices()     { return useSlice((s) => s.services); }
export function useAssignments()  { return useSlice((s) => s.assignments); }

// --- helpers for optimistic updates ---
function set<K extends keyof State>(key: K, update: (prev: State[K]) => State[K]) {
  state = { ...state, [key]: update(state[key]) };
  emit();
}

// --- Appointments ---
export async function addAppointment(a: Omit<Appointment, 'id' | 'status'>) {
  const created = await api<Appointment>('/appointments', { method: 'POST', body: JSON.stringify(a) });
  set('appointments', (prev) => [...prev, created]);
}

// Qabul'ni butunlay o'chirish — slot bo'shaydi va yangi qabul yoziladigan bo'ladi.
// Tegishli navbat yozuvi ham tozalanadi (agar bor bo'lsa).
export async function deleteAppointment(id: string) {
  set('appointments', (prev) => prev.filter((a) => a.id !== id));
  // Agar navbatda bo'lsa — uni ham o'chiramiz
  const q = state.queue.find((q) => q.id === id);
  if (q) {
    set('queue', (prev) => prev.filter((x) => x.id !== id));
    try { await api(`/queue/${id}`, { method: 'DELETE' }); } catch { /* ignore */ }
  }
  await api(`/appointments/${id}`, { method: 'DELETE' });
}
function isToday(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}
function nextQueueNumber() {
  // Count only numbers assigned today — resets to A001 each day.
  const todays = state.queue.filter((q) => isToday(q.addedAt)).map((q) => {
    const m = q.number.match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  });
  const maxToday = todays.length ? Math.max(...todays) : 0;
  return `A${String(maxToday + 1).padStart(3, '0')}`;
}
export async function setAppointmentStatus(id: string, status: Status) {
  const target = state.appointments.find((a) => a.id === id);
  if (!target) return;
  set('appointments', (prev) => prev.map((a) => (a.id === id ? { ...a, status } : a)));
  await api(`/appointments/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });

  if (status === 'keldi') {
    // Bemor keldi → faqat navbatga. Navbat davolash yozuvi va kassaga bog'liq emas.
    const confirmedId = await ensurePatientInTable(target);
    const withPatient = { ...target, patientId: target.patientId ?? confirmedId };
    if (!state.queue.some((q) => q.id === id)) {
      const created = await api<QueueItem>('/queue', { method: 'POST', body: JSON.stringify({
        id, patient: withPatient.patient, patientId: withPatient.patientId,
        doctor: withPatient.doctor, doctorId: withPatient.doctorId,
        // Qabulda xizmat tanlanmaydi — bemor shifokor ko'rigiga kiradi; xizmatlarni shifokor belgilaydi.
        service: withPatient.service || "Ko'rik", serviceId: withPatient.serviceId, status: 'navbatda',
      }) });
      set('queue', (prev) => [...prev, created]);
      try { printQueueTicket(created); } catch { /* ignore */ }
    }
  } else {
    const existing = state.queue.find((q) => q.patient === target.patient);
    if (existing) {
      await api(`/queue/${existing.id}`, { method: 'DELETE' });
      set('queue', (prev) => prev.filter((q) => q.id !== existing.id));
    }
  }
}

// Bemorni klinika bemorlari jadvalida borligini tasdiqlaydi; bo'lmasa yaratadi.
// Natijada patients.id qaytadi (topilsa yoki yaratilsa).
type ArrivalSrc = {
  id: string; patient: string; patientId?: string;
  doctor: string; doctorId?: string; service: string; serviceId?: string; date?: string;
};
async function ensurePatientInTable(src: { patient: string; patientId?: string }): Promise<string | undefined> {
  const existing = state.patients.find(
    (p) => (src.patientId && p.id === src.patientId) || p.fullName === src.patient,
  );
  if (existing) return existing.id;
  try {
    const created = await api<Patient>('/patients', {
      method: 'POST',
      body: JSON.stringify({ fullName: src.patient, phone: '', address: '' }),
    });
    set('patients', (prev) => [created, ...prev]);
    return created.id;
  } catch {
    // To'liq ma'lumotsiz yaratilmadi — keyin qo'lda to'ldiriladi.
    return src.patientId;
  }
}

// --- Laboratoriya yo'naltirishi ---
// Tizimda laboratoriya bitta: faol laborant (bir nechta bo'lsa — tizimga kira oladigani).
export function labLaborant(employees: Employee[]): Employee | undefined {
  const labs = employees.filter((e) => !e.archived && e.role === 'laborant');
  return labs.find((e) => e.hasPassword) ?? labs[0];
}
// Laboratoriya xizmatlari = laborantga biriktirilgan xizmatlar.
export function labServiceIds(employees: Employee[], assignments: ServiceAssignment[]): Set<string> {
  const lab = labLaborant(employees);
  return new Set(lab ? assignments.filter((a) => a.employeeId === lab.id).map((a) => a.serviceId) : []);
}

/**
 * Shifokor davolash yozuvida yo'naltirgan xizmatlar — har bajaruvchiga ALOHIDA davolash yozuvi
 * (doctor = bajaruvchi). Navbat YARATILMAYDI — navbat faqat Qabullar sahifasidagi "keldi" dan (kassaga bog'liq emas);
 * kassada har bir tahlil alohida qator bo'lib chiqadi. Laborant hali boshlamagan
 * (rejalashtirildi) yo'naltirish tahrirlanadi; hamma tahlil olib tashlansa — bekor qilinadi.
 */
export async function saveReferral(opts: {
  existingId?: string; performerId?: string;
  patient: string; patientId?: string; patientJshshir?: string;
  referredBy: string; referredById?: string; parentTreatmentId?: string;
  serviceIds: string[]; date: string;
}): Promise<string | undefined> {
  const lab = state.employees.find((e) => e.id === opts.performerId);
  const isLab = !!lab && lab.id === labLaborant(state.employees)?.id; // lab bonusi faqat laboratoriyaga
  const svcs = opts.serviceIds.map((id) => state.services.find((s) => s.id === id)).filter((s): s is Service => !!s);
  const priceOf = (s: Service) => s.somValue ?? s.price;
  const amount = svcs.reduce((sum, s) => sum + priceOf(s), 0);
  const notes = {
    kind: isLab ? 'lab_referral' : 'referral',
    patientName: opts.patient,
    service: svcs[0]?.name,
    services: svcs.map((s) => s.name),
    serviceIds: svcs.map((s) => s.id),
    servicePrices: Object.fromEntries(svcs.map((s) => [s.id, priceOf(s)])),
    amount,
    referredBy: opts.referredBy,
    referredById: opts.referredById,
    parentTreatmentId: opts.parentTreatmentId,
    ...(svcs.length ? {} : { cancelled: true }),
  };
  const body = {
    patientId: opts.patientId ?? opts.patient,
    patientJshshir: opts.patientJshshir,
    doctorId: lab?.fullName ?? 'Biriktirilmagan',
    serviceId: svcs[0]?.id ?? null,
    date: opts.date,
    diagnosis: '',
    price: amount,
    status: svcs.length ? 'rejalashtirildi' : 'yakunlandi',
    notes: JSON.stringify(notes),
  };
  let id = opts.existingId;
  if (id) {
    await api(`/treatments/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  } else {
    id = `T-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 5).toUpperCase()}L`;
    await api('/treatments', { method: 'POST', body: JSON.stringify({ id, ...body, createdAt: Date.now() }) });
  }
  await refreshTreatments();
  return id;
}

// --- Queue ---
export async function removeFromQueue(id: string) {
  const snapshot = state.queue;
  set('queue', (prev) => prev.filter((q) => q.id !== id));
  try {
    await api(`/queue/${id}`, { method: 'DELETE' });
  } catch (e) {
    // Server rad etsa — mahalliy holatni darhol serverdan tiklaymiz
    // (bir lahzalik noto'g'ri ko'rinishni oldini oladi).
    set('queue', () => snapshot);
    refetchAll().catch(() => {});
    throw e;
  }
}
export async function setQueueStatus(id: string, status: QueueItem['status']) {
  const snapshot = state.queue;
  set('queue', (prev) => prev.map((q) => (q.id === id ? { ...q, status } : q)));
  try {
    await api(`/queue/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  } catch (e) {
    // Server rad etsa — holatni darhol serverdan tiklaymiz.
    set('queue', () => snapshot);
    refetchAll().catch(() => {});
    throw e;
  }
}

// --- Patients ---
// JSHSHIR — Jismoniy shaxsning shaxsiy identifikatsiya raqami (14 raqam).
export function normalizeJshshir(v?: string | null) {
  const digits = (v ?? '').replace(/\D/g, '');
  return digits || undefined;
}
export function isValidJshshir(v?: string | null): boolean {
  return normalizeJshshir(v) ?.length === 14;
}
export async function addPatient(p: {
  fullName: string;
  phone: string;
  address: string;
  region?: string;
  district?: string;
  mahalla?: string;
  regionId?: string;
  districtId?: string;
  mahallaId?: string;
  gender?: Gender;
  birthDate?: string;
  jshshir?: string;
}): Promise<Patient> {
  const body = { ...p, jshshir: normalizeJshshir(p.jshshir) };
  const created = await api<Patient>('/patients', { method: 'POST', body: JSON.stringify(body) });
  set('patients', (prev) => [created, ...prev]);
  return created;
}
export async function updatePatient(id: string, patch: Partial<Omit<Patient, 'id' | 'addedAt'>>) {
  const normalized = { ...patch, ...(patch.jshshir !== undefined ? { jshshir: normalizeJshshir(patch.jshshir) } : {}) };
  // Avval serverga yozamiz — rad etilsa (masalan telefon dublikati) mahalliy holat buzilmaydi.
  const updated = await api<Patient>(`/patients/${id}`, { method: 'PATCH', body: JSON.stringify(normalized) });
  set('patients', (prev) => prev.map((p) => (p.id === id ? { ...p, ...normalized, ...(updated ?? {}) } : p)));
}
export const archivePatient   = (id: string) => updatePatient(id, { archived: true });
export const unarchivePatient = (id: string) => updatePatient(id, { archived: false });
export async function deletePatient(id: string, permanently: boolean = false) {
  // 1) Avval related ma'lumotlarni tekshiramiz
  if (!permanently) {
    // Arhivlash (archived: true) qo'llaniladi - xavfsiz variant
    set('patients', (prev) => prev.map((p) => (p.id === id ? { ...p, archived: true } : p)));
    return;
  }
  
  // 2) E'lokbaga o'chirish oldin bog'liqliklarni tekshiramiz
  // Davolash yozuvlari bilan bog'liq ekanligini tekshiramiz
  try {
    // Query parameter bilan URL yechish
    const treatmentPath = `/treatments?patientId=${id}`;
    const [treatment] = await api<any>(treatmentPath);
    
    if (treatment && Array.isArray(treatment) && treatment.length > 0) {
      // Agar davolash yozuvlari bo'lsa, avval arhivlashtiramiz
      set('patients', (prev) => prev.map((p) => (p.id === id ? { ...p, archived: true } : p)));
      return { error: 'Bemorning davolash yozuvlari mavjud. Avval arhivlanganingiz mumkin.' };
    }
  } catch (e) {
    // API xatosi — davom etamiz
  }
  
  // 3) Haqiqiy o'chirish
  set('patients', (prev) => prev.filter((p) => p.id !== id));
  await api(`/patients/${id}`, { method: 'DELETE' });
  return undefined;
}

// --- Employees ---
// Login maydonlari (`username`, `role`, `password`) ixtiyoriy — faqat admin
// hodimga tizimga kirish imkonini bermoqchi bo'lsa to'ldiradi.
export async function addEmployee(
  e: Omit<Employee, 'id' | 'addedAt' | 'archived' | 'hasPassword'> & { password?: string },
) {
  const created = await api<Employee>('/employees', { method: 'POST', body: JSON.stringify(e) });
  set('employees', (prev) => [created, ...prev]);
  return created;
}
export async function updateEmployee(
  id: string,
  patch: Partial<Omit<Employee, 'id' | 'addedAt' | 'hasPassword'>> & { password?: string },
) {
  set('employees', (prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  await api(`/employees/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
}
export const archiveEmployee   = (id: string) => updateEmployee(id, { archived: true });
export const unarchiveEmployee = (id: string) => updateEmployee(id, { archived: false });
export async function deleteEmployee(id: string) {
  set('employees', (prev) => prev.filter((e) => e.id !== id));
  await api(`/employees/${id}`, { method: 'DELETE' });
}

// --- Service categories ---
export async function addServiceCategory(name: string, color: string) {
  const created = await api<ServiceCategory>('/service-categories', {
    method: 'POST', body: JSON.stringify({ name, color }),
  });
  set('serviceCategories', (prev) => [...prev, created]);
}
export async function updateServiceCategory(id: string, patch: Partial<Omit<ServiceCategory, 'id'>>) {
  set('serviceCategories', (prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  await api(`/service-categories/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
}
export async function removeServiceCategory(id: string) {
  set('serviceCategories', (prev) => prev.filter((c) => c.id !== id));
  set('services', (prev) => prev.filter((s) => s.categoryId !== id));
  await api(`/service-categories/${id}`, { method: 'DELETE' });
}

// --- Services ---
export async function addService(s: Omit<Service, 'id' | 'archived'>) {
  const created = await api<Service>('/services', { method: 'POST', body: JSON.stringify(s) });
  set('services', (prev) => [...prev, created]);
}
export async function updateService(id: string, patch: Partial<Omit<Service, 'id'>>) {
  set('services', (prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  await api(`/services/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
}
export const archiveService   = (id: string) => updateService(id, { archived: true });
export const unarchiveService = (id: string) => updateService(id, { archived: false });
export async function removeService(id: string) {
  set('services', (prev) => prev.filter((s) => s.id !== id));
  set('assignments', (prev) => prev.filter((a) => a.serviceId !== id));
  await api(`/services/${id}`, { method: 'DELETE' });
}

// --- Assignments ---
export async function toggleAssignment(employeeId: string, serviceId: string) {
  const exists = state.assignments.some((a) => a.employeeId === employeeId && a.serviceId === serviceId);
  set('assignments', (prev) =>
    exists
      ? prev.filter((a) => !(a.employeeId === employeeId && a.serviceId === serviceId))
      : [...prev, { employeeId, serviceId, doctorShare: 0 }],
  );
  await api('/assignments/toggle', { method: 'POST', body: JSON.stringify({ employeeId, serviceId }) });
}
export async function setAssignmentShare(employeeId: string, serviceId: string, doctorShare: number) {
  const prev = state.assignments.find((a) => a.employeeId === employeeId && a.serviceId === serviceId)?.doctorShare ?? 0;
  const apply = (value: number) => set('assignments', (list) =>
    list.map((a) => (a.employeeId === employeeId && a.serviceId === serviceId ? { ...a, doctorShare: value } : a)),
  );
  apply(doctorShare);
  try {
    await api('/assignments/share', { method: 'PATCH', body: JSON.stringify({ employeeId, serviceId, doctorShare }) });
  } catch (e) {
    apply(prev); // saqlanmadi — eski qiymatga qaytaramiz
    throw e;
  }
}
export async function setEmployeeAssignments(employeeId: string, serviceIds: string[]) {
  const others = state.assignments.filter((a) => a.employeeId !== employeeId);
  const shareOf = new Map(state.assignments.filter((a) => a.employeeId === employeeId).map((a) => [a.serviceId, a.doctorShare ?? 0]));
  const next = serviceIds.map((serviceId) => ({ employeeId, serviceId, doctorShare: shareOf.get(serviceId) ?? 0 }));
  set('assignments', () => [...others, ...next]);
  await api(`/assignments/${employeeId}`, { method: 'PUT', body: JSON.stringify({ serviceIds }) });
}

// Manual refresh (handy for admin reset)
export async function refreshAll() { await refetchAll(); }

// Real-time: boshqa rol ma'lumot o'zgartirganда — bu store'ni (appointments/patients/queue/
// employees/services) qayta yuklaymiz.
registerRefetcher(() => { refetchAll().catch(() => {}); });

// --- Queue ticket (chek) ---
// Chek kengligi — localStorage'da saqlanadi. Standart: 80mm.
// Foydalanuvchi istalgan kenglikni tanlashi mumkin (58mm, 76mm, 80mm, custom).
const CHEK_WIDTH_KEY = 'ssd:chek:width';
export type ChekWidth = '58mm' | '72mm' | '76mm' | '80mm' | '112mm';

export function getChekWidth(): ChekWidth {
  if (typeof window === 'undefined') return '80mm';
  const v = window.localStorage?.getItem(CHEK_WIDTH_KEY);
  if (v === '58mm' || v === '72mm' || v === '76mm' || v === '80mm' || v === '112mm') return v;
  return '80mm';
}
export function setChekWidth(w: ChekWidth) {
  if (typeof window === 'undefined') return;
  try { window.localStorage?.setItem(CHEK_WIDTH_KEY, w); } catch { /* ignore */ }
}

// Yashirin iframe orqali chop etiladi — popup blocker buzmaydi.
// Width parametri opsion — berilmasa, saqlangan preferensiyadan oladi.
export function printQueueTicket(q: QueueItem, opts: { width?: ChekWidth } = {}) {
  if (typeof window === 'undefined') return;
  const width: ChekWidth = opts.width ?? getChekWidth();
  // Chek kengligidan ichki ustun kengligi (3mm margin har tomondan)
  const widthNum = Number(width.replace('mm', ''));
  const inner = Math.max(40, widthNum - 6); // minimum 40mm
  // Fontlarni kenglikka proporsional moslash
  const base = widthNum <= 58 ? 9 : widthNum <= 72 ? 10 : widthNum <= 80 ? 11 : 12;
  const bigNum = widthNum <= 58 ? 48 : widthNum <= 72 ? 60 : widthNum <= 80 ? 72 : 96;
  const brand = widthNum <= 58 ? 13 : 15;

  const now = new Date();
  const date = now.toLocaleDateString('uz-UZ');
  const time = now.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });
  const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const html = `<!doctype html>
<html lang="uz"><head><meta charset="utf-8"><title>Navbat ${esc(q.number)}</title>
<style>
  /* Termal chek printer uchun — foydalanuvchi saylagan kenglik */
  @page { size: ${width} auto; margin: 0; }
  @media print {
    html, body { width: ${width}; }
  }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body {
    margin: 0; padding: 0;
    font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
    color: #000; background: #fff;
  }
  .ticket {
    width: ${inner}mm; max-width: ${inner}mm;
    padding: 3mm 3mm 4mm; margin: 0 auto;
    font-size: ${base}pt;
  }
  .brand {
    text-align: center; font-size: ${brand}pt; font-weight: 800;
    letter-spacing: 1.5pt; padding: 2pt 0 4pt;
    border-bottom: 1.5pt dashed #000;
  }
  .brand small {
    display: block; font-weight: 500; font-size: ${base - 2}pt;
    letter-spacing: 0.8pt; margin-top: 1pt;
  }
  .label {
    text-align: center; font-size: ${base - 2}pt; letter-spacing: 2pt;
    color: #333; margin-top: 6pt; text-transform: uppercase;
  }
  .num {
    text-align: center; font-size: ${bigNum}pt; font-weight: 900;
    line-height: 1; margin: 4pt 0 6pt; letter-spacing: -1.5pt;
    font-variant-numeric: tabular-nums;
  }
  .info {
    font-size: ${base}pt; line-height: 1.5;
    border-top: 1pt dashed #333; border-bottom: 1pt dashed #333;
    padding: 4pt 1pt;
  }
  .row { display: flex; justify-content: space-between; gap: 4pt; }
  .row strong { font-weight: 700; text-align: right; max-width: 60%; word-break: break-word; }
  .foot { text-align: center; font-size: ${base - 2}pt; margin-top: 6pt; color: #333; line-height: 1.4; }
  .foot b { font-size: ${base - 1}pt; color: #000; }
</style></head>
<body>
  <div class="ticket">
    <div class="brand">SSD KLINIKA<small>Navbat chek — ticket</small></div>
    <div class="label">Sizning navbatingiz</div>
    <div class="num">${esc(q.number)}</div>
    <div class="info">
      <div class="row"><span>Bemor:</span><strong>${esc(q.patient)}</strong></div>
      <div class="row"><span>Shifokor:</span><strong>${esc(q.doctor)}</strong></div>
      <div class="row"><span>Xizmat:</span><strong>${esc(q.service)}</strong></div>
      <div class="row"><span>Sana:</span><strong>${esc(date)}</strong></div>
      <div class="row"><span>Vaqt:</span><strong>${esc(time)}</strong></div>
    </div>
    <div class="foot">Iltimos, <b>TV ekrandagi</b> raqamingizni kuzatib boring.<br/>Sabringiz uchun rahmat!</div>
  </div>
  <script>window.addEventListener('load',()=>setTimeout(()=>window.print(),180));</script>
</body></html>`;

  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(iframe);
  const d = iframe.contentDocument;
  if (!d) { iframe.remove(); return; }
  d.open(); d.write(html); d.close();
  const cleanup = () => setTimeout(() => iframe.remove(), 600);
  iframe.contentWindow?.addEventListener('afterprint', cleanup);
  setTimeout(cleanup, 20000);
}



/**
 * Xodimning haqiqiy roli. `role` bo'sh yoki umumiy ("hodim"/"oddiy") bo'lsa — lavozim/mutaxassislik
 * matnidan aniqlanadi, shunda "Laborant" lavozimidagi, lekin roli belgilanmagan xodim hisobda
 * oddiy hodimga tushib qolmaydi (ulush ustunlari, laborant/texnik/hamshira aniqlash shunga tayanadi).
 */
export function effectiveRole(e: Employee): EmployeeRole {
  if (e.role && e.role !== 'hodim' && (e.role as string) !== 'oddiy') return e.role;
  const p = `${e.position ?? ''} ${e.specialty ?? ''}`.toLowerCase();
  if (/laborant|laborator/.test(p)) return 'laborant';
  if (/hamshira|m[ie]ditsina ho?ms/.test(p)) return 'hamshira';
  if (/texnik|zubnoy|protez/.test(p)) return 'texnik';
  if (/registrat|qabul/.test(p)) return 'registrator';
  if (/kassir|kassa/.test(p)) return 'kassir';
  if (/stomatolog|tish/.test(p)) return 'stomatolog';
  if (e.category === 'medical') return 'shifokor';
  return e.role === 'hodim' ? 'hodim' : 'hodim';
}
