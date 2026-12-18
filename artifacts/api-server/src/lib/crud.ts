import { Router, type IRouter, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { and, eq, gt, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import type { PgTable } from "drizzle-orm/pg-core";
import { transactionsTable } from "@workspace/db";
import { autoLinkPayment, checkTreatmentPayment, GuardError } from "./paymentGuards";
import { syncLabFromPayment } from "./labFromPayment";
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

async function syncLab(tx: any) {
  const tid = tx?.type === 'income' ? extractTreatmentIdFromDescription(tx.description) : null;
  if (tid) await syncLabFromPayment(tid).catch((e) => console.warn('lab record sync failed:', e));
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
      const row: Record<string, any> = opts.beforeWrite ? await opts.beforeWrite(base) : base;

      // Kassa kirimi: har to'lov aniq davolashga bog'lanadi, bemor mosligi va ortiqcha
      // to'lov tekshiriladi (paymentGuards.ts). Xato bo'lsa 409 + tushunarli xabar.
      if (opts.path === '/transactions' && row.type === 'income') {
        try {
          row.description = await autoLinkPayment(row);
          await checkTreatmentPayment(row);
        } catch (e) {
          if (e instanceof GuardError) return res.status(e.status).json({ error: e.message });
          throw e;
        }
      }

      // Takroriy kirimdan himoya: bir xil davolash (yoki bemor+xizmat) uchun bir xil
      // summa 2 daqiqa ichida ikkinchi marta yozilmaydi (tugmani ikki marta bosish,
      // ikki oynadan bir vaqtda to'lash). 409 qaytaramiz — kassir xabarni ko'radi.
      if (opts.path === '/transactions' && row.type === 'income' && Number(row.amount) > 0) {
        const tid = extractTreatmentIdFromDescription(row.description);
        const since = Date.now() - 2 * 60_000;
        const recent = await db.select({
          id: transactionsTable.id, patientId: transactionsTable.patientId,
          serviceId: transactionsTable.serviceId, description: transactionsTable.description,
        }).from(transactionsTable).where(and(
          eq(transactionsTable.type, 'income'),
          eq(transactionsTable.amount, Number(row.amount)),
          gt(transactionsTable.createdAt, since),
        ));
        // Kalit: davolash + xizmat + qator (bir davolashdagi har xil xizmatlar alohida to'lanadi).
        const lineOf = (d: unknown) => { try { return (typeof d === 'string' ? JSON.parse(d) : d as any)?.line ?? null; } catch { return null; } };
        const sameSvc = (t: { serviceId: string | null; description: string | null }) =>
          (t.serviceId ?? null) === (row.serviceId ?? null) && lineOf(t.description) === lineOf(row.description);
        const dup = recent.find((t) => tid
          ? extractTreatmentIdFromDescription(t.description) === tid && sameSvc(t)
          : (!!row.patientId && t.patientId === row.patientId && sameSvc(t)));
        if (dup) {
          return res.status(409).json({ error: "Bu to'lov hozirgina qabul qilingan (takroriy to'lov). Kassa ro'yxatini tekshiring.", duplicateOf: dup.id });
        }
      }

      const [created] = (await db.insert(table as any).values(row).returning()) as any[];
      
      // To'langan laboratoriya yo'naltirishi → Laboratoriya sahifasida yozuv ochiladi (navbatga tegilmaydi).
      if (opts.path === '/transactions') await syncLab(created);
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
    if (opts.path === '/transactions') await syncLab(row);
    if (opts.audit) void writeAudit(req, "delete", opts.audit, String(req.params.id), row, null);
    res.status(204).send();
  });

  return r;
}
