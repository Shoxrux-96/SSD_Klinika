// ===========================================================================
// KASSA TO'LOVI HIMOYASI — server tomonida (klient xatosi yoki eski oyna bo'lsa ham)
// ===========================================================================
// Oldingi xatolar va ularning oldini olish:
//   * Davolashga bog'lanmagan to'lov boshqa xizmat qarzini "yopib" yuborardi
//       → autoLinkPayment: to'lov shu bemorning shu xizmatli ochiq davolashiga bog'lanadi,
//         bo'lmasa kassa uchun davolash yozuvi yaratiladi. Har kirim — aniq davolashga.
//   * Bir davolashga jamidan ortiq to'lov (ikki marta bosish, ikki oyna)
//       → checkTreatmentPayment: to'langan + yangi > jami bo'lsa rad etiladi.
//   * Boshqa bemorning davolashiga to'lov yozilishi → bemor mos kelmasa rad etiladi.
//   * To'lovi bor davolash o'chirilib, to'lov "yetim" qolishi → guardTreatmentDelete.
//   * Davolash narxi to'langan summadan pastga tushirilishi → guardTreatmentUpdate.
// ===========================================================================
import { and, eq, inArray, like } from "drizzle-orm";
import {
  db, transactionsTable, treatmentsTable, techProductsTable, stationaryTreatmentsTable,
  servicesTable, employeesTable, patientsTable,
} from "@workspace/db";

export class GuardError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

function parse(s: unknown): Record<string, any> {
  if (!s) return {};
  try { const o = typeof s === "string" ? JSON.parse(s) : s; return o && typeof o === "object" ? o as Record<string, any> : {}; } catch { return {}; }
}
const fmt = (n: number) => `${Math.round(n).toLocaleString("ru-RU")} so'm`;

/** Shu davolashga tushgan jami kirim (description.treatmentId bo'yicha). */
export async function paidForTreatment(treatmentId: string): Promise<number> {
  const rows = await db.select({ amount: transactionsTable.amount, description: transactionsTable.description })
    .from(transactionsTable)
    // Faqat id bo'yicha oldindan saralab, keyin JSON'ni aniq tekshiramiz (bo'sh joyli/bo'sh joysiz JSON ham mos).
    .where(and(eq(transactionsTable.type, "income"), like(transactionsTable.description, `%${treatmentId.replace(/[%_"\\]/g, "")}%`)));
  return rows.filter((r) => parse(r.description).treatmentId === treatmentId)
    .reduce((s, r) => s + (Number(r.amount) || 0), 0);
}

/** Davolash jami (bemor to'laydigan): xizmatlar + texnik mahsulot (sotuv narxi) + eski texnik ish. */
async function treatmentTotal(price: number, notes: Record<string, any>): Promise<number> {
  let total = Number(price) || 0;
  if (notes.techOrderEnabled) {
    const items: Array<{ name: string; qty: number }> = Array.isArray(notes.techOrderItems) ? notes.techOrderItems : [];
    if (items.length) {
      const prods = await db.select({ name: techProductsTable.name, salePrice: techProductsTable.salePrice })
        .from(techProductsTable).where(inArray(techProductsTable.name, items.map((i) => i.name)));
      const sale = new Map(prods.map((p) => [p.name, Number(p.salePrice) || 0]));
      total += items.reduce((s, i) => s + (Number(i.qty) || 0) * (sale.get(i.name) ?? 0), 0);
    }
    const staff: Array<{ amount: number }> = Array.isArray(notes.techStaffItems) ? notes.techStaffItems : [];
    total += staff.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  }
  return total;
}

/**
 * Davolashga bog'lanmagan kirim (kassada "Yangi to'lov") — aniq davolashga bog'laydi:
 * shu bemorning shu xizmatli, to'lanmagan qismi bor eng eski davolashi; bo'lmasa kassa uchun
 * davolash yozuvi yaratiladi (xodim = to'lovdagi xodim). Qaytaradi: yangilangan description.
 */
export async function autoLinkPayment(row: Record<string, any>): Promise<string | null> {
  const desc = parse(row.description);
  if (row.type !== "income" || desc.treatmentId || desc.kind || row.labResultId) return row.description ?? null;
  if (!row.patientId || !row.serviceId) return row.description ?? null;

  const [svc] = await db.select().from(servicesTable).where(eq(servicesTable.id, String(row.serviceId)));
  const open = await db.select().from(treatmentsTable).where(eq(treatmentsTable.patientId, String(row.patientId)));
  for (const t of open.sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
    const n = parse(t.notes);
    if (n.cancelled) continue;
    const ids: string[] = Array.isArray(n.serviceIds) ? n.serviceIds : [];
    const names: string[] = Array.isArray(n.services) ? n.services : [];
    const has = ids.includes(String(row.serviceId)) || t.serviceId === row.serviceId || (!!svc && names.includes(svc.name));
    if (!has) continue;
    const left = (await treatmentTotal(t.price ?? 0, n)) - (await paidForTreatment(t.id));
    if (left > 0) return JSON.stringify({ ...desc, treatmentId: t.id });
  }

  // Mos ochiq davolash yo'q — kassa uchun davolash yozuvi (narx = chegirmagacha summa).
  const gross = Math.max(Number(row.amount) || 0, Number(desc.amount) || 0);
  let doctorName = desc.doctorName ?? "";
  if (row.employeeId) {
    const [emp] = await db.select({ fullName: employeesTable.fullName }).from(employeesTable).where(eq(employeesTable.id, String(row.employeeId)));
    doctorName = emp?.fullName ?? doctorName;
  }
  let patientName = desc.patientName ?? "";
  if (!patientName) {
    const [p] = await db.select({ fullName: patientsTable.fullName }).from(patientsTable).where(eq(patientsTable.id, String(row.patientId)));
    patientName = p?.fullName ?? "";
  }
  const name = svc?.name ?? desc.serviceName ?? "Xizmat";
  const id = `T-${Date.now().toString(36).toUpperCase()}K`;
  await db.insert(treatmentsTable).values({
    id,
    patientId: String(row.patientId),
    doctorId: doctorName,
    serviceId: String(row.serviceId),
    date: row.date ?? new Date().toISOString().slice(0, 10),
    diagnosis: "",
    price: gross,
    status: "yakunlandi",
    notes: JSON.stringify({
      patientName, service: name, services: [name], serviceIds: [String(row.serviceId)],
      serviceCounts: { [String(row.serviceId)]: 1 }, servicePrices: { [String(row.serviceId)]: gross },
      amount: gross, source: "kassa",
    }),
    createdAt: Date.now(),
  } as any);
  return JSON.stringify({ ...desc, treatmentId: id });
}

/** Davolash/statsionarga kirim: bemor mosligi va ortiqcha to'lov. */
export async function checkTreatmentPayment(row: Record<string, any>): Promise<void> {
  if (row.type !== "income") return;
  const tid: string | undefined = parse(row.description).treatmentId;
  if (!tid || tid.startsWith("nj:") || tid.startsWith("lab:")) return;
  const amount = Number(row.amount) || 0;

  let total: number, patientId: string | null;
  if (tid.startsWith("S-")) {
    const [s] = await db.select().from(stationaryTreatmentsTable).where(eq(stationaryTreatmentsTable.id, tid));
    if (!s) throw new GuardError("Statsionar yozuvi topilmadi — to'lov saqlanmadi.");
    total = Number(s.totalAmount) || 0; patientId = s.patientId ?? null;
  } else {
    const [t] = await db.select().from(treatmentsTable).where(eq(treatmentsTable.id, tid));
    if (!t) throw new GuardError("Davolash yozuvi topilmadi (o'chirilgan bo'lishi mumkin) — to'lov saqlanmadi.");
    total = await treatmentTotal(t.price ?? 0, parse(t.notes)); patientId = t.patientId ?? null;
  }
  if (row.patientId && patientId && row.patientId !== patientId) {
    throw new GuardError("To'lovdagi bemor davolash yozuvidagi bemorga mos emas — to'lov saqlanmadi.");
  }
  const paid = await paidForTreatment(tid);
  if (paid + amount > total) {
    throw new GuardError(`Ortiqcha to'lov: jami ${fmt(total)}, to'langan ${fmt(paid)}, qolgan ${fmt(Math.max(0, total - paid))}.`);
  }
}

/** To'lovi bor davolashni o'chirib bo'lmaydi — to'lov yetim qoladi. */
export async function guardTreatmentDelete(id: string): Promise<void> {
  const paid = await paidForTreatment(id);
  if (paid > 0) throw new GuardError(`Bu davolashga ${fmt(paid)} to'langan — o'chirib bo'lmaydi. Avval kassada to'lovni qaytaring.`);
}

/** Davolash narxi to'langan summadan kam bo'lishi mumkin emas. */
export async function guardTreatmentUpdate(id: string, body: Record<string, any>): Promise<void> {
  if (body.price === undefined && body.notes === undefined) return;
  const [t] = await db.select().from(treatmentsTable).where(eq(treatmentsTable.id, id));
  if (!t) return;
  const price = body.price !== undefined ? Number(body.price) || 0 : Number(t.price) || 0;
  const notes = body.notes !== undefined ? parse(body.notes) : parse(t.notes);
  const total = await treatmentTotal(price, notes);
  const paid = await paidForTreatment(id);
  if (paid > total) {
    throw new GuardError(`Bu davolashga ${fmt(paid)} to'langan — jami summani ${fmt(total)} ga tushirib bo'lmaydi. To'langan xizmatni olib tashlash uchun avval kassada to'lovni qaytaring.`);
  }
}
