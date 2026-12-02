// Bemor qarzlari — davolash jami vs qabul qilingan to'lovlar (FIFO) asosida real hisoblash.
// Alohida "qarz daftar" store yo'q: qoldiq to'g'ridan-to'g'ri treatments va to'lovlar farqidan chiqadi.
import { useEffect, useMemo, useState } from 'react';
import { useTreatments, treatmentTechAmount, type Treatment } from './clinicalData';
import { useTechProducts } from './techStore';

export type DebtRow = {
  id: string;            // treatment id
  patient: string;
  patientId?: string;
  doctor: string;
  date: string;
  services: string[];
  amount: number;
  paid: number;
  debt: number;
  overdue: boolean;
};

export type DebtSummary = {
  list: DebtRow[];
  count: number;         // qoldig'i bor davolashlar soni
  total: number;         // umumiy qoldiq summa
  debtorCount: number;   // har xil qarzdor bemorlar soni
  partialCount: number;  // bo'lib to'lagan (qisman to'lov qilgan) bemorlar soni
};

type PaymentLike = { patientId?: string; patientName?: string; total: number; treatmentId?: string };

const keyOf = (patientId?: string | null, patientName?: string | null) => {
  const pid = (patientId ?? '').trim();
  if (pid) return `id:${pid}`;
  return `nm:${(patientName ?? '').trim()}`;
};

export function computePatientDebts(
  treatments: Treatment[],
  payments: PaymentLike[],
  techSaleByName: Map<string, number>,
  todayStr: string,
): DebtSummary {
  const trByPatient = new Map<string, Treatment[]>();
  for (const t of treatments) {
    if (!t.patient || ((t.amount ?? 0) + treatmentTechAmount(t, techSaleByName)) <= 0) continue;
    const k = keyOf(t.patientId, t.patient);
    const arr = trByPatient.get(k) ?? [];
    arr.push(t);
    trByPatient.set(k, arr);
  }

  // To'lovlar ikki turga bo'linadi:
  // 1) Muayyan davolash uchun (treatmentId bor) — to'g'ridan-to'g'ri o'sha davolashga qo'llanadi
  //    (bemor kaliti ism/UUID mos kelmasa ham — qarzning "to'lansa ham qotib qolishi" shu bilan hal bo'ladi).
  // 2) Umumiy to'lov (treatmentId yo'q) — bemor kaliti bo'yicha FIFO pool.
  const paidByTreatment = new Map<string, number>();
  const paidByPatient = new Map<string, number>();
  for (const p of payments) {
    if (p.treatmentId) {
      paidByTreatment.set(p.treatmentId, (paidByTreatment.get(p.treatmentId) ?? 0) + p.total);
    } else {
      const k = keyOf(p.patientId, p.patientName);
      paidByPatient.set(k, (paidByPatient.get(k) ?? 0) + p.total);
    }
  }

  const list: DebtRow[] = [];
  for (const [key, trs] of trByPatient) {
    const sorted = [...trs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let pool = paidByPatient.get(key) ?? 0;
    for (const t of sorted) {
      const amount = (t.amount ?? 0) + treatmentTechAmount(t, techSaleByName);
      const targeted = Math.min(amount, paidByTreatment.get(t.id) ?? 0);
      const fromPool = Math.min(pool, amount - targeted);
      pool -= fromPool;
      const applied = targeted + fromPool;
      const debt = amount - applied;
      if (debt <= 0) continue;
      list.push({
        id: t.id,
        patient: t.patient,
        patientId: t.patientId,
        doctor: t.doctor,
        date: t.date,
        services: t.services?.length ? t.services : (t.service ? [t.service] : []),
        amount, paid: applied, debt,
        overdue: t.date < todayStr,
      });
    }
  }

  list.sort((a, b) => (a.overdue === b.overdue ? b.debt - a.debt : a.overdue ? -1 : 1));
  const total = list.reduce((s, x) => s + x.debt, 0);

  const byPatient = new Map<string, { debt: number; paid: number }>();
  for (const r of list) {
    const k = r.patientId ? `id:${r.patientId}` : `nm:${r.patient}`;
    const agg = byPatient.get(k) ?? { debt: 0, paid: 0 };
    agg.debt += r.debt;
    agg.paid += r.paid;
    byPatient.set(k, agg);
  }
  let partialCount = 0;
  for (const agg of byPatient.values()) if (agg.paid > 0) partialCount++;

  return { list, count: list.length, total, debtorCount: byPatient.size, partialCount };
}

// Overview'lar uchun: to'lovlarni (/transactions income) va davolashlarni olib, qarzni hisoblaydi.
export function usePatientDebts(): DebtSummary {
  const treatments = useTreatments();
  const techProducts = useTechProducts();
  const techSaleByName = useMemo(
    () => new Map(techProducts.map((p) => [p.name, p.salePrice])),
    [techProducts],
  );
  const [payments, setPayments] = useState<PaymentLike[]>([]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch('/api/transactions');
        const rows = res.ok ? await res.json() : [];
        if (!alive) return;
        const list: PaymentLike[] = (Array.isArray(rows) ? rows : [])
          .filter((r: any) => r.type === 'income')
          .map((r: any) => {
            let extra: any = {};
            try { extra = r.description ? JSON.parse(r.description) : {}; } catch { /* ignore */ }
            return {
              patientId: r.patientId ?? undefined,
              patientName: extra.patientName ?? '',
              total: Number(r.amount) || 0,
              treatmentId: extra.treatmentId ?? undefined,
            };
          });
        setPayments(list);
      } catch { if (alive) setPayments([]); }
    };
    void load();
    const t = window.setInterval(load, 15000);
    return () => { alive = false; window.clearInterval(t); };
  }, []);

  const todayStr = new Date().toISOString().slice(0, 10);
  return useMemo(
    () => computePatientDebts(treatments, payments, techSaleByName, todayStr),
    [treatments, payments, techSaleByName, todayStr],
  );
}
