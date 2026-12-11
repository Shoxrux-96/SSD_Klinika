import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { db, appointmentsTable, patientsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { safeErrorMessage } from "../lib/safeError";

const router: IRouter = Router();

router.get("/appointments", async (_req, res) => {
  const rows = await db
    .select({
      id: appointmentsTable.id,
      date: appointmentsTable.date,
      time: appointmentsTable.time,
      patient: appointmentsTable.patient,
      patientId: appointmentsTable.patientId,
      doctor: appointmentsTable.doctor,
      doctorId: appointmentsTable.doctorId,
      service: appointmentsTable.service,
      serviceId: appointmentsTable.serviceId,
      status: appointmentsTable.status,
      phone: patientsTable.phone,
    })
    .from(appointmentsTable)
    .leftJoin(patientsTable, eq(patientsTable.id, appointmentsTable.patientId));
  res.json(rows);
});

router.get("/appointments/:id", async (req, res) => {
  const [row] = await db
    .select({
      id: appointmentsTable.id,
      date: appointmentsTable.date,
      time: appointmentsTable.time,
      patient: appointmentsTable.patient,
      patientId: appointmentsTable.patientId,
      doctor: appointmentsTable.doctor,
      doctorId: appointmentsTable.doctorId,
      service: appointmentsTable.service,
      serviceId: appointmentsTable.serviceId,
      status: appointmentsTable.status,
      phone: patientsTable.phone,
    })
    .from(appointmentsTable)
    .leftJoin(patientsTable, eq(patientsTable.id, appointmentsTable.patientId))
    .where(eq(appointmentsTable.id, req.params.id));
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

router.post("/appointments", async (req, res) => {
  try {
    const b = req.body ?? {};
    const fullName = String(b.patient ?? "").trim();
    const phone = String(b.phone ?? "").trim();
    let patientId: string | null = b.patientId ?? null;

    // Faqat bugungi va keyingi sanalarga qabulga yozilish mumkin.
    const date = String(b.date ?? "");
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    if (date && date < todayStr) {
      return res.status(400).json({ error: "O'tgan sanaga qabulga yozib bo'lmaydi" });
    }

    // Bemorni telefon/ism bo'yicha upsert qilamiz — qabulda bemor doimo mavjud bo'lsin.
    if (!patientId && (phone || fullName)) {
      if (phone) {
        const [found] = await db
          .select({ id: patientsTable.id })
          .from(patientsTable)
          .where(eq(patientsTable.phone, phone))
          .limit(1);
        if (found) patientId = found.id;
      }
      if (!patientId && fullName) {
        patientId = randomUUID();
        await db.insert(patientsTable).values({
          id: patientId,
          fullName,
          phone: phone || "",
          address: "",
          addedAt: Date.now(),
        });
      }
    }

    const row = {
      id: b.id ?? randomUUID(),
      date,
      time: b.time ?? "",
      patient: fullName,
      patientId,
      doctor: b.doctor ?? "",
      doctorId: b.doctorId ?? null,
      service: b.service ?? "",
      serviceId: b.serviceId ?? null,
      status: b.status ?? "kutilmoqda",
    };
    const [created] = await db.insert(appointmentsTable).values(row).returning();
    res.status(201).json(created);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Qabulni qo'shishda xatolik") });
  }
});

async function updateAppointment(req: any, res: any) {
  try {
    const patch = { ...req.body };
    delete patch.id;
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: "No fields" });
    const [row] = await db
      .update(appointmentsTable)
      .set(patch)
      .where(eq(appointmentsTable.id, req.params.id))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Qabulni yangilashda xatolik") });
  }
}
router.put("/appointments/:id", updateAppointment);
router.patch("/appointments/:id", updateAppointment);

router.delete("/appointments/:id", async (req, res) => {
  const [row] = await db
    .delete(appointmentsTable)
    .where(eq(appointmentsTable.id, req.params.id))
    .returning();
  if (!row) return res.status(404).json({ error: "Not found" });
  res.status(204).send();
});

export default router;
