import { Router, type IRouter, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { eq, type SQL, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import type { PgTable } from "drizzle-orm/pg-core";
import { transactionsTable, queueItemsTable, treatmentsTable, employeesTable, servicesTable, patientsTable } from "@workspace/db";
import { safeErrorMessage } from "./safeError";
import { writeAudit } from "./audit";

// Description dan treatmentId ni ajratish
function extractTreatmentIdFromDescription(description: any): string | null {
  if (!description) return null;
  try {
    const desc = typeof description === 'string' ? JSON.parse(description) : description;
    return desc?.treatmentId ?? null;
  } catch {
    return null;
  }
}

type CrudOpts<T extends PgTable> = {
  path: string;
  table: T;
  idColumn: any;
  defaults?: (body: any) => Record<string, unknown>;
  beforeWrite?: (body: any) => Record<string, unknown> | Promise<Record<string, unknown>>;
  orderBy?: SQL<any> | any;
  // Pagination settings (optional)
  pageSize?: number;
  pageParam?: "page" | "cursor";
  // Audit: muhim mutatsiyalarni (POST/PUT/PATCH/DELETE) audit jurnaliga yozadi.
  // Qiymat = entity nomi (masalan "transaction", "payroll").
  audit?: string;
};

export function crudRouter<T extends PgTable>(opts: CrudOpts<T>): IRouter {
  const r: IRouter = Router();
  const { path, table, idColumn } = opts;

  r.get(path, async (req, res) => {
    // Paginatsiya: ?limit=&offset= berilsa qo'llanadi; aks holda — barcha yozuvlar
    // (backward compatible — mavjud frontend chaqiriqlari o'zgarmaydi).
    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const hasLimit = Number.isFinite(rawLimit) && rawLimit > 0;
    const hasOffset = Number.isFinite(rawOffset) && rawOffset >= 0;
    const limit = hasLimit ? Math.min(rawLimit, 5000) : undefined;
    const offset = hasOffset ? rawOffset : 0;
    let q: any = db.select().from(table as any);
    if (opts.orderBy) q = q.orderBy(opts.orderBy);
    if (limit !== undefined) q = q.limit(limit).offset(offset);
    const rows = await q;
    res.json(rows);
  });

  r.get(`${path}/:id`, async (req, res) => {
    const [row] = await db.select().from(table as any).where(eq(idColumn, req.params.id));
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  });

  r.post(path, async (req, res) => {
    try {
      const base = {
        id: req.body?.id ?? randomUUID(),
        ...(opts.defaults ? opts.defaults(req.body ?? {}) : {}),
        ...(req.body ?? {}),
      };
      const row = opts.beforeWrite ? await opts.beforeWrite(base) : base;
      const [created] = (await db.insert(table as any).values(row).returning()) as any[];
      
      // Agar bu transactions jadvali bo'lsa va income turiga murojaat bo'lsa, navbatga avtomatik qo'shamiz
      if (opts.path === '/transactions' && created.type === 'income') {
        const treatmentId = extractTreatmentIdFromDescription(created.description);
        if (treatmentId) {
          // Davolash ma'lumotlarini olish
          const [treatment] = await db.select({
            patientId: treatmentsTable.patientId,
            patientJshshir: treatmentsTable.patientJshshir,
            doctorId: treatmentsTable.doctorId,
            serviceId: treatmentsTable.serviceId,
          }).from(treatmentsTable).where(eq(treatmentsTable.id, treatmentId));
          
          if (treatment) {
            // Patient nomini patients jadvalidan olish (patientId bo'lsa)
            let patientName = treatment.patientJshshir || "";
            if (treatment.patientId) {
              const [patient] = await db.select({ fullName: patientsTable.fullName })
                .from(patientsTable)
                .where(eq(patientsTable.id, treatment.patientId));
              patientName = patient?.fullName || treatment.patientJshshir || "";
            }
            
            // Shifokor ismini olish
            let doctorName = "";
            if (treatment.doctorId) {
              const [emp] = await db.select({ fullName: employeesTable.fullName })
                .from(employeesTable)
                .where(eq(employeesTable.id, treatment.doctorId));
              doctorName = emp?.fullName || "";
            }
            
            // Xizmat nomini olish
            let serviceName = "";
            if (treatment.serviceId) {
              const [svc] = await db.select({ name: servicesTable.name })
                .from(servicesTable)
                .where(eq(servicesTable.id, treatment.serviceId));
              serviceName = svc?.name || "";
            }
            
            // Navbat raqami generirasib qo'shamiz
            const qNumber = `A${String(Math.floor(Math.random() * 900) + 100).padStart(3, '0')}`;
            
            const qRow = {
              id: `Q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              number: qNumber,
              patient: patientName,
              patientId: treatment.patientId ?? null,
              doctor: doctorName,
              service: serviceName,
              serviceId: treatment.serviceId ?? null,
              addedAt: Date.now(),
              status: "navbatda",
            };
            
            try {
              await db.insert(queueItemsTable).values(qRow).catch((e) => console.warn('Auto-queue creation failed:', e));
            } catch (e) {
              console.warn('Auto-queue creation failed:', e);
            }
          }
        }
      }
      
      if (opts.audit) void writeAudit(req, "create", opts.audit, created?.id ?? null, null, created);
      res.status(201).json(created);
    } catch (e: any) {
      res.status(400).json({ error: safeErrorMessage(e, "Qo'shishda xatolik") });
    }
  });

  const upd = async (req: Request, res: Response) => {
    try {
      const patch = { ...(req.body ?? {}) };
      delete patch.id;
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ error: "No fields" });
      }
      let before: any = null;
      if (opts.audit) {
        [before] = await db.select().from(table as any).where(eq(idColumn, req.params.id));
      }
      const final = opts.beforeWrite ? await opts.beforeWrite(patch) : patch;
      const [row] = await db
        .update(table as any)
        .set(final)
        .where(eq(idColumn, req.params.id))
        .returning();
      if (!row) return res.status(404).json({ error: "Not found" });
      if (opts.audit) void writeAudit(req, "update", opts.audit, String(req.params.id), before ?? null, row);
      res.json(row);
    } catch (e: any) {
      res.status(400).json({ error: safeErrorMessage(e, "Yangilashda xatolik") });
    }
  };
  r.put(`${path}/:id`, upd);
  r.patch(`${path}/:id`, upd);

  r.delete(`${path}/:id`, async (req, res) => {
    const [row] = (await db
      .delete(table as any)
      .where(eq(idColumn, req.params.id))
      .returning()) as any[];
    if (!row) return res.status(404).json({ error: "Not found" });
    if (opts.audit) void writeAudit(req, "delete", opts.audit, String(req.params.id), row, null);
    res.status(204).send();
  });

  return r;
}
