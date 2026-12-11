import { Router, type IRouter } from "express";
import { db, nurseServicesTable, nurseJobsTable, nurseAssignmentsTable } from "@workspace/db";
import { crudRouter } from "../lib/crud";
import { eq } from "drizzle-orm";

const router: IRouter = Router();

// Hamshira o'zining nurse_jobs yozuvlarigina ko'radi (ma'lumot izolyatsiyasi).
// Admin/kassir/registrator — hammasini ko'radi (crudRouter dan tushadi).
router.get("/nurse-jobs", async (req, res, next) => {
  const au = (req as any).authUser as { role?: string; sub?: string } | undefined;
  if (au?.role !== "hamshira") return next();
  if (!au.sub) return res.json([]);
  try {
    const rows = await db.select().from(nurseJobsTable)
      .where(eq(nurseJobsTable.employeeId, au.sub))
      .orderBy(nurseJobsTable.createdAt);
    res.json(rows);
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message ?? e) });
  }
});


// --- Hamshira xizmatlari katalogi — admin yaratadi va narx belgilaydi.
router.use(crudRouter({
  path: "/nurse-services",
  table: nurseServicesTable,
  idColumn: nurseServicesTable.id,
  defaults: () => ({ addedAt: Date.now() }),
  orderBy: nurseServicesTable.addedAt,
}));

// --- Hamshira ishlari jurnali — hamshira bajargan har bir xizmat alohida qator.
router.use(crudRouter({
  path: "/nurse-jobs",
  table: nurseJobsTable,
  idColumn: nurseJobsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: nurseJobsTable.createdAt,
}));

// --- Hamshira topshiriqlari — shifokor statsionarda kunlik ish sifatida belgilaydi.
router.use(crudRouter({
  path: "/nurse-assignments",
  table: nurseAssignmentsTable,
  idColumn: nurseAssignmentsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: nurseAssignmentsTable.createdAt,
}));

export default router;
