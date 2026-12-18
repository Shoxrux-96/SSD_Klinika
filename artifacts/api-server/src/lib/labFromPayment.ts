// Laboratoriya yozuvi FAQAT kassada to'langandan keyin paydo bo'ladi: yo'naltirish (lab_referral)
// to'liq to'lansa — har tahlilga "kutilmoqda" yozuvi; to'lov qaytarilsa — boshlanmaganlari o'chadi.
import { randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { db, transactionsTable, treatmentsTable, labResultsTable, servicesTable } from "@workspace/db";

const parse = (s: unknown): Record<string, any> => {
  try { const o = typeof s === "string" ? JSON.parse(s) : s; return o && typeof o === "object" ? o as Record<string, any> : {}; } catch { return {}; }
};

export async function syncLabFromPayment(treatmentId: string): Promise<void> {
  const [t] = await db.select().from(treatmentsTable).where(eq(treatmentsTable.id, treatmentId));
  if (!t) return;
  const n = parse(t.notes);
  if (n.kind !== "lab_referral" || n.cancelled) return;

  // To'langan = kirim + shu to'lovlardagi chegirma (chegirmali to'lov ham qarzni yopadi).
  const rows = await db.select({ amount: transactionsTable.amount, description: transactionsTable.description })
    .from(transactionsTable)
    .where(and(eq(transactionsTable.type, "income"), like(transactionsTable.description, `%${treatmentId.replace(/[%_"\\]/g, "")}%`)));
  const covered = rows.map((r) => ({ amount: r.amount, d: parse(r.description) })).filter((r) => r.d.treatmentId === treatmentId)
    .reduce((s, r) => s + (Number(r.amount) || 0) + (Number(r.d.discount) || 0), 0);

  const existing = await db.select().from(labResultsTable).where(eq(labResultsTable.treatmentId, treatmentId));
  if (covered < (Number(t.price) || 0) || covered <= 0) {
    for (const l of existing) {
      if (l.status === "kutilmoqda") await db.delete(labResultsTable).where(eq(labResultsTable.id, l.id));
    }
    return;
  }

  const ids: string[] = Array.isArray(n.serviceIds) ? n.serviceIds : [];
  for (const serviceId of ids) {
    if (existing.some((l) => l.serviceId === serviceId)) continue;
    const [svc] = await db.select({ name: servicesTable.name }).from(servicesTable).where(eq(servicesTable.id, serviceId));
    await db.insert(labResultsTable).values({
      id: randomUUID(),
      patientId: t.patientId ?? n.patientName,
      doctorId: n.referredBy ?? null,
      treatmentId,
      serviceId,
      testName: svc?.name ?? "Tahlil",
      status: "kutilmoqda",
      date: new Date().toISOString().slice(0, 10),
      createdAt: Date.now(),
      price: 0, // pul davolash yozuvi bo'yicha olingan — kassada qayta qarz chiqmasin
      paymentStatus: "included",
      result: JSON.stringify({ patientName: n.patientName, laborant: t.doctorId, price: 0, paymentStatus: "included" }),
    });
  }
}
