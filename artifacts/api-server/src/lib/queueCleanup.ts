// Navbat jadvalini tozalab turish — TV faqat 'navbatda'/'kabinetda' ni
// ko'rsatadi, tugatilgan yozuvlar faqat o'tmish. Ularni cheksiz saqlamaymiz:
// tugatilgan va retention muddatidan eski yozuvlar o'chiriladi.
//
// Navbat yozuvi tahlil/daromad uchun ishlatilmaydi (u treatments/transactions
// jadvallarida), shuning uchun eski tugatilganlarni o'chirish xavfsiz.
import { db, queueItemsTable } from "@workspace/db";
import { and, inArray, lt } from "drizzle-orm";
import { logger } from "./logger";

const RETENTION_MS = 3 * 24 * 60 * 60 * 1000; // 3 kun — bugun + 2 kun ko'rinadi
const INTERVAL_MS = 6 * 60 * 60 * 1000;        // har 6 soatda bir marta

export async function cleanupQueueOnce(): Promise<number> {
  const cutoff = Date.now() - RETENTION_MS;
  const removed = await db
    .delete(queueItemsTable)
    .where(and(
      inArray(queueItemsTable.status, ["tugatildi", "yakunlandi"]),
      lt(queueItemsTable.addedAt, cutoff),
    ))
    .returning({ id: queueItemsTable.id });
  if (removed.length > 0) {
    logger.info({ removed: removed.length }, "queue cleanup: eski tugatilgan yozuvlar o'chirildi");
  }
  return removed.length;
}

export function startQueueCleanup(): void {
  // Startda bir marta, keyin davriy.
  cleanupQueueOnce().catch((err) => logger.warn({ err }, "queue cleanup (start) failed"));
  const timer = setInterval(() => {
    cleanupQueueOnce().catch((err) => logger.warn({ err }, "queue cleanup (interval) failed"));
  }, INTERVAL_MS);
  // Node jarayoni tozalanishda timer to'xtashiga xalaqit bermasin.
  if (typeof timer.unref === "function") timer.unref();
}
