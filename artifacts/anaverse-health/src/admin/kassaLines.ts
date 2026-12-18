// ===========================================================================
// KASSA QATORLARI — har bir xizmat ALOHIDA
// ===========================================================================
// Davolash yozuvi kassada bitta umumiy summa emas, xizmatlar bo'yicha qatorlarga
// ajratiladi: kim (bemor), qaysi xizmat, qancha. Har to'lov aniq bitta qatorga
// yoziladi (description.line = serviceId | 'tech' | 'all'), shuning uchun qaysi
// xizmat to'langani va xodim ulushi aniq bo'ladi.
//
// Qator turlari:
//   * serviceId — xizmat (soni × yozilgan paytdagi narx, notes.servicePrices)
//   * 'tech'    — texnik qism (mahsulotlar va eski texnik ish summasi)
//   * 'all'     — eski yozuv: xizmat narxlari summaga mos kelmasa, bitta umumiy qator
// ===========================================================================
import { treatmentTechAmount, type Treatment } from './clinicalData';
import type { Payment } from './paymentsStore';

export type KassaLine = {
  key: string;           // `${treatmentId}#${line}`
  treatmentId: string;
  line: string;          // serviceId | 'tech' | 'all'
  serviceId?: string;
  name: string;
  qty: number;
  amount: number;
};

type Svc = { id: string; name: string; price: number; somValue?: number };

export function treatmentLines(
  t: Treatment,
  services: Svc[],
  salePriceByName: Map<string, number>,
): KassaLine[] {
  const byId = new Map(services.map((s) => [s.id, s]));
  const idByName = new Map(services.map((s) => [s.name, s.id]));
  // Har xizmat soni: serviceCounts → serviceIds (takrorlar) → nomlar (eski yozuv).
  const counts = new Map<string, number>();
  if (t.serviceCounts && Object.keys(t.serviceCounts).length) {
    for (const [id, c] of Object.entries(t.serviceCounts)) if (Number(c) > 0) counts.set(id, Number(c));
  } else if (t.serviceIds?.length) {
    for (const id of t.serviceIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  } else {
    const names = t.services?.length ? t.services : (t.service ? [t.service] : []);
    for (const nm of names) {
      const id = idByName.get(nm);
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  const total = Number(t.amount) || 0;
  const lines: KassaLine[] = [];
  let sum = 0;
  for (const [id, qty] of counts) {
    const unit = t.servicePrices?.[id] ?? (byId.get(id) ? (byId.get(id)!.somValue ?? byId.get(id)!.price) : NaN);
    if (!Number.isFinite(unit)) { sum = NaN; break; }
    const amount = unit * qty;
    sum += amount;
    lines.push({ key: `${t.id}#${id}`, treatmentId: t.id, line: id, serviceId: id, name: byId.get(id)?.name ?? id, qty, amount });
  }
  // Narxlar yig'indisi davolash summasiga mos kelmasa (eski yoki qo'lda o'zgartirilgan) — bitta qator.
  const out: KassaLine[] = (lines.length && sum === total) ? lines : (total > 0 ? [{
    key: `${t.id}#all`, treatmentId: t.id, line: 'all', serviceId: t.serviceIds?.[0],
    name: (t.services?.length ? [...new Set(t.services)] : [t.service ?? 'Davolash']).join(', '), qty: 1, amount: total,
  }] : []);
  const tech = treatmentTechAmount(t, salePriceByName);
  if (tech > 0) {
    const items = (t.techOrderItems ?? []).map((it) => `${it.name} ×${it.qty}`);
    const staff = (t.techStaffItems ?? []).map((it) => it.service);
    out.push({ key: `${t.id}#tech`, treatmentId: t.id, line: 'tech', name: `Texnik: ${[...items, ...staff].join(', ') || 'mahsulot'}`, qty: 1, amount: tech });
  }
  return out;
}

export type LineDebt = KassaLine & { paid: number; debt: number };

/**
 * Bemorning davolash qatorlari bo'yicha to'langan/qarz. To'lov tartibi:
 *   1) aniq qatorga (payment.line) yozilgan to'lov — o'sha qatorga;
 *   2) davolashga bog'langan, qatorsiz (eski) to'lov va laboratoriya krediti — shu davolash qatorlariga ketma-ket;
 *   3) davolashga bog'lanmagan to'lov (kassada qo'lda "Yangi to'lov") — FAQAT o'sha xizmat
 *      qatoriga (serviceId yoki nomi mos). Boshqa xizmat qarzini yopmaydi: aks holda masalan
 *      tahlil uchun to'langan 50 000 keyin yozilgan implant xizmatiga "to'langan" bo'lib chiqardi.
 */
export function allocatePatientLines(
  treatments: Treatment[],
  payments: Payment[],
  linesOf: (t: Treatment) => KassaLine[],
): LineDebt[] {
  const byLine = new Map<string, number>();
  const byTreatment = new Map<string, number>();
  // Bog'lanmagan to'lovlar xizmat bo'yicha: serviceId va nom kalitlari (bitta to'lov bir marta sarflanadi).
  const pool: Array<{ serviceId?: string; name?: string; left: number }> = [];
  for (const p of payments) {
    const amt = Number(p.total) || 0;
    if (p.treatmentId && p.line) byLine.set(`${p.treatmentId}#${p.line}`, (byLine.get(`${p.treatmentId}#${p.line}`) ?? 0) + amt);
    else if (p.treatmentId) byTreatment.set(p.treatmentId, (byTreatment.get(p.treatmentId) ?? 0) + amt);
    else if (amt > 0) pool.push({ serviceId: p.serviceId || undefined, name: p.serviceName || undefined, left: amt });
  }
  const takeFromPool = (l: KassaLine, need: number): number => {
    let got = 0;
    for (const e of pool) {
      if (got >= need) break;
      if (e.left <= 0) continue;
      const match = (e.serviceId && l.serviceId === e.serviceId) || (e.name && (l.name === e.name || l.name.split(', ').includes(e.name)));
      if (!match) continue;
      const take = Math.min(e.left, need - got);
      e.left -= take; got += take;
    }
    return got;
  };
  const out: LineDebt[] = [];
  const sorted = [...treatments].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const t of sorted) {
    const lines = linesOf(t);
    // Tahrirda olib tashlangan xizmatga qilingan to'lov yo'qolmaydi — shu davolashning
    // qolgan xizmatlariga o'tadi (ortiqcha bo'lsa, qarz ko'rinmaydi).
    const keys = new Set(lines.map((l) => l.key));
    let orphan = 0;
    for (const [k, v] of byLine) if (k.startsWith(`${t.id}#`) && !keys.has(k)) orphan += v;
    // Xizmat soni kamaytirilsa — qatordagi ortiqcha to'lov ham boshqa xizmatlarga o'tadi.
    for (const l of lines) orphan += Math.max(0, (byLine.get(l.key) ?? 0) - l.amount);
    let trPool = (byTreatment.get(t.id) ?? 0) + orphan + (Number(t.labCredit) || 0);
    for (const l of lines) {
      const targeted = Math.min(l.amount, byLine.get(l.key) ?? 0);
      let rest = l.amount - targeted;
      const fromTr = Math.min(trPool, rest); trPool -= fromTr; rest -= fromTr;
      const fromPool = takeFromPool(l, rest); rest -= fromPool;
      out.push({ ...l, paid: l.amount - rest, debt: rest });
    }
  }
  return out;
}

/**
 * Bitta to'lov bilan butun davolash to'lanadi — xodim ulushi foizi xizmatlar bo'yicha
 * vaznli: Σ(xizmat summasi × xizmat foizi) / davolash jami (texnik qism foizsiz, lekin
 * maxrajda). Shunda to'lov × foiz = har xizmatdan tegishli ulush yig'indisi.
 */
export function treatmentSharePct(
  t: Treatment, docName: string, services: Svc[], salePriceByName: Map<string, number>,
  shareFor: (name: string, serviceName: string, serviceId?: string) => number,
): number {
  const lines = treatmentLines(t, services, salePriceByName);
  const total = lines.reduce((s, l) => s + l.amount, 0);
  if (total <= 0) return 0;
  let w = 0;
  for (const l of lines) {
    if (l.line === 'tech') continue;
    w += l.amount * shareFor(docName, l.name, l.serviceId);
  }
  return Math.round((w / total) * 10000) / 10000; // 4 xona — yaxlitlash farqi bir necha so'mdan oshmasin
}

export type ShareDetail = { name: string; paid: number; pct: number };

/**
 * Xodimning kassa to'lovlari XIZMATMA-XIZMAT: har xizmatga tushgan summa va uning ulush foizi.
 * To'lov bir nechta xizmatni qamrasa summa xizmat narxiga mutanosib bo'linadi. Ulush to'lov paytidan
 * beri o'zgargan bo'lsa (muzlatilgan sharePct bilan mos kelmasa) — to'lov bitta qatorda, muzlatilgan
 * foiz bilan ko'rsatiladi, shunda yig'indi hisoblangan daromaddan farq qilmaydi.
 */
export function shareBreakdown(
  payments: Payment[], treatments: Treatment[], services: Svc[], salePriceByName: Map<string, number>,
  shareFor: (name: string, serviceName: string, serviceId?: string) => number, empName: string,
): ShareDetail[] {
  const byId = new Map(treatments.map((t) => [t.id, t]));
  const out = new Map<string, ShareDetail>();
  const add = (name: string, paid: number, pct: number) => {
    const key = `${name}|${pct}`;
    const cur = out.get(key);
    if (cur) cur.paid += paid; else out.set(key, { name, paid, pct });
  };
  for (const p of payments) {
    const paid = Number(p.total) || 0;
    const t = p.treatmentId ? byId.get(p.treatmentId) : undefined;
    const all = t ? treatmentLines(t, services, salePriceByName) : [];
    const lines = p.line && p.line !== 'all' ? all.filter((l) => l.line === p.line) : all;
    const sum = lines.reduce((s, l) => s + l.amount, 0);
    const pcts = lines.map((l) => (l.line === 'tech' ? 0 : shareFor(empName, l.name, l.serviceId)));
    const weighted = sum > 0 ? lines.reduce((s, l, i) => s + l.amount * pcts[i], 0) / sum : 0;
    const frozen = typeof p.sharePct === 'number' ? p.sharePct : undefined;
    if (sum > 0 && (frozen === undefined || Math.abs(weighted - frozen) < 0.01)) {
      lines.forEach((l, i) => add(l.name, (paid * l.amount) / sum, pcts[i]));
    } else {
      add(p.serviceName, paid, frozen ?? shareFor(empName, p.serviceName, p.serviceId));
    }
  }
  return [...out.values()];
}

export type ShareEntry = { pid: string; ts: number; patient: string; name: string; paid: number; pct: number };

/** shareBreakdown bilan bir xil hisob, lekin HAR BIR to'lov alohida qator (sana va vaqt bilan) — yangisi tepada. */
export function shareEntries(
  payments: Payment[], treatments: Treatment[], services: Svc[], salePriceByName: Map<string, number>,
  shareFor: (name: string, serviceName: string, serviceId?: string) => number, empName: string,
): ShareEntry[] {
  const byId = new Map(treatments.map((t) => [t.id, t]));
  const out: ShareEntry[] = [];
  for (const p of payments) {
    const paid = Number(p.total) || 0;
    const ts = Number(p.date) || 0;
    const patient = p.patientName || '';
    const t = p.treatmentId ? byId.get(p.treatmentId) : undefined;
    const all = t ? treatmentLines(t, services, salePriceByName) : [];
    const lines = p.line && p.line !== 'all' ? all.filter((l) => l.line === p.line) : all;
    const sum = lines.reduce((s, l) => s + l.amount, 0);
    const pcts = lines.map((l) => (l.line === 'tech' ? 0 : shareFor(empName, l.name, l.serviceId)));
    const weighted = sum > 0 ? lines.reduce((s, l, i) => s + l.amount * pcts[i], 0) / sum : 0;
    const frozen = typeof p.sharePct === 'number' ? p.sharePct : undefined;
    if (sum > 0 && (frozen === undefined || Math.abs(weighted - frozen) < 0.01)) {
      lines.forEach((l, i) => out.push({ pid: p.id, ts, patient, name: l.name, paid: (paid * l.amount) / sum, pct: pcts[i] }));
    } else {
      out.push({ pid: p.id, ts, patient, name: p.serviceName, paid, pct: frozen ?? shareFor(empName, p.serviceName, p.serviceId) });
    }
  }
  return out.sort((a, b) => b.ts - a.ts);
}
