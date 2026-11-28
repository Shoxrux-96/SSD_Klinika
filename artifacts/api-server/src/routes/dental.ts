import { Router, type IRouter } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { dentalRecordsTable, db } from "@workspace/db";
import { randomUUID } from "node:crypto";

const router: IRouter = Router();

// FDI raqamlari: doimiy tishlar 11–48, bolalar tishlari 51–85
const TOOTH_RE = /^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$/;

function cleanTeeth(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out = [...new Set(list.map(String))];
  return out.filter((t) => TOOTH_RE.test(t));
}

// Bemorning tish kartasi (faqat yozuvi bor tishlar)
router.get("/dental-chart/:patientId", async (req, res) => {
  const rows = await db
    .select()
    .from(dentalRecordsTable)
    .where(eq(dentalRecordsTable.patientId, req.params.patientId));
  res.json(rows);
});

// Bir yoki bir nechta tishga tashxis + xizmatlarni yozish (upsert)
router.post("/dental-chart/:patientId/batch", async (req, res) => {
  const b = req.body ?? {};
  const teeth = cleanTeeth(b.teeth);
  if (teeth.length === 0) return res.status(400).json({ error: "Kamida bitta to'g'ri tish raqami kerak" });
  const condition = String(b.condition ?? "").trim();
  const procedure = String(b.procedure ?? "").trim();
  const notes = b.notes ? String(b.notes) : null;
  const date = String(b.date ?? new Date().toISOString().slice(0, 10));
  const now = Date.now();
  try {
    const values = teeth.map((tooth) => ({
      id: randomUUID(),
      patientId: req.params.patientId,
      patientJshshir: b.patientJshshir ? String(b.patientJshshir) : null,
      tooth,
      condition,
      procedure: procedure || null,
      notes,
      date,
      createdAt: now,
    }));
    const rows = await db
      .insert(dentalRecordsTable)
      .values(values)
      .onConflictDoUpdate({
        target: [dentalRecordsTable.patientId, dentalRecordsTable.tooth],
        set: { condition, procedure: procedure || null, notes, date },
      })
      .returning();
    res.json(rows);
  } catch (e: any) {
    res.status(400).json({ error: "Tish yozuvini saqlashda xatolik" });
  }
});

// Tanlangan tishlar yozuvini o'chirish
router.post("/dental-chart/:patientId/clear", async (req, res) => {
  const teeth = cleanTeeth(req.body?.teeth);
  if (teeth.length === 0) return res.status(400).json({ error: "Tish raqami kerak" });
  await db
    .delete(dentalRecordsTable)
    .where(and(eq(dentalRecordsTable.patientId, req.params.patientId), inArray(dentalRecordsTable.tooth, teeth)));
  res.status(204).send();
});

export default router;
