import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { techProductsTable, techOrdersTable, attendanceTable, employeesTable, db } from "@workspace/db";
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

// --- Attendance — davomat (hodim × sana)
// Maxfiylik: admin/registrator/kassir (davomatni boshqaradi) hammasini ko'radi;
// boshqa rollar faqat O'ZINING davomatini oladi.
const ATTENDANCE_MANAGERS = new Set(["admin", "registrator", "kassir"]);
function attendanceScope(req: any): { all: boolean; meId?: string } {
  const u = req.authUser as { sub?: string; role?: string } | undefined;
  // authUser yo'q = API kalit rejimi (rbac.ts allaqachon ruxsat bergan) — to'liq ro'yxat.
  return { all: !u || (!!u.role && ATTENDANCE_MANAGERS.has(u.role)), meId: u?.sub };
}

// Hodim ishga qo'shilgan sana (O'zbekiston vaqti, UTC+5) — shu sanadan oldingi davomat hisobga olinmaydi.
const joinYmd = (addedAt: number) => new Date(Number(addedAt) + 5 * 3600_000).toISOString().slice(0, 10);
async function joinDates(): Promise<Map<string, string>> {
  const rows = await db.select({ id: employeesTable.id, addedAt: employeesTable.addedAt }).from(employeesTable);
  return new Map(rows.map((r) => [r.id, joinYmd(r.addedAt)]));
}

router.get("/attendance", async (req, res) => {
  const { all, meId } = attendanceScope(req);
  if (!all && !meId) return res.json([]);
  const rows = all
    ? await db.select().from(attendanceTable)
    : await db.select().from(attendanceTable).where(eq(attendanceTable.employeeId, meId!));
  const jd = await joinDates();
  res.json(rows.filter((r) => { const j = jd.get(r.employeeId); return !j || r.date >= j; }));
});

router.get("/attendance/:employeeId/:date", async (req, res) => {
  const { all, meId } = attendanceScope(req);
  if (!all && req.params.employeeId !== meId) return res.status(403).json({ error: "Forbidden" });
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
  const [emp] = await db.select({ addedAt: employeesTable.addedAt }).from(employeesTable).where(eq(employeesTable.id, employeeId));
  if (emp && date < joinYmd(emp.addedAt)) {
    return res.status(400).json({ error: `Hodim ${joinYmd(emp.addedAt)} sanasida qo'shilgan — undan oldingi kunga davomat belgilab bo'lmaydi` });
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
