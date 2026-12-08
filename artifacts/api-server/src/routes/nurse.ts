import { Router, type IRouter } from "express";
import { nurseServicesTable, nurseJobsTable, nurseAssignmentsTable } from "@workspace/db";
import { crudRouter } from "../lib/crud";

const router: IRouter = Router();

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
