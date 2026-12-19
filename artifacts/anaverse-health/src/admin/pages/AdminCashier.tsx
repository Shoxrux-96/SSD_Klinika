import { useStaffStats } from '../analytics';
import { usePagination, TablePagination } from '../components/TablePagination';
import { Fragment, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Banknote, CreditCard, ArrowRightLeft, Wallet, Users, Printer, Receipt,
  Search, X, Hash, CheckCircle2, ChevronDown, ChevronRight, UserRound, Stethoscope,
  Briefcase, Percent, MessageSquare, Check, Calendar, Eye, Clock,
  AlertCircle, ArrowRight,
} from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { usePatients, useServices, useEmployees, useAssignments, useServiceCategories, makeShareLookup } from '../store';
import { useTreatments, treatmentTechAmount, treatmentPayable, useLabTests, labTestDate, type Treatment } from '../clinicalData';
import { treatmentLines, allocatePatientLines, treatmentSharePct, shareBreakdown, shareEntries, type ShareEntry, type LineDebt } from '../kassaLines';
import { useStationary, computeStationary, statEffectiveDate, useStationaryEarnings, attributeStationaryEarnings } from '../stationaryStore';
import { useTechProducts } from '../techStore';
import {
  generatePromoForPayment, usePromoCodes, findPromoByCode, markPromoUsed,
  type PromoCode,
} from '../../promoSettings';
import { useContactSettings } from '../../contactSettings';
import { useUnpaidLabOrders, payLabOrder, labRemaining, patientNameOf, type LabOrderRow } from '../labOrdersStore';
import { useNurseJobs } from '../nurseStore';
import { useNurseAssignments } from '../nurseAssignmentsStore';
import { type Payment, paymentFromRow } from '../paymentsStore';
import { usePayroll } from './AdminPayroll';
import {
  treatShareFromPayments, techShareFromPayments, labWorkEarnings, nurseEarnings,
  labReferralBonus, techReferralBonus, defaultLabBonus, makeLabContext, getLabRefPct, servicePriceSom } from '../earnings';

/* ---------------- Types & API glue ---------------- */
type Method = 'naqd' | 'plastik' | 'bank';

// Payment turi va /transactions mapping'i ../paymentsStore da (yagona manba).

// sessionStorage dan referral to'lov prefill — Strict Mode safe
async function payApi<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    // Server bergan tushunarli xabar (masalan takroriy to'lov — 409) kassirga ko'rinsin.
    let msg = `API ${path} failed: ${res.status}`;
    try { const j = await res.clone().json(); if (j && typeof j.error === 'string') msg = j.error; } catch { /* ignore */ }
    const err: any = new Error(msg); err.status = res.status; throw err;
  }
  if (res.status === 204) return undefined as T;
  const txt = await res.text(); return txt ? (JSON.parse(txt) as T) : (undefined as T);
}

const METHOD_MAP: Record<Method, string> = { naqd: 'naqd', plastik: 'karta', bank: 'transfer' };
const METHOD_FROM: Record<string, Method> = { naqd: 'naqd', karta: 'plastik', transfer: 'bank' };

// paymentFromRow -> paymentFromRow (../paymentsStore)
function payToBody(p: Omit<Payment, 'id' | 'date'>) {
  return {
    type: 'income',
    amount: p.total,
    currency: 'som',
    method: METHOD_MAP[p.method],
    patientId: p.patientId || null,
    serviceId: p.serviceId || null,
    employeeId: p.doctorId || null,
    description: JSON.stringify({
      patientName: p.patientName, serviceName: p.serviceName, doctorName: p.doctorName,
      amount: p.amount, discount: p.discount, note: p.note,
      usedPromoCode: p.usedPromoCode, usedPromoAmount: p.usedPromoAmount,
      // Ulush foizi to'lov paytida muzlatiladi: keyin xizmat nomi/ulushi o'zgarsa ham
      // o'tgan daromad o'zgarmaydi (earnings.ts shu qiymatni birinchi oladi).
      ...(p.sharePct !== undefined ? { sharePct: p.sharePct } : {}),
      ...(p.line ? { line: p.line } : {}),
      ...(p.receiptId ? { receiptId: p.receiptId } : {}),
    }),
    date: new Date().toISOString().slice(0, 10),
  };
}

let paymentsState: Payment[] = [];
const paymentListeners = new Set<() => void>();
function emitPayments() { paymentListeners.forEach((l) => l()); }
function subPayments(l: () => void) { paymentListeners.add(l); return () => paymentListeners.delete(l); }

let paymentsHydrated = false;
async function hydratePayments() {
  if (paymentsHydrated || typeof window === 'undefined') return;
  paymentsHydrated = true;
  try {
    const rows = await payApi<any[]>('/transactions');
    paymentsState = rows.filter((r) => r.type === 'income').map(paymentFromRow).sort((a, b) => b.date - a.date);
    emitPayments();
  } catch (e) { console.error('transactions hydrate failed', e); }
}
function usePayments(): Payment[] {
  useEffect(() => {
    hydratePayments();
    // Real-time: boshqa rol to'lov/ma'lumot o'zgartirganда — to'lovlarни qayta yuklaymiz.
    const onChange = () => { paymentsHydrated = false; hydratePayments(); };
    window.addEventListener('ssd:data-changed', onChange);
    return () => window.removeEventListener('ssd:data-changed', onChange);
  }, []);
  return useSyncExternalStore(subPayments, () => paymentsState, () => paymentsState);
}
async function addPayment(p: Omit<Payment, 'id' | 'date'> & { treatmentId?: string }, opts: { skipPromo?: boolean } = {}) {
  const body = payToBody(p);
  // Agar to'lov ma'lum bir davolash uchun bo'lsa, treatmentId description ichiga qo'shiladi.
  if (p.treatmentId) {
    try {
      const desc = JSON.parse(body.description);
      body.description = JSON.stringify({ ...desc, treatmentId: p.treatmentId });
    } catch { /* already string */ }
  }
  const row = await payApi<any>('/transactions', { method: 'POST', body: JSON.stringify(body) });
  const created = paymentFromRow(row);
  paymentsState = [created, ...paymentsState];
  emitPayments();

  // Oqim avtomatizatsiyasi: to'lov qilingan davolash uchun qarzni avtomatik yopish.
  if (p.treatmentId) {
    try {
      const debts = await payApi<any[]>('/debts');
      const open = debts.find((d) => d.treatmentId === p.treatmentId && d.status === 'ochiq');
      // Endi xizmatlar alohida to'lanadi — qarz yozuvi faqat qarz yaratilgandan keyingi
      // to'lovlar uning summasini to'liq qoplaganda yopiladi (bitta xizmat to'lovi bilan emas).
      const since = Number(open?.deferredAt) || 0;
      const paidSince = paymentsState
        .filter((x) => x.treatmentId === p.treatmentId && x.date >= since)
        .reduce((sum, x) => sum + (Number(x.total) || 0), 0);
      if (open && paidSince >= (Number(open.amount) || 0)) {
        await payApi(`/debts/${open.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: "to'landi", paidAt: Date.now() }),
        });
      }
    } catch (e) { console.warn('auto-close debt failed', e); }
  }

  if (!opts.skipPromo) try {
    generatePromoForPayment({
      paymentId: created.id,
      paymentTotal: created.total,
      patientId: created.patientId,
      patientName: created.patientName,
    });
  } catch (e) { console.warn('promo generate failed', e); }

  return created;
}
/* ---------------- Utils ---------------- */
const fmtSum = (n: number) => Math.round(n).toLocaleString('ru-RU') + " soʻm";
function pad(n: number) { return String(n).padStart(2, '0'); }
function ymd(d: Date | number) {
  const x = typeof d === 'number' ? new Date(d) : d;
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}
function fmtDateTime(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function weekStart(now: Date): Date {
  const d = new Date(now);
  const dow = d.getDay(); // 0 (Yak)…6 (Sh)
  const diff = (dow + 6) % 7; // Monday as start
  d.setDate(d.getDate() - diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

const methodLabel: Record<Method, string> = { naqd: 'Naqd', plastik: 'Karta', bank: 'Oʻtkazma' };
type Tab = 'tolanmagan' | 'tarix' | 'hisoblashish';
type Range = 'bugun' | 'hafta' | 'custom';

/* ---------------- Page ---------------- */
// Kassa hisobi shu kundan boshlanadi (avvalgi to'lovlar xato kiritilgan).
const KASSA_START = '2026-12-17';

export function AdminCashier() {
  const payments = usePayments();
  const patients = usePatients().filter((p) => !p.archived);
  const services = useServices();
  const employees = useEmployees().filter((e) => !e.archived);
  const medicals = employees.filter((e) => e.category === 'medical');
  const treatments = useTreatments();
  const stationary = useStationary();
  const techProducts = useTechProducts();
  const techSaleByName = useMemo(() => new Map(techProducts.map((p) => [p.name, p.salePrice])), [techProducts]);

  const [range, setRange] = useState<Range>('bugun');
  const todayStr = ymd(new Date());
  const [from, setFrom] = useState<string>(todayStr);
  const [to, setTo] = useState<string>(todayStr);

  // Bajarilgan hamshira ishlari (nurse_jobs) — qarz hisobi va hisoblashishda ishlatiladi.
  const nurseJobs = useNurseJobs();
  const nursePlan = useNurseAssignments();
  // Laboratoriya to'lov kutayotgan buyurtmalar — to'lanmagan ro'yxatiga qo'shish uchun.
  const labUnpaidRaw = useUnpaidLabOrders();
  const [tab, setTab] = useState<Tab>('tolanmagan');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  // Bemorning barcha xizmat qatorlarini bir martada to'lash (har xizmat — alohida to'lov yozuvi).
  const [payAll, setPayAll] = useState<UnpaidRow[] | null>(null);
  const [payPrefill, setPayPrefill] = useState<null | {
    patientId?: string; serviceId?: string; doctorId?: string;
    serviceName?: string; amount?: number; treatmentId?: string;
    labResultId?: string; line?: string;
    items?: PayItem[]; parts?: PayPart[];
  }>(null);
  // To'lov muvaffaqiyatli bo'lgach — shu to'lov uchun chek oynasi
  const [receiptPayment, setReceiptPayment] = useState<Payment | null>(null);
  const [receiptGroup, setReceiptGroup] = useState<Payment[]>([]);
  const allPromosForReceipt = usePromoCodes();
  const receiptPromo = receiptPayment
    ? (allPromosForReceipt.find((c) => c.paymentId === receiptPayment.id) ?? null)
    : null;

  // Range → from/to sync
  useEffect(() => {
    const now = new Date();
    if (range === 'bugun') { setFrom(ymd(now)); setTo(ymd(now)); }
    else if (range === 'hafta') {
      const ws = weekStart(now);
      setFrom(ymd(ws)); setTo(ymd(now));
    }
  }, [range]);

  const fromMs = new Date(from + 'T00:00:00').getTime();
  const toMs = new Date(to + 'T23:59:59').getTime();

  const inRange = (ms: number) => ms >= fromMs && ms <= toMs;

  const paymentsInRange = useMemo(
    () => payments.filter((p) => inRange(p.date)),
    [payments, fromMs, toMs],
  );

  // Kartalar (tushum, usullar, qoldiq) faqat KASSA_START sanasidan boshlab hisoblanadi —
  // undan oldingi eski to'lovlar xato bo'lgani uchun hisobga olinmaydi (hafta/oy ham shu kundan).
  const kpiFrom = from < KASSA_START ? KASSA_START : from;
  const kpiEmpty = kpiFrom > to;
  const kpiPayments = useMemo(
    () => (kpiEmpty ? [] : paymentsInRange.filter((p) => ymd(p.date) >= KASSA_START)),
    [paymentsInRange, kpiEmpty],
  );
  const totals = useMemo(() => {
    const paymentsInRange = kpiPayments;
    const total = paymentsInRange.reduce((s, p) => s + p.total, 0);
    const naqd = paymentsInRange.filter((p) => p.method === 'naqd').reduce((s, p) => s + p.total, 0);
    const karta = paymentsInRange.filter((p) => p.method === 'plastik').reduce((s, p) => s + p.total, 0);
    const bank = paymentsInRange.filter((p) => p.method === 'bank').reduce((s, p) => s + p.total, 0);
    const chegirma = paymentsInRange.reduce((s, p) => s + (Number(p.discount) || 0), 0);
    return { total, naqd, karta, bank, chegirma, count: paymentsInRange.length };
  }, [kpiPayments]);

  // To'lanmagan ro'yxati — HAR BIR XIZMAT ALOHIDA qator (kassaLines.ts): kim, qaysi xizmat,
  // qancha. Davolash yozuvi xizmatlarga, texnik qism alohida qatorga ajraladi.
  const debts = useMemo(() => {
    type Row = UnpaidRow;

    // Bemor kaliti — UUID bo'lsa UUID, bo'lmasa ism; shu bilan treatments va payments
    // bir xil kalit bo'yicha guruhlanadi (eski yozuvlarda t.patient UUID bo'lishi mumkin).
    const keyOf = (patientId: string | undefined | null, patientName: string | undefined | null) => {
      const pid = (patientId ?? '').trim();
      if (pid) return `id:${pid}`;
      return `nm:${(patientName ?? '').trim()}`;
    };
    const trByPatient = new Map<string, typeof treatments>();
    for (const t of treatments) {
      if (!t.patient || t.cancelled || treatmentPayable(t, techSaleByName) <= 0) continue;
      const k = keyOf(t.patientId, t.patient);
      const arr = trByPatient.get(k) ?? [];
      arr.push(t);
      trByPatient.set(k, arr);
    }
    const paidByTreatment = new Map<string, number>();
    const poolPayments = new Map<string, Payment[]>();
    for (const p of payments) {
      if (p.treatmentId) {
        paidByTreatment.set(p.treatmentId, (paidByTreatment.get(p.treatmentId) ?? 0) + p.total);
      } else {
        const k = keyOf(p.patientId, p.patientName);
        const arr = poolPayments.get(k) ?? [];
        arr.push(p);
        poolPayments.set(k, arr);
      }
    }
    const linesOf = (t: Treatment) => treatmentLines(t, services, techSaleByName);

    const list: Row[] = [];
    for (const [key, trs] of trByPatient) {
      const trIds = new Set(trs.map((t) => t.id));
      const trById = new Map(trs.map((t) => [t.id, t]));
      const pays = [...payments.filter((p) => p.treatmentId && trIds.has(p.treatmentId)), ...(poolPayments.get(key) ?? [])];
      // Xizmat qatorlari hisoblanadi, ammo kassada davolash BITTA to'lov yozuvi bo'lib chiqadi:
      // ichida xizmatlar ro'yxati (nomi, soni, narxi), jami, to'langan va qolgan summa.
      const byTr = new Map<string, LineDebt[]>();
      for (const l of allocatePatientLines(trs, pays, linesOf)) {
        const arr = byTr.get(l.treatmentId) ?? [];
        arr.push(l);
        byTr.set(l.treatmentId, arr);
      }
      // Har davolash — to'lov qismi (part). Yo'naltirish (lab) ota davolashga qo'shiladi:
      // kassada shifokor xizmatlari + yo'naltirilgan xizmatlar BITTA to'lov yozuvi.
      const parentOf = (t: Treatment) => t.parentTreatmentId
        ?? trs.find((x) => x.labReferralIds?.includes(t.id))?.id;
      const rowByTr = new Map<string, Row>();
      const order = [...byTr.keys()].sort((a, b) => Number(!!trById.get(a)?.kind) - Number(!!trById.get(b)?.kind));
      for (const tid of order) {
        const ls = byTr.get(tid)!;
        const amount = ls.reduce((s, l) => s + l.amount, 0);
        const paid = ls.reduce((s, l) => s + l.paid, 0);
        const debt = amount - paid;
        if (debt <= 0) continue;
        const t = trById.get(tid)!;
        const isRef = !!t.kind;
        const items = ls.map((l) => ({ name: l.name, qty: l.qty, amount: l.amount, referral: isRef }));
        const part = {
          treatmentId: t.id, doctor: t.doctor, serviceId: ls.find((l) => l.serviceId)?.serviceId,
          serviceNames: ls.filter((l) => l.line !== 'tech').map((l) => l.name), debt, referral: isRef,
        };
        const host = isRef ? rowByTr.get(parentOf(t) ?? '') : undefined;
        if (host) {
          host.parts!.push(part);
          host.items!.push(...items);
          host.services.push(...items.map((it) => `🧪 ${it.name}${it.qty > 1 ? ` ×${it.qty}` : ''} — ${fmtSum(it.amount)}`));
          host.amount += amount; host.paid += paid; host.debt += debt;
          host.note = `+ yo'naltirilgan xizmatlar`;
          continue;
        }
        const row: Row = {
          id: t.id,
          treatmentId: t.id,
          serviceId: part.serviceId,
          patient: t.patient,
          patientId: t.patientId,
          doctor: t.doctor,
          date: t.date,
          services: items.map((it) => `${isRef ? '🧪 ' : ''}${it.name}${it.qty > 1 ? ` ×${it.qty}` : ''} — ${fmtSum(it.amount)}`),
          serviceNames: part.serviceNames,
          items, parts: [part],
          note: isRef ? `Yo'naltirdi: ${t.referredBy ?? '—'}` : undefined,
          amount, paid, debt,
          overdue: t.date < todayStr,
        };
        rowByTr.set(t.id, row);
        list.push(row);
      }
    }

    // Statsionar davolashlar — avtomatik kassaga (kunlik × kun). To'lovlar s.id bo'yicha
    // yopiladi. Tahrirlanganda (kun qo'shilsa) jami ortadi, allaqachon to'langan qism
    // ayiriladi — faqat yangi qo'shilgan qism qarz bo'lib qoladi (ikki marta to'lov yo'q).
    for (const st of stationary) {
      if (!st.patientName) continue;
      const total = computeStationary(st).total;
      if (total <= 0) continue;
      const paid = Math.min(total, paidByTreatment.get(st.id) ?? 0);
      const debt = total - paid;
      if (debt <= 0) continue;
      const d = statEffectiveDate(st);
      list.push({
        id: st.id,
        patient: st.patientName,
        patientId: st.patientId ?? undefined,
        doctor: st.doctorName,
        date: d,
        services: [`Statsionar — ${st.days} kun × ${new Intl.NumberFormat('uz-UZ').format(st.dailyPrice)} so'm`],
        amount: total, paid, debt,
        overdue: d < todayStr,
      });
    }

    // Hamshira xizmatlari — shifokor YOZGANI bilanoq (nurse_assignments: statsionar rejasi va qabul)
    // kassaga tushadi; topshiriqsiz bajarilgan ish (nurse_jobs) ham qo'shiladi. Bajarilganda qayta sanalmaydi. Statsionar ishlari
    // statsionar bo'yicha ('nj:<stationaryId>'), qolganlari bemor bo'yicha ('nj:p:<bemor>') guruhlanadi.
    const njByStationary = new Map<string, { patientName: string; patientId: string | null; dates: string[]; items: Map<string, { count: number; sum: number }>; total: number }>();
    const planIds = new Set(nursePlan.map((a) => a.id));
    const billable = [
      ...nursePlan.filter((a) => a.status !== 'bekor'),
      ...nurseJobs.filter((j) => !j.assignmentId || !planIds.has(j.assignmentId)),
    ];
    for (const j of billable) {
      const statId = (j.stationaryId || '').trim();
      const who = (j.patientId || j.patientName || '').trim();
      const sid = statId || (who ? `p:${who}` : '');
      if (!sid || (j.servicePrice || 0) <= 0) continue;
      const g = njByStationary.get(sid) || { patientName: j.patientName || '', patientId: j.patientId ?? null, dates: [] as string[], items: new Map<string, { count: number; sum: number }>(), total: 0 };
      if (!g.patientName && j.patientName) g.patientName = j.patientName;
      g.dates.push(j.date);
      const it = g.items.get(j.serviceName) || { count: 0, sum: 0 };
      it.count += 1; it.sum += (j.servicePrice || 0);
      g.items.set(j.serviceName, it);
      g.total += (j.servicePrice || 0);
      njByStationary.set(sid, g);
    }
    for (const [sid, g] of njByStationary) {
      if (g.total <= 0) continue;
      const payId = `nj:${sid}`;
      const paid = Math.min(g.total, paidByTreatment.get(payId) ?? 0);
      const debt = g.total - paid;
      if (debt <= 0) continue;
      const st = stationary.find((x) => x.id === sid);
      const lastDate = g.dates.sort().slice(-1)[0] || todayStr;
      const svcLabels = Array.from(g.items.entries()).map(([name, v]) => `Hamshira: ${name} × ${v.count}`);
      list.push({
        id: payId,
        patient: g.patientName || st?.patientName || '—',
        patientId: g.patientId ?? st?.patientId ?? undefined,
        doctor: st?.doctorName || 'Hamshira xizmati',
        date: lastDate,
        services: [sid.startsWith('p:') ? 'Hamshira xizmati' : 'Statsionar · Hamshira xizmati', ...svcLabels],
        amount: g.total, paid, debt,
        overdue: lastDate < todayStr,
      });
    }

    // Laboratoriya buyurtmalari — kutilayotgan to'lovlar ham shu ro'yxatga qo'shiladi.
    // id = 'lab:<labResultId>'; to'lash onPayPartial'da labResultId bilan PaymentModal'ga uzatiladi.
    for (const lr of labUnpaidRaw) {
      const remaining = labRemaining(lr);
      if (remaining <= 0) continue;
      const pt = patients.find((p) => p.id === lr.patientId);
      const patientName = pt?.fullName || patientNameOf(lr) || '—';
      list.push({
        id: `lab:${lr.id}`,
        patient: patientName,
        patientId: lr.patientId,
        doctor: 'Laboratoriya',
        date: lr.date,
        services: [`Laboratoriya: ${lr.testName}`],
        amount: lr.price,
        paid: lr.paidAmount ?? 0,
        debt: remaining,
        overdue: lr.date < todayStr,
      });
    }

    list.sort((a, b) => (a.overdue === b.overdue ? b.debt - a.debt : a.overdue ? -1 : 1));
    const total = list.reduce((s, x) => s + x.debt, 0);

    // Card uchun: har xil bemorlar soni (qarzdorlar) va bo'lib to'laganlar (qisman to'lov qilgan)
    const byPatient = new Map<string, { debt: number; paid: number }>();
    for (const r of list) {
      const k = r.patientId ? `id:${r.patientId}` : `nm:${r.patient}`;
      const agg = byPatient.get(k) ?? { debt: 0, paid: 0 };
      agg.debt += r.debt;
      agg.paid += r.paid;
      byPatient.set(k, agg);
    }
    const debtorCount = byPatient.size;
    // Bo'lib to'laganlar — qisman to'lov qilgan (bir oz to'lagan, ammo qarzi bor) bemorlar
    let partialCount = 0;
    for (const agg of byPatient.values()) if (agg.paid > 0) partialCount++;

    return { list, count: list.length, total, debtorCount, partialCount };
  }, [payments, treatments, services, stationary, nurseJobs, nursePlan, todayStr, techSaleByName, labUnpaidRaw, patients]);

  const [debtDoctorFilter, setDebtDoctorFilter] = useState<string>('all');

  // Kassa qoldig'i — tanlangan davrda korxonada QOLADIGAN summa:
  // jami tushum − hodimlar ulushi (oylik maosh ayrilmaydi).
  const periodStaff = useStaffStats(kpiEmpty ? to : kpiFrom, to);
  const staffCost = useMemo(() => (kpiEmpty ? 0 : periodStaff.reduce((s, st) => s + st.share, 0)), [periodStaff, kpiEmpty]);
  // Maosh formulasi (har bir oylik maoshli hodim uchun, davomat bo'yicha):
  //   kunlik stavka = oylik × (1 − 12% soliq) ÷ oyning ish kunlari (yakshanbasiz)
  //   maosh        = kunlik stavka × ISHLAGAN kunlar ("keldi" + "kech"); kelmagan/belgilanmagan kun — 0
  //   jami maosh   = barcha hodimlar maoshlari yig'indisi (admin kirmaydi). Moliya sahifasi bilan bir xil manba.
  // Maosh o'z boshlanish sanasiga ega (hodim qo'shilgan kun) — KASSA_START bilan kesilmaydi.
  const salaryStaff = useStaffStats(from, to);
  const staffSalary = useMemo(() => Math.round(salaryStaff.reduce((s, st) => s + st.salary, 0)), [salaryStaff]);
  // Davomat sahifasidagi "Oylik netto (jami)" bilan bir xil ko'rsatkich: tanlangan davr oyining BUTUN oyi uchun jami netto maosh.
  const monthFromStr = `${to.slice(0, 7)}-01`;
  const monthToStr = ymd(new Date(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0));
  const monthStaff = useStaffStats(monthFromStr, monthToStr);
  const monthSalaryTotal = useMemo(() => Math.round(monthStaff.reduce((s, st) => s + st.salary, 0)), [monthStaff]);
  const kassaBalance = totals.total - staffCost;
  // Korxonaga qoladigan summa = tushum − ulush − maosh (Moliya sahifasidagi sof foyda bilan bir xil).
  const kassaNet = kassaBalance - staffSalary;


  /* ----- Searchable rows ----- */
  const filteredHistory = useMemo(() => {
    const q = query.trim().toLowerCase();
    return paymentsInRange.filter((p) => {
      if (!q) return true;
      return (p.patientName + p.serviceName + (p.doctorName ?? '')).toLowerCase().includes(q);
    });
  }, [paymentsInRange, query]);

  // Qisman to'langan to'lovlarning qoldig'i to'g'ridan-to'g'ri To'lanmagan ro'yxatida ko'rinadi.
  const unpaidTab = debts.list;
  // Qator → to'lov: aynan shu xizmat (serviceId + qator), shu davolash, shu xodim.
  function rowPrefill(r: UnpaidRow, patientId?: string) {
    const doc = employees.find((e) => e.fullName === r.doctor) || employees.find((e) => e.id === r.doctor);
    return {
      patientId,
      serviceId: r.serviceId,
      doctorId: doc?.id,
      // Bitta to'lov yozuvi — davolashdagi barcha xizmatlar nomi bilan.
      serviceName: (r.parts && r.parts.length > 1
        ? r.parts.flatMap((p) => p.serviceNames)
        : (r.serviceNames?.length ? r.serviceNames : r.services)).join(', '),
      amount: r.debt,
      treatmentId: r.treatmentId ?? r.id,
      items: r.items,
      parts: r.parts,
    };
  }


  return (
    <div className="admin-page cash-page">
      <style>{cashStyles}</style>

      {/* Header */}
      <div className="cash-head">
        <div className="cash-title">
          <h1>Kassa</h1>
        </div>
        <div className="cash-head-right">
          <div className="cash-range">
            <button className={`cash-pill ${range === 'bugun' ? 'is-active' : ''}`} onClick={() => setRange('bugun')}>Bugun</button>
            <button className={`cash-pill ${range === 'hafta' ? 'is-active' : ''}`} onClick={() => setRange('hafta')}>Bu hafta</button>
          </div>
          <div className="cash-date-group">
            <CalendarField className="cash-date" value={from}
              onChange={(v) => { setFrom(v); setRange('custom'); }} />
            <span className="cash-date-sep">—</span>
            <CalendarField className="cash-date" value={to}
              onChange={(v) => { setTo(v); setRange('custom'); }} />
          </div>
          <button className="admin-btn admin-btn-primary" onClick={() => setOpen(true)}>+ Yangi to‘lov</button>
        </div>
      </div>

      {/* 4 KPI cards */}
      <div className="cash-kpis">
        <div className="cash-kpi cash-kpi-primary">
          <div className="cash-kpi-top">
            <span className="cash-kpi-icon"><Hash size={14} /></span>
            <span className="cash-kpi-label">Jami tushum</span>
          </div>
          <div className="cash-kpi-value">{fmtSum(totals.total)}</div>
          <div className="cash-kpi-sub">{totals.count} ta to‘lov</div>
        </div>

        <div className="cash-kpi">
          <div className="cash-kpi-top">
            <span className="cash-kpi-label">To‘lov usullari</span>
          </div>
          <div className="cash-methods">
            <div className="cash-method-row">
              <span className="cash-method-ico"><Banknote size={14} /></span>
              <span className="cash-method-name">Naqd</span>
              <span className="cash-method-sum">{fmtSum(totals.naqd)}</span>
            </div>
            <div className="cash-method-row">
              <span className="cash-method-ico"><CreditCard size={14} /></span>
              <span className="cash-method-name">Karta</span>
              <span className="cash-method-sum">{fmtSum(totals.karta)}</span>
            </div>
            <div className="cash-method-row">
              <span className="cash-method-ico"><ArrowRightLeft size={14} /></span>
              <span className="cash-method-name">O‘tkazma</span>
              <span className="cash-method-sum">{fmtSum(totals.bank)}</span>
            </div>
          </div>
        </div>

        <div className="cash-kpi cash-kpi-green">
          <div className="cash-kpi-top">
            <span className="cash-kpi-icon"><Wallet size={14} /></span>
            <span className="cash-kpi-label">Kassa qoldig‘i (korxonaga qoladi)</span>
          </div>
          <div className="cash-kpi-value">{fmtSum(kassaNet)}</div>
          <div className="cash-kpi-sub">
            <div>Tushum <b>{fmtSum(totals.total)}</b></div>
            <div>− ulush <span className="cash-kpi-minus">{fmtSum(staffCost)}</span></div>
            <div>− maosh (davomat bo‘yicha) <span className="cash-kpi-minus">{fmtSum(staffSalary)}</span></div>
            <div>Shu oy jami netto maosh <span style={{ fontSize: 11, color: '#64748b' }}>(Davomat sahifasi)</span>: <b>{fmtSum(monthSalaryTotal)}</b></div>
            <div style={{ fontSize: 11, color: '#64748b' }}>Maosh = oylik × (1 − soliq) ÷ ish kunlari × ishlagan kunlar</div>
            <div>Chegirma jami: <span className="cash-kpi-minus">{fmtSum(totals.chegirma)}</span></div>
          </div>
        </div>

        <div className="cash-kpi cash-kpi-red">
          <div className="cash-kpi-top">
            <span className="cash-kpi-icon"><Users size={14} /></span>
            <span className="cash-kpi-label">Qarzdorlar (to‘lanmaganlar soni)</span>
          </div>
          <div className="cash-kpi-value cash-kpi-value-sm">{debts.debtorCount}</div>
          <div className="cash-kpi-sub">
            to‘lanmagan bemor: {debts.debtorCount} ta · xizmat: {debts.count} ta · qisman to‘lagan: {debts.partialCount} · qarz: {fmtSum(debts.total)}
          </div>
        </div>
      </div>

      {/* Tabs row */}
      <div className="cash-tabs-wrap">
        <div className="cash-tabs">
          <button className={`cash-tab ${tab === 'tolanmagan' ? 'is-active' : ''}`} onClick={() => setTab('tolanmagan')}>
            To‘lanmagan
            {unpaidTab.length > 0 && <span className="cash-tab-badge">{unpaidTab.length}</span>}
          </button>
          <button className={`cash-tab ${tab === 'tarix' ? 'is-active' : ''}`} onClick={() => setTab('tarix')}>
            To‘lovlar tarixi
          </button>
          <button className={`cash-tab ${tab === 'hisoblashish' ? 'is-active' : ''}`} onClick={() => setTab('hisoblashish')}>
            Hisoblashish
          </button>
        </div>
        {(tab === 'tarix' || tab === 'tolanmagan') && (
          <div className="admin-search cash-search">
            <Search size={14} />
            <input placeholder="Bemor qidirish..." value={query}
              onChange={(e) => setQuery(e.target.value)} />
          </div>
        )}
      </div>

      {/* Tab panels */}
      {tab === 'hisoblashish' && (
        <HisoblashishPanel
          medicals={medicals}
          services={services}
          treatments={treatments}
          payments={payments}
        />
      )}

      {tab === 'tarix' && (
        <ReceiptsPanel payments={filteredHistory} />
      )}

      {tab === 'tolanmagan' && (
        <UnpaidPanel
          rows={unpaidTab}
          query={query}
          medicals={medicals}
          patients={patients}
          doctorFilter={debtDoctorFilter}
          onDoctorFilter={setDebtDoctorFilter}
          onPayAll={(rows) => setPayAll(rows)}
          onPayPartial={(r) => {
            const p = (r.patientId && patients.find((x) => x.id === r.patientId))
              || patients.find((x) => x.fullName === r.patient)
              || patients.find((x) => x.id === r.patient);
            const svcName = r.services[0] ?? '';
            // Laboratoriya qatorlari — id 'lab:<labId>' prefiksi bilan keladi.
            if (r.id.startsWith('lab:')) {
              setPayPrefill({
                patientId: p?.id,
                serviceName: svcName,
                amount: r.debt,
                labResultId: r.id.slice(4),
              });
              setOpen(true);
              return;
            }
            setPayPrefill(rowPrefill(r, p?.id));
            setOpen(true);
          }}
        />
      )}

      {payAll && (
        <PayAllModal
          rows={payAll}
          patients={patients}
          employees={employees}
          services={services}
          onClose={() => setPayAll(null)}
        />
      )}

      {open && (
        <PaymentModal
          key={payPrefill?.labResultId || (payPrefill?.treatmentId ? `${payPrefill.treatmentId}#${payPrefill.line ?? ''}` : 'new-payment')}
          onClose={() => { setOpen(false); setPayPrefill(null); }}
          onPaid={(p, group) => { setReceiptGroup(group); setReceiptPayment(p); }}
          patients={patients}
          services={services.filter((s) => !s.archived)}
          employees={employees}
          payments={payments}
          prefill={payPrefill ?? undefined}
        />
      )}

      {receiptPayment && (
        <ReceiptModal
          payment={receiptPayment}
          group={receiptGroup}
          promo={receiptPromo}
          onClose={() => setReceiptPayment(null)}
        />
      )}
    </div>
  );
}

/* ---------------- Hisoblashish panel ---------------- */
type HisobPeriod = 'daily' | 'monthly' | 'yearly';

function hisobRange(period: HisobPeriod, anchor: string): { from: string; to: string; label: string } {
  if (period === 'daily') return { from: anchor, to: anchor, label: anchor };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}`, label: anchor };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31`, label: anchor };
}

function HisoblashishPanel({
  medicals, services, treatments, payments,
}: {
  medicals: ReturnType<typeof useEmployees>;
  services: ReturnType<typeof useServices>;
  treatments: ReturnType<typeof useTreatments>;
  payments: Payment[];
}) {
  const today = new Date();
  const [period, setPeriod] = useState<HisobPeriod>('daily');
  const [dailyAnchor, setDailyAnchor] = useState(ymd(today));
  const [monthlyAnchor, setMonthlyAnchor] = useState(`${today.getFullYear()}-${pad(today.getMonth() + 1)}`);
  const [yearlyAnchor, setYearlyAnchor] = useState(String(today.getFullYear()));
  const anchor = period === 'daily' ? dailyAnchor : period === 'monthly' ? monthlyAnchor : yearlyAnchor;
  const { from, to, label } = useMemo(() => hisobRange(period, anchor), [period, anchor]);
  const [query, setQuery] = useState('');
  // Yangi: xodim-kesimi filtri va rol kesimi (barchasi birgalikda ishlaydi).
  const [filterEmpId, setFilterEmpId] = useState<string>('all');
  const [filterRole, setFilterRole] = useState<string>('all');
  const [showZero, setShowZero] = useState(false);

  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const assignments = useAssignments();
  const shareProducts = useTechProducts();
  const shareSale = useMemo(() => new Map(shareProducts.map((p) => [p.name, p.salePrice])), [shareProducts]);
  // Har bir roldagi hodimning BAJARGAN ishlari va ulushlari asosida davr daromadi.
  // Ulush BARCHA xodimlar bo'yicha qidiriladi: laborant/texnik "service" toifasida
  // bo'lishi mumkin — faqat "medical" bilan qidirilsa ularning ulushi 0 chiqardi.
  const allEmployees = useEmployees().filter((e) => !e.archived);
  const shareFor = useMemo(() => makeShareLookup(allEmployees, services, assignments), [allEmployees, services, assignments]);
  const labCtx = useMemo(() => makeLabContext(allEmployees, services, assignments, treatments as any), [allEmployees, services, assignments, treatments]);
  const payroll = usePayroll();
  const nurseJobs = useNurseJobs();
  const labTests = useLabTests();
  const statEarnRows = useStationaryEarnings();
  const ROLE_LABEL: Record<string, string> = {
    shifokor: 'Shifokor', stomatolog: 'Stomatolog', laborant: 'Laborant',
    hamshira: 'Hamshira', texnik: 'Texnik', registrator: 'Registrator',
    kassir: 'Kassir', admin: 'Admin', hodim: 'Hodim',
  };
  const SHARE_ROLES = new Set(['shifokor', 'stomatolog', 'laborant', 'texnik']);
  const ROLE_ORDER = ['shifokor', 'stomatolog', 'laborant', 'texnik'];

  // Statsionar to'lovlari ham /transactions ga income sifatida tushadi va
  // doctorId bilan yoziladi. Ularni davolash ulushidan chiqarib tashlamasak
  // statsionar IKKI MARTA hisoblanadi (bu yerda + /stationary/earnings da).
  const stationaryIds = useMemo(() => new Set(statEarnRows.map((r) => r.id)), [statEarnRows]);

  const staffEarnings = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = allEmployees.filter((e) => SHARE_ROLES.has(e.role ?? 'hodim')).map((e) => {
      // Barcha hisoblar ../earnings.ts dagi YAGONA formulalardan.
      const treat = treatShareFromPayments(payments, from, to, e.id, e.fullName, shareFor, stationaryIds, labCtx.ownColumnIds);
      const stat = attributeStationaryEarnings(statEarnRows, from, to, e.id, e.fullName);
      const lab = labWorkEarnings(payments, labTests, serviceByName, shareFor, from, to, e.id, e.fullName, labCtx);
      const labBonusPer = payroll[e.id]?.labBonus ?? defaultLabBonus(e.role);
      const labRef = labReferralBonus(labTests, from, to, e.id, e.fullName, labBonusPer, { treatments: treatments as any[], payments: payments });
      const nurse = nurseEarnings(nurseJobs, from, to, e.id, { payments: payments, nurseIds: labCtx.nurseIds, shareFor: shareFor });
      const tech = techShareFromPayments(payments, services, assignments, from, to, e.id, treatments, labCtx.texnikIds);
      const techBonusPer = payroll[e.id]?.techBonus ?? 0;
      const techRef = techReferralBonus(treatments, from, to, e.id, e.fullName, techBonusPer);
      const total = Math.round(treat.total + stat.total + lab.total + labRef.total + nurse.total + tech.total + techRef.total);
      let revenue = 0;
      for (const p of payments) {
        const did = p.doctorId, dn = p.doctorName;
        if (!(did === e.id || (dn && dn === e.fullName))) continue;
        const d = ymd(p.date);
        if (d < from || d > to) continue;
        revenue += Number(p.total) || 0;
      }
      // Laborant bajargan (qayd etilgan) tahlil to'lovlari — to'lov shifokor nomiga yozilgan bo'lsa ham
      // laborantning ish hajmi sifatida ko'rinadi (daromad bor-u "Kassa to'lovi" 0 bo'lib qolmasin).
      // (to'lov o'z nomiga yozilganlari yuqorida sanalgan — ikki marta qo'shilmaydi)
      const own = new Set(payments.filter((p) => p.doctorId === e.id || p.doctorName === e.fullName).map((p) => p.id));
      revenue += lab.rows.filter((r) => !own.has(r.id)).reduce((sum, r) => sum + r.price, 0);
      // "Kassa to'lovi" ostida: har xizmat summasi va shu xodimning ulush foizi.
      const labIdsPaid = new Set(lab.rows.map((r) => r.id));
      const shares = shareBreakdown(
        payments.filter((p) => (own.has(p.id) || labIdsPaid.has(p.id)) && ymd(p.date) >= from && ymd(p.date) <= to),
        treatments, services, shareSale, shareFor, e.fullName);
      const entries = shareEntries(
        payments.filter((p) => (own.has(p.id) || labIdsPaid.has(p.id)) && ymd(p.date) >= from && ymd(p.date) <= to),
        treatments, services, shareSale, shareFor, e.fullName) as unknown as Array<Omit<ShareEntry, "pct"> & { kind?: string; pct: number | null; share?: number }>;
      // Boshqa daromad manbalari ham alohida qator: texnik ulushi, bonuslar, hamshira ishi, statsionar yo'naltirish.
      const payById = new Map(payments.map((p) => [p.id, p]));
      const dts = (d: string) => { const t = Date.parse(`${d}T12:00:00`); return Number.isFinite(t) ? t : 0; };
      for (const r of tech.rows) {
        const pay = payById.get(r.paymentId);
        entries.push({ pid: `tx:${r.paymentId}`, ts: Number(pay?.date) || dts(r.date), patient: r.patientName || '', name: r.serviceName, paid: r.paid, pct: r.pct, share: r.share, kind: 'Texnik' });
      }
      for (const r of labRef.rows) {
        entries.push({ pid: `lr:${r.id}`, ts: dts(r.date), patient: r.patientName || '', name: `Lab yo'naltirish: ${r.testType}`, paid: r.paid ?? 0, pct: getLabRefPct(e.id), share: r.share, kind: 'Lab bonus' });
      }
      for (const r of techRef.rows) {
        entries.push({ pid: `tb:${r.id}`, ts: dts(r.date), patient: r.patientName || '', name: `Texnikka yo'naltirish: ${r.service}`, paid: 0, pct: null, share: techBonusPer, kind: 'Tex. bonus' });
      }
      for (const r of nurse.rows) {
        entries.push({ pid: `ns:${r.date}:${r.serviceName}:${r.patientName}`, ts: dts(r.date), patient: r.patientName || '', name: r.serviceName, paid: 0, pct: null, share: r.amount, kind: 'Hamshira ishi' });
      }
      for (const srec of stat.records as any[]) {
        const isRef = (!!e.id && srec.referrerId === e.id) || srec.referrerName === e.fullName;
        if (!isRef) continue;
        const totalAmt = Math.max(0, Math.round(srec.days * srec.dailyPrice));
        const gross = Math.round((totalAmt * srec.doctorSharePercent) / 100);
        const refPay = Math.min(gross, Math.max(0, Math.round(srec.referrerAmount)));
        if (refPay <= 0) continue;
        entries.push({ pid: `sr:${srec.id}`, ts: dts(srec.effectiveDate || srec.admitDate), patient: srec.patientName || '', name: `Statsionar yo'naltirish — ${srec.department || ''} (${srec.days} kun)`, paid: totalAmt, pct: null, share: refPay, kind: "Statsionar (yo'nalt.)" });
      }
      entries.sort((a, b) => b.ts - a.ts);
      return {
        id: e.id, name: e.fullName, role: e.role ?? 'hodim',
        revenue, shares, entries,
        treat: Math.round(treat.total), treatCount: treat.count,
        statAttending: Math.round(stat.attendingNet),
        statReferrer: Math.round(stat.referrerPay),
        stat: Math.round(stat.total),
        lab: Math.round(lab.total), labCount: lab.count,
        labBonus: Math.round(labRef.total), labRefCount: labRef.count,
        nurse: Math.round(nurse.total), nurseCount: nurse.count,
        tech: Math.round(tech.total), techCount: tech.count,
        techBonus: Math.round(techRef.total), techRefCount: techRef.count,
        total,
      };
    }).filter((r) => {
      if (filterEmpId !== 'all' && r.id !== filterEmpId) return false;
      if (filterRole !== 'all' && r.role !== filterRole) return false;
      if (!showZero && r.total <= 0 && r.revenue <= 0) return false;
      if (q && !r.name.toLowerCase().includes(q) && !(ROLE_LABEL[r.role] ?? r.role).toLowerCase().includes(q)) return false;
      return true;
    });
    rows.sort((a, b) => {
      const ra = ROLE_ORDER.indexOf(a.role); const rb = ROLE_ORDER.indexOf(b.role);
      const oa = ra < 0 ? 99 : ra; const ob = rb < 0 ? 99 : rb;
      if (oa !== ob) return oa - ob;
      return b.total - a.total;
    });
    const grand = rows.reduce((acc, r) => ({
      revenue: acc.revenue + r.revenue,
      treat: acc.treat + r.treat,
      statAttending: acc.statAttending + r.statAttending,
      statReferrer: acc.statReferrer + r.statReferrer,
      lab: acc.lab + r.lab,
      labBonus: acc.labBonus + r.labBonus,
      nurse: acc.nurse + r.nurse,
      tech: acc.tech + r.tech,
      techBonus: acc.techBonus + r.techBonus,
      total: acc.total + r.total,
    }), { revenue: 0, treat: 0, statAttending: 0, statReferrer: 0, lab: 0, labBonus: 0, nurse: 0, tech: 0, techBonus: 0, total: 0 });
    return { rows, grand };
  }, [allEmployees, payroll, payments, statEarnRows, stationaryIds, labTests, nurseJobs, services, assignments, serviceByName, shareFor, labCtx, treatments, from, to, query, filterEmpId, filterRole, showZero, shareSale]);

  // Hodimlar daromadi jadvali — to'lov qatorlari bo'yicha sahifalash (20/30/50).
  const earnFlat = useMemo(
    () => staffEarnings.rows.flatMap((r) => (r.entries.length ? r.entries.map((x, i) => ({ r, x, i })) : [{ r, x: null as any, i: 0 }])),
    [staffEarnings],
  );
  const earnPg = usePagination(earnFlat, [from, to, query, filterEmpId, filterRole, showZero], 20);


  // Tanlangan xodim uchun kun bo'yicha batafsil daromad (filterEmpId='all' bo'lsa yo'q).
  const dailyBreakdown = useMemo(() => {
    if (filterEmpId === 'all') return [] as Array<{ day: string; treat: number; statAttending: number; statReferrer: number; lab: number; labBonus: number; nurse: number; tech: number; techBonus: number; total: number }>;
    const emp = allEmployees.find((x) => x.id === filterEmpId);
    if (!emp) return [];
    const dates: string[] = [];
    const start = new Date(from); const end = new Date(to);
    for (let d = new Date(start); d.getTime() <= end.getTime(); d.setDate(d.getDate() + 1)) {
      dates.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    }
    const bonusPer = payroll[emp.id]?.labBonus ?? defaultLabBonus(emp.role);
    const techBonusPer = payroll[emp.id]?.techBonus ?? 0;
    return dates.map((day) => {
      const t = treatShareFromPayments(payments, day, day, emp.id, emp.fullName, shareFor, stationaryIds, labCtx.ownColumnIds);
      const st = attributeStationaryEarnings(statEarnRows, day, day, emp.id, emp.fullName);
      const lb = labWorkEarnings(payments, labTests, serviceByName, shareFor, day, day, emp.id, emp.fullName, labCtx);
      const lr = labReferralBonus(labTests, day, day, emp.id, emp.fullName, bonusPer, { treatments: treatments as any[], payments: payments });
      const nu = nurseEarnings(nurseJobs, day, day, emp.id, { payments: payments, nurseIds: labCtx.nurseIds, shareFor: shareFor });
      const te = techShareFromPayments(payments, services, assignments, day, day, emp.id, treatments, labCtx.texnikIds);
      const tr = techReferralBonus(treatments, day, day, emp.id, emp.fullName, techBonusPer);
      const total = t.total + st.total + lb.total + lr.total + nu.total + te.total + tr.total;
      return { day,
        treat: Math.round(t.total),
        statAttending: Math.round(st.attendingNet),
        statReferrer: Math.round(st.referrerPay),
        lab: Math.round(lb.total), labBonus: Math.round(lr.total),
        nurse: Math.round(nu.total), tech: Math.round(te.total),
        techBonus: Math.round(tr.total),
        total: Math.round(total) };
    }).filter((r) => r.total > 0);
  }, [filterEmpId, from, to, allEmployees, payroll, payments, services, assignments, serviceByName, shareFor, labCtx, stationaryIds, statEarnRows, labTests, nurseJobs, treatments]);

  const selectedEmp = filterEmpId !== 'all' ? allEmployees.find((x) => x.id === filterEmpId) : undefined;
  const dailyGrand = dailyBreakdown.reduce((a, r) => ({
    treat: a.treat + r.treat,
    statAttending: a.statAttending + r.statAttending,
    statReferrer: a.statReferrer + r.statReferrer,
    lab: a.lab + r.lab,
    labBonus: a.labBonus + r.labBonus,
    nurse: a.nurse + r.nurse,
    tech: a.tech + r.tech,
    techBonus: a.techBonus + r.techBonus,
    total: a.total + r.total,
  }), { treat: 0, statAttending: 0, statReferrer: 0, lab: 0, labBonus: 0, nurse: 0, tech: 0, techBonus: 0, total: 0 });

  // Davr ichidagi to'lovlar KPI-lari (yuqoridagi mini-kartalar uchun).
  const totals = useMemo(() => {
    const q = query.trim().toLowerCase();
    let xizmat = 0, daromad = 0, chegirma = 0;
    for (const p of payments) {
      const d = ymd(p.date);
      if (d < from || d > to) continue;
      if (q) {
        const hay = `${p.doctorName ?? ''} ${p.patientName ?? ''} ${p.serviceName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      xizmat += 1;
      daromad += p.total;
      chegirma += (p.discount || 0);
    }
    return { xizmat, daromad, chegirma };
  }, [payments, from, to, query]);

  const periodLabel = period === 'daily' ? `Kunlik — ${label}`
    : period === 'monthly' ? `Oylik — ${label}`
    : `Yillik — ${label}`;

  return (
    <>
      <div className="hisob-head">
        <div style={{ display: 'flex', gap: 4 }}>
          {(['daily','monthly','yearly'] as const).map((p) => (
            <button key={p}
              className={`admin-btn ${period === p ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
              onClick={() => setPeriod(p)}>
              {p === 'daily' ? 'Kunlik' : p === 'monthly' ? 'Oylik' : 'Yillik'}
            </button>
          ))}
        </div>
        {period === 'daily' && (
          <CalendarField className="admin-input" value={dailyAnchor}
            onChange={(v) => setDailyAnchor(v || ymd(today))} />
        )}
        {period === 'monthly' && (
          <CalendarField className="admin-input" mode="month" value={monthlyAnchor}
            onChange={(v) => setMonthlyAnchor(v || `${today.getFullYear()}-${pad(today.getMonth()+1)}`)} />
        )}
        {period === 'yearly' && (
          <input className="admin-input" type="number" min={2000} max={2100} value={yearlyAnchor}
            style={{ width: 120 }}
            onChange={(e) => setYearlyAnchor(e.target.value || String(today.getFullYear()))} />
        )}
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          <select className="admin-input" value={filterRole}
            onChange={(e) => { setFilterRole(e.target.value); setFilterEmpId('all'); }}
            style={{ minWidth: 140 }}>
            <option value="all">Barcha rollar</option>
            {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
          </select>
          <select className="admin-input" value={filterEmpId}
            onChange={(e) => setFilterEmpId(e.target.value)}
            style={{ minWidth: 220 }}>
            <option value="all">Barcha hodimlar</option>
            {allEmployees
              .filter((e) => SHARE_ROLES.has(e.role ?? 'hodim') && (filterRole === 'all' || (e.role ?? 'hodim') === filterRole))
              .sort((a, b) => a.fullName.localeCompare(b.fullName))
              .map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />
            0 daromadlilarni ko'rsat
          </label>
          <div className="admin-search" style={{ minWidth: 220 }}>
            <Search size={14} />
            <input placeholder="Qidirish..." value={query}
              onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="cash-mini-kpis">
        <div className="cash-mini">
          <div className="cash-mini-top"><Hash size={13} /><small>To‘lovlar soni</small></div>
          <strong className="cash-mini-val">{totals.xizmat}</strong>
        </div>
        <div className="cash-mini cash-mini-income">
          <div className="cash-mini-top"><Wallet size={13} /><small>Jami to‘lovlar</small></div>
          <strong className="cash-mini-val">{fmtSum(totals.daromad)}</strong>
        </div>
        <div className="cash-mini">
          <div className="cash-mini-top"><Percent size={13} /><small>Chegirma</small></div>
          <strong className="cash-mini-val">{fmtSum(totals.chegirma)}</strong>
        </div>
        <div className="cash-mini cash-mini-pending">
          <div className="cash-mini-top"><Receipt size={13} /><small>{filterEmpId === 'all' ? "Hodimlarning kunlik umumiy daromadi" : "Hodimning kunlik umumiy daromadi"}</small></div>
          <strong className="cash-mini-val">{fmtSum(staffEarnings.grand.total)}</strong>
        </div>
      </div>

      <section className="cash-panel" style={{ marginBottom: 14 }}>
        <div className="cash-panel-head" style={{ gap: 12, flexWrap: 'wrap' }}>
          <h3>Hodimlar daromadi — {periodLabel} (yagona manba: kassa to'lovlari)</h3>
          <small style={{ marginLeft: 'auto' }}>{staffEarnings.rows.length} ta hodim · jami {fmtSum(staffEarnings.grand.total)}</small>
        </div>
        <div className="cash-table-wrap">
          <table className="cash-table" style={{ background: '#fff', color: '#0f172a', borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
            <thead>
              <tr>
                {['Hodim', 'Xizmat', 'Sana va vaqt', 'Bemor', "Kassa to'lovi", 'Ulush turi', 'Ulush %', 'Ulush summasi'].map((h, k) => (
                  <th key={h} className={k >= 4 && k !== 5 ? 'cash-num' : ''} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 700, fontSize: 12, padding: '10px 8px', borderBottom: '2px solid #cbd5e1', whiteSpace: 'nowrap', textAlign: k >= 4 && k !== 5 ? 'right' : 'left' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {staffEarnings.rows.length === 0 && (
                <tr><td colSpan={8} className="cash-empty">Bu davrda daromad yo'q</td></tr>
              )}
              {earnPg.pageRows.map(({ r, x, i }) => {
                const cellS: React.CSSProperties = { background: '#fff', color: '#0f172a', padding: '10px 8px', borderBottom: '1px solid #e2e8f0', fontSize: 13, verticalAlign: 'top' };
                const blue: React.CSSProperties = { ...cellS, color: '#1d4ed8', fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap' };
                if (!x) {
                  return (
                    <tr key={r.id}>
                      <td style={{ ...cellS, fontWeight: 600 }}>{r.name}</td>
                      <td style={{ ...cellS, color: '#64748b' }} colSpan={3}>Bonus / oylik ulush (kassa to'lovisiz)</td>
                      <td style={blue}>—</td><td style={cellS}></td><td style={blue}>—</td>
                      <td style={blue}>{fmtSum(r.total)}</td>
                    </tr>
                  );
                }
                {
                  const share = x.share ?? (x.paid * (x.pct ?? 0)) / 100;
                  const kindLabel = x.kind ?? (r.role === 'laborant' ? 'Laboratoriya' : r.role === 'texnik' ? 'Texnik' : /^Statsionar/i.test(x.name) ? 'Statsionar' : 'Davolash');
                  return (
                    <tr key={`${r.id}|${x.pid}|${i}`}>
                      <td style={{ ...cellS, fontWeight: 600, whiteSpace: 'nowrap' }}>{r.name}</td>
                      <td style={{ ...cellS, minWidth: 150 }}>{x.name}</td>
                      <td style={cellS}>{fmtDateTime(x.ts)}</td>
                      <td style={cellS}>{x.patient || '—'}</td>
                      <td style={blue}>{x.paid > 0 ? fmtSum(x.paid) : '—'}</td>
                      <td style={cellS}>{kindLabel}</td>
                      <td style={blue}>{x.pct === null || x.pct === undefined ? '—' : `${x.pct}%`}</td>
                      <td style={{ ...blue, fontSize: 14 }}>{fmtSum(share)}</td>
                    </tr>
                  );
                }
              })}
            </tbody>
            {staffEarnings.rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={4} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 700, padding: '12px', borderTop: '2px solid #cbd5e1' }}>Jami</td>
                  <td style={{ background: '#f1f5f9', color: '#1d4ed8', fontWeight: 700, padding: '12px', borderTop: '2px solid #cbd5e1', textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtSum(totals.daromad)}</td>
                  <td colSpan={2} style={{ background: '#f1f5f9', borderTop: '2px solid #cbd5e1' }}></td>
                  <td style={{ background: '#f1f5f9', color: '#1d4ed8', fontWeight: 800, fontSize: 14, padding: '12px', borderTop: '2px solid #cbd5e1', textAlign: 'right', whiteSpace: 'nowrap' }}>{fmtSum(staffEarnings.grand.total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
          <TablePagination {...earnPg} sizes={[20, 30, 50]} />
        </div>
      </section>

      {selectedEmp && dailyBreakdown.length > 0 && (
        <section className="cash-panel" style={{ marginBottom: 14 }}>
          <div className="cash-panel-head" style={{ gap: 12, flexWrap: 'wrap' }}>
            <h3>{selectedEmp.fullName} — kunlik daromad tafsiloti ({periodLabel})</h3>
            <small style={{ marginLeft: 'auto' }}>{dailyBreakdown.length} kun · jami {fmtSum(dailyGrand.total)}</small>
          </div>
          <div className="cash-table-wrap">
            <table className="cash-table">
              <thead>
                <tr>
                  <th>Sana</th>
                  <th className="cash-num">Davolash</th>
                  <th className="cash-num">Statsionar (davolash)</th>
                  <th className="cash-num">Statsionar (yo'nalt.)</th>
                  <th className="cash-num">Laboratoriya</th>
                  <th className="cash-num">Lab bonus</th>
                  <th className="cash-num">Texnik</th>
                  <th className="cash-num">Tex. bonus</th>
                  <th className="cash-num">Kunlik jami</th>
                </tr>
              </thead>
              <tbody>
                {dailyBreakdown.map((r) => (
                  <tr key={r.day}>
                    <td className="cash-cell-wrap"><strong>{r.day}</strong></td>
                    <td className="cash-num cash-nowrap">{r.treat > 0 ? fmtSum(r.treat) : '—'}</td>
                    <td className="cash-num cash-nowrap">{r.statAttending > 0 ? fmtSum(r.statAttending) : '—'}</td>
                    <td className="cash-num cash-nowrap">{r.statReferrer > 0 ? fmtSum(r.statReferrer) : '—'}</td>
                    <td className="cash-num cash-nowrap">{r.lab > 0 ? fmtSum(r.lab) : '—'}</td>
                    <td className="cash-num cash-nowrap">{r.labBonus > 0 ? fmtSum(r.labBonus) : '—'}</td>
                    <td className="cash-num cash-nowrap">{r.tech > 0 ? fmtSum(r.tech) : '—'}</td>
                    <td className="cash-num cash-nowrap">{r.techBonus > 0 ? fmtSum(r.techBonus) : '—'}</td>
                    <td className="cash-num cash-commission cash-nowrap"><strong>{fmtSum(r.total)}</strong></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Jami</td>
                  <td className="cash-num cash-nowrap">{fmtSum(dailyGrand.treat)}</td>
                  <td className="cash-num cash-nowrap">{fmtSum(dailyGrand.statAttending)}</td>
                  <td className="cash-num cash-nowrap">{fmtSum(dailyGrand.statReferrer)}</td>
                  <td className="cash-num cash-nowrap">{fmtSum(dailyGrand.lab)}</td>
                  <td className="cash-num cash-nowrap">{fmtSum(dailyGrand.labBonus)}</td>
                  <td className="cash-num cash-nowrap">{fmtSum(dailyGrand.tech)}</td>
                  <td className="cash-num cash-nowrap">{fmtSum(dailyGrand.techBonus)}</td>
                  <td className="cash-num cash-commission cash-nowrap"><strong>{fmtSum(dailyGrand.total)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {selectedEmp && dailyBreakdown.length === 0 && (
        <section className="cash-panel" style={{ marginBottom: 14, padding: 24, color: '#64748b', textAlign: 'center' }}>
          <strong>{selectedEmp.fullName}</strong>{' — '} tanlangan davrda daromad yozuvi yo'q.
        </section>
      )}

    </>
  );
}

/* ---------------- Unpaid panel ---------------- */
const AVATAR_PALETTE = [
  { bg: 'linear-gradient(135deg,#fde68a,#f59e0b)', fg: '#78350f' }, // amber
  { bg: 'linear-gradient(135deg,#fecaca,#ef4444)', fg: '#7f1d1d' }, // red
  { bg: 'linear-gradient(135deg,#c7d2fe,#6366f1)', fg: '#312e81' }, // indigo
  { bg: 'linear-gradient(135deg,#a7f3d0,#10b981)', fg: '#064e3b' }, // green
  { bg: 'linear-gradient(135deg,#bfdbfe,#3b82f6)', fg: '#1e3a8a' }, // blue
  { bg: 'linear-gradient(135deg,#fbcfe8,#ec4899)', fg: '#831843' }, // pink
  { bg: 'linear-gradient(135deg,#ddd6fe,#8b5cf6)', fg: '#4c1d95' }, // violet
  { bg: 'linear-gradient(135deg,#fed7aa,#f97316)', fg: '#7c2d12' }, // orange
];

function avatarStyle(name: string): React.CSSProperties {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  const p = AVATAR_PALETTE[h % AVATAR_PALETTE.length];
  return { background: p.bg, color: p.fg };
}

type UnpaidRow = {
  id: string; patient: string; patientId?: string; doctor: string; date: string; services: string[];
  amount: number; paid: number; debt: number; overdue: boolean;
  // Davolash xizmati qatori: qaysi davolash va qaysi qator (serviceId | 'tech' | 'all').
  treatmentId?: string; line?: string; serviceId?: string;
  serviceNames?: string[]; // to'lov yozuvidagi xizmat nomlari (narxsiz)
  note?: string;
  // Bitta to'lov yozuvi ichidagi xizmatlar (o'zi + yo'naltirilgan) va davolashlar bo'yicha qismlar.
  items?: PayItem[];
  parts?: PayPart[];
};
type PayItem = { name: string; qty: number; amount: number; referral?: boolean };
type PayPart = { treatmentId: string; doctor: string; serviceId?: string; serviceNames: string[]; debt: number; referral?: boolean };

/* ---------------- Receipts (chek) panel ---------------- */
const CLINIC_NAME = 'SSD KLINIKA';
const CLINIC_SUB  = 'Sirius Stoma Dent Diagnostika markazi';

function ReceiptsPanel({
  payments,
}: {
  payments: Payment[];
}) {
  const promos = usePromoCodes();
  const promoByPayment = useMemo(() => {
    const m = new Map<string, PromoCode>();
    for (const c of promos) if (c.paymentId) m.set(c.paymentId, c);
    return m;
  }, [promos]);
  const [viewId, setViewId] = useState<string | null>(null);
  const viewing = payments.find((p) => p.id === viewId) || null;

  const [pageSize, setPageSize] = useState<number>(15);
  const [page, setPage] = useState<number>(1);
  const totalPages = Math.max(1, Math.ceil(payments.length / pageSize));
  useEffect(() => { if (page > totalPages) setPage(1); }, [page, totalPages]);
  useEffect(() => { setPage(1); }, [pageSize, payments.length]);
  const pageStart = (page - 1) * pageSize;
  const pageRows = payments.slice(pageStart, pageStart + pageSize);

  return (
    <section className="cash-panel">
      <div className="cash-panel-head">
        <h3>To‘lovlar tarixi</h3>
        <small>{payments.length} ta yozuv</small>
      </div>
      <div className="cash-table-wrap">
        <table className="cash-table">
          <thead>
            <tr>
              <th>Sana</th>
              <th>Bemor</th>
              <th>Xizmat</th>
              <th>Shifokor</th>
              <th className="cash-numl">Jami summa</th>
              <th className="cash-numl">Chegirma</th>
              <th className="cash-numl">To‘langan summa</th>
              <th>Usul</th>
              <th>Promo</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 && (
              <tr><td colSpan={9} className="cash-empty">To‘lovlar yo‘q</td></tr>
            )}
            {pageRows.map((p) => {
              const promo = promoByPayment.get(p.id);
              return (
                <tr key={p.id}>
                  <td className="cash-muted">{fmtDateTime(p.date)}</td>
                  <td>{p.patientName || '—'}</td>
                  <td>{p.serviceName || '—'}</td>
                  <td>{p.doctorName || '—'}</td>
                  <td className="cash-numl">{fmtSum(p.amount)}</td>
                  <td className="cash-numl cash-discount">{p.discount > 0 ? `− ${fmtSum(p.discount)}` : '—'}</td>
                  <td className="cash-numl cash-total">{fmtSum(p.total)}</td>
                  <td><span className={`cash-chip chip-${p.method}`}>{methodLabel[p.method]}</span></td>
                  <td>{promo ? <code style={{ color: '#1e40af', fontWeight: 700 }}>{promo.code}</code> : '—'}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                      <button className="cash-icon-btn" title="Chop etish" onClick={() => setViewId(p.id)}>
                        <Printer size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {payments.length > 0 && (
        <div className="cash-pagination">
          <div className="cash-page-size">
            <span>Sahifada:</span>
            {[15, 30, 50].map((n) => (
              <button
                key={n}
                className={pageSize === n ? 'is-active' : ''}
                onClick={() => setPageSize(n)}
              >{n}</button>
            ))}
          </div>
          <div className="cash-page-info">
            {pageStart + 1}–{Math.min(pageStart + pageSize, payments.length)} / {payments.length}
          </div>
          <div className="cash-page-nav">
            <button onClick={() => setPage(1)} disabled={page === 1}>«</button>
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>‹</button>
            <span>{page} / {totalPages}</span>
            <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>›</button>
            <button onClick={() => setPage(totalPages)} disabled={page === totalPages}>»</button>
          </div>
        </div>
      )}

      {viewing && (
        <ReceiptModal
          payment={viewing}
          promo={promoByPayment.get(viewing.id) ?? null}
          onClose={() => setViewId(null)}
        />
      )}
    </section>
  );
}

/* To'lov yozuvidagi xizmatlar jadvali: o'z xizmatlari, yo'naltirilgan xizmatlar, jami. */
function PayItemsTable({ items }: { items: PayItem[] }) {
  const own = items.filter((it) => !it.referral);
  const ref = items.filter((it) => it.referral);
  const total = items.reduce((s, it) => s + it.amount, 0);
  const row = (it: PayItem, k: number) => (
    <tr key={k}>
      <td>{it.name}</td>
      <td className="pit-num">{it.qty}</td>
      <td className="pit-num">{fmtSum(it.amount / Math.max(1, it.qty))}</td>
      <td className="pit-num"><b>{fmtSum(it.amount)}</b></td>
    </tr>
  );
  return (
    <table className="pay-items-table">
      <thead><tr><th>Xizmat</th><th className="pit-num">Soni</th><th className="pit-num">Narxi</th><th className="pit-num">Summa</th></tr></thead>
      <tbody>
        {own.length > 0 && <tr className="pit-sec"><td colSpan={4}>Xizmatlar</td></tr>}
        {own.map(row)}
        {ref.length > 0 && <tr className="pit-sec"><td colSpan={4}>Yo'naltirilgan xizmatlar</td></tr>}
        {ref.map(row)}
      </tbody>
      <tfoot><tr><td colSpan={3}>Jami</td><td className="pit-num">{fmtSum(total)}</td></tr></tfoot>
    </table>
  );
}

function ReceiptModal({
  payment, group, promo, onClose,
}: {
  payment: Payment;
  group?: Payment[];
  promo: PromoCode | null;
  onClose: () => void;
}) {
  const contact = useContactSettings();
  const logo = contact.logoEnabled !== false ? contact.logoDataUrl : undefined;
  const patients = usePatients();
  const patient = patients.find((x) => x.id === payment.patientId);
  // To'lovga bog'langan davolashning texnik qismi (chekda ko'rsatish uchun)
  const treatments = useTreatments();
  const stationary = useStationary();
  const techProducts = useTechProducts();
  const techSale = useMemo(() => new Map(techProducts.map((p) => [p.name, p.salePrice])), [techProducts]);
  const tr = payment.treatmentId ? treatments.find((t) => t.id === payment.treatmentId) : undefined;
  // Texnik mahsulotlar chekda faqat eski (butun davolash) to'lovida yoki texnik qator to'lovida.
  const techProdLines = (tr?.techOrderEnabled && (!payment.line || payment.line === 'all' || payment.line === 'tech') ? (tr.techOrderItems ?? []) : [])
    .map((it) => ({ name: it.name, qty: it.qty, amount: (Number(it.qty) || 0) * (techSale.get(it.name) ?? 0) }));
  const techProdTotal = techProdLines.reduce((s, l) => s + l.amount, 0);
  const hasTech = techProdTotal > 0;
  const serviceAmount = payment.line === 'tech' ? 0 : (hasTech && tr ? (tr.amount ?? payment.amount) : payment.amount);
  // Chek — bitta to'lov yozuvi: barcha xizmatlar (nomi, soni, summasi), yo'naltirilganlar alohida, pastda jami.
  const catalog = useServices();
  const grp = group && group.length ? group : [payment];
  const grpItems = grp.map((pp) => {
    const t = pp.treatmentId ? treatments.find((x) => x.id === pp.treatmentId) : undefined;
    if (!t || pp.line) return null;
    return treatmentLines(t, catalog, techSale).map((l) => ({ name: l.name, qty: l.qty, amount: l.amount, referral: !!t.kind }));
  });
  const itemized = grpItems.every((x) => x && x.length > 0);
  const items = itemized ? grpItems.flatMap((x) => x ?? []) : [];
  const itemsTotal = items.reduce((s, it) => s + it.amount, 0);
  const grpPaid = grp.reduce((s, pp) => s + (Number(pp.total) || 0), 0);
  const grpDiscount = grp.reduce((s, pp) => s + Math.max(0, (pp.discount || 0) - (pp.usedPromoAmount || 0)), 0);
  const grpDoctors = [...new Set(grp.map((pp) => pp.doctorName).filter(Boolean))].join(', ');
  function print() {
    const node = document.getElementById('chek-print-area');
    if (!node) return;
    const w = window.open('', '_blank', 'width=360,height=640');
    if (!w) return;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Chek — ${payment.patientName}</title>
      <style>${receiptPrintCss}</style></head><body><div class="chek">${node.innerHTML}</div>
      <script>window.onload=()=>{setTimeout(()=>{window.print();},150);};window.onafterprint=()=>window.close();<\/script>
      </body></html>`);
    w.document.close();
    w.focus();
  }

  return (
    <div className="chek-backdrop" onClick={onClose}>
      <div className="chek-center" onClick={(e) => e.stopPropagation()}>
        <button className="chek-close" onClick={onClose} aria-label="Yopish"><X size={14} /></button>
        <div className="chek" id="chek-print-area-wrap">
          <div id="chek-print-area">
            <div className="chek-head">
              {logo && <img src={logo} alt="logo" className="chek-logo" />}
              <div className="chek-clinic">SSD KLINIKA</div>
              <div className="chek-clinic-sub">{CLINIC_SUB}</div>
            </div>
            <div className="chek-divider double" />
            <div className="chek-title">TO‘LOV CHEKI</div>
            <div className="chek-receipt-no">
              № {(payment.receiptId ?? payment.id).slice(-8).toUpperCase()} · {fmtDateTime(payment.date)}
            </div>
            <div className="chek-divider" />
            <dl className="chek-rows">
              <div><dt>Bemor</dt><dd>{payment.patientName || '—'}</dd></div>
              {patient?.phone && <div><dt>Telefon</dt><dd>{patient.phone}</dd></div>}
              <div><dt>{grp.length > 1 ? 'Xodimlar' : 'Shifokor'}</dt><dd>{grpDoctors || payment.doctorName || '—'}</dd></div>
              {!itemized && <div><dt>Xizmat</dt><dd>{payment.serviceName || '—'}</dd></div>}
            </dl>
            <div className="chek-divider" />
            {itemized ? (
              <dl className="chek-rows">
                {items.some((it) => !it.referral) && <div className="chek-sub-row"><dt><b>Xizmatlar</b></dt><dd /></div>}
                {items.filter((it) => !it.referral).map((it, k) => (
                  <div key={`o-${k}`}><dt>{it.name} × {it.qty}</dt><dd>{fmtSum(it.amount)}</dd></div>
                ))}
                {items.some((it) => it.referral) && <div className="chek-sub-row"><dt><b>Yo'naltirilgan xizmatlar</b></dt><dd /></div>}
                {items.filter((it) => it.referral).map((it, k) => (
                  <div key={`r-${k}`}><dt>{it.name} × {it.qty}</dt><dd>{fmtSum(it.amount)}</dd></div>
                ))}
                <div className="chek-items-total"><dt>Xizmatlar jami</dt><dd>{fmtSum(itemsTotal)}</dd></div>
                {grpDiscount > 0 && <div className="chek-discount"><dt>Chegirma</dt><dd>− {fmtSum(grpDiscount)}</dd></div>}
                {payment.usedPromoCode && (payment.usedPromoAmount || 0) > 0 && (
                  <div className="chek-discount"><dt>Promo ({payment.usedPromoCode})</dt><dd>− {fmtSum(payment.usedPromoAmount!)}</dd></div>
                )}
                <div><dt>To‘lov usuli</dt><dd>{methodLabel[payment.method]}</dd></div>
              </dl>
            ) : (
            <dl className="chek-rows">
              <div><dt>Xizmat summasi</dt><dd>{fmtSum(serviceAmount)}</dd></div>
              {techProdLines.map((l) => (
                <div key={`p-${l.name}`} className="chek-sub-row"><dt>• {l.name} × {l.qty}</dt><dd>{fmtSum(l.amount)}</dd></div>
              ))}
              {techProdTotal > 0 && (
                <div><dt>Texnik mahsulot</dt><dd>{fmtSum(techProdTotal)}</dd></div>
              )}
              {(payment.discount - (payment.usedPromoAmount || 0)) > 0 && (
                <div className="chek-discount">
                  <dt>Chegirma</dt><dd>− {fmtSum(payment.discount - (payment.usedPromoAmount || 0))}</dd>
                </div>
              )}
              {payment.usedPromoCode && (payment.usedPromoAmount || 0) > 0 && (
                <div className="chek-discount">
                  <dt>Promo ({payment.usedPromoCode})</dt><dd>− {fmtSum(payment.usedPromoAmount!)}</dd>
                </div>
              )}
              <div><dt>To‘lov usuli</dt><dd>{methodLabel[payment.method]}</dd></div>
            </dl>
            )}
            <div className="chek-divider" />
            <div className="chek-total">
              <span>JAMI TO‘LANGAN</span>
              <strong>{fmtSum(grpPaid)}</strong>
            </div>
            {promo && (
              <>
                <div className="chek-cut">✂ — — — — — — — — — —</div>
                <div className="chek-promo">
                  <div className="chek-promo-label">🎁 SOVGʻA PROMO-KOD</div>
                  <div className="chek-promo-code">{promo.code}</div>
                  <div className="chek-promo-amount">−{fmtSum(promo.amount)} chegirma</div>
                  <div className="chek-promo-meta chek-promo-expiry">
                    Amal muddati: <strong>{new Date(promo.expiresAt).toLocaleDateString('ru-RU')}</strong> gacha
                  </div>
                </div>
              </>
            )}
            {payment.note && (
              <>
                <div className="chek-divider" />
                <div className="chek-note">Izoh: {payment.note}</div>
              </>
            )}
            <div className="chek-divider double" />
            <div className="chek-foot">
              <div className="chek-foot-thanks">Tashrifingiz uchun rahmat!</div>
              {contact.socials?.[0]?.url && (
                <div className="chek-foot-meta">
                  {contact.socials.slice(0, 2).map((s) => s.handle).join(' · ')}
                </div>
              )}
              <div className="chek-foot-ts">Chop etilgan: {new Date().toLocaleString('ru-RU')}</div>
            </div>
          </div>
        </div>
        <button className="chek-print-btn" onClick={print}>
          <Printer size={14} /> Chop etish
        </button>
      </div>
    </div>
  );
}

const receiptPrintCss = `
@page { size: 80mm auto; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 9pt; line-height: 1.28; }
.chek { width: 72mm; margin: 0 auto; padding: 2.5mm; box-sizing: border-box; font-size: 9pt; }
.chek * { font-size: 9pt; }
.chek-head { text-align: center; }
.chek-logo { display: block; margin: 0 auto 2px; max-width: 42mm; max-height: 14mm; object-fit: contain; }
.chek-clinic { font-weight: 900; letter-spacing: .1em; font-size: 12pt; }
.chek-clinic-sub { font-weight: 600; margin-top: 1px; }
.chek-clinic-meta { margin-top: 1px; }
.chek-divider { border-top: 1px dashed #000; margin: 3px 0; }
.chek-divider.double { border-top: 2px solid #000; border-bottom: 1px dashed #000; height: 2px; margin: 4px 0; padding-top: 2px; }
.chek-title { text-align: center; font-weight: 900; letter-spacing: .22em; margin: 1px 0; font-size: 10pt; }
.chek-title * { font-size: 10pt; }
.chek-receipt-no { text-align: center; margin-bottom: 1px; }
.chek-rows { margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }
.chek-rows > div { display: flex; justify-content: space-between; gap: 6px; align-items: baseline; }
.chek-rows dt { margin: 0; }
.chek-rows dd { margin: 0; text-align: right; font-weight: 700; max-width: 55%; word-break: break-word; }
.chek-discount dd { color: #000; }
.chek-items-total { border-top: 1px dashed #000; padding-top: 3px; font-weight: 700; }
.chek-sub-row dt, .chek-sub-row dd { font-size: 8pt; font-weight: 400; color: #333; padding-left: 4px; }
.chek-total { display: flex; justify-content: space-between; align-items: baseline; font-weight: 900; margin: 2px 0; font-size: 11pt; letter-spacing: .02em; }
.chek-total * { font-size: 11pt; }
.chek-total strong { text-decoration: underline; text-decoration-style: double; }
.chek-cut { text-align: center; margin: 4px 0 3px; letter-spacing: .08em; }
.chek-promo { margin-top: 2px; border: 2px dashed #000; padding: 5px 4px; text-align: center; }
.chek-promo-label { font-weight: 800; letter-spacing: .12em; font-size: 9pt; }
.chek-promo-label * { font-size: 9pt; }
.chek-promo-code { font-weight: 900; font-size: 12pt; letter-spacing: .16em; margin: 3px 0; padding: 3px 0; border-top: 1px dashed #000; border-bottom: 1px dashed #000; }
.chek-promo-code * { font-size: 12pt; }
.chek-promo-amount { font-weight: 900; font-size: 11pt; margin-top: 2px; letter-spacing: .04em; }
.chek-promo-amount * { font-size: 11pt; }
.chek-promo-meta { margin-top: 2px; font-size: 8pt; }
.chek-promo-meta * { font-size: 8pt; }
.chek-promo-expiry { font-size: 8pt; margin-top: 2px; }
.chek-note { margin-top: 3px; font-style: italic; }
.chek-foot { text-align: center; margin-top: 3px; }
.chek-foot-thanks { font-weight: 800; letter-spacing: .08em; font-size: 10pt; }
.chek-foot-thanks * { font-size: 10pt; }
.chek-foot-meta { margin-top: 2px; font-weight: 600; letter-spacing: .04em; }
.chek-foot-ts { margin-top: 3px; font-size: 8pt; }
.chek-foot-ts * { font-size: 8pt; }
`;

function UnpaidPanel({
  rows, query, medicals, patients, doctorFilter, onDoctorFilter, onPayPartial, onPayAll,
}: {
  rows: UnpaidRow[];
  query: string;
  medicals: ReturnType<typeof useEmployees>;
  patients: ReturnType<typeof usePatients>;
  doctorFilter: string;
  onDoctorFilter: (v: string) => void;
  onPayPartial: (r: UnpaidRow) => void;
  onPayAll: (rows: UnpaidRow[]) => void;
}) {
  // UUID va fullName orqali bemorni topish — eski davolashlarda `r.patient` UUID bo'lishi mumkin.
  const resolvePatient = useMemo(() => {
    const byId = new Map(patients.map((p) => [p.id, p]));
    const byName = new Map(patients.map((p) => [p.fullName, p]));
    return (r: UnpaidRow) =>
      (r.patientId && byId.get(r.patientId))
      || byName.get(r.patient)
      || byId.get(r.patient);
  }, [patients]);
  const phoneByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) {
      const p = resolvePatient(r);
      if (p?.phone) m.set(r.patient, p.phone);
    }
    return m;
  }, [rows, resolvePatient]);
  const nameByRow = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) {
      const p = resolvePatient(r);
      m.set(r.id, p?.fullName ?? r.patient);
    }
    return m;
  }, [rows, resolvePatient]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (doctorFilter !== 'all' && r.doctor !== doctorFilter) return false;
      if (!q) return true;
      return (r.patient.toLowerCase().includes(q)
        || r.doctor.toLowerCase().includes(q)
        || r.services.join(' ').toLowerCase().includes(q));
    });
  }, [rows, query, doctorFilter]);

  // Bemor bo'yicha guruh: kim, jami qancha, qaysi xizmatlar (har biri alohida qator).
  const groups = useMemo(() => {
    const m = new Map<string, UnpaidRow[]>();
    for (const r of filtered) {
      const k = r.patientId ? `id:${r.patientId}` : `nm:${r.patient}`;
      const arr = m.get(k) ?? [];
      arr.push(r);
      m.set(k, arr);
    }
    return [...m.entries()].map(([key, items]) => ({
      key, items: [...items].sort((a, b) => a.date.localeCompare(b.date)),
      debt: items.reduce((s, r) => s + r.debt, 0),
    })).sort((a, b) => b.debt - a.debt);
  }, [filtered]);
  const overdueTotal = filtered.filter((r) => r.overdue).reduce((s, r) => s + r.debt, 0);
  const pendingTotal = filtered.filter((r) => !r.overdue).reduce((s, r) => s + r.debt, 0);

  return (
    <section className="cash-panel unpaid-panel">
      <div className="cash-panel-head unpaid-head">
        <div>
          <h3>Toʻlovlar roʻyxati</h3>
          <small>{groups.length} ta bemor · {filtered.length} ta to'lov yozuvi</small>
        </div>
        <div className="unpaid-head-chips">
          <span className="unpaid-chip-overdue"><AlertCircle size={12} /> Muddati o'tgan: {fmtSum(overdueTotal)}</span>
          <span className="unpaid-chip-pending"><Clock size={12} /> Kutilmoqda: {fmtSum(pendingTotal)}</span>
        </div>
        <div className="unpaid-doc-filter">
          <Stethoscope size={14} />
          <select value={doctorFilter} onChange={(e) => onDoctorFilter(e.target.value)}>
            <option value="all">Barcha shifokorlar</option>
            {medicals.map((e) => (
              <option key={e.id} value={e.fullName}>{e.fullName}</option>
            ))}
          </select>
          <ChevronDown size={13} className="unpaid-doc-chev" />
        </div>
      </div>

      {/* Jadval ustun nomlari */}
      <div className="unpaid-thead">
        <div>Bemor</div>
        <div>Telefon</div>
        <div>Shifokor</div>
        <div>Sana</div>
        <div>Xizmatlar</div>
        <div>Jami summa</div>
        <div>To'langan</div>
        <div>Qolgan summa</div>
        <div className="u-right">Amallar</div>
      </div>

      <div className="unpaid-list">
        {filtered.length === 0 && (
          <div className="cash-empty" style={{ padding: 32, textAlign: 'center' }}>Qarzdor bemorlar yo'q</div>
        )}
        {groups.map((g) => (
          <Fragment key={g.key}>
            {g.items.length > 1 && (
            <div className="unpaid-group-head">
              <div>
                <strong>{nameByRow.get(g.items[0].id) ?? g.items[0].patient}</strong>
                <small>{phoneByName.get(g.items[0].patient) || ''} · {g.items.length} ta to'lov yozuvi</small>
              </div>
              <div className="unpaid-group-right">
                <span>To'lashi kerak: <b>{fmtSum(g.debt)}</b></span>
                {g.items.length > 1 && (
                  <button className="unpaid-btn-pay" onClick={() => onPayAll(g.items)}>
                    Barchasini to'lash <ArrowRight size={13} />
                  </button>
                )}
              </div>
            </div>
            )}
        {g.items.map((r) => {
          const pct = r.amount > 0 ? Math.round((r.paid / r.amount) * 100) : 0;
          const name = nameByRow.get(r.id) ?? r.patient;
          return (
            <div key={r.id} className={`unpaid-row ${r.overdue ? 'is-overdue' : ''}`}>
              <div className="unpaid-cell unpaid-cell-patient">
                <div className="unpaid-avatar" style={avatarStyle(name)}>{name.charAt(0).toUpperCase()}</div>
                <div className="unpaid-patient-text">
                  <strong>{name}</strong>
                  {r.paid > 0 && (
                    <div className="unpaid-progress" title={`${pct}% to'langan`}>
                      <span style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
              </div>

              <div className="unpaid-cell unpaid-cell-phone">
                <small>Telefon</small>
                <span>{phoneByName.get(r.patient) || '—'}</span>
              </div>

              <div className="unpaid-cell unpaid-cell-doctor">
                <small>Shifokor</small>
                <span>{r.doctor || '—'}</span>
              </div>

              <div className="unpaid-cell unpaid-cell-date">
                <small><Calendar size={11} /> Sana</small>
                <span>{r.date}</span>
              </div>

              <div className="unpaid-cell unpaid-cell-services">
                <small>Xizmatlar</small>
                {/* Bitta katak: o'z xizmatlari va yo'naltirilgan xizmatlar alohida sarlavha bilan */}
                {([['Xizmatlar', r.items ? r.items.filter((it) => !it.referral) : null],
                   ["Yo'naltirilgan xizmatlar", r.items ? r.items.filter((it) => it.referral) : null]] as const).map(([title, list], k) => (
                  (list ? list.length > 0 : k === 0) && (
                    <div key={title}>
                      <em className="unpaid-svc-note">{title}</em>
                      <ul className="unpaid-svc-list">
                        {(list ? list.map((it) => `${it.name}${it.qty > 1 ? ` ×${it.qty}` : ''} — ${fmtSum(it.amount)}`) : r.services).map((sv, i) => (
                          <li key={i}><Briefcase size={11} /> {sv}</li>
                        ))}
                      </ul>
                    </div>
                  )
                ))}
              </div>

              <div className="unpaid-cell unpaid-cell-total">
                <small>Jami summa</small>
                <span className="unpaid-total-amount">{fmtSum(r.amount)}</span>
              </div>

              <div className="unpaid-cell unpaid-cell-paid">
                <small>To'langan</small>
                {r.paid > 0 ? (
                  <span className="unpaid-paid-amount">{fmtSum(r.paid)} <em>· {pct}%</em></span>
                ) : (
                  <span className="unpaid-paid-zero">— </span>
                )}
              </div>

              <div className="unpaid-cell unpaid-cell-remaining">
                <small>Qolgan summa</small>
                <span className={r.overdue ? 'unpaid-debt-amount' : 'unpaid-remaining-amount'}>
                  {fmtSum(r.debt)}
                </span>
                {r.overdue && <em className="unpaid-overdue-tag">muddati o'tgan</em>}
              </div>

              <div className="unpaid-cell unpaid-cell-actions">
                <button
                  className="unpaid-btn-pay"
                  onClick={() => onPayPartial(r)}
                >
                  To'lov qilish <ArrowRight size={13} />
                </button>
              </div>
            </div>
          );
        })}
          </Fragment>
        ))}
      </div>
    </section>
  );
}

/* ---------------- Bemorning barcha xizmatlarini to'lash ---------------- */
// Har bir xizmat qatori uchun ALOHIDA to'lov yozuvi yaratiladi (qaysi xizmat to'langani va
// xodim ulushi aniq bo'lsin). Promo-kod bitta — jami summaga.
function PayAllModal({ rows, patients, employees, services, onClose }: {
  rows: UnpaidRow[];
  patients: ReturnType<typeof usePatients>;
  employees: ReturnType<typeof useEmployees>;
  services: ReturnType<typeof useServices>;
  onClose: () => void;
}) {
  const assignments = useAssignments();
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  const allTreatments = useTreatments();
  const techProducts = useTechProducts();
  const sale = useMemo(() => new Map(techProducts.map((p) => [p.name, p.salePrice])), [techProducts]);
  const [method, setMethod] = useState<Method>('naqd');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const first = rows[0];
  const patient = (first?.patientId && patients.find((x) => x.id === first.patientId))
    || patients.find((x) => x.fullName === first?.patient);
  const total = rows.reduce((s, r) => s + r.debt, 0);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    let paidTotal = 0;
    try {
      for (const r of rows) {
        if (r.id.startsWith('lab:')) {
          await payLabOrder(r.id.slice(4), method === 'plastik' ? 'karta' : method === 'bank' ? 'transfer' : 'naqd', r.debt);
        } else {
          // Yozuv bir nechta davolashni qamrasa (shifokor + yo'naltirish) — har biriga o'z qismi.
          const parts: PayPart[] = r.parts?.length ? r.parts
            : [{ treatmentId: r.treatmentId ?? r.id, doctor: r.doctor, serviceId: r.serviceId, serviceNames: r.serviceNames ?? r.services, debt: r.debt }];
          const receiptId = parts.length > 1 ? `R-${Date.now().toString(36).toUpperCase()}${r.id.slice(-3)}` : undefined;
          for (const part of parts) {
            const doc = employees.find((e) => e.fullName === part.doctor) || employees.find((e) => e.id === part.doctor);
            const tr = allTreatments.find((t) => t.id === part.treatmentId);
            const name = part.serviceNames.join(', ');
            await addPayment({
              patientId: patient?.id ?? r.patientId ?? '', patientName: patient?.fullName ?? r.patient,
              serviceId: part.serviceId ?? '', serviceName: name,
              doctorId: doc?.id, doctorName: doc?.fullName,
              amount: part.debt, discount: 0, total: part.debt, method,
              treatmentId: part.treatmentId, receiptId,
              sharePct: doc ? (tr ? treatmentSharePct(tr, doc.fullName, services, sale, shareFor) : shareFor(doc.fullName, name, part.serviceId)) : undefined,
            }, { skipPromo: true });
          }
        }
        paidTotal += r.debt;
        setDone((d) => d + 1);
      }
      try { await generatePromoForPayment({ paymentTotal: paidTotal, patientId: patient?.id, patientName: patient?.fullName ?? first?.patient }); } catch { /* ignore */ }
      onClose();
    } catch (e) {
      console.error('pay-all failed', e);
      alert((e as Error)?.message || "To'lovni saqlashda xatolik. To'langan qatorlar ro'yxatdan chiqdi — qolganini qayta to'lang.");
      onClose();
    }
  }

  const methods: { k: Method; label: string }[] = [
    { k: 'naqd', label: 'Naqd' }, { k: 'plastik', label: 'Karta' }, { k: 'bank', label: 'O‘tkazma' },
  ];
  return (
    <div className="pay-backdrop" role="presentation" onClick={busy ? undefined : onClose}>
      <div className="pay-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pay-head">
          <div className="pay-head-ico"><Receipt size={18} /></div>
          <div>
            <h2>{patient?.fullName ?? first?.patient} — barcha xizmatlar</h2>
            <p>Har bir davolash yozuvi — bitta to'lov</p>
          </div>
        </div>
        <div className="pay-body" style={{ padding: 16 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ color: '#64748b', textAlign: 'left' }}>
                <th style={{ padding: '6px 4px' }}>Xizmatlar</th>
                <th style={{ padding: '6px 4px' }}>Xodim</th>
                <th style={{ padding: '6px 4px', textAlign: 'right' }}>Summa</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} style={{ borderTop: '1px solid #e2e8f0', opacity: i < done ? 0.45 : 1 }}>
                  <td style={{ padding: '6px 4px' }}>{r.services.map((sv, j) => <div key={j}>{sv}</div>)}{r.note && <div style={{ fontSize: 11, color: '#7c3aed' }}>{r.note}</div>}</td>
                  <td style={{ padding: '6px 4px' }}>{r.doctor || '—'}</td>
                  <td style={{ padding: '6px 4px', textAlign: 'right', fontWeight: 600 }}>{fmtSum(r.debt)}</td>
                </tr>
              ))}
              <tr style={{ borderTop: '2px solid #0f172a' }}>
                <td colSpan={2} style={{ padding: '8px 4px', fontWeight: 700 }}>Jami</td>
                <td style={{ padding: '8px 4px', textAlign: 'right', fontWeight: 800 }}>{fmtSum(total)}</td>
              </tr>
            </tbody>
          </table>
          <div className="pay-method-grid" style={{ marginTop: 14 }}>
            {methods.map((m) => (
              <button key={m.k} type="button" className={`pay-method ${method === m.k ? 'is-active' : ''}`} onClick={() => setMethod(m.k)}>
                <span className="pay-method-name">{m.label}</span>
              </button>
            ))}
          </div>
          <button className="pay-submit-btn" style={{ marginTop: 14, width: '100%' }} disabled={busy} onClick={confirm}>
            {busy ? `Saqlanmoqda… ${done}/${rows.length}` : `${fmtSum(total)} qabul qilish`}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Partial payment (bo'lib-bo'lib) modal ---------------- */

function PartialPaymentModal({
  data, onClose, onConfirm,
}: {
  data: {
    patient: string; doctor: string; serviceName: string;
    amount: number; paid: number; debt: number; date: string;
  };
  onClose: () => void;
  onConfirm: (amount: number, method: Method, note?: string) => void | Promise<void>;
}) {
  const [sum, setSum] = useState<number>(data.debt);
  const [method, setMethod] = useState<Method>('naqd');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const clean = Math.max(0, Math.min(data.debt, Math.round(sum || 0)));
  const after = data.debt - clean;
  const paidAfter = data.paid + clean;
  const pct = data.amount > 0 ? Math.round((paidAfter / data.amount) * 100) : 0;

  const quick = [
    { label: '25%', v: Math.round(data.debt * 0.25) },
    { label: '50%', v: Math.round(data.debt * 0.5) },
    { label: '75%', v: Math.round(data.debt * 0.75) },
    { label: "To'liq", v: data.debt },
  ];

  const methodMeta: { k: Method; label: string; icon: any; color: string; soft: string }[] = [
    { k: 'naqd',    label: 'Naqd',    icon: Banknote,       color: '#047857', soft: '#ecfdf5' },
    { k: 'plastik', label: 'Karta',   icon: CreditCard,     color: '#4f46e5', soft: '#eef2ff' },
    { k: 'bank',    label: 'O‘tkazma',icon: ArrowRightLeft, color: '#b45309', soft: '#fef3c7' },
  ];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const prevPct = data.amount > 0 ? (data.paid / data.amount) * 100 : 0;
  const nowPct  = data.amount > 0 ? (clean / data.amount) * 100 : 0;

  return (
    <div className="dpm-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="dpm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="dpm-head">
          <div className="dpm-head-top">
            <div className="dpm-head-ico" style={{ background: '#fff7ed', color: '#c2410c' }}>
              <Receipt size={18} />
            </div>
            <div className="dpm-head-text">
              <h2>Qarzni toʻlash</h2>
              <p>Boʻlib-boʻlib yoki toʻliq toʻlash mumkin</p>
            </div>
            <button className="dpm-close" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
          </div>

          <div className="dpm-patient">
            <div className="dpm-avatar">{data.patient.charAt(0).toUpperCase()}</div>
            <div className="dpm-patient-info">
              <strong>{data.patient}</strong>
              <div className="dpm-patient-meta">
                <span>{data.serviceName || '—'}</span>
                <span>{data.doctor || '—'}</span>
                <span><Calendar size={10} /> {data.date}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="dpm-body">
          <div className="dpm-stats">
            <div className="dpm-stat">
              <small>Jami qarz</small>
              <strong>{fmtSum(data.amount)}</strong>
            </div>
            <div className="dpm-stat dpm-stat-paid">
              <small>Toʻlangan</small>
              <strong>{fmtSum(data.paid)}</strong>
            </div>
            <div className="dpm-stat dpm-stat-left">
              <small>Qoldiq</small>
              <strong>{fmtSum(data.debt)}</strong>
            </div>
          </div>

          <div className="dpm-progress-box">
            <div className="dpm-progress-head">
              <span>Toʻlovdan soʻng</span>
              <strong>{pct}%</strong>
            </div>
            <div className="dpm-progress-bar">
              <span className="dpm-progress-prev" style={{ width: `${prevPct}%` }} />
              <span className="dpm-progress-now"  style={{ left: `${prevPct}%`, width: `${nowPct}%` }} />
            </div>
            <div className="dpm-progress-note">
              {clean === 0 && <><span className="dpm-dot" /> Summa kiriting</>}
              {clean > 0 && after > 0 && <><span className="dpm-dot" /> Qoldiq: <strong>{fmtSum(after)} soʻm</strong></>}
              {clean > 0 && after === 0 && <span className="dpm-ok"><CheckCircle2 size={12} /> Qarz yopiladi</span>}
            </div>
          </div>

          <div className="dpm-field">
            <label className="dpm-label"><Wallet size={13} /> Toʻlov summasi</label>
            <div className="dpm-amount">
              <input type="number" min={0} max={data.debt} value={sum}
                onChange={(e) => setSum(Number(e.target.value))} />
              <span>soʻm</span>
            </div>
            <div className="dpm-chips">
              {quick.map((q) => (
                <button key={q.label} type="button" onClick={() => setSum(q.v)}
                  className={`dpm-chip ${sum === q.v ? 'is-active' : ''}`}>
                  <strong>{q.label}</strong>
                  <em>{fmtSum(q.v)}</em>
                </button>
              ))}
            </div>
          </div>

          <div className="dpm-field">
            <label className="dpm-label"><CreditCard size={13} /> Toʻlov usuli</label>
            <div className="dpm-methods">
              {methodMeta.map((m) => {
                const Ico = m.icon; const active = method === m.k;
                return (
                  <button key={m.k} type="button" onClick={() => setMethod(m.k)}
                    className={`dpm-method ${active ? 'is-active' : ''}`}>
                    <Ico size={15} />
                    <span>{m.label}</span>
                    {active && <Check size={13} className="dpm-method-check" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="dpm-field">
            <label className="dpm-label"><MessageSquare size={13} /> Izoh <span className="dpm-opt">(ixtiyoriy)</span></label>
            <textarea className="dpm-textarea" value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="qisqa izoh…" />
          </div>
        </div>

        <div className="dpm-foot">
          <button className="dpm-btn dpm-btn-ghost" onClick={onClose}>Bekor qilish</button>
          <button className="dpm-btn dpm-btn-primary" disabled={clean <= 0 || busy}
            onClick={async () => {
              if (clean <= 0 || busy) return;
              setBusy(true);
              try { await onConfirm(clean, method, note.trim() || undefined); }
              catch (e) { console.error('partial payment failed', e); alert('Toʻlovni saqlashda xatolik yuz berdi. Qaytadan urining.'); setBusy(false); }
            }}>
            <Wallet size={14} /> {busy ? 'Saqlanmoqda…' : `Toʻlov qilish — ${fmtSum(clean)}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Payment Modal ---------------- */
function PaymentModal({
  onClose, onPaid, patients, services, employees, payments: allPayments, prefill,
}: {
  onClose: () => void;
  onPaid?: (p: Payment, group: Payment[]) => void;
  patients: ReturnType<typeof usePatients>;
  services: ReturnType<typeof useServices>;
  employees: ReturnType<typeof useEmployees>;
  payments: Payment[];
  prefill?: {
    patientId?: string; serviceId?: string; doctorId?: string;
    serviceName?: string; amount?: number; treatmentId?: string;
    labResultId?: string; line?: string;
    items?: PayItem[]; parts?: PayPart[];
  };
}) {
  // Qarzdorlik to'lovi rejimi — "To'lovlar ro'yxati"dan ochilganda qarz summasi (prefill.amount)
  // bo'yicha to'lov qabul qilinadi; bemor/xizmat qulflangan, treatmentId bog'lanadi.
  const debtMode = (prefill?.amount ?? 0) > 0 || !!prefill?.labResultId;
  const [patientId, setPatientId] = useState(prefill?.patientId ?? '');
  const [serviceId, setServiceId] = useState(prefill?.serviceId ?? '');
  const [doctorId, setDoctorId] = useState(prefill?.doctorId ?? '');
  // Hamshira xizmati: shifokor qabulisiz, kassada to'g'ridan-to'g'ri to'lov — 100% klinika kirimi (xodim ulushi yo'q).
  const [nurseMode, setNurseMode] = useState(false);
  const [nurseSvcId, setNurseSvcId] = useState('');
  // Hamshira xizmatlari — asosiy xizmatlar katalogidagi "Hamshira xizmatlari" kategoriyasi (jonli:
  // xizmat qo'shilsa/o'chirilsa yoki narxi o'zgarsa, real-time shu ro'yxat ham yangilanadi).
  const svcCategories = useServiceCategories();
  const nurseCatalog = useMemo(() => {
    const catIds = new Set(svcCategories.filter((c) => /hamshira/i.test(c.name)).map((c) => c.id));
    return services.filter((x) => catIds.has(x.categoryId) && !x.archived)
      .map((x) => ({ id: x.id, name: x.name, price: servicePriceSom(x) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [services, svcCategories]);
  // Bemor to'liq to'lamasa shu yerda kam summa kiritiladi; qolgani qarz daftariga yoziladi.
  const [paidAmount, setPaidAmount] = useState<number>(prefill?.amount ?? 0);
  const [discount, setDiscount] = useState<number>(0);
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [method, setMethod] = useState<Method>('naqd');
  const [note, setNote] = useState('');
  const [patientQuery, setPatientQuery] = useState('');
  const [serviceQuery, setServiceQuery] = useState('');
  const [patientOpen, setPatientOpen] = useState(false);
  const [serviceOpen, setServiceOpen] = useState(false);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<PromoCode | null>(null);
  const [promoMsg, setPromoMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const assignments = useAssignments();
  const modalTreatments = useTreatments();
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  // Ulush foizi (to'lov paytida muzlatiladi). Davolashda bir nechta xizmat bo'lsa —
  // har xizmat narxiga qarab o'rtacha (vaznli) foiz: Σ(narx × %) / Σ narx.
  const modalTechProducts = useTechProducts();
  const modalSale = useMemo(() => new Map(modalTechProducts.map((p) => [p.name, p.salePrice])), [modalTechProducts]);
  function snapshotShare(docName: string, svcId: string, svcName: string): number {
    // Davolash to'lovi — bitta to'lov butun davolash uchun: xizmatlar bo'yicha vaznli foiz.
    const tr = prefill?.treatmentId ? modalTreatments.find((t) => t.id === prefill.treatmentId) : undefined;
    if (tr) return treatmentSharePct(tr, docName, services, modalSale, shareFor);
    return shareFor(docName, svcName, svcId);
  }
  const allPromos = usePromoCodes();
  const MEDICAL_ROLES = new Set(['shifokor', 'stomatolog', 'laborant', 'texnik']);
  const medicalStaff = useMemo(() => employees.filter((e) => MEDICAL_ROLES.has(e.role ?? '')), [employees]);

  useEffect(() => {
    if (doctorId || !serviceId) return;
    const svc = services.find((s) => s.id === serviceId);
    if (!svc) return;
    const recent = allPayments
      .filter((p) => (p.serviceId === svc.id || p.serviceName === svc.name) && p.doctorId && medicalStaff.some((e) => e.id === p.doctorId))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    if (recent.length > 0) { setDoctorId(recent[0].doctorId!); return; }
    if (medicalStaff.length === 1) setDoctorId(medicalStaff[0].id);
  }, [serviceId]);

  const patient = patients.find((p) => p.id === patientId);
  const service = services.find((s) => s.id === serviceId);
  const nurseSvc = nurseCatalog.find((n) => n.id === nurseSvcId);
  const serviceLabel = (nurseMode ? nurseSvc?.name : service?.name) ?? prefill?.serviceName ?? '';
  const fullAmount = debtMode ? (prefill?.amount ?? 0) : (nurseMode ? (nurseSvc?.price ?? 0) : (service?.price ?? 0));
  // debt mode: bemor kiritgan summa (kam ham, to'liq ham); oddiy rejimda — to'liq narx.
  const price = debtMode ? Math.max(0, Math.min(fullAmount, Math.round(paidAmount))) : fullAmount;
  // Promo chegirmasi to'liq narxga (fullAmount) nisbatan belgilanadi — qisman to'lov qiymati
  // o'zgargani uchun promo summasi o'zgarmasin; lekin bu to'lov miqdoridan oshmasin.
  const promoDiscount = appliedPromo
    ? Math.min(appliedPromo.amount, Math.max(0, fullAmount - discount), price)
    : 0;
  const total = Math.max(0, price - discount - promoDiscount);
  const remainingDebt = debtMode ? Math.max(0, fullAmount - price) : 0;
  // Qarz yozuvidan ochilgan oynada bemor, xizmat va hodim yozuvdan keladi — o'zgartirib bo'lmaydi.
  // Faqat summa, chegirma/promo va to'lov turi tanlanadi. (Laboratoriya buyurtmasida hodim kerak emas.)
  const lockedDoctor = debtMode ? employees.find((e) => e.id === prefill?.doctorId) : undefined;
  const noStaff = !!prefill?.labResultId || !!prefill?.treatmentId?.startsWith('nj:'); // ulushsiz to'lov — hodim shart emas
  const canSubmit = !!patientId && (!!doctorId || noStaff) && total > 0 && (debtMode || (nurseMode ? !!nurseSvcId : !!serviceId) || !!prefill?.labResultId);

  const filteredPatients = useMemo(() => {
    const q = patientQuery.trim().toLowerCase();
    const list = q ? patients.filter((p) => p.fullName.toLowerCase().includes(q) || p.phone.includes(q)) : patients;
    return list.slice(0, 8);
  }, [patients, patientQuery]);

  const filteredServices = useMemo(() => {
    const q = serviceQuery.trim().toLowerCase();
    const list = q ? services.filter((s) => s.name.toLowerCase().includes(q)) : services;
    return list.slice(0, 8);
  }, [services, serviceQuery]);

  // keep discount and percent in sync with each other and price
  function setDiscountSum(v: number) {
    const clean = Math.max(0, Math.min(price, Math.round(v)));
    setDiscount(clean);
    setDiscountPct(price > 0 ? Math.round((clean / price) * 100) : 0);
  }
  function setDiscountPercent(v: number) {
    const clean = Math.max(0, Math.min(100, Math.round(v)));
    setDiscountPct(clean);
    setDiscount(price > 0 ? Math.round((clean / 100) * price) : 0);
  }

  function applyPromo() {
    const code = promoInput.trim().toUpperCase();
    if (!code) { setPromoMsg({ ok: false, text: 'Kod kiritilmadi' }); return; }
    const found = findPromoByCode(code);
    if (!found) { setPromoMsg({ ok: false, text: 'Bunday kod topilmadi' }); return; }
    if (found.usedAt) { setPromoMsg({ ok: false, text: 'Kod allaqachon ishlatilgan' }); return; }
    if (found.expiresAt < Date.now()) { setPromoMsg({ ok: false, text: 'Kod muddati tugagan' }); return; }
    setAppliedPromo(found);
    setPromoMsg({ ok: true, text: `${fmtSum(found.amount)} chegirma qo‘llandi` });
  }
  function clearPromo() {
    setAppliedPromo(null);
    setPromoMsg(null);
    setPromoInput('');
  }

  const submit = async () => {
    if (submitting) return;
    const p = patients.find((x) => x.id === patientId);
    const svc = services.find((s) => s.id === serviceId);
    const doc = employees.find((e) => e.id === doctorId);
    if (!p) return;
    if (!debtMode && nurseMode && !nurseSvc) return;
    if (!debtMode && !nurseMode && !svc) return; // oddiy to'lovda xizmat majburiy; qarz to'lovida — davolash jami
    const totalDiscount = discount + promoDiscount;
    setSubmitting(true);
    try {
      // Laboratoriya to'lovi — alohida backend endpoint'i (lab_results.payment_status'ni
      // ham yangilaydi). PaymentModal UI xuddi shu, lekin yozuv /api/lab-payments ga ketadi.
      if (prefill?.labResultId) {
        const labMethod: 'naqd' | 'karta' | 'transfer' =
          method === 'plastik' ? 'karta' : method === 'bank' ? 'transfer' : 'naqd';
        await payLabOrder(prefill.labResultId, labMethod, total);
        if (appliedPromo) markPromoUsed(appliedPromo.id);
        onClose();
        return;
      }
      // Bitta to'lov yozuvi bir nechta davolashni qamrasa (shifokor xizmatlari + laboratoriya
      // yo'naltirishi) — summa qarzga mutanosib bo'linadi va har davolashga o'z xodimi bilan
      // yoziladi (ulush to'g'ri bo'lsin). Hammasi bitta chek raqami (receiptId) ostida.
      const parts = prefill?.parts ?? [];
      if (parts.length > 1) {
        const receiptId = `R-${Date.now().toString(36).toUpperCase()}`;
        const debtSum = parts.reduce((s2, x) => s2 + x.debt, 0) || 1;
        const group: Payment[] = [];
        let restTotal = total, restAmount = price;
        for (let i = 0; i < parts.length; i += 1) {
          const part = parts[i];
          const last = i === parts.length - 1;
          const partTotal = last ? restTotal : Math.round((total * part.debt) / debtSum);
          const partAmount = last ? restAmount : Math.round((price * part.debt) / debtSum);
          restTotal -= partTotal; restAmount -= partAmount;
          if (partTotal <= 0 && partAmount <= 0) continue;
          const partDoc = part.referral
            ? employees.find((e) => e.fullName === part.doctor)
            : (doc ?? employees.find((e) => e.fullName === part.doctor));
          const partTr = modalTreatments.find((t) => t.id === part.treatmentId);
          const created = await addPayment({
            patientId: p.id, patientName: p.fullName,
            serviceId: part.serviceId ?? '', serviceName: part.serviceNames.join(', '),
            doctorId: partDoc?.id, doctorName: partDoc?.fullName,
            sharePct: partDoc && partTr ? treatmentSharePct(partTr, partDoc.fullName, services, modalSale, shareFor) : undefined,
            amount: partAmount, discount: Math.max(0, partAmount - partTotal), total: partTotal, method,
            note: note.trim() || undefined,
            usedPromoCode: group.length === 0 ? appliedPromo?.code : undefined,
            usedPromoAmount: group.length === 0 && appliedPromo ? promoDiscount : undefined,
            treatmentId: part.treatmentId, receiptId,
          }, { skipPromo: true });
          group.push(created);
        }
        if (appliedPromo) markPromoUsed(appliedPromo.id);
        if (group[0]) {
          try { await generatePromoForPayment({ paymentId: group[0].id, paymentTotal: total, patientId: p.id, patientName: p.fullName }); } catch { /* ignore */ }
        }
        onClose();
        if (group[0]) onPaid?.(group[0], group);
        return;
      }
      if (nurseMode && nurseSvc) {
        // Hamshira xizmati: katalog (nurse_services) narxi; sharePct=0 → hech kimga ulush yo'q, 100% korxona kirimi.
        // 'nj:direct:' treatmentId — davolash yozuvi avtomatik yaratilmasin va ulush hisobiga kirmasin.
        const created = await addPayment({
          patientId: p.id, patientName: p.fullName,
          serviceId: nurseSvc.id, serviceName: `Hamshira xizmati: ${nurseSvc.name}`,
          doctorId: doc?.id, doctorName: doc?.fullName,
          sharePct: 0,
          amount: price, discount: totalDiscount, total, method,
          note: note.trim() || undefined,
          usedPromoCode: appliedPromo?.code,
          usedPromoAmount: appliedPromo ? promoDiscount : undefined,
          treatmentId: `nj:direct:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        });
        if (appliedPromo) markPromoUsed(appliedPromo.id);
        onClose();
        onPaid?.(created, [created]);
        return;
      }
      const paySvcId = svc?.id ?? prefill?.serviceId ?? '';
      const paySvcName = svc?.name ?? prefill?.serviceName ?? '';
      const created = await addPayment({
        patientId: p.id, patientName: p.fullName,
        serviceId: paySvcId,
        serviceName: paySvcName,
        doctorId: doc?.id, doctorName: doc?.fullName,
        sharePct: doc ? snapshotShare(doc.fullName, paySvcId, paySvcName) : undefined,
        amount: price, discount: totalDiscount, total, method,
        note: note.trim() || undefined,
        usedPromoCode: appliedPromo?.code,
        usedPromoAmount: appliedPromo ? promoDiscount : undefined,
        treatmentId: prefill?.treatmentId, // chek itemizatsiyasi + qarzni yopish uchun
        line: prefill?.line,
      });
      if (appliedPromo) markPromoUsed(appliedPromo.id);

      onClose();
      onPaid?.(created, [created]);
    } catch (e) {
      console.error('payment failed', e);
      alert((e as any)?.status === 409
        ? (e as Error).message
        : 'Toʻlovni saqlashda xatolik yuz berdi. Internet/serverni tekshirib, qaytadan urining.');
      setSubmitting(false);
    }
  };

  const methodMeta: { k: Method; label: string; icon: any; color: string; soft: string }[] = [
    { k: 'naqd',    label: 'Naqd',    icon: Banknote,       color: '#047857', soft: '#ecfdf5' },
    { k: 'plastik', label: 'Karta',   icon: CreditCard,     color: '#4f46e5', soft: '#eef2ff' },
    { k: 'bank',    label: 'O‘tkazma',icon: ArrowRightLeft, color: '#b45309', soft: '#fef3c7' },
  ];

  return (
    <div className="pay-backdrop" role="presentation" onClick={onClose}>
      <div className="pay-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="pay-head">
          <div className="pay-head-ico"><Receipt size={18} /></div>
          <div>
            <h2>{debtMode ? 'Qarzdorlik to‘lovi' : 'Yangi to‘lov'}</h2>
            <p>{debtMode ? 'Bemor qarzdorligi bo‘yicha to‘lov qabul qilish' : 'Bemordan to‘lov qabul qilish'}</p>
          </div>
          <button className="pay-close" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
        </div>

        <div className="pay-body">
          {/* Chap taraf — forma */}
          <div className="pay-form">
            {/* Patient */}
            <div className="pay-field">
              <label className="pay-label"><UserRound size={13} /> Bemor</label>
              {debtMode && patient ? (
                <div className="pay-locked">
                  <strong>{patient.fullName}</strong>
                  {patient.phone && <small>{patient.phone}</small>}
                </div>
              ) : (
              <div className="pay-combo">
                <div className="pay-combo-input">
                  <Search size={14} className="pay-combo-ico" />
                  <input
                    placeholder="Ism yoki telefon raqami..."
                    value={patient ? patient.fullName : patientQuery}
                    onChange={(e) => { setPatientQuery(e.target.value); setPatientId(''); setPatientOpen(true); }}
                    onFocus={() => setPatientOpen(true)}
                  />
                  {patient && (
                    <button className="pay-clear" onClick={() => { setPatientId(''); setPatientQuery(''); }} type="button">
                      <X size={12} />
                    </button>
                  )}
                </div>
                {patientOpen && (
                  <>
                    <div className="pay-dropdown">
                      {filteredPatients.length === 0 && (
                        <div className="pay-dropdown-empty">Bemor topilmadi</div>
                      )}
                      {filteredPatients.map((p) => (
                        <button key={p.id} type="button" className="pay-dropdown-item"
                          onClick={() => { setPatientId(p.id); setPatientQuery(''); setPatientOpen(false); }}>
                          <div className="pay-ava">{p.fullName.charAt(0).toUpperCase()}</div>
                          <div className="pay-item-main">
                            <strong>{p.fullName}</strong>
                            <small>{p.phone || 'telefon yoʻq'}</small>
                          </div>
                        </button>
                      ))}
                    </div>
                    <div className="pay-dropdown-backdrop" onClick={() => setPatientOpen(false)} />
                  </>
                )}
              </div>
              )}
            </div>

            {/* Service */}
            <div className="pay-field">
              <label className="pay-label"><Briefcase size={13} /> {debtMode && prefill?.items?.length ? 'Xizmatlar' : 'Xizmat'}</label>
              {!debtMode && (
                <div style={{ display: 'flex', gap: 6, margin: '2px 0 8px' }}>
                  <button type="button" className={`pay-quick ${!nurseMode ? 'is-active' : ''}`} style={{ flex: 1 }}
                    onClick={() => { setNurseMode(false); setNurseSvcId(''); setDoctorId(''); }}>Shifokor xizmati</button>
                  <button type="button" className={`pay-quick ${nurseMode ? 'is-active' : ''}`} style={{ flex: 1 }}
                    onClick={() => { setNurseMode(true); setServiceId(''); setServiceQuery(''); setDoctorId(''); }}>Hamshira xizmati</button>
                </div>
              )}
              {debtMode && prefill?.items?.length ? (
                <PayItemsTable items={prefill.items} />
              ) : debtMode ? (
                <div className="pay-locked">
                  <strong>{serviceLabel || '—'}</strong>
                  <small>Davolash bo‘yicha qarz summasi</small>
                </div>
              ) : nurseMode ? (
              <div className="pay-select-wrap">
                <select value={nurseSvcId} onChange={(e) => { setNurseSvcId(e.target.value); setDiscount(0); setDiscountPct(0); }}>
                  <option value="">— Hamshira xizmatini tanlang —</option>
                  {nurseCatalog.map((n) => (<option key={n.id} value={n.id}>{n.name} — {fmtSum(n.price)}</option>))}
                </select>
                <ChevronDown size={14} className="pay-select-chev" />
                {nurseCatalog.length === 0 && <small style={{ color: '#b45309' }}>"Hamshira xizmatlari" kategoriyasida xizmat yo'q (Xizmatlar sahifasida qo'shiladi).</small>}
              </div>
              ) : (
              <div className="pay-combo">
                <div className="pay-combo-input">
                  <Search size={14} className="pay-combo-ico" />
                  <input
                    placeholder="Xizmat nomi..."
                    value={service ? service.name : serviceQuery}
                    onChange={(e) => { setServiceQuery(e.target.value); setServiceId(''); setServiceOpen(true); }}
                    onFocus={() => setServiceOpen(true)}
                  />
                  {service && (
                    <button className="pay-clear" onClick={() => { setServiceId(''); setServiceQuery(''); setDiscount(0); setDiscountPct(0); }} type="button">
                      <X size={12} />
                    </button>
                  )}
                </div>
                {serviceOpen && (
                  <>
                    <div className="pay-dropdown">
                      {filteredServices.length === 0 && (
                        <div className="pay-dropdown-empty">Xizmat topilmadi</div>
                      )}
                      {filteredServices.map((s) => (
                        <button key={s.id} type="button" className="pay-dropdown-item"
                          onClick={() => { setServiceId(s.id); setServiceQuery(''); setServiceOpen(false); }}>
                          <div className="pay-svc-ico"><Briefcase size={14} /></div>
                          <div className="pay-item-main">
                            <strong>{s.name}</strong>
                          </div>
                          <div className="pay-item-price">{fmtSum(s.price)}</div>
                        </button>
                      ))}
                    </div>
                    <div className="pay-dropdown-backdrop" onClick={() => setServiceOpen(false)} />
                  </>
                )}
              </div>
              )}
            </div>

            {/* Doctor */}
            <div className="pay-field">
              <label className="pay-label"><Stethoscope size={13} /> {nurseMode ? 'Hamshira' : 'Hodim'} {!lockedDoctor && !noStaff && <span style={{ color: '#ef4444' }}>*</span>}</label>
              {lockedDoctor || noStaff ? (
                <div className="pay-locked">
                  <strong>{lockedDoctor?.fullName ?? (prefill?.labResultId ? 'Laboratoriya' : 'Hamshira xizmati')}</strong>
                  <small>Davolash yozuvidan — o‘zgartirilmaydi</small>
                </div>
              ) : (
              <div className="pay-select-wrap">
                <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
                  <option value="">— Hodimni tanlang —</option>
                  {employees.filter((e) => (nurseMode ? ['hamshira'] : ['shifokor','stomatolog','laborant','texnik','hamshira']).includes(e.role ?? '')).map((e) => (<option key={e.id} value={e.id}>{e.fullName} ({e.role})</option>))}
                </select>
                <ChevronDown size={14} className="pay-select-chev" />
              </div>
              )}
            </div>

            {/* Qisman to'lov summasi — faqat qarz to'lov rejimida */}
            {debtMode && (
              <div className="pay-field">
                <label className="pay-label"><Banknote size={13} /> To'lov summasi
                  <span className="pay-opt">(to'liq qarz: {fmtSum(fullAmount)})</span>
                </label>
                <div className="pay-money-input">
                  <input
                    type="number"
                    min={0}
                    max={fullAmount}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(Number(e.target.value))}
                    placeholder="0"
                  />
                  <span>soʻm</span>
                </div>
                {remainingDebt > 0 && (
                  <small style={{ color: '#b45309', marginTop: 6, display: 'block' }}>
                    Qolgan {fmtSum(remainingDebt)} — to‘lanmagan qoldiq sifatida ko‘rinadi
                  </small>
                )}
              </div>
            )}

            {/* Discount */}
            <div className="pay-field">
              <label className="pay-label"><Percent size={13} /> Chegirma</label>
              <div className="pay-discount-row">
                <div className="pay-money-input">
                  <input type="number" min={0} max={price} value={discount}
                    onChange={(e) => setDiscountSum(Number(e.target.value))} placeholder="0" />
                  <span>soʻm</span>
                </div>
                <div className="pay-money-input pay-pct-input">
                  <input type="number" min={0} max={100} value={discountPct}
                    onChange={(e) => setDiscountPercent(Number(e.target.value))} placeholder="0" />
                  <span>%</span>
                </div>
                <div className="pay-quick-pct">
                  {[0, 5, 10, 20].map((v) => (
                    <button key={v} type="button" onClick={() => setDiscountPercent(v)}
                      className={`pay-quick ${discountPct === v ? 'is-active' : ''}`}>
                      {v === 0 ? '0' : `${v}%`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Promo code */}
            <div className="pay-field">
              <label className="pay-label"><Hash size={13} /> Promo kod</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => { setPromoInput(e.target.value.toUpperCase()); setPromoMsg(null); }}
                  placeholder="SIRIUS-A7K3"
                  disabled={!!appliedPromo}
                  style={{
                    flex: 1, padding: '8px 10px', borderRadius: 8,
                    border: '1px solid #cbd5e1', fontFamily: 'ui-monospace, Menlo, monospace',
                    letterSpacing: '0.08em', textTransform: 'uppercase',
                  }}
                />
                {appliedPromo ? (
                  <button type="button" onClick={clearPromo}
                    style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #ef4444',
                      background: '#fff', color: '#dc2626', fontWeight: 700, cursor: 'pointer' }}>
                    Bekor qilish
                  </button>
                ) : (
                  <button type="button" onClick={applyPromo}
                    style={{ padding: '8px 14px', borderRadius: 8, border: 'none',
                      background: 'linear-gradient(180deg,#3b82f6,#2563eb)', color: '#fff',
                      fontWeight: 700, cursor: 'pointer' }}>
                    Qo‘llash
                  </button>
                )}
              </div>
              {(() => {
                if (appliedPromo) return null;
                const now = Date.now();
                const own = patientId
                  ? allPromos.filter((c) => c.patientId === patientId && !c.usedAt && c.expiresAt > now)
                  : [];
                const others = allPromos
                  .filter((c) => !c.usedAt && c.expiresAt > now && c.patientId !== patientId)
                  .slice(0, 6);
                if (own.length === 0 && others.length === 0) return null;
                return (
                  <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {own.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        <small style={{ color: '#64748b' }}>Bemorning promolari:</small>
                        {own.map((c) => (
                          <button key={c.id} type="button"
                            onClick={() => { setPromoInput(c.code); setAppliedPromo(c); setPromoMsg({ ok: true, text: `${fmtSum(c.amount)} chegirma qo‘llandi` }); }}
                            style={{
                              padding: '3px 8px', borderRadius: 6, border: '1px dashed #2563eb',
                              background: '#eff6ff', color: '#1e40af', fontFamily: 'ui-monospace, Menlo, monospace',
                              fontSize: 11, fontWeight: 700, cursor: 'pointer', letterSpacing: '0.06em',
                            }}>
                            {c.code} · −{fmtSum(c.amount)}
                          </button>
                        ))}
                      </div>
                    )}
                    <small style={{ color: '#94a3b8', fontSize: 11 }}>
                      Istalgan bemorning promo kodini qo‘lda kiriting — har qanday xizmat uchun ishlatish mumkin.
                    </small>
                  </div>
                );
              })()}
              {promoMsg && (
                <small style={{ color: promoMsg.ok ? '#047857' : '#dc2626', marginTop: 4, display: 'block' }}>
                  {promoMsg.text}
                </small>
              )}
            </div>

            {/* Method */}
            <div className="pay-field">
              <label className="pay-label"><Wallet size={13} /> To‘lov usuli</label>
              <div className="pay-method-grid">
                {methodMeta.map((m) => {
                  const Ico = m.icon; const active = method === m.k;
                  return (
                    <button key={m.k} type="button" onClick={() => setMethod(m.k)}
                      className={`pay-method ${active ? 'is-active' : ''}`}
                      style={active ? { borderColor: m.color, background: m.soft } : undefined}>
                      <span className="pay-method-ico" style={{ background: m.soft, color: m.color }}>
                        <Ico size={16} />
                      </span>
                      <span className="pay-method-name">{m.label}</span>
                      {active && <Check size={14} className="pay-method-check" style={{ color: m.color }} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Note — faqat qo'lda ochilgan yangi to'lovda */}
            {!debtMode && (
            <div className="pay-field">
              <label className="pay-label"><MessageSquare size={13} /> Izoh <span className="pay-opt">(ixtiyoriy)</span></label>
              <input className="pay-text-input" value={note} onChange={(e) => setNote(e.target.value)}
                placeholder="Qo‘shimcha ma’lumot..." />
            </div>
            )}
          </div>

          {/* O'ng taraf — xulosa */}
          <aside className="pay-summary">
            <div className="pay-summary-head">
              <small>HISOB-KITOB</small>
            </div>
            <div className="pay-summary-rows">
              <div className="pay-sum-row">
                <span>{debtMode ? 'Qarz summasi' : 'Xizmat narxi'}</span>
                <strong>{fmtSum(price)}</strong>
              </div>
              <div className="pay-sum-row">
                <span>Chegirma {discountPct > 0 && <em>({discountPct}%)</em>}</span>
                <strong className="pay-discount-val">− {fmtSum(discount)}</strong>
              </div>
              {appliedPromo && (
                <div className="pay-sum-row">
                  <span>Promo <em>({appliedPromo.code})</em></span>
                  <strong className="pay-discount-val">− {fmtSum(promoDiscount)}</strong>
                </div>
              )}
              <div className="pay-sum-divider" />
              <div className="pay-sum-row pay-sum-total">
                <span>Jami to‘lov</span>
                <strong>{fmtSum(total)}</strong>
              </div>
            </div>

            {patient && (
              <div className="pay-summary-chip">
                <div className="pay-ava sm">{patient.fullName.charAt(0).toUpperCase()}</div>
                <div>
                  <strong>{patient.fullName}</strong>
                  <small>{patient.phone || '—'}</small>
                </div>
              </div>
            )}

            <button className="pay-submit-btn" disabled={!canSubmit || submitting} onClick={submit}>
              <CheckCircle2 size={16} /> {submitting ? 'Saqlanmoqda…' : 'To‘lovni qabul qilish'}
            </button>
            <button className="pay-cancel" type="button" onClick={onClose}>Bekor qilish</button>
          </aside>
        </div>
      </div>

      <style>{paymentStyles}</style>
    </div>
  );
}

/* ---------------- Styles ---------------- */
const cashStyles = `
.cash-page { --brand: #4f46e5; --brand-soft: #eef2ff; --green: #10b981; --amber: #f59e0b; --red: #ef4444; }

.cash-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin-bottom: 14px; flex-wrap: wrap;
}
.cash-title h1 { margin: 0; font-size: 22px; color: #0f172a; }
.cash-head-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }

.cash-range { display: inline-flex; background: #f1f5f9; padding: 3px; border-radius: 10px; gap: 2px; }
.cash-pill {
  border: none; background: transparent; padding: 6px 14px; border-radius: 8px;
  font-size: 13px; font-weight: 600; color: #475569; cursor: pointer;
}
.cash-pill.is-active { background: var(--brand); color: #fff; box-shadow: 0 1px 3px rgba(79,70,229,.3); }

.cash-date-group {
  display: inline-flex; align-items: center; gap: 4px;
  background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 3px;
}
.cash-date {
  border: none; background: transparent; padding: 5px 8px; border-radius: 6px;
  font-size: 13px; color: #0f172a; outline: none;
}
.cash-date:focus { background: var(--brand-soft); }
.cash-date-sep { color: #94a3b8; padding: 0 4px; }

/* KPI row */
.cash-kpis {
  display: grid; gap: 12px; margin-bottom: 14px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
}
@media (max-width: 1100px) { .cash-kpis { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 640px)  { .cash-kpis { grid-template-columns: 1fr; } }

.cash-kpi {
  background: #fff; border: 1px solid #e5e7eb; border-radius: 14px;
  padding: 14px 16px; box-shadow: 0 1px 2px rgba(15,23,42,.04);
  display: flex; flex-direction: column; gap: 6px; min-height: 108px;
}
.cash-kpi-top { display: flex; align-items: center; gap: 8px; color: #64748b; }
.cash-kpi-icon {
  width: 24px; height: 24px; border-radius: 8px; background: var(--brand-soft);
  color: var(--brand); display: inline-flex; align-items: center; justify-content: center;
}
.cash-kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; }
.cash-kpi-value { font-size: 22px; font-weight: 800; color: #0f172a; line-height: 1.1; }
.cash-kpi-value-sm { font-size: 24px; }
.cash-kpi-sub { color: #64748b; font-size: 12px; }
.cash-kpi-plus { color: var(--green); font-weight: 700; }
.cash-kpi-minus { color: #dc2626; font-weight: 700; }

.cash-kpi-primary .cash-kpi-icon { background: var(--brand-soft); color: var(--brand); }
.cash-kpi-primary .cash-kpi-value { color: var(--brand); }
.cash-kpi-green { background: linear-gradient(180deg, #ecfdf5 0%, #fff 70%); border-color: #d1fae5; }
.cash-kpi-green .cash-kpi-icon { background: #fff; color: var(--green); }
.cash-kpi-green .cash-kpi-value { color: #047857; }
.cash-kpi-red .cash-kpi-icon { background: #fef2f2; color: var(--red); }
.cash-kpi-red .cash-kpi-value { color: #b91c1c; }

.cash-methods { display: flex; flex-direction: column; gap: 6px; }
.cash-method-row {
  display: grid; grid-template-columns: 24px 1fr auto; gap: 8px; align-items: center;
  font-size: 13px; color: #0f172a;
}
.cash-method-ico {
  width: 24px; height: 24px; border-radius: 6px; background: #f8fafc;
  color: #475569; display: inline-flex; align-items: center; justify-content: center;
}
.cash-method-name { color: #475569; }
.cash-method-sum { font-weight: 700; font-variant-numeric: tabular-nums; }

/* Tabs */
.cash-tabs-wrap {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  margin-bottom: 12px;
}
.cash-tabs {
  display: inline-flex; gap: 4px;
  border-bottom: 1px solid #e2e8f0; padding-bottom: 0;
  /* tor ekranda tablar sahifani cho'zmasin — o'z ichida gorizontal scroll */
  max-width: 100%; min-width: 0; overflow-x: auto;
  scrollbar-width: thin; -webkit-overflow-scrolling: touch;
}
.cash-tab { flex: none; }
.cash-tab {
  background: transparent; border: none; padding: 10px 14px; cursor: pointer;
  font-size: 13.5px; font-weight: 600; color: #64748b;
  border-bottom: 2px solid transparent; margin-bottom: -1px;
  display: inline-flex; align-items: center; gap: 6px;
}
.cash-tab:hover { color: #0f172a; }
.cash-tab.is-active { color: var(--brand); border-bottom-color: var(--brand); }
.cash-tab-badge {
  background: var(--brand); color: #fff; font-size: 10.5px; font-weight: 700;
  padding: 2px 7px; border-radius: 999px;
}

.cash-doctor-select {
  position: relative; margin-left: auto;
  display: inline-flex; align-items: center;
  background: #fff; border: 1px solid #e2e8f0; border-radius: 10px;
  padding: 2px 10px 2px 10px; min-width: 240px;
}
.cash-doctor-select:focus-within { border-color: var(--brand); box-shadow: 0 0 0 3px rgba(79,70,229,.12); }
.cash-doc-ico { color: var(--brand); margin-right: 6px; }
.cash-doctor-select select {
  border: none; background: transparent; outline: none;
  padding: 7px 24px 7px 0; font-size: 13.5px; color: #0f172a; width: 100%;
  appearance: none; -webkit-appearance: none;
}
.cash-doc-chevron { position: absolute; right: 10px; color: #94a3b8; pointer-events: none; }
.cash-search { min-width: 240px; margin-left: auto; }

/* Mini KPI row (Hisoblashish) */
.cash-mini-kpis {
  display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  margin-bottom: 12px;
}
@media (max-width: 1000px) { .cash-mini-kpis { grid-template-columns: repeat(2, 1fr); } }
.cash-mini {
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 12px 14px;
  display: flex; flex-direction: column; gap: 6px;
}
.cash-mini-top {
  display: flex; align-items: center; justify-content: space-between;
  color: #64748b; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px;
}
.cash-mini-top-left { display: inline-flex; align-items: center; gap: 6px; }
.cash-mini-top small { font-weight: 700; letter-spacing: .5px; }
.cash-mini-val { font-size: 20px; color: #0f172a; font-variant-numeric: tabular-nums; }
.cash-mini-income .cash-mini-val { color: var(--green); }
.cash-mini-pending { background: linear-gradient(180deg, #fffbeb 0%, #fff 60%); border-color: #fde68a; }
.cash-mini-pending .cash-mini-val { color: #b45309; }

.cash-btn-pay {
  background: var(--brand); color: #fff; border: none; padding: 5px 12px;
  border-radius: 7px; font-size: 12.5px; font-weight: 700; cursor: pointer;
  box-shadow: 0 1px 3px rgba(79,70,229,.3);
}
.cash-btn-pay:hover:not(:disabled) { background: #4338ca; }
.cash-btn-pay:disabled { background: #cbd5e1; cursor: not-allowed; box-shadow: none; }

/* Panel / table */
.cash-panel {
  background: #fff; border: 1px solid #e5e7eb; border-radius: 14px; overflow: hidden;
  box-shadow: 0 1px 2px rgba(15,23,42,.04);
}
.cash-panel-head {
  display: flex; align-items: baseline; justify-content: space-between;
  padding: 14px 16px 10px; border-bottom: 1px solid #f1f5f9;
}
.cash-panel-head h3 { margin: 0; font-size: 15px; color: #0f172a; }
.cash-panel-head small { color: #94a3b8; font-size: 12px; }

.cash-table-wrap { overflow-x: auto; }
.cash-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13.5px; }
.cash-table-fixed { table-layout: fixed; min-width: 760px; }
.cash-table-fixed td, .cash-table-fixed th { vertical-align: top; }
.cash-nowrap { white-space: nowrap; }
.cash-cell-wrap { overflow-wrap: anywhere; word-break: break-word; }
.cash-table thead th {
  text-align: left; padding: 10px 14px; background: #f8fafc;
  font-size: 11px; font-weight: 700; color: #64748b;
  text-transform: uppercase; letter-spacing: .5px;
  border-bottom: 1px solid #e2e8f0;
}
.cash-table tbody td { padding: 12px 14px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
.cash-table tbody tr:hover td { background: #fafbff; }
.cash-table tfoot td {
  padding: 12px 14px; background: #f8fafc; font-weight: 700; color: #0f172a;
  border-top: 1px solid #e2e8f0;
}
.cash-num { text-align: left; font-variant-numeric: tabular-nums; }
.cash-numl { text-align: left; font-variant-numeric: tabular-nums; }
.cash-total { font-weight: 700; color: #0f172a; }
.cash-discount { color: #c2410c; font-weight: 600; }
.cash-commission { font-weight: 700; color: var(--green); }
.cash-muted { color: #64748b; font-size: 12.5px; }
.cash-sub { color: #94a3b8; font-size: 11.5px; margin-top: 2px; }
.cash-empty { text-align: center; padding: 28px !important; color: #94a3b8; }
.cash-danger-text { color: #dc2626; font-weight: 700; }

.cash-chip {
  display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700;
}
.chip-naqd    { background: #ecfdf5; color: #047857; }
.chip-plastik { background: var(--brand-soft); color: var(--brand); }
.chip-bank    { background: #fef3c7; color: #b45309; }

.cash-pct {
  display: inline-block; background: var(--brand-soft); color: var(--brand);
  padding: 3px 10px; border-radius: 999px; font-weight: 700; font-size: 12px;
}

.cash-icon-btn {
  width: 28px; height: 28px; border-radius: 7px; border: 1px solid #e2e8f0;
  background: #fff; color: #475569; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.cash-icon-btn:hover { background: #f8fafc; color: var(--brand); }
.cash-icon-danger:hover { background: #fef2f2; color: var(--red); border-color: #fecaca; }

.cash-info-card {
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px;
  padding: 14px; display: flex; flex-direction: column; gap: 6px;
}
.cash-info-card small { color: #64748b; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; }

/* ---- Unpaid panel ---- */
.unpaid-panel { background: #fff; }
.unpaid-head {
  flex-wrap: wrap; gap: 12px; align-items: center;
}
.unpaid-head-chips { display: inline-flex; gap: 8px; flex-wrap: wrap; }
.unpaid-chip-overdue {
  display: inline-flex; align-items: center; gap: 5px;
  background: #fef2f2; color: #b91c1c; font-size: 11.5px; font-weight: 700;
  padding: 4px 10px; border-radius: 999px; border: 1px solid #fecaca;
}
.unpaid-chip-pending {
  display: inline-flex; align-items: center; gap: 5px;
  background: #fffbeb; color: #b45309; font-size: 11.5px; font-weight: 700;
  padding: 4px 10px; border-radius: 999px; border: 1px solid #fde68a;
}
.unpaid-doc-filter {
  position: relative; margin-left: auto;
  display: inline-flex; align-items: center; gap: 6px;
  background: #fff; border: 1px solid #e2e8f0; border-radius: 10px;
  padding: 2px 28px 2px 10px; color: #475569;
}
.unpaid-doc-filter:focus-within { border-color: var(--brand); box-shadow: 0 0 0 3px rgba(79,70,229,.12); }
.unpaid-doc-filter select {
  border: none; background: transparent; outline: none;
  padding: 7px 0; font-size: 13px; color: #0f172a;
  appearance: none; -webkit-appearance: none; cursor: pointer; min-width: 170px;
}
.unpaid-doc-chev { position: absolute; right: 10px; color: #94a3b8; pointer-events: none; }

.unpaid-list { padding: 4px 8px 12px; }

/* Jadval ustun nomlari */
.unpaid-thead {
  display: grid;
  grid-template-columns:
    minmax(170px, 1.3fr) minmax(120px, 0.85fr) minmax(110px, 0.8fr) minmax(95px, 0.7fr)
    minmax(180px, 1.3fr) minmax(115px, 0.85fr) minmax(105px, 0.75fr)
    minmax(125px, 0.9fr) minmax(220px, auto);
  gap: 12px; align-items: center;
  padding: 10px 18px;
  background: #f8fafc; border-top: 1px solid #eef2f7; border-bottom: 1px solid #e2e8f0;
  font-size: 11px; font-weight: 700; color: #64748b;
  text-transform: uppercase; letter-spacing: .4px;
}
.unpaid-thead .u-right { text-align: right; }
@media (max-width: 1200px) { .unpaid-thead { display: none; } }

.unpaid-group-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 14px; margin-top: 10px; background: #f1f5f9; border-radius: 10px;
}
.unpaid-group-head strong { font-size: 14px; color: #0f172a; margin-right: 8px; }
.unpaid-group-head small { color: #64748b; font-size: 12px; }
.unpaid-group-right { display: flex; align-items: center; gap: 12px; font-size: 13px; color: #334155; }
.unpaid-group-right b { color: #b91c1c; }
.unpaid-svc-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; font-size: 12.5px; color: #334155; }
.unpaid-svc-list li { display: flex; align-items: center; gap: 5px; }
.unpaid-svc-note { display: block; font-style: normal; font-size: 11px; color: #7c3aed; font-weight: 600; }
.unpaid-row {
  display: grid;
  grid-template-columns:
    minmax(170px, 1.3fr) minmax(120px, 0.85fr) minmax(110px, 0.8fr) minmax(95px, 0.7fr)
    minmax(180px, 1.3fr) minmax(115px, 0.85fr) minmax(105px, 0.75fr)
    minmax(125px, 0.9fr) minmax(220px, auto);
  gap: 12px; align-items: center;
  padding: 14px 14px;
  border-radius: 12px; background: #fff;
  border: 1px solid #eef2f7;
  margin: 8px 0;
  transition: background .14s, border-color .14s, box-shadow .14s;
}
.unpaid-row:hover { background: #fafbff; border-color: #e0e7ff; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
.unpaid-row.is-overdue { border-left: 3px solid #ef4444; }
@media (max-width: 1200px) {
  .unpaid-row { grid-template-columns: 1fr; gap: 10px; padding: 12px; }
}

.unpaid-cell-phone span { color: #0f172a; font-size: 13px; font-variant-numeric: tabular-nums; }
.unpaid-cell-phone small { color: #94a3b8; }

.unpaid-cell { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.unpaid-cell small {
  display: inline-flex; align-items: center; gap: 4px;
  color: #94a3b8; font-size: 10.5px; font-weight: 700;
  text-transform: uppercase; letter-spacing: .4px;
}
@media (min-width: 1201px) {
  .unpaid-cell small { display: none; } /* desktopda headerlar top row'da — cell small yashirin */
}

.unpaid-cell-patient { flex-direction: row; align-items: center; gap: 12px; }
.unpaid-cell-patient strong { color: #0f172a; font-size: 14px; }
.unpaid-avatar {
  width: 38px; height: 38px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-weight: 800; font-size: 14px;
  box-shadow: 0 1px 2px rgba(15,23,42,.08);
  flex-shrink: 0;
}

.unpaid-cell-doctor span,
.unpaid-cell-date span { color: #334155; font-size: 13px; }
.unpaid-cell-date span { font-variant-numeric: tabular-nums; }

.unpaid-cell-services .unpaid-svc {
  display: inline-flex; align-items: center; gap: 6px;
  color: #334155; font-size: 13px; min-width: 0;
}
.unpaid-cell-services .unpaid-svc > svg { color: #94a3b8; flex-shrink: 0; }
.unpaid-cell-services .unpaid-svc > span {
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;
}
.unpaid-cell-services em { color: #94a3b8; font-style: normal; }
.unpaid-eye {
  background: transparent; border: none; cursor: pointer; color: #94a3b8;
  padding: 2px 4px; border-radius: 4px;
}
.unpaid-eye:hover { color: var(--brand); background: #eef2ff; }

.unpaid-cell-total,
.unpaid-cell-paid,
.unpaid-cell-remaining { align-items: flex-start; text-align: left; }
@media (max-width: 1100px) {
  .unpaid-cell-total, .unpaid-cell-paid, .unpaid-cell-remaining {
    align-items: flex-start; text-align: left;
  }
}

.unpaid-total-amount {
  color: #0f172a; font-weight: 700; font-size: 14px; font-variant-numeric: tabular-nums;
}
.unpaid-paid-amount {
  color: #0f766e; font-weight: 700; font-size: 13.5px; font-variant-numeric: tabular-nums;
}
.unpaid-paid-amount em { color: #94a3b8; font-style: normal; font-weight: 600; font-size: 11px; margin-left: 2px; }
.unpaid-paid-zero { color: #cbd5e1; font-weight: 600; }

.unpaid-remaining-amount {
  display: inline-block;
  color: #dc2626; font-weight: 800; font-size: 14.5px; font-variant-numeric: tabular-nums;
  background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px;
  padding: 4px 10px;
}
.unpaid-debt-amount {
  display: inline-block;
  color: #fff; font-weight: 800; font-size: 14.5px; font-variant-numeric: tabular-nums;
  background: #dc2626; border: 1px solid #b91c1c; border-radius: 8px;
  padding: 4px 10px;
}
.unpaid-overdue-tag {
  display: inline-block; background: #fef2f2; color: #b91c1c; font-style: normal;
  font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px;
  text-transform: uppercase; letter-spacing: .4px; margin-top: 2px;
}

.unpaid-patient-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.unpaid-progress {
  width: 100px; height: 4px; background: #e2e8f0; border-radius: 2px; overflow: hidden;
}
.unpaid-progress span {
  display: block; height: 100%; background: linear-gradient(90deg, #10b981, #34d399);
  border-radius: 2px;
}

.unpaid-cell-actions { flex-direction: row; gap: 6px; justify-content: flex-end; }
@media (max-width: 1100px) { .unpaid-cell-actions { justify-content: flex-start; flex-wrap: wrap; } }

.unpaid-btn-later {
  display: inline-flex; align-items: center; gap: 4px;
  background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa;
  padding: 7px 12px; border-radius: 8px; font-size: 12.5px; font-weight: 700;
  cursor: pointer;
}
.unpaid-btn-later:hover { background: #ffedd5; }

.unpaid-btn-pay {
  display: inline-flex; align-items: center; gap: 4px;
  background: linear-gradient(180deg,#3b82f6 0%,#2563eb 100%); color: #fff;
  border: none; padding: 7px 14px; border-radius: 8px;
  font-size: 12.5px; font-weight: 700; cursor: pointer;
  box-shadow: 0 2px 6px rgba(37,99,235,.3);
}
.unpaid-btn-pay:hover { transform: translateY(-1px); box-shadow: 0 4px 10px rgba(37,99,235,.45); }

.unpaid-btn-debt {
  display: inline-flex; align-items: center; gap: 4px;
  background: linear-gradient(180deg,#f87171 0%,#ef4444 100%); color: #fff;
  border: none; padding: 8px 14px; border-radius: 8px;
  font-size: 12.5px; font-weight: 700; cursor: pointer;
  box-shadow: 0 2px 6px rgba(239,68,68,.3);
}
.unpaid-btn-debt:hover { transform: translateY(-1px); box-shadow: 0 4px 10px rgba(239,68,68,.4); }

/* ---------- Hisoblashish period toolbar ---------- */
.hisob-head {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 10px 0 14px;
}

/* ---------- Pagination ---------- */
.cash-pagination {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 16px; border-top: 1px solid #e2e8f0; background: #f8fafc;
  font-size: 12.5px; color: #475569; flex-wrap: wrap;
}
.cash-page-size { display: inline-flex; align-items: center; gap: 6px; }
.cash-page-size span { font-weight: 600; }
.cash-page-size button {
  background: #fff; border: 1px solid #cbd5e1; color: #475569;
  padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer;
}
.cash-page-size button.is-active { background: #2563eb; border-color: #2563eb; color: #fff; }
.cash-page-info { font-weight: 600; color: #334155; }
.cash-page-nav { display: inline-flex; align-items: center; gap: 6px; }
.cash-page-nav button {
  background: #fff; border: 1px solid #cbd5e1; color: #334155;
  width: 28px; height: 28px; border-radius: 6px; font-size: 14px; font-weight: 700; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.cash-page-nav button:disabled { opacity: .4; cursor: not-allowed; }
.cash-page-nav button:not(:disabled):hover { background: #f1f5f9; }
.cash-page-nav span { margin: 0 6px; font-weight: 600; color: #0f172a; }

/* ---------- Chek (receipt) preview ---------- */
.chek-backdrop {
  position: fixed; inset: 0; z-index: 900;
  background: rgba(15,23,42,.55); backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.chek-center {
  position: relative; display: flex; flex-direction: column; align-items: center; gap: 12px;
  max-height: 95vh;
}
.chek-close {
  position: absolute; top: -8px; right: -8px; z-index: 2;
  width: 28px; height: 28px; border-radius: 50%;
  background: #0f172a; color: #fff; border: 2px solid #fff;
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer; box-shadow: 0 4px 10px rgba(0,0,0,.25);
}
.chek-print-btn {
  display: inline-flex; align-items: center; gap: 6px;
  background: linear-gradient(180deg,#3b82f6,#2563eb); color: #fff;
  border: none; padding: 9px 18px; border-radius: 10px;
  font-size: 13px; font-weight: 700; cursor: pointer;
  box-shadow: 0 4px 12px rgba(37,99,235,.35);
}
.chek-print-btn:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(37,99,235,.5); }

.chek {
  background: #fff; color: #0f172a;
  border-radius: 8px; padding: 11px 13px; box-sizing: border-box;
  width: 78mm; font-size: 9.5pt; line-height: 1.32;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  box-shadow: 0 20px 50px rgba(0,0,0,.3);
  max-height: 92vh; overflow: auto;
}
.chek-head { text-align: center; }
.chek-logo { display: block; margin: 0 auto 4px; max-width: 54%; max-height: 54px; object-fit: contain; }
.chek-clinic { font-weight: 900; letter-spacing: .1em; font-size: 13pt; color: #0f172a; }
.chek-clinic-sub { font-weight: 600; color: #334155; margin-top: 2px; }
.chek-clinic-meta { color: #64748b; margin-top: 1px; font-size: 8.5pt; }
.chek-divider { border-top: 1px dashed #94a3b8; margin: 5px 0; }
.chek-divider.double {
  border-top: 2px solid #0f172a; border-bottom: 1px dashed #94a3b8;
  height: 2px; margin: 6px 0; padding-top: 2px;
}
.chek-title {
  text-align: center; font-weight: 900; letter-spacing: .22em;
  color: #1e293b; margin: 2px 0; font-size: 10.5pt;
}
.chek-receipt-no { text-align: center; color: #64748b; font-size: 8.5pt; margin-bottom: 1px; }
.chek-rows { margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.chek-rows > div { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
.chek-rows dt { color: #64748b; margin: 0; }
.chek-rows dd { margin: 0; text-align: right; font-weight: 700; color: #0f172a; max-width: 58%; word-break: break-word; }
.chek-sub-row dt, .chek-sub-row dd { font-size: 10.5px !important; font-weight: 500 !important; color: #94a3b8 !important; padding-left: 6px; }
.chek-discount dd { color: #047857; }
.chek-items-total { border-top: 1px dashed #94a3b8; padding-top: 4px; font-weight: 700; }
.chek-total {
  display: flex; justify-content: space-between; align-items: center;
  font-weight: 900; margin: 4px 0;
  padding: 4px 2px; border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a;
  font-size: 11pt;
}
.chek-total span { color: #1e293b; letter-spacing: .04em; }
.chek-total strong { color: #1e40af; font-size: 12pt; letter-spacing: .02em; }
.chek-cut {
  text-align: center; margin: 6px 0 4px;
  color: #94a3b8; letter-spacing: .12em; font-size: 9.5pt;
  position: relative;
}
.chek-promo {
  margin-top: 3px; border: 2px dashed #7c3aed; border-radius: 10px;
  padding: 7px 8px; text-align: center;
  background: linear-gradient(135deg, #faf5ff 0%, #ede9fe 50%, #e0e7ff 100%);
  position: relative;
  box-shadow: 0 4px 12px rgba(124, 58, 237, 0.12), inset 0 0 0 1px rgba(255,255,255,0.5);
}
.chek-promo-label {
  color: #7c3aed; letter-spacing: .14em; font-weight: 800; font-size: 9pt;
  text-transform: uppercase;
}
.chek-promo-code {
  font-weight: 900; font-size: 13pt; letter-spacing: .18em;
  color: #5b21b6; margin: 4px 0; padding: 4px 0;
  border-top: 1px dashed #7c3aed; border-bottom: 1px dashed #7c3aed;
  background: rgba(255,255,255,0.6);
  border-radius: 4px;
}
.chek-promo-amount {
  font-weight: 900; font-size: 12pt; color: #059669;
  margin-top: 2px; letter-spacing: .04em;
}
.chek-promo-meta { color: #475569; margin-top: 2px; font-size: 8.5pt; font-style: italic; }
.chek-promo-expiry { font-style: normal; color: #64748b; }
.chek-promo-expiry strong { color: #b91c1c; font-weight: 700; }
.chek-note { color: #475569; margin-top: 3px; font-style: italic; }
.chek-foot { text-align: center; margin-top: 3px; color: #475569; }
.chek-foot-thanks { font-weight: 800; color: #0f172a; letter-spacing: .08em; font-size: 10pt; }
.chek-foot-meta { margin-top: 2px; font-weight: 600; color: #475569; font-size: 8.5pt; letter-spacing: .04em; }
.chek-foot-ts { margin-top: 3px; font-size: 8pt; color: #94a3b8; }
`;

/* ---------------- Payment modal styles ---------------- */
const paymentStyles = `
.pay-backdrop {
  position: fixed; inset: 0; z-index: 900;
  background: rgba(15,23,42,.52); backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
  animation: pay-fade .14s ease-out;
}
@keyframes pay-fade { from { opacity: 0 } to { opacity: 1 } }

.pay-modal {
  width: 100%; max-width: 860px; max-height: 92vh;
  background: #fff; border-radius: 18px; overflow: hidden;
  display: flex; flex-direction: column;
  box-shadow: 0 30px 80px rgba(15,23,42,.35);
  animation: pay-slide .18s cubic-bezier(.2,.9,.3,1);
}
@keyframes pay-slide { from { transform: translateY(14px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }

.pay-head {
  display: flex; align-items: center; gap: 12px;
  padding: 16px 20px; border-bottom: 1px solid #eef2f7;
  background: linear-gradient(180deg, #fafbff 0%, #fff 100%);
}
.pay-head-ico {
  width: 40px; height: 40px; border-radius: 12px;
  background: #eef2ff; color: #4f46e5;
  display: flex; align-items: center; justify-content: center;
}
.pay-head h2 { margin: 0; font-size: 17px; color: #0f172a; }
.pay-head p { margin: 2px 0 0; font-size: 12.5px; color: #64748b; }
.pay-close {
  margin-left: auto; width: 32px; height: 32px; border-radius: 8px;
  border: 1px solid #e2e8f0; background: #fff; color: #475569; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
}
.pay-close:hover { background: #f1f5f9; color: #0f172a; }

.pay-body {
  display: grid; grid-template-columns: 1.4fr 1fr; gap: 0;
  overflow: auto;
}
@media (max-width: 760px) { .pay-body { grid-template-columns: 1fr; } }

/* Form */
.pay-form { padding: 20px 20px 18px; display: flex; flex-direction: column; gap: 14px; }

.pay-field { display: flex; flex-direction: column; gap: 6px; position: relative; }
.pay-label {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; font-weight: 700; color: #334155;
  text-transform: uppercase; letter-spacing: .4px;
}
.pay-opt { color: #94a3b8; font-weight: 500; text-transform: none; font-size: 11px; letter-spacing: 0; }

/* Combobox (patient / service search) */
.pay-combo { position: relative; }
.pay-combo-input {
  display: flex; align-items: center; gap: 8px;
  background: #fff; border: 1.5px solid #e2e8f0; border-radius: 10px;
  padding: 8px 10px; transition: all .12s;
}
.pay-items-table { width: 100%; border-collapse: collapse; font-size: 12.5px; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; }
.pay-items-table th { background: #f8fafc; color: #64748b; font-weight: 600; text-align: left; padding: 6px 8px; }
.pay-items-table td { padding: 5px 8px; border-top: 1px solid #f1f5f9; color: #0f172a; }
.pay-items-table .pit-num { text-align: right; white-space: nowrap; }
.pay-items-table .pit-sec td { background: #f5f3ff; color: #6d28d9; font-weight: 600; font-size: 11.5px; }
.pay-items-table tfoot td { border-top: 2px solid #0f172a; font-weight: 800; font-size: 13.5px; }
.pay-locked {
  display: flex; flex-direction: column; gap: 2px;
  background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 10px;
  padding: 9px 12px;
}
.pay-locked strong { font-size: 14px; color: #0f172a; font-weight: 700; }
.pay-locked small { font-size: 12px; color: #64748b; }
.pay-combo-input:focus-within { border-color: #4f46e5; box-shadow: 0 0 0 4px rgba(79,70,229,.1); }
.pay-combo-ico { color: #94a3b8; }
.pay-combo-input input {
  flex: 1; border: none; outline: none; background: transparent;
  font-size: 14px; color: #0f172a;
}
.pay-clear {
  background: #f1f5f9; border: none; cursor: pointer; border-radius: 50%;
  width: 20px; height: 20px; display: flex; align-items: center; justify-content: center;
  color: #64748b;
}
.pay-clear:hover { background: #fee2e2; color: #dc2626; }

.pay-dropdown {
  position: absolute; left: 0; right: 0; top: calc(100% + 6px);
  background: #fff; border: 1px solid #e2e8f0; border-radius: 12px;
  box-shadow: 0 16px 40px rgba(15,23,42,.14);
  max-height: 280px; overflow: auto; z-index: 10;
  padding: 4px;
}
.pay-dropdown-backdrop { position: fixed; inset: 0; z-index: 5; }
.pay-dropdown-empty { padding: 16px; text-align: center; color: #94a3b8; font-size: 13px; }
.pay-dropdown-item {
  width: 100%; display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; background: transparent; border: none; cursor: pointer;
  border-radius: 8px; text-align: left; font: inherit;
}
.pay-dropdown-item:hover { background: #f5f7ff; }
.pay-item-main { flex: 1; display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pay-item-main strong { color: #0f172a; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pay-item-main small { color: #94a3b8; font-size: 11.5px; }
.pay-item-price { color: #4f46e5; font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums; }

.pay-ava {
  width: 32px; height: 32px; border-radius: 50%;
  background: linear-gradient(135deg, #e0e7ff, #c7d2fe);
  color: #4338ca; font-weight: 800; font-size: 13px;
  display: inline-flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.pay-ava.sm { width: 36px; height: 36px; font-size: 14px; }
.pay-svc-ico {
  width: 32px; height: 32px; border-radius: 8px; background: #eef2ff; color: #4f46e5;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}

/* Select */
.pay-select-wrap {
  position: relative; display: flex; align-items: center;
  background: #fff; border: 1.5px solid #e2e8f0; border-radius: 10px;
}
.pay-select-wrap:focus-within { border-color: #4f46e5; box-shadow: 0 0 0 4px rgba(79,70,229,.1); }
.pay-select-wrap select {
  width: 100%; border: none; outline: none; background: transparent;
  padding: 10px 32px 10px 12px; font-size: 14px; color: #0f172a;
  appearance: none; -webkit-appearance: none; cursor: pointer;
}
.pay-select-chev { position: absolute; right: 10px; color: #94a3b8; pointer-events: none; }

/* Discount */
.pay-discount-row {
  display: grid; grid-template-columns: 1fr 100px 1fr; gap: 8px;
  align-items: center;
}
@media (max-width: 500px) { .pay-discount-row { grid-template-columns: 1fr; } }
.pay-money-input {
  display: flex; align-items: center;
  background: #fff; border: 1.5px solid #e2e8f0; border-radius: 10px;
  padding: 0 10px;
}
.pay-money-input:focus-within { border-color: #4f46e5; box-shadow: 0 0 0 4px rgba(79,70,229,.1); }
.pay-money-input input {
  flex: 1; border: none; outline: none; background: transparent;
  padding: 10px 4px; font-size: 14px; color: #0f172a; text-align: right;
  font-variant-numeric: tabular-nums;
}
.pay-money-input span { color: #94a3b8; font-size: 12px; font-weight: 600; }
.pay-pct-input input { text-align: center; }

.pay-quick-pct { display: flex; gap: 4px; }
.pay-quick {
  flex: 1; background: #f1f5f9; border: none; cursor: pointer; padding: 10px 6px;
  border-radius: 8px; font-size: 12px; font-weight: 700; color: #475569;
}
.pay-quick:hover { background: #e2e8f0; }
.pay-quick.is-active { background: #4f46e5; color: #fff; box-shadow: 0 1px 3px rgba(79,70,229,.3); }

/* Method */
.pay-method-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.pay-method {
  position: relative;
  display: flex; align-items: center; gap: 10px;
  padding: 11px 12px;
  background: #fff; border: 1.5px solid #e2e8f0; border-radius: 10px;
  cursor: pointer; transition: all .14s;
  font: inherit;
}
.pay-method:hover { border-color: #cbd5e1; background: #fafbff; }
.pay-method.is-active { box-shadow: 0 2px 8px rgba(15,23,42,.06); }
.pay-method-ico {
  width: 30px; height: 30px; border-radius: 8px;
  display: inline-flex; align-items: center; justify-content: center;
}
.pay-method-name { font-size: 13.5px; font-weight: 600; color: #0f172a; }
.pay-method-check { margin-left: auto; }

/* Text input */
.pay-text-input {
  background: #fff; border: 1.5px solid #e2e8f0; border-radius: 10px;
  padding: 10px 12px; font-size: 14px; color: #0f172a; outline: none;
  transition: all .12s;
}
.pay-text-input:focus { border-color: #4f46e5; box-shadow: 0 0 0 4px rgba(79,70,229,.1); }

/* Summary */
.pay-summary {
  background: linear-gradient(180deg, #f8fafc 0%, #fff 100%);
  border-left: 1px solid #eef2f7;
  padding: 20px; display: flex; flex-direction: column; gap: 14px;
}
@media (max-width: 760px) { .pay-summary { border-left: none; border-top: 1px solid #eef2f7; } }

.pay-summary-head small {
  color: #94a3b8; font-size: 11px; font-weight: 700;
  text-transform: uppercase; letter-spacing: .6px;
}

.pay-summary-rows {
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 14px;
  display: flex; flex-direction: column; gap: 10px;
}
.pay-sum-row { display: flex; justify-content: space-between; align-items: baseline; font-size: 13.5px; color: #475569; }
.pay-sum-row strong { color: #0f172a; font-variant-numeric: tabular-nums; }
.pay-sum-row em { color: #94a3b8; font-style: normal; font-size: 11px; }
.pay-discount-val { color: #dc2626 !important; }
.pay-sum-divider { height: 1px; background: #e5e7eb; }
.pay-sum-total { font-size: 15px; }
.pay-sum-total span { color: #0f172a; font-weight: 700; }
.pay-sum-total strong { color: #4f46e5; font-size: 22px; font-weight: 800; }

.pay-summary-chip {
  display: flex; align-items: center; gap: 10px;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 10px 12px;
}
.pay-summary-chip strong { display: block; color: #0f172a; font-size: 13.5px; }
.pay-summary-chip small { color: #94a3b8; font-size: 11.5px; }

.pay-submit-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  padding: 13px 16px; border-radius: 12px; border: none; cursor: pointer;
  background: linear-gradient(180deg, #5b52f0 0%, #4f46e5 100%);
  color: #fff; font-size: 14px; font-weight: 700;
  box-shadow: 0 4px 14px rgba(79,70,229,.35);
  transition: transform .08s ease, box-shadow .14s ease;
}
.pay-submit-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 6px 18px rgba(79,70,229,.45); }
.pay-submit-btn:disabled {
  background: #e2e8f0; color: #94a3b8; cursor: not-allowed; box-shadow: none;
}

.pay-cancel {
  background: transparent; border: none; cursor: pointer;
  color: #64748b; font-size: 13px; font-weight: 600; padding: 6px;
}
.pay-cancel:hover { color: #0f172a; }
`;

/* ---------------- Partial payment modal styles ---------------- */
const partialStyles = `
.pp-modal { max-width: 560px; }
.pp-body { padding: 18px 20px 20px; display: flex; flex-direction: column; gap: 14px; }

.pp-summary-chip {
  display: flex; align-items: center; gap: 12px;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 10px 12px;
}
.pp-summary-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pp-summary-main strong { color: #0f172a; font-size: 14px; }
.pp-summary-main small {
  color: #64748b; font-size: 11.5px;
  display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap;
}

.pp-stats {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px;
}
.pp-stat {
  background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px;
  display: flex; flex-direction: column; gap: 4px;
}
.pp-stat small {
  color: #94a3b8; font-size: 10.5px; font-weight: 700;
  text-transform: uppercase; letter-spacing: .4px;
}
.pp-stat strong {
  color: #0f172a; font-size: 15px; font-variant-numeric: tabular-nums;
}
.pp-stat-paid { background: #ecfdf5; border-color: #a7f3d0; }
.pp-stat-paid strong { color: #047857; }
.pp-stat-debt { background: #fef2f2; border-color: #fecaca; }
.pp-stat-debt strong { color: #b91c1c; }

.pp-progress { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; }
.pp-progress-bar {
  position: relative; height: 10px; background: #f1f5f9; border-radius: 6px; overflow: hidden;
}
.pp-progress-prev {
  position: absolute; left: 0; top: 0; bottom: 0;
  background: #10b981;
}
.pp-progress-now {
  position: absolute; top: 0; bottom: 0;
  background: repeating-linear-gradient(45deg, #4f46e5 0 6px, #6366f1 6px 12px);
}
.pp-progress-label {
  margin-top: 8px; font-size: 12.5px; color: #475569;
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
}
.pp-progress-label strong { color: #4f46e5; }
.pp-progress-label em { color: #b45309; font-style: normal; font-weight: 700; }
.pp-close-chip {
  display: inline-flex; align-items: center; gap: 4px;
  background: #ecfdf5; color: #047857; font-size: 11.5px; font-weight: 700;
  padding: 2px 8px; border-radius: 999px; border: 1px solid #a7f3d0;
}

.pp-amount-row { display: flex; }
.pp-amount-input { flex: 1; }
.pp-amount-input input {
  font-size: 18px !important; font-weight: 700; color: #0f172a;
  padding: 12px 4px !important;
}

.pp-quick {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 8px;
}
.pp-quick-btn {
  background: #f8fafc; border: 1px solid #e2e8f0; cursor: pointer;
  padding: 8px 6px; border-radius: 8px; color: #334155;
  font-size: 12px; font-weight: 700; text-align: center;
}
.pp-quick-btn em { display: block; color: #94a3b8; font-style: normal; font-weight: 500; font-size: 10.5px; margin-top: 2px; }
.pp-quick-btn:hover { background: #eef2ff; border-color: #c7d2fe; color: #4f46e5; }
.pp-quick-btn.is-active {
  background: #4f46e5; border-color: #4f46e5; color: #fff;
  box-shadow: 0 2px 6px rgba(79,70,229,.3);
}
.pp-quick-btn.is-active em { color: rgba(255,255,255,.8); }

.pp-footer {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding-top: 4px;
}
.pp-footer .pay-submit-btn { padding: 12px 18px; min-width: 200px; }
`;
