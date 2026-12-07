import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Save, Search, X } from 'lucide-react';
import { useQueue, usePatients, useServices, useServiceCategories, useEmployees, useAssignments } from '../store';
import { addTreatment, updateTreatment, type AdmissionTests, type TechOrderItem, type TechStaffItem, type Treatment, type TreatmentStatus } from '../clinicalData';
import { addTechOrder } from '../techOrdersStore';
import { addTechWork } from '../techWorksStore';
import { useTechProducts } from '../techStore';
import { useTechJobs } from '../techJobsStore';
import { getTeethByDentition } from '../dental3d/dentalData';
import type { CustomGlbRegistry } from '../dental3d/glbPipeline';
import type { DentitionMode, FdiToothId, GingivaMode, JawVisibilityMode } from '../dental3d/types';
import { useAuth, getAuthToken } from '../../auth/AuthContext';
import { CalendarField } from '../../components/ui/CalendarField';

// 3D tish maketi — og'ir three.js modullari faqat tish kartasi qadami ochilganda yuklanadi.
const DentalArchViewport = lazy(() => import('../dental3d/components/DentalArchViewport').then((m) => ({ default: m.DentalArchViewport })));
const FdiToothChart = lazy(() => import('../dental3d/components/FdiToothChart').then((m) => ({ default: m.FdiToothChart })));
const ToothInspectorViewport = lazy(() => import('../dental3d/components/ToothInspectorViewport').then((m) => ({ default: m.ToothInspectorViewport })));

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

export function TreatmentWizard({ onClose, existing, initialPatient, initialDoctor, asPage, onSaved }: Props) {
  const queue = useQueue();
  const patients = usePatients();
  const services = useServices();
  const categories = useServiceCategories();
  const employees = useEmployees();
  const assignments = useAssignments();
  const techProducts = useTechProducts();
  const techJobs = useTechJobs();
  const { user } = useAuth();

  type Step = 1 | 2 | 3 | 4 | 5 | 6;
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

  // Agar initialPatient berilgan bo'lsa — navbatdagi ma'lumotlardan avto to'ldirish
  useEffect(() => {
    if (!initialPatient || existing) return;
    const inQueue = queue.find((q) => q.patient === initialPatient);
    if (inQueue && !initialDoctor) setDoctor(inQueue.doctor);
  }, [initialPatient]);

  // Suggestions: queue patients first, then all patients
  const patientSuggestions = useMemo(() => {
    const needle = patientQ.trim().toLowerCase();
    const queueNames = Array.from(new Set(queue.map((q) => q.patient)));
    const patientNames = patients.map((p) => p.fullName);
    const all = Array.from(new Set([...queueNames, ...patientNames]));
    if (!needle) return all.slice(0, 15);
    return all.filter((n) => n.toLowerCase().includes(needle)).slice(0, 15);
  }, [patientQ, queue, patients]);

  // Tanlangan bemor yozuvi — bayonnoma ma'lumotlari shu yerdan avtomatik to'ladi
  const selPatient = useMemo(
    () => patients.find((p) => p.fullName === patient)
      ?? (existing?.patientId ? patients.find((p) => p.id === existing.patientId) : undefined),
    [patients, patient, existing],
  );

  function pickPatient(name: string) {
    setPatient(name);
    setPatientQ(name);
    const inQueue = queue.find((q) => q.patient === name);
    if (inQueue) {
      setDoctor(inQueue.doctor);
      const added = new Date(inQueue.addedAt);
      setDate(`${added.getFullYear()}-${String(added.getMonth() + 1).padStart(2, '0')}-${String(added.getDate()).padStart(2, '0')}`);
    }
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
  // Qidiruv paytida xizmatni bosish: 1 ta qo'shib, keyingi qadamga o'tadi
  function pickServiceAndNext(id: string) {
    setServiceCounts((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
    setServiceQuery('');
    setStep(4);
  }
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
  // Har bir xizmatning soni (count). Jami summa = xizmat narxi × soni ning yig'indisi.
  const totalAmount = useMemo(
    () => selectedServices.reduce((sum, s) => sum + (s.somValue ?? s.price) * (serviceCounts[s.id] ?? 1), 0),
    [selectedServices, serviceCounts],
  );
  const totalCount = useMemo(
    () => selectedServices.reduce((sum, s) => sum + (serviceCounts[s.id] ?? 1), 0),
    [selectedServices, serviceCounts],
  );
  const serviceCategoryMap = useMemo(() => {
    const m = new Map<string, string>();
    categories.forEach((c) => m.set(c.id, c.name));
    return m;
  }, [categories]);
  const servicesByCategory = useMemo(() => {
    const groups = new Map<string, typeof services>();
    const q = serviceQuery.trim().toLowerCase();
    services.filter((s) => !s.archived && (!q || s.name.toLowerCase().includes(q))).forEach((s) => {
      const key = s.categoryId;
      if (!groups.has(key)) groups.set(key, [] as typeof services);
      groups.get(key)!.push(s);
    });
    return Array.from(groups.entries());
  }, [services, serviceQuery]);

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
    const q = serviceQuery.trim().toLowerCase();
    // Agar stomatologga biriktirilgan xizmat bo'lmasa — barcha xizmatlarni ko'rsatamiz (yiqilib qolmaslik uchun).
    const pool = stomatologServiceIds.size > 0
      ? services.filter((s) => stomatologServiceIds.has(s.id))
      : services;
    return pool.filter((s) => !s.archived && (!q || s.name.toLowerCase().includes(q)));
  }, [services, serviceQuery, stomatologServiceIds]);

  // Step 4: plans + advice + tech order
  const [examPlan, setExamPlan] = useState(existing?.examPlan ?? '');
  const [treatmentPlan, setTreatmentPlan] = useState(existing?.treatmentPlan ?? '');
  const [advice, setAdvice] = useState(existing?.advice ?? '');
  const [doctorNote, setDoctorNote] = useState(existing?.doctorNote ?? '');
  const [techEnabled, setTechEnabled] = useState(existing?.techOrderEnabled ?? false);
  const [techItems, setTechItems] = useState<TechOrderItem[]>(existing?.techOrderItems ?? []);
  const [techStaff, setTechStaff] = useState<TechStaffItem[]>(existing?.techStaffItems ?? []);
  const [productQuery, setProductQuery] = useState('');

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

  function toggleTechItem(name: string) {
    setTechItems((prev) => {
      const found = prev.find((p) => p.name === name);
      if (found) return prev.filter((p) => p.name !== name);
      return [...prev, { name, qty: 1 }];
    });
  }
  function updateTechItem(name: string, patch: Partial<TechOrderItem>) {
    setTechItems((prev) => prev.map((p) => (p.name === name ? { ...p, ...patch } : p)));
  }
  const techProductPrice = useMemo(() => {
    const m = new Map<string, number>();
    techProducts.forEach((p) => m.set(p.name, p.salePrice));
    return m;
  }, [techProducts]);
  const techOrderTotal = useMemo(
    () => techItems.reduce((s, it) => s + it.qty * (techProductPrice.get(it.name) ?? 0), 0),
    [techItems, techProductPrice],
  );

  // Mahsulot qidiruvi
  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    return q ? techProducts.filter((p) => p.name.toLowerCase().includes(q)) : techProducts;
  }, [techProducts, productQuery]);

  // Texnik buyurtma: texnik xodimlar va ularning xizmatlari (tech_jobs dan)
  const technicians = useMemo(
    () => employees.filter((e) => !e.archived && (e.role === 'texnik' || e.position === 'Texnik xodim')),
    [employees],
  );
  const servicesByTech = useMemo(() => {
    const m = new Map<string, { service: string; amount: number }[]>();
    for (const j of techJobs) {
      const list = m.get(j.employeeId) ?? [];
      if (!list.some((x) => x.service === j.serviceName)) list.push({ service: j.serviceName, amount: j.amount });
      m.set(j.employeeId, list);
    }
    return m;
  }, [techJobs]);
  const [staffPick, setStaffPick] = useState('');
  const pickedServices = staffPick ? (servicesByTech.get(staffPick) ?? []) : [];
  const pickedTech = technicians.find((t) => t.id === staffPick);
  function toggleTechStaff(employeeId: string, technician: string, service: string, amount: number) {
    setTechStaff((prev) => {
      const found = prev.find((x) => x.employeeId === employeeId && x.service === service);
      if (found) return prev.filter((x) => !(x.employeeId === employeeId && x.service === service));
      return [...prev, { employeeId, technician, service, amount }];
    });
  }
  const techStaffTotal = useMemo(() => techStaff.reduce((s, x) => s + (x.amount || 0), 0), [techStaff]);
  // Bemor to'laydigan jami = xizmatlar + texnik mahsulot + texnik buyurtma
  const techTotal = techEnabled ? techOrderTotal + techStaffTotal : 0;
  const grandTotal = totalAmount + techTotal;

  // Doctor list for the dropdown when queue doesn't provide one
  const doctorEmployees = useMemo(
    () => employees.filter((e) => e.category === 'medical' && !e.archived),
    [employees],
  );

  // Guards
  const canNext1 = patient.trim().length > 0 && doctor.trim().length > 0 && date.length === 10;
  const canNext2 = diagnosis.trim().length > 0;
  const canNext3 = selectedServices.length > 0;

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
      amount: totalAmount,
      complaints,
      methods: treatmentPlan,
      advice,
      examPlan,
      treatmentPlan,
      doctorNote,
      techOrderEnabled: techEnabled,
      techOrderItems: techEnabled ? techItems : [],
      techStaffItems: techEnabled ? techStaff : [],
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
    };
    const savePromise = existing
      ? (isLocked ? Promise.resolve(undefined) : updateTreatment(existing.id, { ...payload, status }))
      : addTreatment({ ...payload, status });
    // Texnik buyurtmalarni /api/tech-orders jadvaliga yozish — stomatolog "Yo'naltirgan buyurtmalar" sahifasida ko'rinadi.
    void Promise.resolve(savePromise).then(async (saved: any) => {
      if (!techEnabled) return;
      const doc = employees.find((e) => e.fullName === doctor || e.id === doctor);
      const doctorId = doc?.id ?? '';
      if (!doctorId) return;
      const treatmentId = existing?.id ?? saved?.id;
      // 1) Texnik mahsulotlar (buyurtma summasi uchun)
      for (const it of techItems) {
        const unitPrice = techProductPrice.get(it.name) ?? 0;
        if (!it.name || it.qty <= 0 || unitPrice <= 0) continue;
        try {
          await addTechOrder({
            doctorId,
            patientId: resolvedPatientId,
            date,
            productName: it.name,
            qty: it.qty,
            unitPrice,
            note: treatmentId ? `treatmentId:${treatmentId}` : undefined,
          });
        } catch (e) { console.warn('tech-order yozishda xatolik', e); }
      }
      // 2) Texnik hodimga yo'naltirilgan ishlar — /api/tech-works. Texnik hodim o'z sahifasida ko'radi.
      for (const x of techStaff) {
        if (!x.employeeId || !x.service) continue;
        try {
          await addTechWork({
            treatmentId,
            patientId: resolvedPatientId,
            patientName: patient,
            doctorId,
            doctorName: doctor,
            employeeId: x.employeeId,
            serviceName: x.service,
            amount: Math.max(0, Math.round(Number(x.amount) || 0)),
            date,
          });
        } catch (e) { console.warn('tech-work yozishda xatolik', e); }
      }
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
                      const inQ = queue.some((q) => q.patient === n);
                      return (
                        <li key={n} onClick={() => pickPatient(n)}>
                          <span>{n}</span>
                          {inQ && <small className="tw-badge-queue">navbatda</small>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              <div className="appt-modal-row">
                <label className="tw-label">
                  <span>Shifokor {queue.some((q) => q.patient === patient) && <small className="tw-auto">(avtomatik)</small>}</span>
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
              {patient && queue.some((q) => q.patient === patient) && (
                <div className="tw-hint-ok">
                  Bemor navbatda topildi — shifokor va sana avtomatik to'ldirildi.
                </div>
              )}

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
          {phase === 'services' && isStomatolog && (
            <div className="tw-pane">
              <style>{stomDentalCss}</style>
              <h3>4-qadam: Xizmatlar</h3>
              <small className="tw-form-ref">Stomatolog xizmatlarini tanlang. Tanlangan xizmatlar saqlanadi va to'lov uchun kassaga yo'naltiriladi.</small>
              {selectedTeeth.length > 0 && (
                <div className="std-selected-teeth" style={{ marginBottom: 8 }}>Tanlangan tishlar: <strong>{[...selectedTeeth].sort((a, b) => Number(a) - Number(b)).join(', ')}</strong></div>
              )}
              <div className="tw-patient-search">
                <Search size={14} />
                <input type="text" placeholder="Xizmat nomini qidirish..." value={serviceQuery} onChange={(e) => setServiceQuery(e.target.value)} />
              </div>
              <div className="std-services">
                {stomatologServiceList.length === 0 ? (
                  <div className="tw-empty">{serviceQuery.trim() ? 'Bunday xizmat topilmadi.' : "Xizmatlar ro'yxati bo'sh."}</div>
                ) : stomatologServiceList.map((s) => {
                  const cnt = serviceCounts[s.id] ?? 0;
                  const active = cnt > 0;
                  return (
                    <div key={s.id} className={'std-service' + (active ? ' is-on' : '')}
                      onClick={(e) => { if ((e.target as HTMLElement).closest('.tw-count-dec')) return; (e.shiftKey ? decService(s.id) : incService(s.id)); }}
                      style={{ cursor: 'pointer', position: 'relative' }}>
                      <span className="std-service-name">{s.name}</span>
                      <span className="std-service-price">{formatSom((s.somValue ?? s.price) * Math.max(1, cnt))}</span>
                      {active && (
                        <span className="tw-count-badge" title="Soni (Shift+Click yoki 'ni bosing — kamaytirish)">
                          <button type="button" className="tw-count-dec" onClick={(e) => { e.stopPropagation(); decService(s.id); }} aria-label="Kamaytirish">−</button>
                          <strong>{cnt}×</strong>
                        </span>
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

          {phase === 'services' && !isStomatolog && (
            <div className="tw-pane">
              <h3>3-qadam: Xizmatlar</h3>
              <small className="tw-form-ref">Klinikadagi barcha xizmatlar — keraklisini belgilang. Qidiruvda xizmatni bosganingizda u tanlanib, keyingi qadamga o'tiladi.</small>
              <div className="tw-patient-search">
                <Search size={14} />
                <input
                  type="text"
                  placeholder="Xizmat nomini yozing..."
                  value={serviceQuery}
                  onChange={(e) => setServiceQuery(e.target.value)}
                />
              </div>
              <div className="tw-services">
                {servicesByCategory.length === 0 && (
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
                        return (
                          <div
                            key={s.id}
                            className={'tw-service-item' + (active ? ' is-active' : '')}
                            style={{ cursor: 'pointer', position: 'relative' }}
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest('.tw-count-dec')) return;
                              if (serviceQuery.trim()) { pickServiceAndNext(s.id); return; }
                              if (e.shiftKey) decService(s.id); else incService(s.id);
                            }}
                          >
                            <div className="tw-service-name">{s.name}</div>
                            <div className="tw-service-price">{formatSom((s.somValue ?? s.price) * Math.max(1, cnt))}</div>
                            {active && (
                              <span className="tw-count-badge" title="Shift+Click yoki '−' tugmasi — kamaytirish">
                                <button type="button" className="tw-count-dec" onClick={(e) => { e.stopPropagation(); decService(s.id); }} aria-label="Kamaytirish">−</button>
                                <strong>{cnt}×</strong>
                              </span>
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

          {phase === 'plan' && (
            <div className="tw-pane">
              <h3>{isStomatolog ? '5' : '4'}-qadam: Reja va maslahatlar</h3>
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

              <div className="tw-card">
                <div className="tw-card-head">
                  <div>
                    <strong>Texnik</strong>
                    <small>Texnik mahsulot va texnik buyurtma (hodim xizmatlari)</small>
                  </div>
                  <label className="tw-switch">
                    <input type="checkbox" checked={techEnabled} onChange={(e) => setTechEnabled(e.target.checked)} />
                    <span />
                  </label>
                </div>
                {techEnabled && (
                  <div className="tw-tech-grid2">
                    {/* --- Texnik mahsulot --- */}
                    <div className="tw-tech-col">
                      <div className="tw-tech-col-head"><strong>Texnik mahsulot</strong>{techItems.length > 0 && <span className="tw-tech-badge">{techItems.length}</span>}</div>
                      <div className="tw-patient-search">
                        <Search size={14} />
                        <input type="text" placeholder="Mahsulotni qidirish..." value={productQuery} onChange={(e) => setProductQuery(e.target.value)} />
                      </div>
                      <div className="tw-tech-scroll">
                        {filteredProducts.length === 0 ? (
                          <div className="tw-empty">{techProducts.length === 0 ? "«Texnik ishlar → Texnik mahsulot» sahifasidan mahsulot qo'shing." : 'Mahsulot topilmadi.'}</div>
                        ) : filteredProducts.map((p) => {
                          const sel = techItems.find((t) => t.name === p.name);
                          const lineTotal = sel ? sel.qty * p.salePrice : 0;
                          return (
                            <div key={p.id} className={'tw-tech-item tw-tech-item-wide' + (sel ? ' is-active' : '')}>
                              <label className="tw-tech-check">
                                <input type="checkbox" checked={!!sel} onChange={() => toggleTechItem(p.name)} />
                                <span>{p.name}<small className="tw-tech-price"> — {formatSom(p.salePrice)}</small></span>
                              </label>
                              {sel && (
                                <>
                                  <input type="number" min={1} value={sel.qty} onChange={(e) => updateTechItem(p.name, { qty: Math.max(1, Number(e.target.value) || 1) })} className="tw-tech-qty" />
                                  <div className="tw-tech-line-total">{formatSom(lineTotal)}</div>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {techItems.length > 0 && <div className="tw-selected-summary">Mahsulot jami: <strong>{formatSom(techOrderTotal)}</strong></div>}
                    </div>

                    {/* --- Texnik buyurtma (hodim xizmatlari) --- */}
                    <div className="tw-tech-col">
                      <div className="tw-tech-col-head"><strong>Texnik buyurtma</strong>{techStaff.length > 0 && <span className="tw-tech-badge">{techStaff.length}</span>}</div>
                      <select className="tw-input" value={staffPick} onChange={(e) => setStaffPick(e.target.value)}>
                        <option value="">Texnik hodimni tanlang...</option>
                        {technicians.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
                      </select>
                      <div className="tw-tech-scroll">
                        {!staffPick ? (
                          <div className="tw-empty">Avval texnik hodimni tanlang.</div>
                        ) : pickedServices.length === 0 ? (
                          <div className="tw-empty">Bu hodimda xizmat yo'q — «Texnik ishlar» sahifasidan qo'shing.</div>
                        ) : pickedServices.map((sv) => {
                          const on = techStaff.some((x) => x.employeeId === staffPick && x.service === sv.service);
                          return (
                            <div key={sv.service} className={'tw-tech-item tw-tech-item-wide' + (on ? ' is-active' : '')}>
                              <label className="tw-tech-check">
                                <input type="checkbox" checked={on} onChange={() => toggleTechStaff(staffPick, pickedTech?.fullName ?? '', sv.service, sv.amount)} />
                                <span>{sv.service}<small className="tw-tech-price"> — {formatSom(sv.amount)}</small></span>
                              </label>
                            </div>
                          );
                        })}
                      </div>
                      {techStaff.length > 0 && (
                        <>
                          <div className="tw-tech-chosen">
                            {techStaff.map((x) => (
                              <span key={x.employeeId + x.service} className="tw-tech-chip">
                                {x.technician}: {x.service} <button type="button" aria-label="Olib tashlash" onClick={() => toggleTechStaff(x.employeeId, x.technician, x.service, x.amount)}><X size={11} /></button>
                              </span>
                            ))}
                          </div>
                          <div className="tw-selected-summary">Buyurtma jami: <strong>{formatSom(techStaffTotal)}</strong></div>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

            </div>
          )}

          {phase === 'bayonnoma' && (
            <div className="tw-pane">
              <h3>{isStomatolog ? '6' : '5'}-qadam: Tibbiy bayonnoma</h3>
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
                  <small>Yo'naltirilgan xizmatlar:</small>
                  {selectedServices.length === 0 ? (
                    <div className="tw-empty">Xizmat tanlanmagan.</div>
                  ) : (
                    <ul>
                      {selectedServices.map((s) => (
                        <li key={s.id}>
                          <span>{s.name}</span>
                          <strong>{formatSom(s.somValue ?? s.price)}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {techEnabled && techItems.length > 0 && (
                  <div className="tw-summary-services">
                    <small>Texnik mahsulot:</small>
                    <ul>
                      {techItems.map((it) => (
                        <li key={it.name}>
                          <span>{it.name} × {it.qty}</span>
                          <strong>{formatSom(it.qty * (techProductPrice.get(it.name) ?? 0))}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {techEnabled && techStaff.length > 0 && (
                  <div className="tw-summary-services">
                    <small>Texnik buyurtma:</small>
                    <ul>
                      {techStaff.map((x) => (
                        <li key={x.employeeId + x.service}>
                          <span>{x.service}{x.technician ? ` — ${x.technician}` : ''}</span>
                          <strong>{formatSom(x.amount)}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="tw-summary-breakdown">
                  <div><span>Xizmatlar ({selectedServices.length})</span><strong>{formatSom(totalAmount)}</strong></div>
                  {techEnabled && techOrderTotal > 0 && <div><span>Texnik mahsulot</span><strong>{formatSom(techOrderTotal)}</strong></div>}
                  {techEnabled && techStaffTotal > 0 && <div><span>Texnik buyurtma</span><strong>{formatSom(techStaffTotal)}</strong></div>}
                </div>
                <div className="tw-summary-total">
                  <span>Bemor to'laydigan jami</span>
                  <strong>{formatSom(grandTotal)}</strong>
                </div>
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
