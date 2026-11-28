import { Router, type IRouter } from "express";
import { db, geoProvincesTable, geoDistrictsTable, geoMahallasTable } from "@workspace/db";
import { eq, asc } from "drizzle-orm";

const router: IRouter = Router();

// Viloyat → tuman/shahar daraxti (mahallalarsiz — yengil javob)
router.get("/geo/tree", async (_req, res) => {
  const provinces = await db.select().from(geoProvincesTable).orderBy(asc(geoProvincesTable.id));
  const districts = await db.select().from(geoDistrictsTable).orderBy(asc(geoDistrictsTable.id));
  res.json(
    provinces.map((p) => ({
      id: p.id,
      name: p.name,
      nameEn: p.nameEn,
      districts: districts
        .filter((d) => d.provinceId === p.id)
        .map((d) => ({ id: d.id, name: d.name, nameEn: d.nameEn, soato: d.soato })),
    })),
  );
});

// Tanlangan tuman mahallalari
router.get("/geo/districts/:id/mahallas", async (req, res) => {
  const rows = await db
    .select({ id: geoMahallasTable.id, name: geoMahallasTable.name })
    .from(geoMahallasTable)
    .where(eq(geoMahallasTable.districtId, req.params.id))
    .orderBy(asc(geoMahallasTable.id));
  res.json(rows);
});

export default router;
