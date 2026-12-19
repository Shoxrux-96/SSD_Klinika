import { Suspense, useEffect, useMemo, useState } from 'react';
import { lazyRetry } from '../../lib/lazyRetry';
import { Check, ChevronLeft, ChevronRight, Save, Search, X } from 'lucide-react';
import { usePatients, useServices, useServiceCategories, useEmployees, useAssignments, labServiceIds, labLaborant, saveReferral } from '../store';
import { statReferrerAmount } from '../referralRates';
import { addTreatment, updateTreatment, useTreatments, type AdmissionTests, type Treatment, type TreatmentStatus } from '../clinicalData';
import { getTeethByDentition } from '../dental3d/dentalData';
import type { CustomGlbRegistry } from '../dental3d/glbPipeline';
import type { DentitionMode, FdiToothId, GingivaMode, JawVisibilityMode } from '../dental3d/types';
import { useAuth, getAuthToken } from '../../auth/AuthContext';
import { useStationary, useStationaryRooms, useStationaryDailyFee, addStationary } from '../stationaryStore';
import { useNurseAssignments, addNurseAssignment, removeNurseAssignment } from '../nurseAssignmentsStore';
import { CalendarField } from '../../components/ui/CalendarField';

// 3D tish maketi — og'ir three.js modullari faqat tish kartasi qadami ochilganda yuklanadi.
const DentalArchViewport = lazyRetry(() => import('../dental3d/components/DentalArchViewport').then((m) => ({ default: m.DentalArchViewport })));
const FdiToothChart = lazyRetry(() => import('../dental3d/components/FdiToothChart').then((m) => ({ default: m.FdiToothChart })));
const ToothInspectorViewport = lazyRetry(() => import('../dental3d/components/ToothInspectorViewport').then((m) => ({ default: m.ToothInspectorViewport })));

function ViewerFallback({ label, height }: { label: string; height: string }) {
  return <div className="tw-3d-fallback" style={{ height }}>{label}</div>;
}

type Props = {
  onClose: () => void;
  existing?: Treatment;
  initialPatient?: string;      // navbatdan avto-tanlangan bemor
  initialDoctor?: string;       // joriy shifokorni majburlash
  asPage?: boolean;             // modal emas — to'liq sahifa ko'rinishida (stomatolog)
  onSaved?: (info: { patient: string; doctor: string; status: TreatmentStatus }) => void;
};

function formatSom(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";
}

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Fuzzy qidiruv: so'z boshi + har bir token bor-yo'qligi + char-subsequence fallback.
// 3 dan kam harf — boshqa sahifalardagidek substring (kichik qidiruvni buzmaslik uchun).
function normalize(s: string): string {
  return s.toLowerCase()
    .replace(/[\u2018\u2019\u02BC\u2032'\u02B9`\u200B]/g, '')
    .replace(/[^a-z0-9\u0400-\u04FF\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function fuzzyMatch(query: string, name: string): boolean {
  const q = normalize(query);
  if (!q) return true;
  const n = normalize(name);
  if (n.includes(q)) return true;
  if (q.length < 3) return false;
  // Har bir so'z (token) alohida tekshiriladi — hamma tokenlar nom ichida bo'lishi kerak
  const tokens = q.split(' ').filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => n.includes(t))) return true;
  // Subsequence fallback: query harflari nom ichida tartib bilan uchrasa — mos deb hisoblaymiz
  let i = 0;
  for (let j = 0; j < n.length && i < q.length; j += 1) {
    if (n[j] === q[i]) i += 1;
  }
  return i === q.length;
}

export function TreatmentWizard({ onClose, existing, initialPatient, initialDoctor, asPage, onSaved }: Props) {
  const patients = usePatients();
  const services = useServices();
  const categories = useServiceCategories();
  const employees = useEmployees();
  const assignments = useAssignments();
  const allTreatments = useTreatments();
  // Statsionarga yotqizish: saqlashda statsionar yozuvi avtomatik ochiladi (1 kun), qolganini olib boruvchi to'ldiradi.
  const statRows = useStationary();
  const nursePlan = useNurseAssignments();
  const statRooms = useStationaryRooms();
  const statFee = useStationaryDailyFee();
  const [statOn, setStatOn] = useState(false);
  const [statRoom, setStatRoom] = useState('');
  const [statDoctor, setStatDoctor] = useState('');
  const { user } = useAuth();

  type Step = 1 | 2 | 3 | 4 | 5 | 6 | 7;
  type Phase = 'patient' | 'complaints' | 'teeth' | 'services' | 'plan' | 'bayonnoma';
  const [step, setStep] = useState<Step>(1);

  // Step 1: patient + date + doctor
  const [patientQ, setPatientQ] = useState(existing?.patient ?? initialPatient ?? '');
  const [patient, setPatient] = useState(existing?.patient ?? initialPatient ?? '');
  const [date, setDate] = useState<string>(existing?.date ?? todayISO());
  const [doctor, setDoctor] = useState(existing?.doctor ?? initialDoctor ?? '');

  // Forma turi (5 qadamli shifokor ↔ 6 qadamli stomatolog tish kartasi) — SHIFOKOR roliga qarab.
  // Klinika shifokori o'zi uchun yaratsa — o'z roli; admin/registrator boshqa shifokor uchun
  // yaratsa (yoki tahrirlasa) — tanlangan shifokorning roli bo'yicha aniqlanadi.
  const selectedDoctorEmp = useMemo(() => employees.find((e) => e.fullName === doctor), [employees, doctor]);
  const effectiveRole = (user?.role === 'shifokor' || user?.role === 'stomatolog' || user?.role === 'laborant')
    ? user?.role
    : (selectedDoctorEmp?.role ?? user?.role);

  // Admin davolash yozuvini yaratganda forma turini O'ZI tanlaydi:
  //   • "Shifokor formasi" — oldingi 5 qadamli yozuv
  //   • "Stomatolog formasi" — 3D tish kartasi bilan 6 qadamli yozuv
  // Boshqa rollar (klinika shifokori/stomatologi) o'z roli bo'yicha avtomatik aniqlanadi.
  const canChooseForm = user?.role === 'admin';
  const [formKind, setFormKind] = useState<'shifokor' | 'stomatolog' | null>(
    existing ? (existing.teeth?.length ? 'stomatolog' : 'shifokor') : null,
  );
  // Admin aniq tanlamagan bo'lsa — tanlangan shifokorning roliga ergashadi.
  const autoStomatolog = effectiveRole === 'stomatolog';
  const isStomatolog = canChooseForm
    ? (formKind ?? (autoStomatolog ? 'stomatolog' : 'shifokor')) === 'stomatolog'
    : autoStomatolog;

  // Bemor takliflari — bemorlar ro'yxatidan.
  const patientSuggestions = useMemo(() => {
    const needle = patientQ.trim().toLowerCase();
    const all = Array.from(new Set(patients.map((p) => p.fullName)));
    if (!needle) return all.slice(0, 15);
    return all.filter((n) => n.toLowerCase().includes(needle)).slice(0, 15);
  }, [patientQ, patients]);

  // Tanlangan bemor yozuvi — bayonnoma ma'lumotlari shu yerdan avtomatik to'ladi
  const selPatient = useMemo(
    () => patients.find((p) => p.fullName === patient)
      ?? (existing?.patientId ? patients.find((p) => p.id === existing.patientId) : undefined),
    [patients, patient, existing],
  );

  function pickPatient(name: string) {
    setPatient(name);
    setPatientQ(name);
    // Bemorning ish joyi bayonnomaga kerak — agar bemor yozuvida bo'lsa, avto to'ldiramiz
    const p = patients.find((x) => x.fullName === name);
    if (p && !workplace && (p as any).workplace) setWorkplace((p as any).workplace);
  }

  // Step 2: complaints + diagnosis (003 form)
  const [complaints, setComplaints] = useState(existing?.complaints ?? '');
  const [diagnosis, setDiagnosis] = useState(existing?.diagnosis ?? '');

  // Step 3: selected services with counts (xizmat bosilganda ko'paytirish, bir xil xizmatni ko'p marta tanlash mumkin)
  const [serviceCounts, setServiceCounts] = useState<Record<string, number>>(() => {
    if (!existing) return {};
    const anyEx = existing as any;
    // Yangi format: notes.serviceCounts bor
    if (anyEx.serviceCounts && typeof anyEx.serviceCounts === 'object') {
      return { ...anyEx.serviceCounts };
    }
    // Qabul qoralamasi / lab yozuvi: serviceIds (takrorlar bilan) — nom emas, ID bo'yicha
    // (bir xil nomli xizmatlar bo'lsa ham qabuldagi aynan o'sha xizmat tanlanadi).
    if (Array.isArray(anyEx.serviceIds) && anyEx.serviceIds.length) {
      const out: Record<string, number> = {};
      for (const id of anyEx.serviceIds as string[]) out[id] = (out[id] ?? 0) + 1;
      return out;
    }
    // Eski: services nomlar ro'yxati (takrorlar bilan)
    if (existing.services?.length) {
      const nameToId = new Map(services.map((s) => [s.name, s.id]));
      const out: Record<string, number> = {};
      for (const nm of existing.services) {
        const id = nameToId.get(nm);
        if (id) out[id] = (out[id] ?? 0) + 1;
      }
      return out;
    }
    return {};
  });
  const selectedServiceIds = useMemo(
    () => Object.entries(serviceCounts).filter(([, c]) => c > 0).map(([id]) => id),
    [serviceCounts],
  );
  const [serviceQuery, setServiceQuery] = useState('');
  // Har bir bosish — sonni 1 ga oshiradi (o'ng tugma yoki Shift+click — 1 ga kamaytiradi)
  function incService(id: string) {
    setServiceCounts((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  }
  function decService(id: string) {
    setServiceCounts((prev) => {
      const cur = prev[id] ?? 0;
      if (cur <= 1) {
        const n = { ...prev };
        delete n[id];
        return n;
      }
      return { ...prev, [id]: cur - 1 };
    });
  }
  // Eski nom moslashuvi: bosish — oshirish; o'chirishga — decService chaqirish kerak
  function toggleService(id: string) { incService(id); }
  const selectedServices = useMemo(
    () => services.filter((s) => (serviceCounts[s.id] ?? 0) > 0 && !s.archived),
    [services, serviceCounts],
  );
  // Xizmat narxi: tahrirda yozuvdagi narx saqlanadi (katalog narxi keyin o'zgargan bo'lsa ham
  // to'langan xizmat qarzga aylanmasin); yangi qo'shilgan xizmat — katalog narxi.
  const existingPrices: Record<string, number> = ((existing as any)?.servicePrices as Record<string, number> | undefined) ?? {};
  const unitPrice = (s: { id: string; price: number; somValue?: number }) =>
    existingPrices[s.id] ?? (s.somValue ?? s.price);
  // Har bir xizmatning soni (count). Jami summa = xizmat narxi × soni ning yig'indisi.
  const totalAmount = useMemo(
    () => selectedServices.reduce((sum, s) => sum + unitPrice(s) * (serviceCounts[s.id] ?? 1), 0),
    [selectedServices, serviceCounts],
  );
  const totalCount = useMemo(
    () => selectedServices.reduce((sum, s) => sum + (serviceCounts[s.id] ?? 1), 0),
    [selectedServices, serviceCounts],
  );
  // Texnik buyurtma — xizmatlar tanlangandan keyin "Reja" qadamida yoqiladi.
  // Texnik hodim tanlanadi, ulushlar esa admin tomonidan xizmat biriktirishda belgilanadi (read-only).
  type TechOrderRow = {
    serviceId: string;
    serviceName: string;
    count: number;
    unitPrice: number;
    lineTotal: number;
    techName: string;
    techId: string;
    sharePct: number;
    techAmount: number;
  };
  const [techOrderEnabled, setTechOrderEnabled] = useState(() => {
    const anyEx = existing as any;
    return !!(anyEx?.techOrder?.enabled);
  });
  const [selectedTechId, setSelectedTechId] = useState<string>(() => {
    const anyEx = existing as any;
    return anyEx?.techOrder?.techId ?? '';
  });
  // Texnik hodimlar ro'yxati (ulush % admin tomonidan xizmat biriktirishda belgilanadi)
  const techEmployees = useMemo(
    () => employees.filter((e) => !e.archived && e.role === 'texnik'),
    [employees],
  );
  // Tanlangan texnik hodim
  const selectedTechEmp = useMemo(
    () => techEmployees.find((e) => e.id === selectedTechId),
    [techEmployees, selectedTechId],
  );
  // Texnik buyurtma qatorlari — ulushlar assignments jadvalidan (admin belgilagan)
  const techOrderRows = useMemo<TechOrderRow[]>(() => {
    if (!techOrderEnabled || !selectedTechId || !selectedTechEmp) return [];
    const rows: TechOrderRow[] = [];
    for (const s of selectedServices) {
      // Admin belgilagan ulushni assignments jadvalidan olish
      const asgn = assignments.find((a) => a.employeeId === selectedTechId && a.serviceId === s.id);
      if (!asgn) continue; // bu xizmat texnikka biriktirilmagan — o'tkazib yuborish
      const pct = Number(asgn.doctorShare ?? 0);
      const cnt = Math.max(1, Math.floor(serviceCounts[s.id] ?? 1));
      const unit = unitPrice(s);
      const line = unit * cnt;
      rows.push({
        serviceId: s.id,
        serviceName: s.name,
        count: cnt,
        unitPrice: unit,
        lineTotal: line,
        techName: selectedTechEmp.fullName,
        techId: selectedTechId,
        sharePct: pct,
        techAmount: Math.round((line * pct) / 100),
      });
    }
    return rows;
  }, [techOrderEnabled, selectedTechId, selectedTechEmp, selectedServices, serviceCounts, assignments]);
  // Biriktirilmagan xizmatlar (texnikka biriktirilmagan)
  const unassignedTechServices = useMemo(() => {
    if (!techOrderEnabled || !selectedTechId) return [];
    return selectedServices.filter(
      (s) => !assignments.some((a) => a.employeeId === selectedTechId && a.serviceId === s.id),
    );
  }, [techOrderEnabled, selectedTechId, selectedServices, assignments]);
  const techOrderTotal = useMemo(
    () => techOrderRows.reduce((sum, r) => sum + r.lineTotal, 0),
    [techOrderRows],
  );
  const techShareTotal = useMemo(
    () => techOrderRows.reduce((sum, r) => sum + r.techAmount, 0),
    [techOrderRows],
  );
  const serviceCategoryMap = useMemo(() => {
    const m = new Map<string, string>();
    categories.forEach((c) => m.set(c.id, c.name));
    return m;
  }, [categories]);
  // Kimning nomiga yozilsa (har qanday rol) — "Xizmatlar" qadamida faqat o'ziga biriktirilganlar,
  // qolganlari "Yo'naltirish" qadamida. Biriktirishi bo'lmasa o'z ro'yxati bo'sh.
  const assignedServiceIds = useMemo(() => {
    const docEmp = employees.find((e) => e.fullName === doctor);
    if (!docEmp) return null;
    return new Set(assignments.filter((a) => a.employeeId === docEmp.id).map((a) => a.serviceId));
  }, [employees, assignments, doctor]);

  const servicesByCategory = useMemo(() => {
    const groups = new Map<string, typeof services>();
    const q = serviceQuery.trim();
    services.filter((s) => !s.archived && (!q || fuzzyMatch(q, s.name)) && (!assignedServiceIds || assignedServiceIds.has(s.id))).forEach((s) => {
      const key = s.categoryId;
      if (!groups.has(key)) groups.set(key, [] as typeof services);
      groups.get(key)!.push(s);
    });
    return Array.from(groups.entries());
  }, [services, serviceQuery, assignedServiceIds]);

  // Yo'naltirish (referral) — boshqa xizmatlarga yo'naltirish
  type Referral = { id: string; serviceId: string; serviceName: string; categoryName: string; performerId?: string };
  const [referrals, setReferrals] = useState<Referral[]>(() => {
    const anyEx = existing as any;
    return Array.isArray(anyEx?.referrals) ? anyEx.referrals : [];
  });
  // Xizmatlar qadamidagi ikki yopishgan tugma: o'z xizmatlari / yo'naltirish (qidiruv umumiy).
  const [svcTab, setSvcTab] = useState<'own' | 'ref'>('own');
  // Yo'naltiriladigan xizmatlar — shifokorga biriktirilMAGAN barcha xizmatlar (kategoriya bo'yicha).
  const referralGroups = useMemo(() => {
    const q = serviceQuery.trim();
    const selectedIds = new Set(selectedServiceIds);
    const groups = new Map<string, typeof services>();
    for (const s of services) {
      if (s.archived || selectedIds.has(s.id) || assignedServiceIds?.has(s.id) || (q && !fuzzyMatch(q, s.name))) continue;
      const list = groups.get(s.categoryId) ?? ([] as typeof services);
      list.push(s);
      groups.set(s.categoryId, list);
    }
    return Array.from(groups.entries());
  }, [services, selectedServiceIds, assignedServiceIds, serviceQuery]);
  // Xizmatni bajara oladigan xodimlar; laboratoriya tahlilida birinchi — asosiy laborant.
  const labIds = useMemo(() => labServiceIds(employees, assignments), [employees, assignments]);
  function performersOf(serviceId: string) {
    const ids = new Set(assignments.filter((a) => a.serviceId === serviceId).map((a) => a.employeeId));
    const list = employees.filter((e) => !e.archived && ids.has(e.id) && e.fullName !== doctor
      && ['shifokor', 'stomatolog', 'laborant', 'hamshira'].includes(e.role ?? ''));
    const lab = labIds.has(serviceId) ? labLaborant(employees) : undefined;
    return lab ? [lab, ...list.filter((e) => e.id !== lab.id)] : list;
  }
  function isNurseService(serviceId: string) {
    const sv = services.find((s) => s.id === serviceId);
    return /hamshira/i.test(categories.find((c) => c.id === sv?.categoryId)?.name ?? '');
  }
  function performerFor(r: Referral) {
    const list = performersOf(r.serviceId);
    const chosen = list.find((e) => e.id === r.performerId);
    if (chosen) return chosen;
    // Avval saqlangan yo'naltirish — o'sha yozuvdagi bajaruvchi.
    const saved = linkedReferrals.find((t) => !t.cancelled && ((t as any).serviceIds as string[] | undefined)?.includes(r.serviceId));
    const before = saved && list.find((e) => e.fullName === saved.doctor);
    // Bir nechta bajaruvchi bo'lsa tizim O'ZI TANLAMAYDI — shifokor aniq ko'rsatishi shart.
    return before ?? (list.length === 1 ? list[0] : undefined);
  }
  const needsPerformer = (r: Referral) => performersOf(r.serviceId).length > 1 && !performerFor(r);
  // Shu davolashdan yaratilgan laboratoriya yozuvlari (alohida kassa qatorlari).
  const linkedReferrals = useMemo(() => {
    const ids = new Set<string>(((existing as any)?.labReferralIds as string[] | undefined) ?? []);
    return allTreatments.filter((t) => ids.has(t.id));
  }, [allTreatments, existing]);
  // Laborant boshlagan (kabinetga chaqirgan / yakunlagan) tahlillar — olib tashlab bo'lmaydi.
  const paidRefServiceIds = useMemo(() => {
    const out = new Set<string>();
    for (const t of linkedReferrals) {
      if (t.cancelled || t.status === 'rejalashtirildi') continue;
      for (const id of (((t as any).serviceIds as string[] | undefined) ?? [])) out.add(id);
    }
    return out;
  }, [linkedReferrals]);
  function addReferral(svc: typeof services[0]) {
    const cat = categories.find((c) => c.id === svc.categoryId);
    setReferrals((prev) => [...prev, { id: `ref-${Date.now()}-${Math.random().toString(36).slice(2,6)}`, serviceId: svc.id, serviceName: svc.name, categoryName: cat?.name ?? 'Umumiy' }]);
  }
  function toggleReferral(svc: typeof services[0]) {
    const cur = referrals.find((r) => r.serviceId === svc.id);
    if (cur) removeReferral(cur.id); else addReferral(svc);
  }
  function removeReferral(id: string) {
    setReferrals((prev) => prev.filter((r) => r.id !== id || paidRefServiceIds.has(r.serviceId)));
  }

  // --- Stomatolog tish kartasi qadami uchun ---
  // Tanlangan tishlar (FDI raqamlari) + tishlar chizmasining turi (katta/sut tishlari).
  const [dentition, setDentition] = useState<DentitionMode>('adult');
  const [selectedTeeth, setSelectedTeeth] = useState<string[]>(() => {
    const t = existing?.teeth;
    return Array.isArray(t) ? t.map(String) : [];
  });
  function toggleTooth(fdi: string) {
    setSelectedTeeth((prev) => (prev.includes(fdi) ? prev.filter((x) => x !== fdi) : [...prev, fdi]));
  }
  const teethRows = useMemo(() => {
    const list = getTeethByDentition(dentition);
    const byQuad: Record<number, { fdi: string; label: string }[]> = {};
    for (const t of list) {
      (byQuad[t.quadrant] ??= []).push({ fdi: String(t.fdi), label: t.uzShortName });
    }
    return byQuad;
  }, [dentition]);

  // --- 3D tish maketi holati (DentalChart bilan bir xil) ---
  const [selectedFdi, setSelectedFdi] = useState<FdiToothId>(16);
  const [hoveredFdi, setHoveredFdi] = useState<FdiToothId | null>(null);
  const [jawVisibility, setJawVisibility] = useState<JawVisibilityMode>('both');
  const [gingivaMode, setGingivaMode] = useState<GingivaMode>('clinical');
  const [jawSeparation, setJawSeparation] = useState(0.34);
  const [customGlbRegistry, setCustomGlbRegistry] = useState<CustomGlbRegistry>({});
  const isChildTooth = (fdi: number) => fdi >= 51;
  const batchSelectedFdi = useMemo(() => new Set(selectedTeeth.map(Number)), [selectedTeeth]);

  // Bemorning mavjud tish yozuvlari (3D kartada "tashxis qo'yilgan" belgisi uchun)
  const [dentalRows, setDentalRows] = useState<{ tooth: string; condition: string }[]>([]);
  const resolvedPatientForChart = useMemo(
    () => patients.find((p) => p.fullName === patient) ?? (existing?.patientId ? { id: existing.patientId } as any : null),
    [patients, patient, existing],
  );
  useEffect(() => {
    const pid = resolvedPatientForChart?.id;
    if (!isStomatolog || !pid) { setDentalRows([]); return; }
    const tok = getAuthToken();
    fetch(`/api/dental-chart/${pid}`, { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })
      .then((r) => (r.ok ? r.json() : []))
      .then((j) => setDentalRows(Array.isArray(j) ? j : []))
      .catch(() => setDentalRows([]));
  }, [isStomatolog, resolvedPatientForChart]);
  const recordedFdi = useMemo(() => new Set(dentalRows.map((r) => Number(r.tooth))), [dentalRows]);
  const recordedInfo = useMemo(() => {
    const out: Record<number, string> = {};
    for (const r of dentalRows) out[Number(r.tooth)] = r.condition;
    return out;
  }, [dentalRows]);

  function handleSelectTooth(fdi: FdiToothId) {
    setSelectedFdi(fdi);
    if (dentition !== (isChildTooth(fdi) ? 'child' : 'adult')) setDentition(isChildTooth(fdi) ? 'child' : 'adult');
    toggleTooth(String(fdi));
  }
  function changeDentition(m: DentitionMode) {
    setDentition(m);
    setHoveredFdi(null);
    setSelectedFdi(m === 'child' ? 54 : 16);
  }

  // Tish kartasida ko'rsatiladigan STOMATOLOG xizmatlari — medical toifadagi (laborant bo'lmagan)
  // xodimlarga biriktirilgan xizmatlar. DentalChart bilan bir xil mantiq.
  const stomatologServiceIds = useMemo(() => {
    const ids = new Set(
      employees.filter((e) => !e.archived && e.category === 'medical' && e.role !== 'laborant').map((e) => e.id),
    );
    const out = new Set<string>();
    for (const a of assignments) if (ids.has(a.employeeId)) out.add(a.serviceId);
    return out;
  }, [employees, assignments]);
  const stomatologServiceList = useMemo(() => {
    const q = serviceQuery.trim();
    // Agar stomatologga biriktirilgan xizmat bo'lmasa — barcha xizmatlarni ko'rsatamiz (yiqilib qolmaslik uchun).
    const own = assignedServiceIds ?? (stomatologServiceIds.size > 0 ? stomatologServiceIds : null);
    const pool = own ? services.filter((s) => own.has(s.id)) : services;
    return pool.filter((s) => !s.archived && (!q || fuzzyMatch(q, s.name)));
  }, [services, serviceQuery, stomatologServiceIds, assignedServiceIds]);

  // Step 4: plans + advice + tech order
  const [examPlan, setExamPlan] = useState(existing?.examPlan ?? '');
  const [treatmentPlan, setTreatmentPlan] = useState(existing?.treatmentPlan ?? '');
  const [advice, setAdvice] = useState(existing?.advice ?? '');
  const [doctorNote, setDoctorNote] = useState(existing?.doctorNote ?? '');

  // Step 5: 003 form extras
  const [admissionTime, setAdmissionTime] = useState(existing?.admissionTime ?? '');
  const [dischargeDate, setDischargeDate] = useState(existing?.dischargeDate ?? '');
  const [dischargeTime, setDischargeTime] = useState(existing?.dischargeTime ?? '');
  const [department, setDepartment] = useState(existing?.department ?? 'Stomatologiya');
  const [roomNo, setRoomNo] = useState(existing?.roomNo ?? '');
  const [stayDays, setStayDays] = useState(existing?.stayDays ?? '');
  const [bloodGroup, setBloodGroup] = useState(existing?.bloodGroup ?? '');
  const [rh, setRh] = useState(existing?.rh ?? '');
  const [drugAllergy, setDrugAllergy] = useState(existing?.drugAllergy ?? '');
  const [height, setHeight] = useState(existing?.height ?? '');
  const [weight, setWeight] = useState(existing?.weight ?? '');
  const [temperature, setTemperature] = useState(existing?.temperature ?? '');
  const [workplace, setWorkplace] = useState(existing?.workplace ?? '');
  const [disabilityType, setDisabilityType] = useState(existing?.disabilityType ?? '');
  const [warVeteran, setWarVeteran] = useState(existing?.warVeteran ?? '');
  const [transport, setTransport] = useState(existing?.transport ?? '');
  const [timeSinceOnset, setTimeSinceOnset] = useState(existing?.timeSinceOnset ?? '');
  const [complication, setComplication] = useState(existing?.complication ?? '');
  const [comorbidity, setComorbidity] = useState(existing?.comorbidity ?? '');
  const [admissionCount, setAdmissionCount] = useState<'first' | 'repeat'>(existing?.admissionCount ?? 'first');
  const [totalAdmissions, setTotalAdmissions] = useState(existing?.totalAdmissions ?? '1');
  const [anesthesia, setAnesthesia] = useState(existing?.anesthesia ?? '');
  const [sickLeave, setSickLeave] = useState(existing?.sickLeave ?? '');
  const [treatmentResult, setTreatmentResult] = useState(existing?.treatmentResult ?? '');
  const [workCapacity, setWorkCapacity] = useState(existing?.workCapacity ?? '');
  const [expertiseConclusion, setExpertiseConclusion] = useState(existing?.expertiseConclusion ?? '');
  const [specialMarks, setSpecialMarks] = useState(existing?.specialMarks ?? '');
  const [admissionTests, setAdmissionTests] = useState<AdmissionTests>(existing?.admissionTests ?? {});
  const [headOfDepartment, setHeadOfDepartment] = useState(existing?.headOfDepartment ?? '');
  const [receptionNote, setReceptionNote] = useState(existing?.receptionNote ?? '');
  const [pathologyConclusion, setPathologyConclusion] = useState(existing?.pathologyConclusion ?? '');
  const [pathDxMain, setPathDxMain] = useState(existing?.pathDxMain ?? '');
  const [pathDxComplication, setPathDxComplication] = useState(existing?.pathDxComplication ?? '');
  const [pathDxComorbid, setPathDxComorbid] = useState(existing?.pathDxComorbid ?? '');
  const [pathologistName, setPathologistName] = useState(existing?.pathologistName ?? '');
  const [status, setStatus] = useState<TreatmentStatus>(existing?.status ?? 'rejalashtirildi');

  const isLocked = existing?.status === 'yakunlandi';


  // Doctor list for the dropdown when queue doesn't provide one
  const doctorEmployees = useMemo(
    () => employees.filter((e) => e.category === 'medical' && !e.archived),
    [employees],
  );

  // Guards
  const canNext1 = patient.trim().length > 0 && doctor.trim().length > 0 && date.length === 10;
  const canNext2 = diagnosis.trim().length > 0;
  const missingPerformer = referrals.filter(needsPerformer);
  const canNext3 = (selectedServices.length > 0 || referrals.length > 0 || statOn) && missingPerformer.length === 0;

  // Qadamlar ketma-ketligi — rolga qarab.
  // Stomatolog: Bemor → Shikoyat → 3D Tish kartasi → Xizmatlar → Reja → Tibbiy bayonnoma (6 ta).
  // Boshqa shifokorlar: Bemor → Shikoyat → Xizmatlar → Reja → Tibbiy bayonnoma (5 ta).
  const stepDefs: { key: Phase; t: string }[] = isStomatolog
    ? [
        { key: 'patient', t: 'Bemor va sana' },
        { key: 'complaints', t: 'Shikoyat va tashxis' },
        { key: 'teeth', t: '3D Tish kartasi' },
        { key: 'services', t: 'Xizmatlar' },
        { key: 'plan', t: 'Reja va maslahatlar' },
        { key: 'bayonnoma', t: 'Tibbiy bayonnoma' },
      ]
    : [
        { key: 'patient', t: 'Bemor va sana' },
        { key: 'complaints', t: 'Shikoyat va tashxis' },
        { key: 'services', t: 'Xizmatlar' },
        { key: 'plan', t: 'Reja va maslahatlar' },
        { key: 'bayonnoma', t: 'Tibbiy bayonnoma' },
      ];
  const lastStep = stepDefs.length;
  const phase: Phase | undefined = stepDefs[step - 1]?.key;

  // Stomatolog: tanlangan tishlar + xizmatlarni bemor tish kartasiga ham yozamiz (best-effort).
  async function saveTeethToDentalChart(patientId?: string, patientJshshir?: string) {
    if (!isStomatolog || !patientId || selectedTeeth.length === 0) return;
    try {
      const tok = getAuthToken();
      await fetch(`/api/dental-chart/${patientId}/batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
        body: JSON.stringify({
          teeth: selectedTeeth,
          condition: (diagnosis || 'Davolash').trim(),
          procedure: selectedServices.map((s) => s.name).join('; '),
          notes: doctorNote.trim() || null,
          date,
          patientJshshir,
        }),
      });
    } catch { /* tish kartasi yozuvi ixtiyoriy — davolash baribir saqlandi */ }
  }

  function handleSave() {
    if (missingPerformer.length) {
      alert(`Bajaruvchini tanlang: ${missingPerformer.map((r) => r.serviceName).join(', ')}`);
      return;
    }
    // Takrorlar bilan (count marta) expand qilamiz, keyin backend'ga saqlaymiz
    const expandedServices: typeof selectedServices = [];
    for (const s of selectedServices) {
      const cnt = Math.max(1, Math.floor(serviceCounts[s.id] ?? 1));
      for (let i = 0; i < cnt; i += 1) expandedServices.push(s);
    }
    const serviceNames = expandedServices.map((s) => s.name);
    // Bemorni ismi bo'yicha topamiz — UUID va jshshir kartaga biriktiriladi
    const selectedPatient = patients.find((p) => p.fullName === patient);
    const normalizeJshshir = (v?: string) => (v ?? '').replace(/\s+/g, '').toUpperCase();
    const resolvedPatientId = selectedPatient?.id ?? existing?.patientId;
    const resolvedJshshir = normalizeJshshir(selectedPatient?.jshshir) || existing?.patientJshshir;
    const payload = {
      patient,
      patientId: resolvedPatientId,
      patientJshshir: resolvedJshshir,
      // Tish kartasi faqat stomatolog formasida saqlanadi — shifokor formasi 5 qadamli, tishsiz.
      teeth: isStomatolog ? selectedTeeth : [],
      diagnosis,
      service: serviceNames[0],
      services: serviceNames,
      // Xizmat ID lari — laboratoriya bilan bog'lanish (nom emas, ID bo'yicha; ikki marta to'lovning oldini olish)
      serviceIds: expandedServices.map((s) => s.id),
      serviceCounts: { ...serviceCounts },
      // Har xizmat narxi yozilgan paytdagi qiymati — kassa har xizmatni alohida qator qiladi.
      servicePrices: Object.fromEntries(selectedServices.map((s) => [s.id, unitPrice(s)])),
      amount: totalAmount,
      complaints,
      methods: treatmentPlan,
      advice,
      examPlan,
      treatmentPlan,
      doctorNote,
      doctor,
      date,
      admissionTime,
      dischargeDate,
      dischargeTime,
      department,
      roomNo,
      stayDays,
      bloodGroup,
      rh,
      drugAllergy,
      height,
      weight,
      temperature,
      workplace,
      disabilityType,
      warVeteran,
      transport,
      timeSinceOnset,
      complication,
      comorbidity,
      admissionCount,
      totalAdmissions,
      anesthesia,
      sickLeave,
      treatmentResult,
      workCapacity,
      expertiseConclusion,
      specialMarks,
      admissionTests,
      headOfDepartment,
      receptionNote,
      pathologyConclusion,
      pathDxMain,
      pathDxComplication,
      pathDxComorbid,
      pathologistName,
      techOrder: techOrderEnabled && selectedTechId ? {
        enabled: true,
        techId: selectedTechId,
        techName: selectedTechEmp?.fullName ?? '',
        totalAmount: techShareTotal,
        rows: techOrderRows.map((r) => ({
          serviceId: r.serviceId,
          serviceName: r.serviceName,
          count: r.count,
          unitPrice: r.unitPrice,
          lineTotal: r.lineTotal,
          sharePct: r.sharePct,
          techAmount: r.techAmount,
        })),
      } : { enabled: false },
      referrals: referrals.length > 0 ? referrals.map((r) => ({
        id: r.id, serviceId: r.serviceId, serviceName: r.serviceName, categoryName: r.categoryName,
        performerId: performerFor(r)?.id,
      })) : undefined,
      // Tizim maydonlari tahrirda yo'qolmasin (notes to'liq qayta yoziladi): navbat bog'lanishi,
      // "to'lovdan keyin navbat" belgisi, kabinetga chaqirgan laborant.
      ...(existing ? {
        appointmentId: (existing as any).appointmentId,
        laborant: (existing as any).laborant,
        laborantId: (existing as any).laborantId,
        kind: (existing as any).kind,
        referredBy: (existing as any).referredBy,
        referredById: (existing as any).referredById,
        parentTreatmentId: (existing as any).parentTreatmentId,
      } : {}),
    } as any;

    void (async () => {
      // 1) Laboratoriya yo'naltirishi — ALOHIDA davolash yozuvi (kassada alohida qator).
      //    Hali to'lanmagan yo'naltirish bo'lsa o'sha yangilanadi; to'langanlari o'zgarmaydi,
      //    yangi qo'shilgan tahlillar uchun yangi yozuv ochiladi.
      const labReferralIds: string[] = [...(((existing as any)?.labReferralIds as string[] | undefined) ?? [])];
      const groups = new Map<string, string[]>(); // bajaruvchi id ('' = yo'q) -> xizmatlar
      for (const r of referrals) {
        if (paidRefServiceIds.has(r.serviceId) || isNurseService(r.serviceId)) continue;
        const key = performerFor(r)?.id ?? '';
        groups.set(key, [...(groups.get(key) ?? []), r.serviceId]);
      }
      const open = linkedReferrals.filter((t) => t.status === 'rejalashtirildi' && !t.cancelled);
      const used = new Set<string>();
      const doctorEmp = employees.find((e) => e.fullName === doctor);
      // Yangi davolash id si oldindan — yo'naltirish shu yozuvga bog'lanadi (kassada bitta to'lov yozuvi).
      const parentId = existing?.id ?? `T-${Date.now().toString(36).toUpperCase()}`;
      const write = async (performerId: string, serviceIds: string[], old?: Treatment) => {
        try {
          const id = await saveReferral({
            existingId: old?.id, performerId,
            patient, patientId: resolvedPatientId!, patientJshshir: resolvedJshshir,
            referredBy: doctor, referredById: doctorEmp?.id, parentTreatmentId: parentId,
            serviceIds, date,
          });
          if (id && !labReferralIds.includes(id)) labReferralIds.push(id);
        } catch (e) {
          // Yo'naltirish saqlanmasa (masalan to'langan xizmat olib tashlanmoqchi) — shifokor bilsin.
          alert(`Yo'naltirish saqlanmadi: ${(e as Error)?.message ?? 'xatolik'}`);
        }
      };
      if (resolvedPatientId) {
        for (const [performerId, serviceIds] of groups) {
          const name = employees.find((e) => e.id === performerId)?.fullName ?? 'Biriktirilmagan';
          const old = open.find((t) => t.doctor === name && !used.has(t.id));
          if (old) used.add(old.id);
          await write(performerId, serviceIds, old);
        }
        // Barcha xizmatlari olib tashlangan yo'naltirishlar bekor qilinadi.
        for (const old of open) if (!used.has(old.id)) await write('', [], old);
      }
      payload.labReferralIds = labReferralIds.length ? labReferralIds : undefined;
      // Hamshira xizmatlari → hamshira topshirig'i ("Hamshira ishlari" sahifasi va kassa).
      // Tahrirda takrorlanmaydi: shu davolash belgisi (tr:<id>) bo'yicha solishtiriladi.
      if (resolvedPatientId) {
        const tag = `tr:${parentId}`;
        const mine = nursePlan.filter((a) => a.note === tag);
        const wanted = referrals.filter((r) => isNurseService(r.serviceId)).map((r) => r.serviceId);
        try {
          for (const sid of wanted) {
            const sv = services.find((x) => x.id === sid);
            if (!sv || mine.some((a) => a.serviceId === sid)) continue;
            await addNurseAssignment({
              stationaryId: '', patientId: resolvedPatientId, patientName: patient, serviceId: sid,
              serviceName: sv.name, servicePrice: sv.somValue ?? sv.price, nurseShare: 0, date,
              assignedNurseId: null, note: tag,
            });
          }
          for (const a of mine) {
            if (a.status === 'kutilmoqda' && !wanted.includes(a.serviceId ?? '')) await removeNurseAssignment(a.id);
          }
        } catch (e) { alert(`Hamshira topshirig'i saqlanmadi: ${(e as Error)?.message ?? 'xatolik'}`); }
      }
      // Statsionar yozuvi: bemorda ochiq (yotibdi) yozuv bo'lmasa — yangisi.
      if (statOn && resolvedPatientId && !statRows.some((x) => x.patientId === resolvedPatientId && x.status === 'yotibdi')) {
        try {
          await addStationary({
            patientId: resolvedPatientId, patientJshshir: resolvedJshshir, patientName: patient,
            doctorName: statDoctor || doctor, referrerName: doctor, diagnosis, department: '',
            roomNo: statRoom, admitDate: date, dischargeDate: '', days: 1,
            dailyPrice: statRooms.find((r) => r.name === statRoom)?.price ?? statFee,
            doctorSharePercent: 40, status: 'yotibdi', note: '',
            referrerAmount: statReferrerAmount(employees.find((e) => e.fullName === doctor)?.id, 1 * (statRooms.find((r) => r.name === statRoom)?.price ?? statFee)),
          });
        } catch (e) { alert(`Statsionar yozuvi ochilmadi: ${(e as Error)?.message ?? 'xatolik'}`); }
      }
      // 2) Shifokorning o'z xizmatlari — shu davolash yozuvi (kassada o'z qatori).
      if (existing) { if (!isLocked) await updateTreatment(existing.id, { ...payload, status }); }
      else await addTreatment({ ...payload, id: parentId, status } as any);
    })().catch((e) => {
      // Server rad etsa (masalan to'langan xizmat olib tashlansa) — shifokor bilsin, jim yutilmasin.
      alert(`Davolash yozuvi saqlanmadi: ${(e as Error)?.message ?? 'xatolik'}`);
    });

    // Tish kartasiga yozish — davolash saqlangandan keyin (bloklamaydi).
    void saveTeethToDentalChart(resolvedPatientId, resolvedJshshir);
    onSaved?.({ patient, doctor, status });
    onClose();
  }

  // Close on Esc
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  return (
    <div className={asPage ? 'tw-page' : 'tw-fullscreen'}>
      <style>{stomDentalCss}</style>
      <div className={asPage ? 'tw-modal tw-modal-page' : 'tw-modal tw-modal-fullscreen'}>
        <div className="tw-head">
          <h2>{existing ? (isLocked ? 'Davolash (yakunlangan — tahrirlab bo\'lmaydi)' : 'Davolashni tahrirlash') : 'Yangi davolash'}</h2>
          <button className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
        </div>

        <ol className={'tw-steps tw-steps-' + stepDefs.length}>
          {stepDefs.map((s, i) => {
            const n = i + 1;
            return (
              <li
                key={s.key}
                className={'tw-step' + (step === (n as Step) ? ' is-active' : '') + (step > n ? ' is-done' : '')}
              >
                <span className="tw-step-num">{step > n ? <Check size={13} /> : n}</span>
                <span className="tw-step-title">{s.t}</span>
              </li>
            );
          })}
        </ol>

        <div className="tw-body">
          {isLocked && (
            <div className="tw-locked-banner">
              Ushbu davolashning holati <strong>«Yakunlandi»</strong>. Ma'lumotlar faqat ko'rish uchun — tahrirlab bo'lmaydi.
            </div>
          )}
          <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0 }}>
          {phase === 'patient' && (
            <div className="tw-pane">
              <h3>1-qadam: Bemor va sana</h3>
              <div className="tw-patient-search">
                <Search size={14} />
                <input
                  type="text"
                  placeholder="Bemor nomini kiriting — navbatdagi yoki ro'yxatdagi..."
                  value={patientQ}
                  onChange={(e) => { setPatientQ(e.target.value); setPatient(''); }}
                />
                {patient !== patientQ && patientSuggestions.length > 0 && (
                  <ul className="tw-suggest">
                    {patientSuggestions.map((n) => {
                      return (
                        <li key={n} onClick={() => pickPatient(n)}>
                          <span>{n}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              <div className="appt-modal-row">
                <label className="tw-label">
                  <span>Shifokor</span>
                  <select value={doctor} onChange={(e) => setDoctor(e.target.value)}>
                    <option value="">— tanlang —</option>
                    {doctorEmployees.map((e) => (
                      <option key={e.id} value={e.fullName}>{e.fullName}{e.position ? ` — ${e.position}` : ''}</option>
                    ))}
                  </select>
                </label>
                <label className="tw-label">
                  <span>Sana</span>
                  <CalendarField value={date} onChange={setDate} />
                </label>
              </div>

              {canChooseForm && (
                <div className="tw-formkind">
                  <div className="tw-formkind-label">Davolash yozuvi formasi</div>
                  <div className="tw-formkind-opts">
                    <button
                      type="button"
                      className={'tw-formkind-opt' + (!isStomatolog ? ' is-on' : '')}
                      onClick={() => setFormKind('shifokor')}
                    >
                      <strong>Shifokor formasi</strong>
                      <span>5 qadamli yozuv (tish kartasisiz)</span>
                    </button>
                    <button
                      type="button"
                      className={'tw-formkind-opt' + (isStomatolog ? ' is-on' : '')}
                      onClick={() => setFormKind('stomatolog')}
                    >
                      <strong>Stomatolog formasi</strong>
                      <span>3D tish kartasi bilan yozuv</span>
                    </button>
                  </div>
                  {formKind === null && (
                    <small className="tw-auto">
                      Tanlanmasa — shifokor roliga qarab avtomatik ({autoStomatolog ? 'Stomatolog' : 'Shifokor'}) tanlanadi.
                    </small>
                  )}
                </div>
              )}

              {patient && (
                <div className="tw-card" style={{ marginTop: 12 }}>
                  <div className="tw-card-head">
                    <strong>Bemor ma'lumotlari</strong>
                    <small className="tw-auto" style={{ marginLeft: 8 }}>(bayonnomaga avtomatik yoziladi)</small>
                  </div>
                  {selPatient ? (
                    <>
                      <div className="appt-modal-row">
                        <label className="tw-label"><span>F.I.O.</span>
                          <input type="text" value={selPatient.fullName} readOnly />
                        </label>
                        <label className="tw-label"><span>Telefon</span>
                          <input type="text" value={selPatient.phone || '—'} readOnly />
                        </label>
                      </div>
                      <div className="appt-modal-row">
                        <label className="tw-label"><span>Jinsi</span>
                          <input type="text" value={selPatient.gender === 'erkak' ? 'Erkak' : selPatient.gender === 'ayol' ? 'Ayol' : '—'} readOnly />
                        </label>
                        <label className="tw-label"><span>Tug'ilgan sana</span>
                          <input type="text" value={selPatient.birthDate || '—'} readOnly />
                        </label>
                      </div>
                      <label className="tw-label"><span>Doimiy yashash joyi</span>
                        <input type="text" value={[selPatient.region, selPatient.district, selPatient.address].filter(Boolean).join(', ') || '—'} readOnly />
                      </label>
                      <label className="tw-label"><span>5. Ish joyi, kasbi, lavozimi</span>
                        <input type="text" value={workplace} onChange={(e) => setWorkplace(e.target.value)} placeholder="Bayonnoma uchun — ixtiyoriy" />
                      </label>
                      <div className="appt-modal-row">
                        <label className="tw-label"><span>6. Nogironlikning turi va guruhi</span>
                          <input type="text" value={disabilityType} onChange={(e) => setDisabilityType(e.target.value)} placeholder="Ixtiyoriy" />
                        </label>
                        <label className="tw-label"><span>Urush nogironi</span>
                          <input type="text" value={warVeteran} onChange={(e) => setWarVeteran(e.target.value)} placeholder="ha / yo'q" />
                        </label>
                      </div>
                      <div className="tw-hint-ok" style={{ marginTop: 4 }}>
                        Bu ma'lumotlar bemor kartasidan olindi va tibbiy bayonnomada avtomatik ko'rinadi. F.I.O., jinsi, sana va manzilni «Bemorlar» sahifasida o'zgartiriladi.
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="tw-status-warn" style={{ background: '#fff7ed', borderColor: '#fed7aa', color: '#9a3412' }}>
                        Bu bemor hali «Bemorlar» ro'yxatida yo'q. Saqlashda avtomatik qo'shiladi, F.I.O./jinsi/sana/manzilni keyin to'ldirasiz.
                      </div>
                      <label className="tw-label"><span>5. Ish joyi, kasbi, lavozimi</span>
                        <input type="text" value={workplace} onChange={(e) => setWorkplace(e.target.value)} placeholder="Bayonnoma uchun — ixtiyoriy" />
                      </label>
                      <div className="appt-modal-row">
                        <label className="tw-label"><span>6. Nogironlikning turi va guruhi</span>
                          <input type="text" value={disabilityType} onChange={(e) => setDisabilityType(e.target.value)} placeholder="Ixtiyoriy" />
                        </label>
                        <label className="tw-label"><span>Urush nogironi</span>
                          <input type="text" value={warVeteran} onChange={(e) => setWarVeteran(e.target.value)} placeholder="ha / yo'q" />
                        </label>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {phase === 'complaints' && (
            <div className="tw-pane">
              <h3>2-qadam: Shikoyat va tashxis</h3>
              <small className="tw-form-ref">Tibbiy bayonnoma — bemorning tibbiy kartasi uchun</small>
              <label className="tw-label">
                <span>Bemor shikoyati</span>
                <textarea
                  rows={4}
                  value={complaints}
                  onChange={(e) => setComplaints(e.target.value)}
                  placeholder="Bemor nimadan shikoyat qilayotganini batafsil yozing..."
                />
              </label>
              <label className="tw-label">
                <span>Shifokor tashxisi <strong style={{ color: '#ff3c00' }}>*</strong></span>
                <textarea
                  rows={4}
                  value={diagnosis}
                  onChange={(e) => setDiagnosis(e.target.value)}
                  placeholder="Qo'yilgan tashxisni yozing..."
                />
              </label>
            </div>
          )}

          {phase === 'teeth' && (
            <div className="tw-pane">
              <style>{stomDentalCss}</style>
              <h3>3-qadam: 3D Tish kartasi</h3>
              <small className="tw-form-ref">Jag' modelini aylantirib kerakli tishlarni belgilang. Keyingi qadamda xizmatlar tanlanadi.</small>

              {asPage ? (
                <section className="tc-card tc3d-card tw-3d-card">
                  <div className="tc-head">
                    <div>
                      <h3 style={{ margin: 0 }}>3D tish maketi</h3>
                      <p>Jag' modelini sichqoncha bilan aylantirib kerakli tishni bosing — har bosish tishni tanlovga qo'shadi yoki olib tashlaydi.</p>
                    </div>
                    <div className="tc3d-head-legend">
                      <span className="tc-legend"><i className="tc-dot tc-dot-sel" /> Tanlangan</span>
                      <span className="tc-legend"><i className="tc-dot tc-dot-rec" /> Tashxis qo'yilgan</span>
                      {selectedTeeth.length > 0 && (
                        <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setSelectedTeeth([])}><X size={13} /> Tozalash</button>
                      )}
                    </div>
                  </div>
                  <div className="tc3d-workstation">
                    <div className="tc3d-left">
                      <div className="tc3d-arch">
                        <Suspense fallback={<ViewerFallback label="3D jag' modeli yuklanmoqda…" height="100%" />}>
                          <DentalArchViewport
                            dentition={dentition} selectedFdi={selectedFdi} hoveredFdi={hoveredFdi}
                            jawVisibility={jawVisibility} gingivaMode={gingivaMode} jawSeparation={jawSeparation}
                            customGlbRegistry={customGlbRegistry}
                            onSelectTooth={handleSelectTooth} onHoverTooth={setHoveredFdi}
                            onChangeJawVisibility={setJawVisibility} onChangeGingivaMode={setGingivaMode} onChangeJawSeparation={setJawSeparation}
                          />
                        </Suspense>
                      </div>
                      <div className="tc3d-chart">
                        <Suspense fallback={<ViewerFallback label="FDI tish kartasi yuklanmoqda…" height="150px" />}>
                          <FdiToothChart
                            dentition={dentition} selectedFdi={selectedFdi} hoveredFdi={hoveredFdi}
                            customGlbRegistry={customGlbRegistry}
                            recordedFdi={recordedFdi} recordedInfo={recordedInfo} batchSelectedFdi={batchSelectedFdi}
                            onChangeDentition={changeDentition} onSelectTooth={handleSelectTooth} onHoverTooth={setHoveredFdi}
                          />
                        </Suspense>
                      </div>
                    </div>
                    <div className="tc3d-right">
                      <Suspense fallback={<ViewerFallback label="Tish tekshiruv oynasi yuklanmoqda…" height="100%" />}>
                        <ToothInspectorViewport
                          selectedFdi={selectedFdi} customGlbRegistry={customGlbRegistry}
                          onImportCustomGlb={(fdi, model) => setCustomGlbRegistry((prev) => ({ ...prev, [fdi]: model }))}
                          onResetCustomGlb={(fdi) => setCustomGlbRegistry((prev) => { const next = { ...prev }; delete next[fdi]; return next; })}
                        />
                      </Suspense>
                    </div>
                  </div>
                  {selectedTeeth.length > 0 && (
                    <div className="std-selected-teeth" style={{ padding: '0 14px 12px' }}>Tanlangan tishlar: <strong>{[...selectedTeeth].sort((a, b) => Number(a) - Number(b)).join(', ')}</strong></div>
                  )}
                </section>
              ) : (
                <>
                  <div className="std-dentition">
                    <button type="button" className={dentition === 'adult' ? 'is-on' : ''} onClick={() => setDentition('adult')}>Katta (doimiy)</button>
                    <button type="button" className={dentition === 'child' ? 'is-on' : ''} onClick={() => setDentition('child')}>Bola (sut tishlari)</button>
                    {selectedTeeth.length > 0 && (
                      <button type="button" className="std-clear" onClick={() => setSelectedTeeth([])}><X size={12} /> Tishlarni tozalash</button>
                    )}
                  </div>
                  <div className="std-chart">
                    {[[1, 2], [4, 3], [5, 6], [8, 7]].filter(([q]) => teethRows[q]).map((pair, rowIdx) => (
                      <div className="std-chart-row" key={rowIdx}>
                        {pair.map((q) => (
                          <div className={'std-quad std-quad-' + q} key={q}>
                            {(teethRows[q] ?? []).map((t) => {
                              const on = selectedTeeth.includes(t.fdi);
                              return (
                                <button key={t.fdi} type="button" title={t.label}
                                  className={'std-tooth' + (on ? ' is-on' : '')}
                                  onClick={() => toggleTooth(t.fdi)}>
                                  <span className="std-tooth-fdi">{t.fdi}</span>
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                  {selectedTeeth.length > 0 && (
                    <div className="std-selected-teeth">Tanlangan tishlar: <strong>{[...selectedTeeth].sort((a, b) => Number(a) - Number(b)).join(', ')}</strong></div>
                  )}
                </>
              )}

              {selectedTeeth.length > 0 && (
                <div className="tw-selected-summary">Tanlangan tishlar: <strong>{[...selectedTeeth].sort((a, b) => Number(a) - Number(b)).join(', ')}</strong></div>
              )}
            </div>
          )}

          {/* Xizmatlar — stomatolog uchun (stomatolog xizmatlari ro'yxati) */}
          {phase === 'services' && (
            <div className="tw-pane" style={{ paddingBottom: 0 }}>
              <h3>{step}-qadam: Xizmatlar</h3>
              <small className="tw-form-ref">{svcTab === 'own'
                ? "Sizga biriktirilgan xizmatlar — keraklisini belgilang."
                : "Sizga biriktirilmagan xizmatlar. Tanlangani bajaruvchi nomiga yoziladi, kassada shu davolash yozuviga qo'shiladi."}</small>
              <div style={{ display: 'flex', alignItems: 'stretch', flexWrap: 'wrap', rowGap: 8, marginTop: 10 }}>
                <div className="tw-patient-search" style={{ flex: '1 1 240px', margin: 0, borderTopRightRadius: 0, borderBottomRightRadius: 0 }}>
                  <Search size={14} />
                  <input type="text" placeholder="Xizmat nomini qidirish..." value={serviceQuery} onChange={(e) => setServiceQuery(e.target.value)} />
                </div>
                <div role="tablist" aria-label="Xizmat turi" style={{ display: 'flex' }}>
                  {([['own', 'Xizmatlar', totalCount], ['ref', "Yo'naltirish", referrals.length]] as const).map(([key, label, count]) => {
                    const on = svcTab === key;
                    return (
                      <button key={key} type="button" role="tab" aria-selected={on} onClick={() => setSvcTab(key)}
                        style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 18px', minHeight: 42, cursor: 'pointer', fontWeight: 600, fontSize: 13,
                          border: '1px solid', borderColor: on ? '#2563eb' : '#cbd5e1', background: on ? '#2563eb' : '#fff', color: on ? '#fff' : '#334155',
                          borderRadius: key === 'ref' ? '0 10px 10px 0' : 0, marginLeft: -1 }}>
                        {label}
                        {count > 0 && <span style={{ minWidth: 20, borderRadius: 10, padding: '0 6px', fontSize: 11, background: on ? '#fff' : '#e2e8f0', color: '#1e3a8a' }}>{count}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
              {(selectedServices.length > 0 || referrals.length > 0) && (
                <div style={{ fontSize: 12.5, color: '#475569', marginTop: 8 }}>
                  O'z xizmatlari: <strong>{totalCount} ta · {formatSom(totalAmount)}</strong> · Yo'naltirilgan: <strong>{referrals.length} ta · {formatSom(referrals.reduce((sum, r) => { const sv = services.find((x) => x.id === r.serviceId); return sum + (sv ? sv.somValue ?? sv.price : 0); }, 0))}</strong>
                </div>
              )}
            </div>
          )}

          {phase === 'services' && (
            <div className="tw-pane" style={{ paddingTop: 10, paddingBottom: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '10px 14px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, cursor: 'pointer' }}>
                  <input type="checkbox" checked={statOn} onChange={(e) => setStatOn(e.target.checked)} /> Statsionarga yotqizish
                </label>
                {statOn && (
                  <>
                    <select value={statRoom} onChange={(e) => setStatRoom(e.target.value)} aria-label="Xona">
                      <option value="">Xonasiz — {formatSom(statFee)}/kun</option>
                      {statRooms.map((r) => <option key={r.name} value={r.name}>{r.name} — {formatSom(r.price)}/kun</option>)}
                    </select>
                    <label>Olib boruvchi:{' '}
                      <select value={statDoctor || doctor} onChange={(e) => setStatDoctor(e.target.value)}>
                        {doctorEmployees.filter((e) => e.role === 'shifokor' || e.role === 'stomatolog').map((e) => <option key={e.id} value={e.fullName}>{e.fullName}</option>)}
                      </select>
                    </label>
                  </>
                )}
              </div>
            </div>
          )}

          {phase === 'services' && svcTab === 'own' && isStomatolog && (
            <div className="tw-pane">
              <style>{stomDentalCss}</style>
              {selectedTeeth.length > 0 && (
                <div className="std-selected-teeth" style={{ marginBottom: 8 }}>Tanlangan tishlar: <strong>{[...selectedTeeth].sort((a, b) => Number(a) - Number(b)).join(', ')}</strong></div>
              )}
              <div className="std-services">
                {assignedServiceIds?.size === 0 ? (
                  <div style={{ color: '#a16207', fontSize: 13 }}>Sizga xizmat biriktirilmagan — xizmatlarni «Yo'naltirish» tugmasidan tanlang.</div>
                ) : stomatologServiceList.length === 0 ? (
                  <div className="tw-empty">{serviceQuery.trim() ? 'Bunday xizmat topilmadi.' : "Xizmatlar ro'yxati bo'sh."}</div>
                ) : stomatologServiceList.map((s) => {
                  const cnt = serviceCounts[s.id] ?? 0;
                  const active = cnt > 0;
                  const unit = unitPrice(s);
                  const onAdd = () => incService(s.id);
                  return (
                    <div key={s.id} className={'std-service' + (active ? ' is-on' : '')}
                      style={{ position: 'relative' }}>
                      <button type="button" className="tw-card-face" onClick={onAdd}>
                        <span className="std-service-name" style={{ display: 'block', marginBottom: 6 }}>{s.name}</span>
                        <span className="std-service-price" style={{ display: 'block' }}>
                          {active ? (
                            <span className="tw-price-breakdown">
                              <span className="tw-price-unit">{formatSom(unit)}</span>
                              <span className="tw-price-sep">× {cnt} =</span>
                              <strong>{formatSom(unit * cnt)}</strong>
                            </span>
                          ) : formatSom(unit)}
                        </span>
                      </button>
                      {active && (
                        <div className="tw-counter-bar" role="group" aria-label="Soni">
                          <button type="button" className="tw-counter-btn tw-counter-minus"
                            onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                            onClick={(e) => { e.stopPropagation(); e.preventDefault(); decService(s.id); }}
                            aria-label="Kamaytirish">−</button>
                          <span className="tw-counter-value">{cnt}</span>
                          <button type="button" className="tw-counter-btn tw-counter-plus"
                            onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                            onClick={(e) => { e.stopPropagation(); e.preventDefault(); incService(s.id); }}
                            aria-label="Ko'paytirish">+</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {selectedServices.length > 0 && (
                <div className="tw-selected-summary">
                  Tanlangan: <strong>{selectedServices.length} tur · {totalCount} ta xizmat</strong> · Kassaga: <strong>{formatSom(totalAmount)}</strong>
                </div>
              )}
            </div>
          )}

          {phase === 'services' && svcTab === 'own' && !isStomatolog && (
            <div className="tw-pane">
              <div className="tw-services">
                {assignedServiceIds?.size === 0 && (
                  <div style={{ color: '#a16207', fontSize: 13 }}>Sizga xizmat biriktirilmagan — xizmatlarni «Yo'naltirish» tugmasidan tanlang.</div>
                )}
                {servicesByCategory.length === 0 && assignedServiceIds?.size !== 0 && (
                  <div className="tw-empty">
                    {serviceQuery.trim() ? "Bunday xizmat topilmadi." : "Xizmatlar ro'yxati bo'sh."}
                  </div>
                )}
                {servicesByCategory.map(([catId, items]) => (
                  <div key={catId} className="tw-service-group">
                    <h4>{serviceCategoryMap.get(catId) ?? 'Umumiy'}</h4>
                    <div className="tw-service-grid">
                      {items.map((s) => {
                        const cnt = serviceCounts[s.id] ?? 0;
                        const active = cnt > 0;
                        const unit = unitPrice(s);
                        return (
                          <div key={s.id} className={'tw-service-item' + (active ? ' is-active' : '')}
                            style={{ position: 'relative' }}>
                            <button type="button" className="tw-card-face" onClick={() => incService(s.id)}>
                              <div className="tw-service-name">{s.name}</div>
                              <div className="tw-service-price">
                                {active ? (
                                  <span className="tw-price-breakdown">
                                    <span className="tw-price-unit">{formatSom(unit)}</span>
                                    <span className="tw-price-sep">× {cnt} =</span>
                                    <strong>{formatSom(unit * cnt)}</strong>
                                  </span>
                                ) : formatSom(unit)}
                              </div>
                            </button>
                            {active && (
                              <div className="tw-counter-bar" role="group" aria-label="Soni">
                                <button type="button" className="tw-counter-btn tw-counter-minus"
                                  onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); decService(s.id); }}
                                  aria-label="Kamaytirish">−</button>
                                <span className="tw-counter-value">{cnt}</span>
                                <button type="button" className="tw-counter-btn tw-counter-plus"
                                  onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); }}
                                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); incService(s.id); }}
                                  aria-label="Ko'paytirish">+</button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {selectedServices.length > 0 && (
                <div className="tw-selected-summary">
                  Tanlangan: <strong>{selectedServices.length} tur · {totalCount} ta xizmat</strong> · Jami: <strong>{formatSom(totalAmount)}</strong>
                </div>
              )}
            </div>
          )}

          {phase === 'services' && svcTab === 'ref' && (
            <div className="tw-pane">
              {referrals.length > 0 && (
                <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0' }}>
                  {referrals.map((r) => {
                    const list = performersOf(r.serviceId);
                    const locked = paidRefServiceIds.has(r.serviceId);
                    return (
                      <li key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: '#eff6ff', borderRadius: 8, marginBottom: 4, fontSize: 13 }}>
                        <span style={{ flex: 1 }}><strong>{r.serviceName}</strong> <span style={{ color: '#64748b' }}>({r.categoryName})</span></span>
                        {list.length > 1 && !locked ? (
                          <select value={performerFor(r)?.id ?? ''} style={needsPerformer(r) ? { border: '2px solid #dc2626', borderRadius: 6 } : undefined} onChange={(e) => setReferrals((prev) => prev.map((x) => (x.id === r.id ? { ...x, performerId: e.target.value } : x)))}>
                            <option value="" disabled>— bajaruvchini tanlang —</option>
                            {list.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
                          </select>
                        ) : (
                          <span style={{ color: '#475569' }}>{isNurseService(r.serviceId) ? "Hamshira" : performerFor(r)?.fullName ?? "bajaruvchi biriktirilmagan"}</span>
                        )}
                        {locked
                          ? <span style={{ color: '#059669', fontSize: 11, fontWeight: 600 }}>bajarilmoqda</span>
                          : <button type="button" onClick={() => removeReferral(r.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444' }}><X size={14} /></button>}
                      </li>
                    );
                  })}
                </ul>
              )}
              <div style={{ maxHeight: 420, overflow: 'auto', marginTop: 8 }}>
                {referralGroups.length === 0 && <div style={{ color: '#94a3b8', fontSize: 13 }}>Xizmat topilmadi.</div>}
                {referralGroups.map(([catId, items]) => (
                  <div key={catId} style={{ marginBottom: 12 }}>
                    <small style={{ fontWeight: 700, color: '#475569' }}>{serviceCategoryMap.get(catId) ?? 'Umumiy'}</small>
                    <div className="tw-service-grid" style={{ marginTop: 6 }}>
                      {items.map((s) => {
                        const on = referrals.some((r) => r.serviceId === s.id);
                        return (
                          <button key={s.id} type="button" aria-pressed={on} onClick={() => toggleReferral(s)}
                            style={{ padding: '8px 10px', borderRadius: 8, border: on ? '2px solid #2563eb' : '1px solid #e2e8f0', background: on ? '#eff6ff' : '#fff', cursor: 'pointer', textAlign: 'left', fontSize: 12.5 }}>
                            <div style={{ fontWeight: 600 }}>{s.name}</div>
                            <div style={{ color: '#64748b', fontSize: 11 }}>{formatSom(s.somValue ?? s.price)}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {phase === 'plan' && (
            <div className="tw-pane">
              <h3>{step}-qadam: Reja va maslahatlar</h3>
              <label className="tw-label">
                <span>Tekshirish rejasi</span>
                <textarea rows={3} value={examPlan} onChange={(e) => setExamPlan(e.target.value)}
                  placeholder="Qanday tekshirishlar o'tkaziladi..." />
              </label>
              <label className="tw-label">
                <span>Davolash rejasi</span>
                <textarea rows={3} value={treatmentPlan} onChange={(e) => setTreatmentPlan(e.target.value)}
                  placeholder="Davolash bosqichlari..." />
              </label>
              <label className="tw-label">
                <span>Maslahatlar</span>
                <textarea rows={3} value={advice} onChange={(e) => setAdvice(e.target.value)}
                  placeholder="Bemorga tavsiyalar..." />
              </label>
              <label className="tw-label">
                <span>Shifokor izohi</span>
                <input type="text" value={doctorNote} onChange={(e) => setDoctorNote(e.target.value)}
                  placeholder="Qisqa izoh..." />
              </label>

              {/* Texnik buyurtma — xizmatlar tanlangandan keyin shu qadamda yoqiladi */}
              {techEmployees.length > 0 && selectedServices.length > 0 && (
                <div className="tw-tech-section">
                  <div className="tw-tech-toggle">
                    <label className="tw-toggle-label">
                      <input
                        type="checkbox"
                        checked={techOrderEnabled}
                        onChange={(e) => setTechOrderEnabled(e.target.checked)}
                      />
                      <span className="tw-toggle-switch" />
                      <strong>Texnik buyurtma</strong>
                    </label>
                    <small>Texnik hodim ishtirok etadigan bo'lsa yoqing</small>
                  </div>

                  {techOrderEnabled && (
                    <div className="tw-tech-config">
                      <label className="tw-label">
                        <span>Texnik hodim</span>
                        <select value={selectedTechId} onChange={(e) => setSelectedTechId(e.target.value)}>
                          <option value="">— tanlang —</option>
                          {techEmployees.map((e) => (
                            <option key={e.id} value={e.id}>{e.fullName}{e.position ? ` — ${e.position}` : ''}</option>
                          ))}
                        </select>
                      </label>

                      {!selectedTechId && (
                        <div className="tw-status-warn" style={{ background: '#fff7ed', borderColor: '#fed7aa', color: '#9a3412', marginTop: 8 }}>
                          Texnik hodimni tanlang — buyurtma shakllantirilsin.
                        </div>
                      )}

                      {techOrderRows.length > 0 && (
                        <div className="tw-tech-order">
                          <div className="tw-tech-order-head">
                            <strong>Texnik buyurtma</strong>
                            <small>{selectedTechEmp?.fullName}</small>
                          </div>
                          <ul className="tw-tech-order-list">
                            {techOrderRows.map((r, i) => (
                              <li key={r.serviceId + '|' + i}>
                                <div className="tw-tor-top">
                                  <span className="tw-tor-svc">{r.serviceName}{r.count > 1 ? ` × ${r.count}` : ''}</span>
                                  <span className="tw-tor-amt">{formatSom(r.lineTotal)}</span>
                                </div>
                                <div className="tw-tor-bot">
                                  <span>Ulush: <strong>{r.sharePct}%</strong></span>
                                  <span className="tw-tor-tech-earn">Texnikga: <strong>{formatSom(r.techAmount)}</strong></span>
                                </div>
                              </li>
                            ))}
                          </ul>
                          <div className="tw-tech-order-foot">
                            <span>Kassaga bitta kirim — shifokor va texnik birgalikda bajaradi.</span>
                            <strong>Texnik ulushi jami: {formatSom(techShareTotal)}</strong>
                          </div>
                        </div>
                      )}

                      {unassignedTechServices.length > 0 && selectedTechId && (
                        <div className="tw-status-warn" style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#92400e', marginTop: 8 }}>
                          <strong>Quyidagi xizmatlar texnikka biriktirilmagan:</strong>
                          <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                            {unassignedTechServices.map((s) => <li key={s.id}>{s.name}</li>)}
                          </ul>
                          <small>Admin «Xizmat biriktirish» sahifasida bu xizmatlarni texnikka biriktirishi va ulush belgilashi kerak.</small>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

            </div>
          )}

          {phase === 'bayonnoma' && (
            <div className="tw-pane">
              <h3>{step}-qadam: Tibbiy bayonnoma</h3>
              <small className="tw-form-ref">Bemor ma'lumotlari 1-qadamdan, shikoyat/tashxis/davolash rejasi 2–4 qadamdan tibbiy bayonnomaga avtomatik yoziladi. To‘liq ko‘rish, tahrirlash va chop etish «Tibbiy bayonnoma» sahifasida.</small>

              <div className="tw-card">
                <div className="tw-card-head"><strong>Davolash holati</strong></div>
                <div className="tw-status-row">
                  {(['rejalashtirildi', 'davolanmoqda', 'yakunlandi'] as TreatmentStatus[]).map((s) => (
                    <label
                      key={s}
                      className={'tw-status-opt tw-status-' + s + (status === s ? ' is-active' : '')}
                    >
                      <input
                        type="radio"
                        name="treatment-status"
                        value={s}
                        checked={status === s}
                        onChange={() => setStatus(s)}
                      />
                      <span>{s === 'rejalashtirildi' ? 'Rejalashtirildi' : s === 'davolanmoqda' ? 'Davolanmoqda' : 'Yakunlandi'}</span>
                    </label>
                  ))}
                </div>
                {status === 'yakunlandi' && (
                  <div className="tw-status-warn">
                    Diqqat: holat <strong>«Yakunlandi»</strong> deb belgilansa, saqlangandan keyin bu davolashni tahrirlab bo'lmaydi.
                  </div>
                )}
              </div>

              <div className="tw-card tw-summary">
                <div className="tw-card-head"><strong>Saqlashdan oldin tekshiruv</strong></div>
                <div className="tw-summary-grid">
                  <div><small>Bemor</small><strong>{patient || '—'}</strong></div>
                  <div><small>Shifokor</small><strong>{doctor || '—'}</strong></div>
                  <div><small>Sana</small><strong>{date}</strong></div>
                  <div><small>Tashxis</small><strong>{diagnosis || '—'}</strong></div>
                  {isStomatolog && <div><small>Tishlar</small><strong>{selectedTeeth.length ? [...selectedTeeth].sort((a, b) => Number(a) - Number(b)).join(', ') : '—'}</strong></div>}
                  <div><small>Ish joyi</small><strong>{workplace || '—'}</strong></div>
                  <div><small>Natija</small><strong>{treatmentResult || '—'}</strong></div>
                  <div><small>Holat</small><strong>{status}</strong></div>
                </div>
                <div className="tw-summary-services">
                  <small>Xizmatlarim:</small>
                  {selectedServices.length === 0 ? (
                    <div className="tw-empty">Xizmat tanlanmagan.</div>
                  ) : (
                    <ul>
                      {selectedServices.map((s) => {
                        const cnt = serviceCounts[s.id] ?? 1;
                        const unit = unitPrice(s);
                        return (
                          <li key={s.id}>
                            <span>{s.name}{cnt > 1 ? ` × ${cnt}` : ''}</span>
                            <strong>{formatSom(unit * cnt)}</strong>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                {techOrderRows.length > 0 && (
                  <div className="tw-summary-tech">
                    <small>Texnik buyurtma (avtomatik):</small>
                    <ul>
                      {techOrderRows.map((r, i) => (
                        <li key={'sum-' + r.serviceId + '|' + r.techId + '|' + i}>
                          <span>{r.serviceName} × {r.count} — {r.techName} ({r.sharePct}%)</span>
                          <strong>{formatSom(r.lineTotal)}</strong>
                        </li>
                      ))}
                    </ul>
                    <div className="tw-summary-tech-foot">
                      <span>Kassaga bitta kirim · Texnik ulushi: <strong>{formatSom(techShareTotal)}</strong></span>
                    </div>
                  </div>
                )}
                {referrals.length > 0 && (
                  <div className="tw-summary-services" style={{ marginTop: 8 }}>
                    <small>Yo'naltirishlar ({referrals.length}):</small>
                    <ul>
                      {referrals.map((r) => (
                        <li key={r.id}><span>{r.serviceName}</span><span style={{ color: '#64748b' }}>{r.categoryName}</span></li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="tw-summary-breakdown">
                  <div><span>Xizmatlar ({selectedServices.length} tur · {totalCount} ta)</span><strong>{formatSom(totalAmount)}</strong></div>
                  {existing && Number(existing.amount) > 0 && (
                    <>
                      <div style={{ color: '#047857' }}><span>Oldingi davolashdagi jami</span><strong>{formatSom(Number(existing.amount) || 0)}</strong></div>
                      <div style={{ color: '#a16207', borderTop: '1px dashed #e5e7eb', paddingTop: 4, marginTop: 4 }}>
                        <span>Yangi qo'shilgan (kassaga qo'shimcha to'lov)</span>
                        <strong>{formatSom(Math.max(0, totalAmount - Number(existing.amount || 0)))}</strong>
                      </div>
                    </>
                  )}
                </div>
                <div className="tw-summary-total">
                  <span>Bemor to'laydigan jami</span>
                  <strong>{formatSom(totalAmount)}</strong>
                </div>
                {existing && Number(existing.amount) > 0 && totalAmount > Number(existing.amount) && (
                  <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 6, lineHeight: 1.4 }}>
                    ℹ️ Kassada eski xizmatlar uchun qayta to'lov so'ralmaydi — faqat yangi qo'shilgan xizmatlar uchun <strong>{formatSom(totalAmount - Number(existing.amount || 0))}</strong> yuboriladi.
                  </div>
                )}
              </div>
            </div>
          )}
          </fieldset>
        </div>

        <div className="tw-foot">
          <button
            type="button"
            className="admin-btn admin-btn-ghost"
            onClick={() => (step > 1 ? setStep((s) => (s - 1) as Step) : onClose())}
          >
            <ChevronLeft size={15} /> Orqaga
          </button>
          {step < lastStep ? (
            <button
              type="button"
              className="admin-btn admin-btn-primary"
              disabled={
                (phase === 'patient' && !canNext1) ||
                (phase === 'complaints' && !canNext2) ||
                (phase === 'services' && !canNext3)
              }
              onClick={() => setStep((s) => (s + 1) as Step)}
            >
              Davom etish <ChevronRight size={15} />
            </button>
          ) : isLocked ? (
            <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Yopish</button>
          ) : (
            <button
              type="button"
              className="admin-btn admin-btn-primary"
              onClick={handleSave}
              disabled={selectedServices.length === 0}
            >
              <Save size={15} /> Saqlash
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const stomDentalCss = `
.tw-formkind { margin-top:14px; padding:12px; background:#f8fafc; border:1px solid #eef2f7; border-radius:12px; }
.tw-formkind-label { font-size:12px; font-weight:700; color:#475569; text-transform:uppercase; letter-spacing:.03em; margin-bottom:8px; }
.tw-formkind-opts { display:flex; gap:10px; flex-wrap:wrap; }
.tw-formkind-opt { flex:1; min-width:180px; text-align:left; display:flex; flex-direction:column; gap:2px; padding:10px 12px; background:#fff; border:1.5px solid #e2e8f0; border-radius:10px; cursor:pointer; transition:all .12s; }
.tw-formkind-opt:hover { border-color:#c7d2fe; }
.tw-formkind-opt strong { font-size:13.5px; color:#1e293b; }
.tw-formkind-opt span { font-size:11.5px; color:#64748b; }
.tw-formkind-opt.is-on { border-color:#4f46e5; background:#eef2ff; }
.tw-formkind-opt.is-on strong { color:#4338ca; }
.tw-formkind .tw-auto { display:block; margin-top:8px; font-size:11.5px; color:#94a3b8; }
.std-dentition { display:flex; gap:8px; align-items:center; margin:10px 0 14px; flex-wrap:wrap; }
.std-dentition button { background:#f1f5f9; border:1px solid #e2e8f0; color:#475569; padding:6px 12px; border-radius:8px; font-size:12.5px; font-weight:600; cursor:pointer; }
.std-dentition button.is-on { background:#4f46e5; border-color:#4f46e5; color:#fff; }
.std-dentition .std-clear { margin-left:auto; display:inline-flex; align-items:center; gap:4px; background:#fff; color:#e11d48; border-color:#fecdd3; }
.std-chart { display:flex; flex-direction:column; gap:6px; background:#f8fafc; border:1px solid #eef2f7; border-radius:12px; padding:12px; }
.std-chart-row { display:flex; gap:14px; justify-content:center; }
.std-quad { display:flex; gap:4px; }
.std-quad-1, .std-quad-5 { flex-direction:row-reverse; }
.std-quad-4, .std-quad-8 { flex-direction:row-reverse; }
.std-tooth { width:34px; height:40px; border:1px solid #cbd5e1; border-radius:6px 6px 8px 8px; background:#fff; cursor:pointer; display:flex; align-items:flex-end; justify-content:center; padding-bottom:3px; transition:all .1s; }
.std-tooth:hover { border-color:#4f46e5; background:#eef2ff; }
.std-tooth.is-on { background:#4f46e5; border-color:#4f46e5; }
.std-tooth.is-on .std-tooth-fdi { color:#fff; }
.std-tooth-fdi { font-size:10.5px; font-weight:700; color:#64748b; font-variant-numeric:tabular-nums; }
.std-selected-teeth { margin-top:10px; font-size:13px; color:#334155; }
.std-serv-head { margin:18px 0 8px; font-size:13px; font-weight:700; color:#0f172a; }
.std-services { display:grid; grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); gap:8px; margin-top:10px; max-height:260px; overflow:auto; }
.std-service { position:relative; text-align:left; border:1px solid #e2e8f0; background:#fff; border-radius:10px; padding:10px 12px; cursor:pointer; display:flex; flex-direction:column; gap:3px; }
.std-service:hover { border-color:#4f46e5; }
.std-service.is-on { border-color:#4f46e5; background:#eef2ff; }
.std-service-name { font-size:12.5px; font-weight:600; color:#0f172a; }
.std-service-price { font-size:12px; color:#059669; font-weight:600; }
.std-service-check { position:absolute; top:8px; right:8px; color:#4f46e5; }
@media (max-width:640px){ .std-tooth { width:26px; height:34px; } .std-chart-row { gap:6px; } }

/* Texnik buyurtma qadami (Reja ichida) */
.tw-tech-section { margin-top:18px; padding:14px; background:#f8fafc; border:1px solid #eef2f7; border-radius:12px; }
.tw-tech-toggle { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.tw-tech-toggle small { font-size:11.5px; color:#94a3b8; }
.tw-toggle-label { display:flex; align-items:center; gap:8px; cursor:pointer; user-select:none; }
.tw-toggle-label input[type=checkbox] { display:none; }
.tw-toggle-switch { position:relative; width:38px; height:20px; background:#cbd5e1; border-radius:10px; transition:background .15s; flex-shrink:0; }
.tw-toggle-switch::after { content:''; position:absolute; top:2px; left:2px; width:16px; height:16px; background:#fff; border-radius:50%; transition:transform .15s; }
.tw-toggle-label input:checked + .tw-toggle-switch { background:#4f46e5; }
.tw-toggle-label input:checked + .tw-toggle-switch::after { transform:translateX(18px); }
.tw-tech-config { margin-top:12px; }
.tw-tech-config .appt-modal-row { margin-bottom:10px; }

/* --- Sahifa ko'rinishi (modal emas) — sidebar ichida to'liq sahifa --- */
.tw-page { width:100%; }
.tw-modal.tw-modal-page { max-width:none; width:100%; max-height:none; height:auto; border-radius:14px; box-shadow:0 1px 3px rgba(15,23,42,.06); margin:0; overflow:visible; }
.tw-modal.tw-modal-page .tw-body { max-height:none; overflow:visible; }
/* Orqaga / Davom etish tugmalari doim pastda (scrolldan alohida) */
.tw-modal.tw-modal-page .tw-foot {
  position: sticky;
  bottom: 0;
  z-index: 20;
  background:#fff;
  border-top:1px solid #e2e8f0;
  border-radius:0 0 14px 14px;
  box-shadow:0 -4px 14px rgba(15,23,42,.06);
}
.tw-3d-card { margin:14px 0; padding:0; overflow:hidden; }
.tw-3d-card .tc-head { padding:14px 16px 10px; }
.tw-3d-fallback { display:flex; align-items:center; justify-content:center; border-radius:12px; background:#111722; color:#94a3b8; font-size:12px; }
`;
