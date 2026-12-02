import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { db, queueItemsTable, patientsTable, transactionsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { safeErrorMessage } from "../lib/safeError";

const router: IRouter = Router();

router.get("/queue", async (_req, res) => {
  const rows = await db.select().from(queueItemsTable).orderBy(queueItemsTable.addedAt);
  // Her bir itemga bog'liq bemor to'lov holatini olish
  const rowsWithPayment = await Promise.all(rows.map(async (row) => {
    const [patient] = row.patientId
      ? await db.select().from(patientsTable).where(eq(patientsTable.id, row.patientId))
      : [undefined];

    // Patient uchun oxirgi transaction (narx uchun)
    const [lastTx] = row.patientId
      ? await db.select().from(transactionsTable)
          .where(eq(transactionsTable.patientId, row.patientId))
          .orderBy(transactionsTable.createdAt)
          .limit(1)
      : [undefined];

    return {
      ...row,
      patientName: patient?.fullName || row.patient || "Noma'lum",
      patientJshshir: patient?.jshshir || "",
      // Navbat satrida to'lov holati saqlanmaydi — real to'lov kassa/qarzdan aniqlanadi.
      paymentStatus: "unknown",
      price: lastTx?.amount || 0,
    };
  }));
  res.json(rowsWithPayment);
});

router.post("/queue", async (req, res) => {
  try {
    const b = req.body ?? {};
    const row = {
      id: b.id ?? randomUUID(),
      number: b.number ?? "",
      patient: b.patient ?? "",
      patientId: b.patientId ?? null,
      doctor: b.doctor ?? "",
      doctorId: b.doctorId ?? null,
      service: b.service ?? "",
      serviceId: b.serviceId ?? null,
      addedAt: b.addedAt ?? Date.now(),
      status: b.status ?? "navbatda",
    };
    const [created] = await db.insert(queueItemsTable).values(row).returning();
    res.status(201).json(created);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Navbatga qo'shishda xatolik") });
  }
});

async function updateQueue(req: any, res: any) {
  try {
    const patch = { ...req.body };
    delete patch.id;
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: "No fields" });
    const [row] = await db
      .update(queueItemsTable)
      .set(patch)
      .where(eq(queueItemsTable.id, req.params.id))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Navbatni yangilashda xatolik") });
  }
}
router.put("/queue/:id", updateQueue);
router.patch("/queue/:id", updateQueue);

router.delete("/queue/:id", async (req, res) => {
  const [row] = await db
    .delete(queueItemsTable)
    .where(eq(queueItemsTable.id, req.params.id))
    .returning();
  if (!row) return res.status(404).json({ error: "Not found" });
  res.status(204).send();
});

export default router;
