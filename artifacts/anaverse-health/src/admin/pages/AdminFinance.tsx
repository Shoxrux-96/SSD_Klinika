import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight, ArrowUpRight, Calculator,
  Printer, Save, Stethoscope, TrendingDown, TrendingUp, Wallet, X,
} from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { useAppointments, useAssignments, useEmployees, useServices, makeShareLookup } from '../store';
import { useTreatments, useLabTests, labTestDate } from '../clinicalData';
import { useStationary, computeStationary, statEffectiveDate, stationaryTotals } from '../stationaryStore';
import { useTechProducts } from '../techStore';
import { usePayroll } from './AdminPayroll';
import { salaryInRange } from '../attendanceStore';
import { usePagination, TablePagination } from '../components/TablePagination';
import { useStatsDeps, computeStaffStats, type StaffStat } from '../analytics';
import { paymentYmd } from '../paymentsStore';

type Txn = {
  id: string;
  type: 'income' | 'expense';
  amount: number;
  method: string;
  patientId: string | null;
  serviceId: string | null;
  employeeId?: string | null;
  description: string | null;
  date: string;
  createdAt: number;
};

type Period = 'daily' | 'monthly' | 'yearly';

type Category =
  | 'elektr' | 'gaz' | 'suv' | 'ijara' | 'internet'
  | 'telefon' | 'maosh' | 'soliq' | 'xomashyo' | 'transport'
  | 'ta_mir' | 'reklama' | 'boshqa';

const CATEGORIES: { key: Category; label: string }[] = [
  { key: 'elektr', label: 'Elektr' },
  { key: 'gaz', label: 'Gaz' },
  { key: 'suv', label: 'Suv' },
  { key: 'ijara', label: 'Ijara' },
  { key: 'internet', label: 'Internet' },
  { key: 'telefon', label: 'Telefon' },
  { key: 'maosh', label: 'Maosh' },
  { key: 'soliq', label: 'Soliq' },
  { key: 'xomashyo', label: 'Xomashyo / rasxodniy' },
  { key: 'transport', label: 'Transport' },
  { key: 'ta_mir', label: 'Taʼmir' },
  { key: 'reklama', label: 'Reklama' },
  { key: 'boshqa', label: 'Boshqa' },
];

const fmt = (n: number) => Math.round(n).toLocaleString('ru-RU');
function parseDesc(s: string | null): { patientName?: string; serviceName?: string; note?: string; category?: string; categoryLabel?: string; kind?: string } {
  if (!s) return {};
  try { const o = JSON.parse(s); return typeof o === 'object' ? o : { note: s }; } catch { return { note: s }; }
}
function fmtDateTime(ms: number) {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function pad(n: number) { return String(n).padStart(2, '0'); }
function ymd(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

function periodRange(period: Period, anchor: Date): { from: number; to: number; fromDate: string; toDate: string; label: string; months: number } {
  const y = anchor.getFullYear(), m = anchor.getMonth(), d = anchor.getDate();
  if (period === 'daily') {
    const start = new Date(y, m, d, 0, 0, 0, 0);
    const end = new Date(y, m, d + 1, 0, 0, 0, 0);
    return { from: start.getTime(), to: end.getTime(), fromDate: ymd(start), toDate: ymd(new Date(end.getTime() - 1)), label: `Kunlik — ${ymd(anchor)}`, months: 1 / 30 };
  }
  if (period === 'monthly') {
    const start = new Date(y, m, 1, 0, 0, 0, 0);
    const end = new Date(y, m + 1, 1, 0, 0, 0, 0);
    return { from: start.getTime(), to: end.getTime(), fromDate: ymd(start), toDate: ymd(new Date(end.getTime() - 1)), label: `Oylik — ${y}-${pad(m + 1)}`, months: 1 };
  }
  const start = new Date(y, 0, 1, 0, 0, 0, 0);
  const end = new Date(y + 1, 0, 1, 0, 0, 0, 0);
  return { from: start.getTime(), to: end.getTime(), fromDate: ymd(start), toDate: ymd(new Date(end.getTime() - 1)), label: `Yillik — ${y}`, months: 12 };
}

export function AdminFinance() {
  const [txns, setTxns] = useState<Txn[]>([]);
  const [period, setPeriod] = useState<Period>('monthly');
  const [anchor, setAnchor] = useState<Date>(new Date());
  const [filter, setFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [modal, setModal] = useState<null | {
    type: 'expense' | 'income';
    category: Category;
    amount: string;
    method: 'naqd' | 'karta' | 'transfer';
    date: string;
    note: string;
  }>(null);
  const [saving, setSaving] = useState(false);

  const employees = useEmployees().filter((e) => !e.archived);
  const services = useServices();
  const appointments = useAppointments();
  const treatments = useTreatments();
  const techProducts = useTechProducts();
  const stationary = useStationary();
  const labTests = useLabTests();
  const payroll = usePayroll();

  async function reload() {
    try {
      const r = await fetch('/api/transactions');
      const list = r.ok ? await r.json() : [];
      setTxns(Array.isArray(list) ? list : []);
    } catch { setTxns([]); }
  }
  useEffect(() => {
    reload();
    // Real-time: boshqa rol tranzaksiya/ma'lumot o'zgartirganда — qayta yuklaymiz.
    const onChange = () => { reload(); };
    window.addEventListener('ssd:data-changed', onChange);
    return () => window.removeEventListener('ssd:data-changed', onChange);
  }, []);

  const range = useMemo(() => periodRange(period, anchor), [period, anchor]);

  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const assignments = useAssignments();
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  const techByName = useMemo(() => new Map(techProducts.map((p) => [p.name, p])), [techProducts]);

  // --- Operatsion hisob — YAGONA MANBA (admin/analytics.ts + earnings.ts)
  // Kirim: kassaga REAL tushgan to'lovlar (/transactions income). Shunga ko'ra
  // xizmat, laboratoriya, statsionar va texnik buyurtma to'lovlari bir marta
  // hisoblanadi (bemor to'lovi = xizmat + texnik qism, treatmentGrandTotal).
  // Chiqim: xodim ulushlari + davomatga bog'langan netto maosh + texnik tannarx.
  const statsDeps = useStatsDeps();
  const staffStats = useMemo(
    () => computeStaffStats(statsDeps, range.fromDate, range.toDate),
    [statsDeps, range.fromDate, range.toDate],
  );

  const ops = useMemo(() => {
    const inDateRange = (dateStr: string) => dateStr >= range.fromDate && dateStr <= range.toDate;

    // 1) KIRIM — kassa to'lovlari (xizmat nomi bo'yicha guruhlanadi)
    let servicesRevenue = 0;
    let servicesCount = 0;
    const perService: Record<string, { count: number; revenue: number; share: number }> = {};
    // Xizmat turlari (kategoriya) kesimidagi aylanma: kassa to'lovidagi xizmat nomini
    // services.categoryId -> catNameById orqali kategoriya nomiga xaritalanadi.
    const perCategory: Record<string, { count: number; revenue: number; share: number; services: Set<string> }> = {};
    for (const pay of statsDeps.payments) {
      const d = paymentYmd(pay.date);
      if (!d || !inDateRange(d)) continue;
      const paid = Number(pay.total) || 0;
      if (paid <= 0) continue;
      servicesRevenue += paid;
      servicesCount += 1;
      const name = (pay.serviceName || '').trim() || 'Boshqa xizmat';
      const pct = pay.doctorName ? shareFor(pay.doctorName, name) : 0;
      const row = perService[name] ?? { count: 0, revenue: 0, share: 0 };
      row.count += 1; row.revenue += paid; row.share += (paid * pct) / 100;
      perService[name] = row;
      // Kategoriya aggregasiyasi.
      const svc = statsDeps.serviceByName.get(name);
      const catName = (svc && statsDeps.catNameById.get(svc.categoryId)) || 'Boshqa';
      const crow = perCategory[catName] ?? { count: 0, revenue: 0, share: 0, services: new Set<string>() };
      crow.count += 1; crow.revenue += paid; crow.share += (paid * pct) / 100;
      crow.services.add(name);
      perCategory[catName] = crow;
    }

    // 2) Texnik buyurtmalar — hajm va tannarx.
    // DIQQAT: sotuv summasi bemor to'loviga kiradi, shuning uchun kirimga QAYTA
    // qo'shilmaydi; chiqim tomonda faqat tannarx (COGS) hisoblanadi.
    let techSales = 0, techCogs = 0, techQty = 0;
    const perProduct: Record<string, { qty: number; sale: number; cost: number }> = {};
    for (const t of treatments) {
      if (!inDateRange(t.date)) continue;
      if (!t.techOrderEnabled) continue;
      for (const it of (t.techOrderItems ?? [])) {
        const prod = techByName.get(it.name);
        if (!prod) continue;
        const qty = Number(it.qty) || 0;
        const sale = qty * prod.salePrice;
        const cost = qty * prod.costPrice;
        techSales += sale; techCogs += cost; techQty += qty;
        const row = perProduct[it.name] ?? { qty: 0, sale: 0, cost: 0 };
        row.qty += qty; row.sale += sale; row.cost += cost;
        perProduct[it.name] = row;
      }
    }

    // 3) Xodim ulushlari va maoshlari — analytics (barcha sahifalarda bir xil)
    let shareTreat = 0, shareStat = 0, shareLabWork = 0, shareLabBonus = 0, shareNurse = 0, shareTech = 0;
    let salGross = 0, salTax = 0, salNet = 0;
    const perEmployee: Record<string, {
      name: string; position: string; kind: string;
      gross: number; net: number; tax: number; share: number; total: number; works: number;
    }> = {};
    for (const st of staffStats) {
      shareTreat += st.parts.treat;
      shareStat += st.parts.stationary;
      shareLabWork += st.parts.labWork;
      shareLabBonus += st.parts.labBonus;
      shareNurse += st.parts.nurse;
      shareTech += st.parts.tech;
      salNet += st.salary;
      perEmployee[st.id] = {
        name: st.name, position: st.position, kind: st.roleLabel,
        gross: 0, net: st.salary, tax: 0, share: st.share,
        total: st.salary + st.share, works: st.workCount,
      };
    }
    // Brutto/soliq — maosh yozuvidan (netto analytics'dan, izchil)
    for (const e of employees) {
      const base = payroll[e.id]?.baseSalary ?? 0;
      const sal = salaryInRange(e.id, base, range.fromDate, range.toDate);
      salGross += sal.gross ?? 0;
      salTax += sal.tax ?? 0;
      const row = perEmployee[e.id];
      if (row) { row.gross = sal.gross ?? 0; row.tax = sal.tax ?? 0; }
    }

    const doctorShareExpense = shareTreat + shareStat + shareLabWork + shareLabBonus + shareNurse + shareTech;
    const totalIncome = servicesRevenue;
    const totalOpExpense = doctorShareExpense + salNet + techCogs;

    return {
      servicesRevenue, servicesCount,
      doctorShareExpense,
      shareTreat, shareStat, shareLabWork, shareLabBonus, shareNurse, shareTech,
      techSales, techCogs, techQty,
      statRevenue: 0, statDoctorExpense: shareStat, labBonusExpense: shareLabBonus,
      medBase: 0, svcGross: salGross, svcTax: salTax, svcNet: salNet,
      salGross, salTax, salNet,
      totalIncome, totalOpExpense,
      opNet: totalIncome - totalOpExpense,
      perService, perProduct, perEmployee, perCategory,
    };
  }, [statsDeps, staffStats, shareFor, treatments, techByName, employees, payroll, range]);

  // --- Qo'lda yozilgan tranzaksiyalar (modal + kassa)

  const inRangeTxns = useMemo(
    () => txns.filter((t) => t.createdAt >= range.from && t.createdAt < range.to),
    [txns, range]
  );
  // Korxona daromadi yakunlangan DAVOLASHLARdan hisoblanadi (accrual), shuning uchun
  // kassa to'lovlarining avtomatik income DB satrini qo'shmaymiz (ikki marta sanamaslik uchun).
  // Faqat qo'lda kiritilgan income rows (kind: 'manual_income') qo'shiladi.
  // Chiqim tomonda esa barcha DB rowslar hisoblanadi (avtomatik `doctor_share`'dan tashqari —
  // ulush davolashdan hisoblanadi).
  const manualTxns = useMemo(
    () => inRangeTxns.filter((t) => {
      const d = parseDesc(t.description);
      if (t.type === 'income') return d.kind === 'manual_income';
      if (t.type === 'expense') return d.kind !== 'doctor_share';
      return false;
    }),
    [inRangeTxns]
  );
  const manualIncome = manualTxns.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const manualExpense = manualTxns.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  // --- Birlashtirilgan jami (operatsion + qo'lda kiritilgan)

  const total = {
    income: ops.totalIncome + manualIncome,
    expense: ops.totalOpExpense + manualExpense,
    net: ops.totalIncome + manualIncome - ops.totalOpExpense - manualExpense,
  };

  // --- Barcha kirim-chiqim satrlari (operatsion + DB qo'lda kiritilganlar)

  type Row = {
    date: string;
    kind: 'income' | 'expense';
    source: string;
    label: string;
    sub?: string;
    amount: number;
  };
  const ledger: Row[] = useMemo(() => {
    const rows: Row[] = [];
    const inDate = (x: string) => x >= range.fromDate && x <= range.toDate;

    // 1) KIRIM — har bir kassa to'lovi (real tushgan pul)
    for (const pay of statsDeps.payments) {
      const d = paymentYmd(pay.date);
      if (!d || !inDate(d)) continue;
      const paid = Number(pay.total) || 0;
      if (paid <= 0) continue;
      rows.push({
        date: d, kind: 'income', source: 'Kassa',
        label: pay.serviceName || 'Xizmat',
        sub: `${pay.patientName || '—'}${pay.doctorName ? ' • ' + pay.doctorName : ''} • ${pay.method}`,
        amount: paid,
      });
    }

    // 2) CHIQIM — xodim ulushi (har bir xodim uchun bitta jamlangan qator)
    for (const st of staffStats) {
      if (st.share <= 0) continue;
      const parts: string[] = [];
      if (st.parts.treat > 0) parts.push(`davolash ${fmt(st.parts.treat)}`);
      if (st.parts.stationary > 0) parts.push(`statsionar ${fmt(st.parts.stationary)}`);
      if (st.parts.labWork > 0) parts.push(`lab ishi ${fmt(st.parts.labWork)}`);
      if (st.parts.labBonus > 0) parts.push(`lab bonus ${fmt(st.parts.labBonus)}`);
      if (st.parts.nurse > 0) parts.push(`hamshira ${fmt(st.parts.nurse)}`);
      if (st.parts.tech > 0) parts.push(`texnik ${fmt(st.parts.tech)}`);
      rows.push({
        date: range.toDate, kind: 'expense', source: 'Ulush',
        label: `${st.name} — ish ulushi`,
        sub: `${st.roleLabel} • ${st.workCount} ta xizmat • ${parts.join(', ')}`,
        amount: st.share,
      });
    }

    // 3) CHIQIM — netto maosh (davomat asosida)
    for (const st of staffStats) {
      if (st.salary <= 0) continue;
      const row = ops.perEmployee[st.id];
      rows.push({
        date: range.toDate, kind: 'expense', source: 'Maosh',
        label: `${st.name} — netto maosh`,
        sub: `${st.position} • brutto ${fmt(row?.gross ?? 0)} − soliq ${fmt(row?.tax ?? 0)}`,
        amount: st.salary,
      });
    }

    // 4) CHIQIM — texnik mahsulot tannarxi (sotuv summasi bemor to'lovida)
    for (const t of treatments) {
      if (!inDate(t.date) || !t.techOrderEnabled) continue;
      for (const it of (t.techOrderItems ?? [])) {
        const prod = techByName.get(it.name);
        if (!prod) continue;
        const qty = Number(it.qty) || 0;
        const cost = qty * prod.costPrice;
        if (cost > 0) rows.push({
          date: t.date, kind: 'expense', source: 'Texnik tannarx',
          label: `${it.name} (tannarx)`,
          sub: `${t.patient} • ${qty} dona × ${fmt(prod.costPrice)}`,
          amount: cost,
        });
      }
    }

    // 5) Qo'lda kiritilgan tranzaksiyalar
    for (const t of manualTxns) {
      const d = parseDesc(t.description);
      rows.push({
        date: t.date,
        kind: t.type === 'income' ? 'income' : 'expense',
        source: 'Qo‘lda',
        label: d.categoryLabel ?? d.note ?? '—',
        sub: d.note ?? undefined,
        amount: t.amount,
      });
    }

    return rows.sort((a, b) => {
      if (a.date === b.date) return a.kind === b.kind ? 0 : a.kind === 'income' ? -1 : 1;
      return a.date < b.date ? 1 : -1;
    });
  }, [statsDeps, staffStats, ops, treatments, techByName, manualTxns, range]);

  const ledgerFiltered = useMemo(() => {
    if (filter === 'all') return ledger;
    return ledger.filter((r) => r.kind === filter);
  }, [ledger, filter]);

  const ledgerPg = usePagination(ledgerFiltered, [filter, range.from, range.to, ledgerFiltered.length]);

  // Snapshot hisobotlar — asosiy hisob bilan bir xil manbadan
  const periodSnapshot = (pr: Period, anc: Date) => {
    const r = periodRange(pr, anc);
    const inDate = (x: string) => x >= r.fromDate && x <= r.toDate;
    let inc = 0, exp = 0;
    for (const pay of statsDeps.payments) {
      const d = paymentYmd(pay.date);
      if (d && inDate(d)) inc += Number(pay.total) || 0;
    }
    for (const st of computeStaffStats(statsDeps, r.fromDate, r.toDate)) exp += st.share + st.salary;
    for (const t of treatments) {
      if (!inDate(t.date) || !t.techOrderEnabled) continue;
      for (const it of (t.techOrderItems ?? [])) {
        const prod = techByName.get(it.name);
        if (prod) exp += (Number(it.qty) || 0) * prod.costPrice;
      }
    }
    const manual = txns.filter((t) => t.createdAt >= r.from && t.createdAt < r.to);
    const mi = manual.filter((t) => t.type === 'income' && parseDesc(t.description).kind === 'manual_income').reduce((a, t) => a + t.amount, 0);
    const me = manual.filter((t) => t.type === 'expense' && parseDesc(t.description).kind !== 'doctor_share').reduce((a, t) => a + t.amount, 0);
    return { income: inc + mi, expense: exp + me, net: inc + mi - exp - me };
  };
  const now = new Date();
  const todaySnap = useMemo(() => periodSnapshot('daily', now), [statsDeps, treatments, techByName, txns]); // eslint-disable-line
  const monthSnap = useMemo(() => periodSnapshot('monthly', now), [statsDeps, treatments, techByName, txns]); // eslint-disable-line
  const yearSnap = useMemo(() => periodSnapshot('yearly', now), [statsDeps, treatments, techByName, txns]); // eslint-disable-line

  function openExpenseModal() {
    setModal({
      type: 'expense', category: 'elektr', amount: '',
      method: 'naqd', date: ymd(new Date()), note: '',
    });
  }

  async function saveModal() {
    if (!modal) return;
    const amount = Number(modal.amount.replace(/\s/g, ''));
    if (!amount || amount <= 0) return;
    setSaving(true);
    try {
      const cat = CATEGORIES.find((c) => c.key === modal.category);
      const body = {
        type: modal.type,
        amount,
        currency: 'som',
        method: modal.method,
        patientId: null, serviceId: null, employeeId: null,
        description: JSON.stringify({
          category: modal.category,
          categoryLabel: cat?.label ?? modal.category,
          note: modal.note || null,
          kind: modal.type === 'expense' ? 'operational_expense' : 'manual_income',
        }),
        date: modal.date,
      };
      const r = await fetch('/api/transactions', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error('save failed');
      setModal(null);
      await reload();
    } catch (e) {
      alert('Saqlashda xatolik: ' + (e as Error).message);
    } finally { setSaving(false); }
  }

  function exportCsv() {
    const rows = [
      ['Sana', 'Tur', 'Manba', 'Nomi', 'Tafsilot', 'Summa'],
      ...ledgerFiltered.map((r) => [r.date, r.kind, r.source, r.label, r.sub ?? '', String(Math.round(r.amount))]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `moliya-${range.label}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const topProducts = Object.entries(ops.perProduct).sort((a, b) => b[1].sale - a[1].sale).slice(0, 10);
  const topServices = Object.entries(ops.perService).sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 10);
  const topCategories = Object.entries(ops.perCategory).sort((a, b) => b[1].revenue - a[1].revenue);
  const allEmployees = Object.values(ops.perEmployee)
    .filter((e) => e.total > 0 || e.works > 0)
    .sort((a, b) => b.total - a.total);

  // A4 PDF chop etish — barcha moliyaviy ko'rsatkichlar jadval shaklida
  function printPdf() {
    const now = new Date();
    const printedAt = `${ymd(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const periodWord = period === 'daily' ? 'kunlik' : period === 'yearly' ? 'yillik' : 'oylik';
    const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const expensesByCat = CATEGORIES.map((c) => {
      const sum = inRangeTxns
        .filter((t) => t.type === 'expense' && (parseDesc(t.description).category ?? 'boshqa') === c.key)
        .reduce((s, t) => s + t.amount, 0);
      return { label: c.label, sum };
    }).filter((r) => r.sum > 0);

    const html = `<!doctype html><html lang="uz"><head><meta charset="utf-8"/>
<title>SSD Klinika — Moliya hisobot (${esc(range.label)})</title>
<style>
  @page { size: A4; margin: 14mm 12mm 20mm; }
  * { box-sizing: border-box; }
  body { font-family: 'DM Sans', Arial, sans-serif; color: #0f172a; font-size: 10.5pt; line-height: 1.35; margin: 0; }
  h1 { font-size: 18pt; margin: 0 0 4pt; letter-spacing: -0.3pt; }
  h2 { font-size: 12pt; margin: 14pt 0 6pt; border-bottom: 1.5pt solid #0f172a; padding-bottom: 3pt; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2.5pt solid #0f172a; padding-bottom: 8pt; margin-bottom: 10pt; }
  .head .meta { font-size: 9pt; color: #475569; text-align: right; }
  .head .meta strong { display: block; color: #0f172a; font-size: 11pt; margin-bottom: 2pt; }
  .kpi { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8pt; margin-bottom: 10pt; }
  .kpi > div { border: 1pt solid #cbd5e1; border-radius: 4pt; padding: 8pt; min-width: 0; overflow: hidden; }
  .kpi small { display: block; font-size: 8.5pt; color: #64748b; text-transform: uppercase; letter-spacing: 0.3pt; font-weight: 600; margin-bottom: 3pt; }
  .kpi strong { font-size: 12.5pt; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .kpi .ok { color: #047857; }
  .kpi .bad { color: #b91c1c; }
  table { width: 100%; border-collapse: collapse; margin-top: 4pt; font-size: 9.5pt; }
  th { background: #f1f5f9; text-align: left; padding: 5pt 6pt; border: 0.5pt solid #cbd5e1; font-weight: 700; font-size: 9pt; text-transform: uppercase; letter-spacing: 0.2pt; }
  td { padding: 4.5pt 6pt; border: 0.5pt solid #e2e8f0; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td { background: #fafbfc; }
  td.r, th.r { text-align: right; }
  tfoot td { font-weight: 700; background: #e2e8f0; border-top: 1pt solid #0f172a; }
  .footer { margin-top: 10pt; padding-top: 5pt; border-top: 0.5pt solid #cbd5e1; font-size: 8pt; color: #94a3b8; text-align: center; page-break-inside: avoid; }
  .page-break { page-break-before: always; }
  .sign-row { display: flex; justify-content: space-between; margin-top: 18pt; page-break-inside: avoid; }
  .sign-row div { width: 62mm; border-top: 0.8pt solid #0f172a; padding-top: 4pt; text-align: center; font-size: 9.5pt; }
  h2 { page-break-after: avoid; break-after: avoid; }
  .muted { color: #64748b; }
  .chip-in { color: #047857; font-weight: 700; }
  .chip-out { color: #b91c1c; font-weight: 700; }
</style></head><body>
  <div class="head">
    <div>
      <h1>Korxona ${esc(periodWord)} hisoboti</h1>
      <div class="muted">SSD Klinika · Sirius Stoma Dent Diagnostika markazi · ssdclinic.uz</div>
    </div>
    <div class="meta">
      <strong>${esc(range.label)}</strong>
      <div>Davr: ${esc(range.fromDate)} — ${esc(range.toDate)}</div>
      <div>Chop etilgan: ${esc(printedAt)}</div>
    </div>
  </div>

  <div class="kpi">
    <div><small>Jami kirim</small><strong class="ok">${fmt(total.income)} so'm</strong></div>
    <div><small>Jami chiqim</small><strong class="bad">${fmt(total.expense)} so'm</strong></div>
    <div><small>Sof foyda</small><strong class="${total.net >= 0 ? 'ok' : 'bad'}">${fmt(total.net)} so'm</strong></div>
  </div>
  <div class="kpi">
    <div><small>Rentabellik</small><strong>${total.income > 0 ? ((total.net / total.income) * 100).toFixed(1) : '0.0'}%</strong></div>
    <div><small>To'lovlar soni</small><strong>${ops.servicesCount} ta</strong></div>
    <div><small>O'rtacha chek</small><strong>${ops.servicesCount > 0 ? fmt(ops.servicesRevenue / ops.servicesCount) : 0} so'm</strong></div>
  </div>

  <h2>1. Korxona kirim-chiqimi (umumiy xulosa)</h2>
  <table>
    <thead><tr><th style="width:56%">Moddalar</th><th class="r">Summa</th><th class="r">Ulushi</th></tr></thead>
    <tbody>
      <tr><td colspan="3" style="background:#ecfdf5;font-weight:700">KIRIM</td></tr>
      <tr><td>Kassa tushumi — xizmatlar, laboratoriya, statsionar, texnik (${ops.servicesCount} ta to'lov)</td>
          <td class="r chip-in">${fmt(ops.servicesRevenue)} so'm</td>
          <td class="r">${total.income > 0 ? ((ops.servicesRevenue / total.income) * 100).toFixed(1) : '0'}%</td></tr>
      <tr><td class="muted" style="padding-left:16pt">shundan texnik buyurtmalar (${ops.techQty} dona) — bemor to'lovi tarkibida</td>
          <td class="r muted">${fmt(ops.techSales)} so'm</td><td class="r muted">—</td></tr>
      <tr><td>Qo'lda kiritilgan boshqa kirimlar</td>
          <td class="r chip-in">${fmt(manualIncome)} so'm</td>
          <td class="r">${total.income > 0 ? ((manualIncome / total.income) * 100).toFixed(1) : '0'}%</td></tr>
      <tr style="font-weight:700"><td>JAMI KIRIM</td><td class="r chip-in">${fmt(total.income)} so'm</td><td class="r">100%</td></tr>

      <tr><td colspan="3" style="background:#fef2f2;font-weight:700">CHIQIM</td></tr>
      <tr><td>Xodimlar ish ulushi (shifokor, stomatolog, laborant, hamshira, texnik)</td>
          <td class="r chip-out">${fmt(ops.doctorShareExpense)} so'm</td>
          <td class="r">${total.expense > 0 ? ((ops.doctorShareExpense / total.expense) * 100).toFixed(1) : '0'}%</td></tr>
      <tr><td>Oylik maosh (netto, davomat asosida) · brutto ${fmt(ops.salGross)} − soliq ${fmt(ops.salTax)}</td>
          <td class="r chip-out">${fmt(ops.salNet)} so'm</td>
          <td class="r">${total.expense > 0 ? ((ops.salNet / total.expense) * 100).toFixed(1) : '0'}%</td></tr>
      <tr><td>Texnik mahsulot tannarxi (COGS)</td>
          <td class="r chip-out">${fmt(ops.techCogs)} so'm</td>
          <td class="r">${total.expense > 0 ? ((ops.techCogs / total.expense) * 100).toFixed(1) : '0'}%</td></tr>
      <tr><td>Operatsion xarajatlar (ijara, kommunal, soliq va boshqalar)</td>
          <td class="r chip-out">${fmt(manualExpense)} so'm</td>
          <td class="r">${total.expense > 0 ? ((manualExpense / total.expense) * 100).toFixed(1) : '0'}%</td></tr>
      <tr style="font-weight:700"><td>JAMI CHIQIM</td><td class="r chip-out">${fmt(total.expense)} so'm</td><td class="r">100%</td></tr>
    </tbody>
    <tfoot>
      <tr><td>SOF FOYDA (kirim − chiqim)</td>
          <td class="r ${total.net >= 0 ? 'chip-in' : 'chip-out'}">${fmt(total.net)} so'm</td>
          <td class="r">${total.income > 0 ? ((total.net / total.income) * 100).toFixed(1) : '0'}%</td></tr>
    </tfoot>
  </table>

  <h2>2. Xodimlar ulushi tarkibi</h2>
  <table>
    <thead><tr><th>Yo'nalish</th><th class="r">Summa</th><th class="r">Ulushi</th></tr></thead>
    <tbody>
      ${[
        ['Davolash xizmatlari ulushi', ops.shareTreat],
        ['Statsionar ulushi', ops.shareStat],
        ['Laboratoriya ishi (laborant)', ops.shareLabWork],
        ["Laboratoriyaga yo'naltirish bonusi", ops.shareLabBonus],
        ['Hamshira muolajalari', ops.shareNurse],
        ['Texnik ishlar', ops.shareTech],
      ].filter(([, v]) => (v as number) > 0).map(([label, v]) => `
        <tr><td>${esc(label)}</td><td class="r chip-out">${fmt(v as number)} so'm</td>
        <td class="r">${ops.doctorShareExpense > 0 ? (((v as number) / ops.doctorShareExpense) * 100).toFixed(1) : '0'}%</td></tr>
      `).join('')}
    </tbody>
    <tfoot><tr><td>JAMI ULUSH</td><td class="r">${fmt(ops.doctorShareExpense)} so'm</td><td class="r">100%</td></tr></tfoot>
  </table>

  ${expensesByCat.length > 0 ? `
  <h2>3. Operatsion xarajatlar kategoriyalar bo'yicha</h2>
  <table>
    <thead><tr><th>Kategoriya</th><th class="r">Summa</th><th class="r">Ulush (%)</th></tr></thead>
    <tbody>
      ${expensesByCat.map((e) => `
        <tr>
          <td>${esc(e.label)}</td>
          <td class="r chip-out">${fmt(e.sum)} so'm</td>
          <td class="r">${total.expense > 0 ? ((e.sum / total.expense) * 100).toFixed(1) : '0'}%</td>
        </tr>
      `).join('')}
    </tbody>
    <tfoot><tr><td>JAMI</td><td class="r">${fmt(expensesByCat.reduce((s2, e) => s2 + e.sum, 0))} so'm</td><td class="r">—</td></tr></tfoot>
  </table>` : ''}

  ${topServices.length > 0 ? `
  <h2>4. Eng ko'p tushum keltirgan xizmatlar</h2>
  <table>
    <thead><tr><th style="width:8%">#</th><th>Xizmat</th><th class="r">Soni</th><th class="r">Tushum</th><th class="r">Ulush</th><th class="r">Klinikada</th></tr></thead>
    <tbody>
      ${topServices.map(([name, v], i) => `
        <tr>
          <td>${i + 1}</td>
          <td>${esc(name)}</td>
          <td class="r">${v.count}</td>
          <td class="r chip-in">${fmt(v.revenue)} so'm</td>
          <td class="r chip-out">${fmt(v.share)} so'm</td>
          <td class="r">${fmt(v.revenue - v.share)} so'm</td>
        </tr>
      `).join('')}
    </tbody>
    <tfoot><tr><td colspan="2">JAMI (top ${topServices.length})</td>
      <td class="r">${topServices.reduce((s2, [, v]) => s2 + v.count, 0)}</td>
      <td class="r">${fmt(topServices.reduce((s2, [, v]) => s2 + v.revenue, 0))} so'm</td>
      <td class="r">${fmt(topServices.reduce((s2, [, v]) => s2 + v.share, 0))} so'm</td>
      <td class="r">${fmt(topServices.reduce((s2, [, v]) => s2 + v.revenue - v.share, 0))} so'm</td></tr></tfoot>
  </table>` : ''}

  ${topCategories.length > 0 ? `
  <h2>4b. Xizmat turlari (kategoriya) bo'yicha tushum</h2>
  <table>
    <thead><tr><th style="width:8%">#</th><th>Xizmat turi</th><th class="r">Xizmatlar</th><th class="r">Soni</th><th class="r">Tushum</th><th class="r">Ulush</th><th class="r">Klinikada</th></tr></thead>
    <tbody>
      ${topCategories.map(([name, v], i) => `
        <tr>
          <td>${i + 1}</td>
          <td>${esc(name)}</td>
          <td class="r">${v.services.size}</td>
          <td class="r">${v.count}</td>
          <td class="r chip-in">${fmt(v.revenue)} so'm</td>
          <td class="r chip-out">${fmt(v.share)} so'm</td>
          <td class="r">${fmt(v.revenue - v.share)} so'm</td>
        </tr>
      `).join('')}
    </tbody>
    <tfoot><tr><td colspan="3">JAMI</td>
      <td class="r">${topCategories.reduce((s2, [, v]) => s2 + v.count, 0)}</td>
      <td class="r">${fmt(topCategories.reduce((s2, [, v]) => s2 + v.revenue, 0))} so'm</td>
      <td class="r">${fmt(topCategories.reduce((s2, [, v]) => s2 + v.share, 0))} so'm</td>
      <td class="r">${fmt(topCategories.reduce((s2, [, v]) => s2 + v.revenue - v.share, 0))} so'm</td></tr></tfoot>
  </table>` : ''}

  ${topProducts.length > 0 ? `
  <h2>5. Texnik buyurtmalar (mahsulotlar)</h2>
  <table>
    <thead><tr><th style="width:8%">#</th><th>Mahsulot</th><th class="r">Soni</th><th class="r">Sotuv</th><th class="r">Tannarx</th><th class="r">Marja</th></tr></thead>
    <tbody>
      ${topProducts.map(([name, v], i) => `
        <tr>
          <td>${i + 1}</td>
          <td>${esc(name)}</td>
          <td class="r">${v.qty}</td>
          <td class="r chip-in">${fmt(v.sale)} so'm</td>
          <td class="r chip-out">${fmt(v.cost)} so'm</td>
          <td class="r">${fmt(v.sale - v.cost)} so'm</td>
        </tr>
      `).join('')}
    </tbody>
    <tfoot><tr><td colspan="2">JAMI</td>
      <td class="r">${ops.techQty}</td>
      <td class="r">${fmt(ops.techSales)} so'm</td>
      <td class="r">${fmt(ops.techCogs)} so'm</td>
      <td class="r">${fmt(ops.techSales - ops.techCogs)} so'm</td></tr></tfoot>
  </table>` : ''}

  ${allEmployees.length > 0 ? `
  <h2>6. Xodimlar bo'yicha hisob-kitob (maosh + ish ulushi)</h2>
  <table>
    <thead><tr><th>F.I.Sh.</th><th>Rol</th><th class="r">Xizmat</th><th class="r">Brutto</th><th class="r">Soliq</th><th class="r">Netto maosh</th><th class="r">Ish ulushi</th><th class="r">Jami</th></tr></thead>
    <tbody>
      ${allEmployees.map((e) => `
        <tr>
          <td>${esc(e.name)}</td>
          <td class="muted">${esc(e.kind)}</td>
          <td class="r">${e.works || '—'}</td>
          <td class="r">${fmt(e.gross)}</td>
          <td class="r muted">${fmt(e.tax)}</td>
          <td class="r chip-out">${fmt(e.net)}</td>
          <td class="r chip-out">${fmt(e.share)}</td>
          <td class="r"><b>${fmt(e.total)}</b></td>
        </tr>
      `).join('')}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="2">JAMI (${allEmployees.length} ta xodim)</td>
        <td class="r">${allEmployees.reduce((s2, e) => s2 + e.works, 0)}</td>
        <td class="r">${fmt(allEmployees.reduce((s2, e) => s2 + e.gross, 0))}</td>
        <td class="r">${fmt(allEmployees.reduce((s2, e) => s2 + e.tax, 0))}</td>
        <td class="r">${fmt(allEmployees.reduce((s2, e) => s2 + e.net, 0))}</td>
        <td class="r">${fmt(allEmployees.reduce((s2, e) => s2 + e.share, 0))}</td>
        <td class="r">${fmt(allEmployees.reduce((s2, e) => s2 + e.total, 0))}</td>
      </tr>
    </tfoot>
  </table>` : ''}

  <div class="sign-row">
    <div>Direktor</div><div>Bosh hisobchi</div>
  </div>

  <div class="footer">SSD Klinika · Moliya hisoboti · ${esc(printedAt)} · ssdclinic.uz</div>
  <script>
    window.addEventListener('load', () => setTimeout(() => { window.print(); }, 180));
  </script>
</body></html>`;

    // Yangi oyna yoki yashirin iframe orqali chop etish — asosiy UI o'zgarmaydi
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    if (!doc) return;
    doc.open();
    doc.write(html);
    doc.close();
    // Chop oynasi yopilgach iframe o'chadi
    const cleanup = () => setTimeout(() => iframe.remove(), 500);
    iframe.contentWindow?.addEventListener('afterprint', cleanup);
    setTimeout(cleanup, 15000);
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>Moliya</h1>
          <p>
            Korxona kirim-chiqimi — xizmatlar, texnik buyurtmalar, oylik maosh va shifokor ulushi birlashtirildi.
            Kirim kassaga real tushgan to‘lovlardan, ulush va maosh esa daromad hisobining yagona manbasidan olinadi.
          </p>
        </div>
        <div className="admin-page-actions" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 4 }}>
            {(['daily', 'monthly', 'yearly'] as const).map((p) => (
              <button key={p}
                className={`admin-btn ${period === p ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
                onClick={() => setPeriod(p)}>
                {p === 'daily' ? 'Kunlik' : p === 'monthly' ? 'Oylik' : 'Yillik'}
              </button>
            ))}
          </div>
          {period === 'daily' && (
            <CalendarField className="admin-input" value={ymd(anchor)}
              onChange={(v) => setAnchor(v ? new Date(v) : new Date())} />
          )}
          {period === 'monthly' && (
            <CalendarField className="admin-input" mode="month" value={`${anchor.getFullYear()}-${pad(anchor.getMonth() + 1)}`}
              onChange={(v) => {
                const [y, m] = v.split('-').map(Number);
                if (y && m) setAnchor(new Date(y, m - 1, 1));
              }} />
          )}
          {period === 'yearly' && (
            <input className="admin-input" type="number" min={2000} max={2100} value={anchor.getFullYear()}
              style={{ width: 120 }}
              onChange={(e) => setAnchor(new Date(Number(e.target.value || new Date().getFullYear()), 0, 1))} />
          )}
          <button className="admin-btn admin-btn-ghost" onClick={printPdf} title="A4 formatda PDF hujjatga chop etish">
            <Printer size={14} /> Oylik hisobot (A4 PDF)
          </button>
          <button className="admin-btn admin-btn-ghost" onClick={exportCsv}>CSV yuklab olish</button>
          <button className="admin-btn admin-btn-primary" onClick={openExpenseModal}>+ Yangi to‘lov</button>
        </div>
      </div>

      <div className="admin-stat-grid">
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Wallet size={18} /></div>
          <div className="admin-stat-copy">
            <small>Jami kirim ({range.label})</small>
            <strong style={{ color: '#16a34a' }}>{fmt(total.income)} soʻm</strong>
            <span className="admin-stat-trend trend-up"><ArrowUpRight size={13} /> kassa to‘lovlari + qo‘lda kirim</span>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><TrendingDown size={18} /></div>
          <div className="admin-stat-copy">
            <small>Jami chiqim</small>
            <strong style={{ color: '#dc2626' }}>{fmt(total.expense)} soʻm</strong>
            <span className="admin-stat-trend trend-down"><ArrowDownRight size={13} /> ulush + maosh + xarajat</span>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Calculator size={18} /></div>
          <div className="admin-stat-copy">
            <small>Sof foyda</small>
            <strong style={{ color: total.net >= 0 ? '#0f172a' : '#dc2626' }}>{fmt(total.net)} soʻm</strong>
            <span className={`admin-stat-trend trend-${total.net >= 0 ? 'up' : 'down'}`}>
              kirim − chiqim
            </span>
          </div>
        </div>
      </div>

      <section className="admin-card">
        <div className="admin-card-head">
          <div>
            <h2>Davriy hisobot (hozir)</h2>
            <small>Bugun, shu oy va shu yil bo‘yicha jami ko‘rsatkichlar.</small>
          </div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Davr</th>
                <th style={{ textAlign: 'right' }}>Kirim</th>
                <th style={{ textAlign: 'right' }}>Chiqim</th>
                <th style={{ textAlign: 'right' }}>Sof foyda</th>
              </tr>
            </thead>
            <tbody>
              {([
                { name: 'Bugun', s: todaySnap },
                { name: 'Shu oy', s: monthSnap },
                { name: 'Shu yil', s: yearSnap },
              ] as const).map((row) => (
                <tr key={row.name}>
                  <td><strong>{row.name}</strong></td>
                  <td style={{ textAlign: 'right', color: '#16a34a', fontVariantNumeric: 'tabular-nums' }}>{fmt(row.s.income)}</td>
                  <td style={{ textAlign: 'right', color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{fmt(row.s.expense)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, color: row.s.net >= 0 ? '#0f172a' : '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{fmt(row.s.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="admin-grid-2" style={{ marginTop: 12 }}>
        <section className="admin-card">
          <div className="admin-card-head">
            <div><h2><Stethoscope size={16} /> Top xizmatlar</h2><small>{range.label}</small></div>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>Xizmat</th><th style={{ textAlign: 'right' }}>Son</th><th style={{ textAlign: 'right' }}>Daromad</th></tr></thead>
              <tbody>
                {topServices.length === 0 && <tr><td colSpan={3} className="admin-cell-muted">Yo‘q.</td></tr>}
                {topServices.map(([name, v]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td style={{ textAlign: 'right' }}>{v.count}</td>
                    <td style={{ textAlign: 'right', color: '#16a34a' }}>{fmt(v.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="admin-card">
          <div className="admin-card-head">
            <div><h2><Stethoscope size={16} /> Top xizmat turlari</h2><small>{range.label} · kategoriyalar reytingi</small></div>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>Xizmat turi</th><th style={{ textAlign: 'right' }}>Xizmatlar</th><th style={{ textAlign: 'right' }}>Son</th><th style={{ textAlign: 'right' }}>Daromad</th></tr></thead>
              <tbody>
                {topCategories.length === 0 && <tr><td colSpan={4} className="admin-cell-muted">Yo‘q.</td></tr>}
                {topCategories.map(([name, v]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td style={{ textAlign: 'right' }}>{v.services.size}</td>
                    <td style={{ textAlign: 'right' }}>{v.count}</td>
                    <td style={{ textAlign: 'right', color: '#16a34a' }}>{fmt(v.revenue)}</td>
                  </tr>
                ))}
              </tbody>
              {topCategories.length > 0 && (
                <tfoot>
                  <tr>
                    <td><strong>JAMI</strong></td>
                    <td style={{ textAlign: 'right' }}>{Array.from(new Set(topCategories.flatMap(([, v]) => Array.from(v.services)))).length}</td>
                    <td style={{ textAlign: 'right' }}>{topCategories.reduce((s, [, v]) => s + v.count, 0)}</td>
                    <td style={{ textAlign: 'right', color: '#16a34a' }}><strong>{fmt(topCategories.reduce((s, [, v]) => s + v.revenue, 0))}</strong></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        <section className="admin-card">
          <div className="admin-card-head">
            <div><h2>Top texnik mahsulotlar</h2><small>sotuv va tannarx bo‘yicha</small></div>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>Mahsulot</th><th style={{ textAlign: 'right' }}>Dona</th><th style={{ textAlign: 'right' }}>Sotuv</th><th style={{ textAlign: 'right' }}>Foyda</th></tr></thead>
              <tbody>
                {topProducts.length === 0 && <tr><td colSpan={4} className="admin-cell-muted">Yo‘q.</td></tr>}
                {topProducts.map(([name, v]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td style={{ textAlign: 'right' }}>{v.qty}</td>
                    <td style={{ textAlign: 'right', color: '#16a34a' }}>{fmt(v.sale)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(v.sale - v.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="admin-card" style={{ marginTop: 12 }}>
          <div className="admin-card-head">
            <div><h2>Xodimlar maosh ro‘yxati</h2><small>brutto × soliq × netto, davomat asosida kunlik hisob</small></div>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr>
                <th>Xodim</th>
                <th>Rol</th>
                <th style={{ textAlign: 'center' }}>Xizmat</th>
                <th style={{ textAlign: 'right' }}>Brutto</th>
                <th style={{ textAlign: 'right' }}>Soliq</th>
                <th style={{ textAlign: 'right' }}>Netto maosh</th>
                <th style={{ textAlign: 'right' }}>Ish ulushi</th>
                <th style={{ textAlign: 'right' }}>Jami</th>
              </tr></thead>
              <tbody>
                {allEmployees.length === 0 && <tr><td colSpan={8} className="admin-cell-muted">Yo‘q.</td></tr>}
                {allEmployees.map((r) => (
                  <tr key={r.name}>
                    <td>
                      <div>{r.name}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>{r.position}</div>
                    </td>
                    <td className="admin-cell-muted" style={{ fontSize: 12 }}>{r.kind}</td>
                    <td style={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{r.works || '—'}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmt(r.gross)}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#64748b' }}>{fmt(r.tax)}</td>
                    <td style={{ textAlign: 'right', color: '#dc2626', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmt(r.net)}</td>
                    <td style={{ textAlign: 'right', color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{fmt(r.share)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmt(r.total)}</td>
                  </tr>
                ))}
              </tbody>
              {allEmployees.length > 0 && (() => {
                const g = allEmployees.reduce((s2, r) => s2 + r.gross, 0);
                const t = allEmployees.reduce((s2, r) => s2 + r.tax, 0);
                const n = allEmployees.reduce((s2, r) => s2 + r.net, 0);
                const sh = allEmployees.reduce((s2, r) => s2 + r.share, 0);
                const tot = allEmployees.reduce((s2, r) => s2 + r.total, 0);
                return (
                  <tfoot>
                    <tr style={{ fontWeight: 700, background: '#f1f5f9' }}>
                      <td colSpan={3}>Jami ({allEmployees.length} ta xodim)</td>
                      <td style={{ textAlign: 'right' }}>{fmt(g)}</td>
                      <td style={{ textAlign: 'right' }}>{fmt(t)}</td>
                      <td style={{ textAlign: 'right', color: '#dc2626' }}>{fmt(n)}</td>
                      <td style={{ textAlign: 'right', color: '#dc2626' }}>{fmt(sh)}</td>
                      <td style={{ textAlign: 'right' }}>{fmt(tot)}</td>
                    </tr>
                  </tfoot>
                );
              })()}
            </table>
          </div>
      </section>

      <section className="admin-card" style={{ marginTop: 12 }}>
        <div className="admin-card-head" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2>Birlashgan kirim-chiqim jurnali</h2>
            <small>{ledgerFiltered.length} ta satr — {range.label}</small>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            {(['all', 'income', 'expense'] as const).map((k) => (
              <button key={k}
                className={`admin-btn ${filter === k ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
                onClick={() => setFilter(k)}>
                {k === 'all' ? 'Barchasi' : k === 'income' ? 'Kirim' : 'Chiqim'}
              </button>
            ))}
          </div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Sana</th>
                <th>Manba</th>
                <th>Nomi</th>
                <th style={{ textAlign: 'right' }}>Summa</th>
                <th>Tur</th>
              </tr>
            </thead>
            <tbody>
              {ledgerFiltered.length === 0 && (
                <tr><td colSpan={5} className="admin-cell-muted">Maʼlumot yo‘q.</td></tr>
              )}
              {ledgerPg.pageRows.map((r, i) => (
                <tr key={i}>
                  <td className="admin-cell-muted">{r.date}</td>
                  <td>{r.source}</td>
                  <td>
                    <div>{r.label}</div>
                    {r.sub && <div style={{ fontSize: 11, color: '#64748b' }}>{r.sub}</div>}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: r.kind === 'income' ? '#16a34a' : '#dc2626' }}>
                    {r.kind === 'income' ? '+' : '−'}{fmt(r.amount)} soʻm
                  </td>
                  <td>
                    <span className={`admin-chip chip-${r.kind === 'income' ? 'ok' : 'danger'}`}>
                      {r.kind === 'income' ? 'kirim' : 'chiqim'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            {ledgerFiltered.length > 0 && (() => {
              const sumInc = ledgerFiltered.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount, 0);
              const sumExp = ledgerFiltered.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount, 0);
              const net = sumInc - sumExp;
              return (
                <tfoot>
                  <tr style={{ background: '#f8fafc', fontWeight: 600 }}>
                    <td colSpan={3} style={{ textAlign: 'right' }}>Jami kirim</td>
                    <td style={{ textAlign: 'right', color: '#16a34a', fontVariantNumeric: 'tabular-nums' }}>
                      +{fmt(sumInc)} soʻm
                    </td>
                    <td></td>
                  </tr>
                  <tr style={{ background: '#f8fafc', fontWeight: 600 }}>
                    <td colSpan={3} style={{ textAlign: 'right' }}>Jami chiqim</td>
                    <td style={{ textAlign: 'right', color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>
                      −{fmt(sumExp)} soʻm
                    </td>
                    <td></td>
                  </tr>
                  <tr style={{ background: '#f1f5f9', fontWeight: 700 }}>
                    <td colSpan={3} style={{ textAlign: 'right' }}>Sof foyda</td>
                    <td style={{ textAlign: 'right', color: net >= 0 ? '#0f172a' : '#dc2626', fontVariantNumeric: 'tabular-nums', fontSize: 15 }}>
                      {fmt(net)} soʻm
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              );
            })()}
          </table>
          <TablePagination {...ledgerPg} />
        </div>
      </section>

      {modal && (
        <div className="appt-modal-backdrop" onClick={() => !saving && setModal(null)}>
          <div className="tp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tw-head">
              <h2>Yangi to‘lov</h2>
              <button className="admin-icon-btn sm" onClick={() => setModal(null)} aria-label="Yopish">
                <X size={16} />
              </button>
            </div>
            <div className="tw-body">
              <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                <button type="button"
                  className={`admin-btn ${modal.type === 'expense' ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
                  onClick={() => setModal({ ...modal, type: 'expense' })}>
                  <TrendingDown size={14} /> Chiqim
                </button>
                <button type="button"
                  className={`admin-btn ${modal.type === 'income' ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
                  onClick={() => setModal({ ...modal, type: 'income' })}>
                  <TrendingUp size={14} /> Kirim
                </button>
              </div>

              <label className="tw-label">
                <span>Kategoriya</span>
                <select value={modal.category}
                  onChange={(e) => setModal({ ...modal, category: e.target.value as Category })}>
                  {CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>{c.label}</option>
                  ))}
                </select>
              </label>

              <div className="appt-modal-row">
                <label className="tw-label">
                  <span>Summa (soʻm)</span>
                  <input type="number" min={0} value={modal.amount}
                    onChange={(e) => setModal({ ...modal, amount: e.target.value })}
                    placeholder="0" autoFocus />
                </label>
                <label className="tw-label">
                  <span>To‘lov usuli</span>
                  <select value={modal.method}
                    onChange={(e) => setModal({ ...modal, method: e.target.value as any })}>
                    <option value="naqd">Naqd</option>
                    <option value="karta">Karta</option>
                    <option value="transfer">O‘tkazma</option>
                  </select>
                </label>
              </div>

              <label className="tw-label">
                <span>Sana</span>
                <CalendarField value={modal.date}
                  onChange={(v) => setModal({ ...modal, date: v })} />
              </label>

              <label className="tw-label">
                <span>Izoh</span>
                <input type="text" value={modal.note}
                  onChange={(e) => setModal({ ...modal, note: e.target.value })}
                  placeholder="masalan: 10-oy uchun elektr toʻlovi" />
              </label>

              {Number(modal.amount) > 0 && (
                <div className="tw-selected-summary">
                  {modal.type === 'expense' ? 'Chiqim' : 'Kirim'}:{' '}
                  <strong style={{ color: modal.type === 'expense' ? '#dc2626' : '#16a34a' }}>
                    {fmt(Number(modal.amount))} soʻm
                  </strong>
                </div>
              )}
            </div>
            <div className="tw-foot">
              <button type="button" className="admin-btn admin-btn-ghost"
                onClick={() => setModal(null)} disabled={saving}>Bekor qilish</button>
              <button type="button" className="admin-btn admin-btn-primary"
                onClick={saveModal} disabled={saving || !modal.amount || Number(modal.amount) <= 0}>
                <Save size={15} /> {saving ? 'Saqlanmoqda…' : 'Saqlash'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
