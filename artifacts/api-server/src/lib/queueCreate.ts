// Navbat yozuvini yaratish — YAGONA joy (POST /queue ham, to'lovdan keyingi
// avtomatik navbat ham shu yerdan foydalanadi).
//
// Navbat kassaga bog'lanmagan: qabulda (keldi) va laboratoriya yo'naltirishida darhol yaratiladi.
import { randomUUID } from "node:crypto";
import { gte, sql } from "drizzle-orm";
import { db, queueItemsTable } from "@workspace/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function startOfDayMs(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export type QueueInput = {
  id?: string; patient?: string; patientId?: string | null;
  doctor?: string; doctorId?: string | null;
  service?: string; serviceId?: string | null;
  addedAt?: number; status?: string;
};

async function lockQueue(tx: Tx) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('ssd:queue:number'))`);
}

/** Navbat raqamini server beradi (A001, A002 ...) — chaqiruvchi lockQueue() qilgan bo'lishi kerak. */
async function insertQueue(tx: Tx, b: QueueInput) {
  const addedAt = Number(b.addedAt) || Date.now();
  const todays = await tx.select({ number: queueItemsTable.number })
    .from(queueItemsTable)
    .where(gte(queueItemsTable.addedAt, startOfDayMs(addedAt)));
  let maxToday = 0;
  for (const r of todays as Array<{ number: string }>) {
    const m = (r.number ?? "").match(/\d+/);
    if (m) maxToday = Math.max(maxToday, parseInt(m[0], 10));
  }
  const [ins] = await tx.insert(queueItemsTable).values({
    id: b.id ?? randomUUID(),
    number: `A${String(maxToday + 1).padStart(3, "0")}`,
    patient: b.patient ?? "",
    patientId: b.patientId ?? null,
    doctor: b.doctor ?? "",
    doctorId: b.doctorId ?? null,
    service: b.service ?? "",
    serviceId: b.serviceId ?? null,
    addedAt,
    status: b.status ?? "navbatda",
  }).returning();
  return ins;
}

export async function createQueueItem(b: QueueInput) {
  return db.transaction(async (tx) => {
    await lockQueue(tx);
    return insertQueue(tx, b);
  });
}
