import { Router, type IRouter } from "express";
import {
  treatmentsTable,
  stationaryTreatmentsTable,
  labResultsTable,
} from "@workspace/db";
import { crudRouter } from "../lib/crud";

const router: IRouter = Router();

router.use(crudRouter({
  path: "/treatments",
  table: treatmentsTable,
  idColumn: treatmentsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: treatmentsTable.createdAt,
}));

router.use(crudRouter({
  path: "/stationary",
  table: stationaryTreatmentsTable,
  idColumn: stationaryTreatmentsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: stationaryTreatmentsTable.createdAt,
}));

router.use(crudRouter({
  path: "/lab-results",
  table: labResultsTable,
  idColumn: labResultsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: labResultsTable.createdAt,
}));

export default router;
