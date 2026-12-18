import { Router, type IRouter } from "express";
import { db, queueItemsTable, patientsTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { safeErrorMessage } from "../lib/safeError";
import { createQueueItem } from "../lib/queueCreate";

const router: IRouter = Router();

router.get("/queue", async (_req, res) => {
  const rows = await db.select().from(queueItemsTable).orderBy(queueItemsTable.addedAt);
  // Bemor ismi/JSHSHIR bitta so'rovda (ilgari har bir qator uchun 2 ta so'rov bo'lardi).
  const ids = [...new Set(rows.map((r) => r.patientId).filter((x): x is string => !!x))];
  const patients = ids.length
    ? await db.select({ id: patientsTable.id, fullName: patientsTable.fullName, jshshir: patientsTable.jshshir })
        .from(patientsTable).where(inArray(patientsTable.id, ids))
    : [];
  const byId = new Map(patients.map((p) => [p.id, p]));
  res.json(rows.map((row) => {
    const p = row.patientId ? byId.get(row.patientId) : undefined;
    return {
      ...row,
      patientName: p?.fullName || row.patient || "Noma'lum",
      patientJshshir: p?.jshshir || "",
    };
  }));
});

// Navbat raqamini SERVER aniqlaydi — dublikat bo'lmasligi kafolatlanadi.
// Bir vaqtda bir nechta registrator qo'shsa ham, advisory lock ketma-ket
// noyob raqam beradi (A001, A002, ...). Client yuborgan number e'tiborga
// olinmaydi (faqat taxmin edi); chipta serverning qaytargan raqamidan chop etiladi.
router.post("/queue", async (req, res) => {
  try {
    const created = await createQueueItem(req.body ?? {});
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
