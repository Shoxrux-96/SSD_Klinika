// Idempotent "soft" schema migrations the API runs on startup.
// Drizzle-kit push is managed separately; this fills in additive columns
// so a deploy doesn't break when a new field is referenced before push.
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { logger } from "./logger";

const STEPS: string[] = [
  // Hamshira: ulush asosida daromad (xizmatning to'liq narxi + hamshira ulushi %)
  `ALTER TABLE nurse_services ADD COLUMN IF NOT EXISTS nurse_share INTEGER NOT NULL DEFAULT 60`,
  `ALTER TABLE nurse_jobs     ADD COLUMN IF NOT EXISTS service_price INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE nurse_jobs     ADD COLUMN IF NOT EXISTS nurse_share   INTEGER NOT NULL DEFAULT 60`,
];

export async function ensureSchema(): Promise<void> {
  for (const stmt of STEPS) {
    try {
      await db.execute(sql.raw(stmt));
    } catch (err) {
      logger.warn({ err, stmt }, "ensureSchema step failed (continuing)");
    }
  }
}
