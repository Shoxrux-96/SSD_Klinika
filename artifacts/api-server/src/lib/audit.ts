import { randomUUID } from "node:crypto";
import type { Request } from "express";
import { db, auditLogsTable } from "@workspace/db";

// Moliyaviy va muhim mutatsiyalarni audit jurnaliga yozish — best-effort,
// hech qachon asosiy so'rovni bloklamaydi (xato bo'lsa jim yutiladi).
export async function writeAudit(
  req: Request,
  action: string,
  entity: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
): Promise<void> {
  try {
    const au = (req as any).authUser as { sub?: string } | undefined;
    await db.insert(auditLogsTable).values({
      id: randomUUID(),
      actor: au?.sub ?? null,
      action,
      entity,
      entityId: entityId ?? null,
      before: (before ?? null) as any,
      after: (after ?? null) as any,
      at: Date.now(),
    });
  } catch {
    /* swallow — audit hech qachon biznes oqimini to'xtatmaydi */
  }
}
