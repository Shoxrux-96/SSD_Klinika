import { Router, type IRouter } from "express";
import {
  transactionsTable, payrollsTable, debtsTable, promoCodesTable,
  serviceAssignmentsTable, stationaryTreatmentsTable, labResultsTable,
  employeesTable, treatmentsTable, patientsTable, db,
} from "@workspace/db";
import { sql, eq, and, or, gt, inArray, like } from "drizzle-orm";
import { crudRouter } from "../lib/crud";

const router: IRouter = Router();

router.use((req, res, next) => {
  if (!req.path.startsWith("/transactions")) return next();
  if (req.method !== "POST" && req.method !== "PUT" && req.method !== "PATCH") return next();
  if (req.body?.type === "refund") {
    return res.status(400).json({ error: "Refund type is disabled" });
  }
  // Kassa yozuvi tekshiruvi: noto'g'ri tur / summa daromad hisobini buzadi.
  // PATCH/PUT da faqat yuborilgan maydonlar tekshiriladi.
  const b = req.body ?? {};
  const isCreate = req.method === "POST";
  if (isCreate || b.type !== undefined) {
    if (b.type !== "income" && b.type !== "expense") {
      return res.status(400).json({ error: "To'lov turi noto'g'ri (income yoki expense)" });
    }
  }
  if (isCreate || b.amount !== undefined) {
    const a = b.amount;
    if (typeof a !== "number" || !Number.isInteger(a) || a <= 0 || a > 10_000_000_000) {
      return res.status(400).json({ error: "Summa musbat butun son bo'lishi kerak" });
    }
  }
  if (isCreate && !b.date) {
    return res.status(400).json({ error: "Sana majburiy" });
  }
  next();
});

// Bemor mavjudligini tekshirish (mavjud bo'lmagan bemorga kassa yozuvi yozilmasin).
router.use(async (req, res, next) => {
  if (req.path !== "/transactions" || req.method !== "POST") return next();
  const pid = req.body?.patientId;
  if (pid) {
    const [p] = await db.select({ id: patientsTable.id }).from(patientsTable).where(eq(patientsTable.id, String(pid)));
    if (!p) return res.status(400).json({ error: "Bemor topilmadi" });
  }
  next();
});

// Har bir xodim O'ZIGA tegishli kassa to'lovlarini ko'ra oladi.
// /transactions (to'liq ro'yxat) faqat moliya + qabulxona rollariga ochiq, ammo
// shifokor / stomatolog / laborant o'z daromadini kassa to'lovidan hisoblaydi.
// Shu sababli faqat employeeId = o'zi bo'lgan 'income' yozuvlari qaytariladi.
// crudRouter /transactions/:id dan OLDIN turishi shart.
// Rol asosida har bir xodim O'ZIGA tegishli kassa to'lovlarini ko'ra oladi:
//   1) Bevosita employeeId = me bo'lgan yozuvlar (primar shifokor/laborant/texnik).
//   2) Xizmat biriktirilgan to'lovlar — service_assignments.doctorShare > 0 (texnik
//      ulushi yoki qo'shimcha shifokor ulushi).
//   3) Statsionar yo'naltirgan yoki olib boruvchi me bo'lgan to'lovlar (description.treatmentId).
//   4) Laboratoriya testida laborant yoki yo'naltirgan shifokor me bo'lgan to'lovlar
//      (lab_result_id ustuni yoki description.labResultId). laborant qiymati lab_results.result
//      JSONida saqlangani uchun shu yerda tahlil qilinadi.
// Daromad formulalari (admin/earnings.ts) shu to'lovlarni o'qiydi, shuning uchun har bir
// rol o'zinikini to'liq ko'radi, admin kabi.
router.get("/transactions/mine", async (req, res) => {
  const authUser = (req as any).authUser as { sub?: string; fullName?: string } | undefined;
  const meId = authUser?.sub;
  if (!meId) return res.json([]);

  let meName: string | undefined = authUser?.fullName;
  if (!meName) {
    const [e] = await db.select({ fullName: employeesTable.fullName })
      .from(employeesTable).where(eq(employeesTable.id, meId));
    meName = e?.fullName;
  }

  const relevant = new Map<string, any>();

  // 1) employeeId = me
  const own = await db.select().from(transactionsTable)
    .where(and(eq(transactionsTable.employeeId, meId), eq(transactionsTable.type, "income")));
  for (const r of own as any[]) relevant.set(r.id, r);

  // 2) xizmat biriktirilgan to'lovlar
  const myAssigns = await db.select({ serviceId: serviceAssignmentsTable.serviceId })
    .from(serviceAssignmentsTable)
    .where(and(eq(serviceAssignmentsTable.employeeId, meId), gt(serviceAssignmentsTable.doctorShare, 0)));
  const serviceIds = (myAssigns as any[]).map((a) => a.serviceId).filter(Boolean);
  if (serviceIds.length > 0) {
    const byService = await db.select().from(transactionsTable)
      .where(and(inArray(transactionsTable.serviceId, serviceIds), eq(transactionsTable.type, "income")));
    for (const r of byService as any[]) relevant.set(r.id, r);
  }

  // 3) Statsionar bog'lanishi — doctor_id, referrer_id, yoki ism orqali.
  const statConds: any[] = [eq(stationaryTreatmentsTable.doctorId, meId), eq(stationaryTreatmentsTable.referrerId, meId)];
  if (meName) {
    statConds.push(eq(stationaryTreatmentsTable.doctorName, meName));
    statConds.push(eq(stationaryTreatmentsTable.referrerName, meName));
  }
  const myStats = await db.select({ id: stationaryTreatmentsTable.id })
    .from(stationaryTreatmentsTable).where(or(...statConds));
  const statIds = new Set((myStats as any[]).map((s) => s.id));

  // 4) Lab testlari — doctorId (labDoctor) menga tegishli yoki result JSON ichidagi
  //    laborant ismi/ID si menga mos kelgan yozuvlar.
  const labByDoctor = await db.select({ id: labResultsTable.id })
    .from(labResultsTable).where(eq(labResultsTable.doctorId, meId));
  const labIds = new Set<string>((labByDoctor as any[]).map((l) => l.id));
  // laborant JSONdan — hamma lab_results dan o'qib, me ga mos kelganlarni tanlaymiz.
  // Odatda jami yozuvlar <10k, bu API bir foydalanuvchi uchun bo'ladi.
  const allLabs = await db.select({ id: labResultsTable.id, result: labResultsTable.result }).from(labResultsTable);
  for (const l of allLabs as any[]) {
    if (labIds.has(l.id) || !l.result) continue;
    let extra: any = null;
    try { extra = JSON.parse(l.result); } catch { continue; }
    const lab = extra?.laborant;
    if (lab && (lab === meId || (meName && lab === meName))) labIds.add(l.id);
  }

  // 5) Men yo'naltirgan laboratoriya (lab_referral) davolashlari — yo'naltirish bonusi uchun
  //    shu davolashning to'lovi (birinchi to'lov sanasi) menga ko'rinishi shart.
  const refTreatIds = new Set<string>();
  const labRefTreatments = await db.select({ id: treatmentsTable.id, notes: treatmentsTable.notes })
    .from(treatmentsTable).where(like(treatmentsTable.notes, "%lab_referral%"));
  for (const t of labRefTreatments as any[]) {
    let n: any = null;
    try { n = JSON.parse(t.notes); } catch { continue; }
    if (n?.kind !== "lab_referral") continue;
    if (n.referredById === meId || n.referredBy === meId || (meName && (n.referredBy === meName || n.referredByName === meName))) refTreatIds.add(t.id);
  }

  if (statIds.size > 0 || labIds.size > 0 || refTreatIds.size > 0) {
    // description.treatmentId yoki description.labResultId orqali to'lovlarni topish.
    // Transaction description JSON matn ko'rinishida — hammasini bir marta o'qib tahlil qilamiz.
    const allTx = await db.select().from(transactionsTable)
      .where(eq(transactionsTable.type, "income"));
    for (const r of allTx as any[]) {
      if (relevant.has(r.id)) continue;
      if (r.labResultId && labIds.has(r.labResultId)) { relevant.set(r.id, r); continue; }
      if (!r.description) continue;
      let extra: any = null;
      try { extra = JSON.parse(r.description); } catch { continue; }
      const tid = extra?.treatmentId;
      const lrid = extra?.labResultId;
      if (tid && (statIds.has(String(tid)) || refTreatIds.has(String(tid)))) { relevant.set(r.id, r); continue; }
      if (lrid && labIds.has(String(lrid))) { relevant.set(r.id, r); continue; }
    }
  }

  const list = Array.from(relevant.values())
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
  res.json(list);
});

router.use(crudRouter({
  path: "/transactions",
  table: transactionsTable,
  idColumn: transactionsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: transactionsTable.createdAt,
  audit: "transaction",
}));

// Har bir xodim o'z oylik konfiguratsiyasini ko'ra oladi (shifokor/stomatolog
// /payrolls ga kira olmaydi — moliya roli). crud /payrolls/:id dan OLDIN turishi shart.
router.get("/payrolls/me", async (req, res) => {
  const authUser = (req as any).authUser as { sub?: string } | undefined;
  const meId = authUser?.sub;
  if (!meId) return res.json([]);
  const rows = await db
    .select()
    .from(payrollsTable)
    .where(eq(payrollsTable.employeeId, meId));
  res.json(rows);
});

router.use(crudRouter({
  path: "/payrolls",
  table: payrollsTable,
  idColumn: payrollsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: payrollsTable.createdAt,
  audit: "payroll",
}));

// Qarzdorlar — alohida jadval (ilgari KV blob)
router.use(crudRouter({
  path: "/debts",
  table: debtsTable,
  idColumn: debtsTable.id,
  defaults: () => ({ deferredAt: Date.now(), status: "ochiq" }),
  orderBy: debtsTable.deferredAt,
  audit: "debt",
}));

// --- Promo kodlar ---
router.use(crudRouter({
  path: "/promo-codes",
  table: promoCodesTable,
  idColumn: promoCodesTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: promoCodesTable.createdAt,
  audit: "promo_code",
}));

router.get("/promo-codes/by-code/:code", async (req, res) => {
  const code = String(req.params.code ?? "").trim().toUpperCase();
  if (!code) return res.status(400).json({ error: "code required" });
  const [row] = await db.select().from(promoCodesTable).where(eq(promoCodesTable.code, code));
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

router.post("/promo-codes/:id/mark-used", async (req, res) => {
  const paymentId = String(req.body?.paymentId ?? "") || null;
  const [row] = await db
    .update(promoCodesTable)
    .set({ usedAt: Date.now(), usedPaymentId: paymentId })
    .where(eq(promoCodesTable.id, req.params.id))
    .returning();
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

router.get("/finance/summary", async (_req, res) => {
  const result: any = await db.execute(sql`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::int AS total_income,
      COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::int AS total_expense,
      COALESCE(SUM(CASE WHEN type = 'refund' THEN amount ELSE 0 END), 0)::int AS total_refund,
      COUNT(*)::int AS tx_count
    FROM transactions
  `);
  res.json(result.rows?.[0] ?? result[0] ?? { total_income: 0, total_expense: 0, total_refund: 0, tx_count: 0 });
});

export default router;
