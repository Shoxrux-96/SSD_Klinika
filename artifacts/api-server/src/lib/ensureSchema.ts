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
  // Yangi: hamshira topshiriqlari (statsionar kunlik rejalashtirish)
  `ALTER TABLE nurse_jobs     ADD COLUMN IF NOT EXISTS stationary_id TEXT`,
  `ALTER TABLE nurse_jobs     ADD COLUMN IF NOT EXISTS assignment_id TEXT`,
  `CREATE TABLE IF NOT EXISTS nurse_assignments (
     id TEXT PRIMARY KEY,
     stationary_id TEXT NOT NULL,
     service_id TEXT,
     service_name TEXT NOT NULL,
     service_price INTEGER NOT NULL DEFAULT 0,
     nurse_share INTEGER NOT NULL DEFAULT 60,
     date TEXT NOT NULL,
     assigned_nurse_id TEXT,
     status TEXT NOT NULL DEFAULT 'kutilmoqda',
     completed_by_nurse_id TEXT,
     completed_at BIGINT,
     nurse_job_id TEXT,
     note TEXT,
     created_at BIGINT NOT NULL
   )`,
  `ALTER TABLE nurse_assignments ADD COLUMN IF NOT EXISTS patient_id   TEXT`,
  `ALTER TABLE nurse_assignments ADD COLUMN IF NOT EXISTS patient_name TEXT`,
  `CREATE INDEX IF NOT EXISTS na_stationary_idx ON nurse_assignments (stationary_id)`,
  `CREATE INDEX IF NOT EXISTS na_date_idx       ON nurse_assignments (date)`,
  `CREATE INDEX IF NOT EXISTS na_status_idx     ON nurse_assignments (status)`,
  `CREATE INDEX IF NOT EXISTS na_assigned_idx   ON nurse_assignments (assigned_nurse_id)`,
  // Eski topshiriqlarga bemor ismini statsionar yozuvidan to'ldiramiz (bir martalik, idempotent).
  `UPDATE nurse_assignments na
     SET patient_name = st.patient_name,
         patient_id   = COALESCE(na.patient_id, st.patient_id)
     FROM stationary_treatments st
    WHERE na.stationary_id = st.id
      AND COALESCE(NULLIF(na.patient_name, ''), NULL) IS NULL
      AND COALESCE(NULLIF(st.patient_name, ''), NULL) IS NOT NULL`,
  // Eski nurse_jobs yozuvlariga bemor ismini statsionardan to'ldiramiz (idempotent).
  `UPDATE nurse_jobs nj
     SET patient_name = st.patient_name,
         patient_id   = COALESCE(nj.patient_id, st.patient_id)
     FROM stationary_treatments st
    WHERE nj.stationary_id = st.id
      AND COALESCE(NULLIF(nj.patient_name, ''), NULL) IS NULL
      AND COALESCE(NULLIF(st.patient_name, ''), NULL) IS NOT NULL`,
  // Transaction performance indekslari (#3) — kodda saqlanadi, yangi deployda
  // ham avtomatik yaratiladi (ilgari qo'lda psql orqali qo'shilgan edi).
  `CREATE INDEX IF NOT EXISTS idx_transactions_created_at_desc ON transactions (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_transactions_type            ON transactions (type)`,
  `CREATE INDEX IF NOT EXISTS idx_transactions_patient_id      ON transactions (patient_id)`,
  `CREATE INDEX IF NOT EXISTS idx_transactions_lab_result_id   ON transactions (lab_result_id) WHERE lab_result_id IS NOT NULL`,
  // Audit log so'rovlari uchun indeks (vaqt bo'yicha tartib).
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_at ON audit_logs (at DESC)`,
  // Navbat statusini normallashtirish: eski 'yakunlandi' -> 'tugatildi'
  // (TV va frontend 'tugatildi' ni kutadi; idempotent).
  `UPDATE queue_items SET status = 'tugatildi' WHERE status = 'yakunlandi'`,
  // Schema versiyasini kuzatish — har deployda qaysi migration to'plami
  // qo'llangani yoziladi (traceability; drizzle-kit o'rnini bosmaydi).
  `CREATE TABLE IF NOT EXISTS schema_migrations (
     version TEXT PRIMARY KEY,
     applied_at BIGINT NOT NULL
   )`,
  // Yo'naltirishlar jadvali
  `CREATE TABLE IF NOT EXISTS referrals (
     id TEXT PRIMARY KEY,
     treatment_id TEXT,
     patient_id TEXT NOT NULL,
     patient_name TEXT NOT NULL DEFAULT '',
     doctor_id TEXT NOT NULL,
     doctor_name TEXT NOT NULL DEFAULT '',
     service_id TEXT NOT NULL,
     service_name TEXT NOT NULL DEFAULT '',
     category_name TEXT NOT NULL DEFAULT '',
     price INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'kutilmoqda',
     queue_id TEXT,
     created_at BIGINT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS ref_patient_idx ON referrals (patient_id)`,
  `CREATE INDEX IF NOT EXISTS ref_doctor_idx  ON referrals (doctor_id)`,
  `CREATE INDEX IF NOT EXISTS ref_status_idx  ON referrals (status)`,
];

// Har bir STEPS to'plami o'zgarganda bu versiyani oshiring (sana-tartib).
const SCHEMA_VERSION = "2026-12-15.1";

export async function ensureSchema(): Promise<void> {
  for (const stmt of STEPS) {
    try {
      await db.execute(sql.raw(stmt));
    } catch (err) {
      logger.warn({ err, stmt }, "ensureSchema step failed (continuing)");
    }
  }
  // Versiyani qayd etamiz (idempotent — allaqachon bor bo'lsa tegmaydi).
  try {
    await db.execute(sql`INSERT INTO schema_migrations (version, applied_at)
      VALUES (${SCHEMA_VERSION}, ${Date.now()})
      ON CONFLICT (version) DO NOTHING`);
    logger.info({ version: SCHEMA_VERSION }, "schema ensured");
  } catch (err) {
    logger.warn({ err }, "schema_migrations stamp failed (continuing)");
  }
}
