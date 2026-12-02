import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { techProductsTable, techOrdersTable, techJobsTable, techWorksTable, attendanceTable, db } from "@workspace/db";
import { crudRouter } from "../lib/crud";

const router: IRouter = Router();

// --- Tech products — mahsulotlar katalogi (narx + tannarx)
router.use(crudRouter({
  path: "/tech-products",
  table: techProductsTable,
  idColumn: techProductsTable.id,
  defaults: () => ({ addedAt: Date.now() }),
  orderBy: techProductsTable.addedAt,
}));

// --- Tech orders — tibbiy texnik buyurtmalar (ilgari KV blob)
router.use(crudRouter({
  path: "/tech-orders",
  table: techOrdersTable,
  idColumn: techOrdersTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: techOrdersTable.createdAt,
}));

// --- Tech jobs — texnik xodimlar bajargan xizmatlar (har xizmat alohida qator + summa)
router.use(crudRouter({
  path: "/tech-jobs",
  table: techJobsTable,
  idColumn: techJobsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: techJobsTable.createdAt,
}));

// --- Tech works — texnik hodimga yo'naltirilgan ish topshiriqlari (status + natija + to'lov)
// Texnik hodim — faqat o'ziga tegishli ishlarni ko'radi (bemor ma'lumotlari sizib chiqmasligi uchun).
router.get("/tech-works", async (req, res) => {
  const authUser = (req as any).authUser as { role?: string; sub?: string } | undefined;
  if (authUser?.role === "texnik" && authUser.sub) {
    const own = await db.select().from(techWorksTable)
      .where(eq(techWorksTable.employeeId, authUser.sub))
      .orderBy(techWorksTable.createdAt);
    return res.json(own);
  }
  const rows = await db.select().from(techWorksTable).orderBy(techWorksTable.createdAt);
  res.json(rows);
});

// Yaratish — (treatmentId, employeeId, serviceName) bo'yicha upsert: mavjud bo'lsa qaytaradi (status/natijani buzmaydi).
router.post("/tech-works", async (req, res) => {
  const b = req.body ?? {};
  const employeeId = String(b.employeeId ?? "");
  const serviceName = String(b.serviceName ?? "");
  if (!employeeId || !serviceName) {
    return res.status(400).json({ error: "employeeId va serviceName kerak" });
  }
  try {
    // Mavjud ishni qayta yaratmaslik uchun tekshiramiz
    if (b.treatmentId) {
      const [existing] = await db.select().from(techWorksTable).where(
        and(
          eq(techWorksTable.treatmentId, String(b.treatmentId)),
          eq(techWorksTable.employeeId, employeeId),
          eq(techWorksTable.serviceName, serviceName),
        ),
      );
      if (existing) return res.status(200).json(existing);
    }
    const row = {
      id: b.id ?? randomUUID(),
      treatmentId: b.treatmentId ?? null,
      patientId: b.patientId ?? null,
      patientName: b.patientName ?? null,
      doctorId: b.doctorId ?? null,
      doctorName: b.doctorName ?? null,
      employeeId,
      serviceName,
      amount: Math.max(0, Math.round(Number(b.amount) || 0)),
      status: "kutilmoqda",
      result: null,
      paymentStatus: b.paymentStatus === "paid" ? "paid" : "unpaid",
      date: String(b.date ?? new Date().toISOString().slice(0, 10)),
      startedAt: null,
      completedAt: null,
      createdAt: Date.now(),
    };
    const [created] = await db.insert(techWorksTable).values(row).returning();
    res.status(201).json(created);
  } catch (e: any) {
    res.status(400).json({ error: e?.message ?? "Insert failed" });
  }
});

// Yangilash — texnik hodim status/natija kiritadi; kassir/admin to'lovni belgilaydi.
// Yakunlangan ishni (status === "yakunlandi") boshqa hech kim o'zgartira olmaydi.
router.patch("/tech-works/:id", async (req, res) => {
  const b = req.body ?? {};
  try {
    const [current] = await db.select().from(techWorksTable).where(eq(techWorksTable.id, req.params.id));
    if (!current) return res.status(404).json({ error: "Not found" });
    // Texnik hodim — faqat o'z ishini o'zgartira oladi.
    const authUser = (req as any).authUser as { role?: string; sub?: string } | undefined;
    if (authUser?.role === "texnik" && current.employeeId !== authUser.sub) {
      return res.status(403).json({ error: "Bu ish sizga tegishli emas" });
    }
    if (current.status === "yakunlandi") {
      return res.status(409).json({ error: "Yakunlangan ishni o'zgartirib bo'lmaydi" });
    }
    const patch: Record<string, unknown> = {};
    // To'lov holati (kassir/admin)
    if (b.paymentStatus === "paid" || b.paymentStatus === "unpaid") patch.paymentStatus = b.paymentStatus;
    // Natija matni (texnik)
    if (typeof b.result === "string") patch.result = b.result;
    // Status o'tishi: kutilmoqda -> jarayonda -> yakunlandi
    if (b.status === "jarayonda") {
      // To'lovsiz boshlab bo'lmaydi
      const pay = patch.paymentStatus ?? current.paymentStatus;
      if (pay !== "paid") return res.status(409).json({ error: "Avval kassada to'lov qilinishi kerak" });
      patch.status = "jarayonda";
      if (!current.startedAt) patch.startedAt = Date.now();
    } else if (b.status === "yakunlandi") {
      patch.status = "yakunlandi";
      patch.completedAt = Date.now();
    } else if (b.status === "kutilmoqda") {
      patch.status = "kutilmoqda";
    }
    if (Object.keys(patch).length === 0) return res.status(200).json(current);
    const [updated] = await db.update(techWorksTable).set(patch).where(eq(techWorksTable.id, req.params.id)).returning();
    res.json(updated);
  } catch (e: any) {
    res.status(400).json({ error: e?.message ?? "Update failed" });
  }
});

router.delete("/tech-works/:id", async (req, res) => {
  await db.delete(techWorksTable).where(eq(techWorksTable.id, req.params.id));
  res.status(204).send();
});

// --- Attendance — davomat (hodim × sana)
router.get("/attendance", async (_req, res) => {
  const rows = await db.select().from(attendanceTable);
  res.json(rows);
});

router.get("/attendance/:employeeId/:date", async (req, res) => {
  const [row] = await db.select().from(attendanceTable).where(
    and(eq(attendanceTable.employeeId, req.params.employeeId), eq(attendanceTable.date, req.params.date)),
  );
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

router.post("/attendance", async (req, res) => {
  const b = req.body ?? {};
  const employeeId = String(b.employeeId ?? "");
  const date = String(b.date ?? "");
  const status = String(b.status ?? "");
  if (!employeeId || !date || !["keldi", "kech", "kelmagan"].includes(status)) {
    return res.status(400).json({ error: "employeeId, date (YYYY-MM-DD), status (keldi|kech|kelmagan) kerak" });
  }
  // Mavjud bo'lsa — qaytarish; yangi — qo'shish (idempotent, lekin status o'zgarmaydi)
  const [existing] = await db.select().from(attendanceTable).where(
    and(eq(attendanceTable.employeeId, employeeId), eq(attendanceTable.date, date)),
  );
  if (existing) return res.status(200).json(existing);
  const row = {
    id: b.id ?? randomUUID(),
    employeeId, date, status,
    createdAt: Date.now(),
  };
  try {
    const [created] = await db.insert(attendanceTable).values(row).returning();
    res.status(201).json(created);
  } catch (e: any) {
    res.status(400).json({ error: e?.message ?? "Insert failed" });
  }
});

router.delete("/attendance/:employeeId/:date", async (req, res) => {
  const result = await db.delete(attendanceTable).where(
    and(eq(attendanceTable.employeeId, req.params.employeeId), eq(attendanceTable.date, req.params.date)),
  );
  res.status(204).send();
});

export default router;
