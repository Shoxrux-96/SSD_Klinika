import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  db,
  labResultsTable,
  queueItemsTable,
  treatmentsTable,
  stationaryTreatmentsTable,
  settingsTable,
  employeesTable,
  servicesTable,
  serviceCategoriesTable,
  transactionsTable,
  patientsTable,
} from "@workspace/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { crudRouter } from "../lib/crud";
import { safeErrorMessage } from "../lib/safeError";
import { writeAudit } from "../lib/audit";

const router: IRouter = Router();


// Laboratoriya buyurtmasi bo'yicha to'langan jami (har bir to'lov — tranzaksiya, lab_result_id orqali).
async function labPaidMap(labIds?: string[]): Promise<Map<string, number>> {
  const rows = await db
    .select({ id: transactionsTable.labResultId, sum: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)` })
    .from(transactionsTable)
    .where(labIds
      ? and(sql`${transactionsTable.labResultId} is not null`, inArray(transactionsTable.labResultId, labIds))
      : sql`${transactionsTable.labResultId} is not null`)
    .groupBy(transactionsTable.labResultId);
  return new Map(rows.filter((r) => r.id).map((r) => [String(r.id), Number(r.sum) || 0]));
}

// Laboratoriya kreditini hisoblash: to'langan laboratoriya tahlili (paid, price>0) davolash ichidagi
// xuddi shu nomdagi xizmat summasidan AYIRILADI — bemor ikki marta to'lamasin.
// Har to'lov faqat bitta davolash xizmatiga bog'lanadi (eng eski mos davolash). Hisob o'qish vaqtida
// qayta hisoblanadi, shuning uchun to'lov/davolash o'zgarganda sinxronlash muammosi yo'q.
async function computeLabCredits(patientId?: string) {
  const payingStatus = inArray(labResultsTable.paymentStatus, ["paid", "partial"]);
  const labWhere = patientId ? and(eq(labResultsTable.patientId, patientId), payingStatus) : payingStatus;
  const trWhere = patientId ? eq(treatmentsTable.patientId, patientId) : undefined;
  const [labs, trs] = await Promise.all([
    db.select().from(labResultsTable).where(labWhere).orderBy(labResultsTable.createdAt),
    trWhere
      ? db.select().from(treatmentsTable).where(trWhere).orderBy(treatmentsTable.createdAt)
      : db.select().from(treatmentsTable).orderBy(treatmentsTable.createdAt),
  ]);
  // treatmentId -> { amount, names }
  const out = new Map<string, { amount: number; names: string[] }>();
  const used = new Set<string>(); // "treatmentId|key" — bir xizmat bir marta kreditlanadi
  const paid = await labPaidMap(labs.map((l) => l.id));
  for (const lab of labs) {
    const paidAmt = Math.min(lab.price, paid.get(lab.id) ?? 0);
    if (!(paidAmt > 0)) continue;
    const key = lab.serviceId ? `id:${lab.serviceId}` : `name:${String(lab.testName ?? "").trim().toLowerCase()}`;
    const svc = { id: lab.serviceId ?? "", name: String(lab.testName ?? "") };
    const tr = trs.find((t) => t.patientId === lab.patientId && treatmentCovers(t, svc) && !used.has(`${t.id}|${key}`));
    if (!tr) continue;
    used.add(`${tr.id}|${key}`);
    const cur = out.get(tr.id) ?? { amount: 0, names: [] };
    cur.amount += paidAmt;
    cur.names.push(lab.testName);
    out.set(tr.id, cur);
  }
  return out;
}

// --- Davolashlar (ambulator) — /treatments. Davolash tarixi va shifokor/stomatolog formalari shu yerdan.
// GET javobiga labCredit qo'shiladi (to'langan laboratoriya summasi — davolash qarzidan ayiriladi).
router.get("/treatments", async (_req, res) => {
  try {
    const rows = await db.select().from(treatmentsTable).orderBy(treatmentsTable.createdAt);
    const cr = await computeLabCredits();
    res.json(rows.map((r) => ({ ...r, labCredit: cr.get(r.id)?.amount ?? 0 })));
  } catch (e: any) {
    res.status(500).json({ error: safeErrorMessage(e, "Davolashlarni olishda xatolik") });
  }
});
router.get("/treatments/:id", async (req, res) => {
  try {
    const [row] = await db.select().from(treatmentsTable).where(eq(treatmentsTable.id, req.params.id));
    if (!row) return res.status(404).json({ error: "Not found" });
    const cr = await computeLabCredits(row.patientId);
    res.json({ ...row, labCredit: cr.get(row.id)?.amount ?? 0 });
  } catch (e: any) {
    res.status(500).json({ error: safeErrorMessage(e, "Davolashni olishda xatolik") });
  }
});
router.use(crudRouter({
  path: "/treatments",
  table: treatmentsTable,
  idColumn: treatmentsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  orderBy: treatmentsTable.createdAt,
}));

// --- Statsionar kunlik to'lov — yagona qiymat, admin belgilaydi, barcha bemorlarga bir xil.
// Settings jadvalida saqlanadi; keshda ham turadi (crud beforeWrite sinxron ishlaydi).
const STAT_FEE_KEY = "stationary_daily_fee";
let statFeeCache = 0;
db.select().from(settingsTable).where(eq(settingsTable.key, STAT_FEE_KEY))
  .then(([row]) => { statFeeCache = Math.max(0, Math.round(Number(row?.value) || 0)); })
  .catch(() => { /* jadval hali yo'q bo'lsa — 0 */ });

router.get("/stationary/daily-fee", (_req, res) => {
  res.json({ fee: statFeeCache });
});

router.put("/stationary/daily-fee", async (req, res) => {
  try {
    const fee = Number(req.body?.fee);
    if (!Number.isFinite(fee) || fee < 0 || fee > 1_000_000_000) {
      return res.status(400).json({ error: "Kunlik to'lov noto'g'ri qiymat" });
    }
    const value = Math.round(fee);
    const now = Date.now();
    await db.insert(settingsTable)
      .values({ key: STAT_FEE_KEY, value, updatedAt: now })
      .onConflictDoUpdate({ target: settingsTable.key, set: { value, updatedAt: now } });
    statFeeCache = value;
    // Mavjud barcha statsionar yozuvlarni yangi narx bo'yicha qayta hisoblaymiz.
    await db.update(stationaryTreatmentsTable)
      .set({ dailyPrice: value, totalAmount: sql`${stationaryTreatmentsTable.days} * ${value}` });
    res.json({ fee: value });
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Kunlik to'lovni saqlashda xatolik") });
  }
});

// Shifokor/stomatolog faqat o'zi olib boruvchi yoki yo'naltirgan statsionar yozuvlarini ko'radi (server tomonida).
async function statScope(req: any): Promise<{ id: string; name: string } | null | "all"> {
  const au = req.authUser as { role?: string; sub?: string } | undefined;
  // To'liq ko'rish: admin, registrator, kassir. Shifokor/stomatolog — faqat o'zinikini.
  // Boshqa rollar (laborant, hamshira) moliyaviy statsionar ma'lumotini ko'rmaydi.
  if (au?.role === "admin" || au?.role === "registrator" || au?.role === "kassir") return "all";
  if (!au?.sub || (au.role !== "shifokor" && au.role !== "stomatolog")) return null;
  const [emp] = await db.select({ id: employeesTable.id, fullName: employeesTable.fullName })
    .from(employeesTable).where(eq(employeesTable.id, au.sub));
  return emp ? { id: emp.id, name: emp.fullName } : null;
}
function ownStat(row: any, me: { id: string; name: string }) {
  return row.doctorId === me.id || row.referrerId === me.id
    || row.doctorName === me.name || row.referrerName === me.name;
}
// --- Statsionar DAROMAD hisob-kitobi (API orqali, kassaga to'langan ulush asosida) ---
// Har bir statsionar yozuvi uchun:
//   total            = days * dailyPrice
//   doctorShareGross = round(total * doctorSharePercent / 100)   (admin belgilagan %)
//   referrerPay      = min(doctorShareGross, referrerAmount)     (yo'naltirganga bir martalik aniq summa)
//   doctorNet        = doctorShareGross - referrerPay            (olib boruvchiga qoladi)
//   paid             = shu statsionar uchun kassaga tushgan jami (transactions.description.treatmentId)
//   ratio            = paid / total  (0..1)
//   earnedAttending  = round(doctorNet * ratio)                  (to'langaniga mutanosib)
//   earnedReferrer   = round(referrerPay * ratio)
// Shifokor/stomatolog faqat o'zinikini, admin/kassir/registrator — barchasini oladi.
router.get("/stationary/earnings", async (req, res, next) => {
  try {
    const me = await statScope(req);
    if (me === null) return res.json({ rows: [] });

    const stats = await db.select().from(stationaryTreatmentsTable).orderBy(stationaryTreatmentsTable.createdAt);

    // Kassaga to'langan summalar (income) — description.treatmentId bo'yicha jamlanadi.
    const txns = await db.select().from(transactionsTable);
    const paidByStat = new Map<string, number>();
    for (const t of txns as any[]) {
      if (t.type !== "income") continue;
      let tid: string | undefined;
      try { tid = t.description ? JSON.parse(t.description).treatmentId : undefined; } catch { tid = undefined; }
      if (!tid) continue;
      paidByStat.set(tid, (paidByStat.get(tid) ?? 0) + (Number(t.amount) || 0));
    }

    const visible = (me === "all") ? (stats as any[]) : (stats as any[]).filter((r) => ownStat(r, me));
    const rows = visible.map((r) => {
      const days = Math.max(0, Math.round(Number(r.days) || 0));
      const dailyPrice = Math.max(0, Math.round(Number(r.dailyPrice) || 0));
      const pct = Math.min(100, Math.max(0, Math.round(Number(r.doctorSharePercent) || 0)));
      const refAmount = Math.max(0, Math.round(Number(r.referrerAmount) || 0));
      const total = Math.max(0, days * dailyPrice);
      const doctorShareGross = Math.round((total * pct) / 100);
      const referrerPay = Math.min(doctorShareGross, refAmount);
      const doctorNet = doctorShareGross - referrerPay;
      const paid = Math.max(0, Math.min(total, paidByStat.get(r.id) ?? 0));
      const ratio = total > 0 ? paid / total : 0;
      const earnedAttending = Math.round(doctorNet * ratio);
      const earnedReferrer = Math.round(referrerPay * ratio);
      return {
        id: r.id,
        patientId: r.patientId ?? null,
        patientName: r.patientName ?? "",
        doctorId: r.doctorId ?? null,
        doctorName: r.doctorName ?? "",
        referrerId: r.referrerId ?? null,
        referrerName: r.referrerName ?? "",
        department: r.department ?? null,
        admitDate: r.admitDate,
        dischargeDate: r.dischargeDate ?? null,
        effectiveDate: r.dischargeDate || r.admitDate,
        status: r.status,
        days, dailyPrice, doctorSharePercent: pct, referrerAmount: refAmount,
        total, doctorShareGross, referrerPay, doctorNet,
        paid, paidRatio: Math.round(ratio * 100),
        earnedAttending, earnedReferrer, earned: earnedAttending + earnedReferrer,
      };
    });
    res.json({ rows });
  } catch (e: any) {
    res.status(500).json({ error: safeErrorMessage(e, "Statsionar daromadini hisoblashda xatolik") });
  }
});

router.get("/stationary", async (req, res, next) => {
  try {
    const me = await statScope(req);
    if (me === "all") return next();
    const rows = await db.select().from(stationaryTreatmentsTable).orderBy(stationaryTreatmentsTable.createdAt);
    if (!me) return res.json([]);
    res.json(rows.filter((r) => ownStat(r, me)));
  } catch (e: any) {
    res.status(500).json({ error: safeErrorMessage(e, "Statsionar ro'yxatini olishda xatolik") });
  }
});
router.get("/stationary/:id", async (req, res, next) => {
  try {
    const me = await statScope(req);
    if (me === "all") return next();
    const [row] = await db.select().from(stationaryTreatmentsTable).where(eq(stationaryTreatmentsTable.id, req.params.id));
    if (!row || !me || !ownStat(row, me)) return res.status(404).json({ error: "Not found" });
    res.json(row);
  } catch (e: any) {
    res.status(500).json({ error: safeErrorMessage(e, "Statsionar yozuvini olishda xatolik") });
  }
});

// --- Statsionar davolashlar — /stationary.
// Kunlik narx klientdan qabul qilinmaydi: har doim admin belgilagan yagona kunlik to'lov.
// Summa faqat kun soni yuborilganda qayta hisoblanadi (narx o'zgarishi /daily-fee orqali ommaviy yangilanadi).
// Statsionar davolashga yo'naltirish va olib borish — faqat shifokor/stomatolog.
// Boshqa rollar (registrator, hamshira, laborant, texnik ...) referrerId/doctorId sifatida kelsa, RAD etiladi.
async function assertStationaryRole(empId: unknown, which: "doctor" | "referrer") {
  if (empId === null || empId === undefined || empId === "") return;
  const id = String(empId);
  const [emp] = await db
    .select({ id: employeesTable.id, role: employeesTable.role })
    .from(employeesTable)
    .where(eq(employeesTable.id, id));
  const err = (msg: string) => {
    const e: any = new Error(msg);
    e.publicMessage = msg;
    return e;
  };
  if (!emp) {
    throw err(`Hodim topilmadi: ${which === "doctor" ? "olib boruvchi" : "yo'naltirgan"}`);
  }
  if (emp.role !== "shifokor" && emp.role !== "stomatolog") {
    throw err(
      `${which === "doctor" ? "Olib boruvchi" : "Yo'naltirgan"} faqat shifokor yoki stomatolog bo'lishi mumkin (hozirgi rol: ${emp.role})`,
    );
  }
}

router.use(crudRouter({
  path: "/stationary",
  table: stationaryTreatmentsTable,
  idColumn: stationaryTreatmentsTable.id,
  defaults: () => ({ createdAt: Date.now() }),
  beforeWrite: async (body) => {
    await assertStationaryRole(body.doctorId, "doctor");
    await assertStationaryRole(body.referrerId, "referrer");
    const out: Record<string, unknown> = { ...body, dailyPrice: statFeeCache };
    if (body.days !== undefined) {
      const days = Math.max(1, Math.round(Number(body.days)) || 1);
      out.days = days;
      out.totalAmount = days * statFeeCache;
    }
    return out;
  },
  orderBy: stationaryTreatmentsTable.createdAt,
  audit: "stationary",
}));

// --- Lab natijalari (laborant yozadi) — /lab-results.
// Laborant narx kiritmay, narx patient traktatdan olinadi. Faqat testName, result, status kiritadi.
router.post("/lab-results", async (req, res) => {
  try {
    const b = req.body ?? {};
    const patientId = b.patientId;

    // Narx faqat xizmat katalogidan (b.serviceId). Davolash narxidan olinmaydi.
    const billing = await labBilling(String(patientId ?? ""), b.serviceId);
    const price = billing.price;
    const paymentStatus = billing.paymentStatus;

    const row = {
      serviceId: b.serviceId ? String(b.serviceId) : null,
      id: b.id ?? randomUUID(),
      patientId: patientId,
      patientJshshir: b.patientJshshir,
      doctorId: b.doctorId,
      treatmentId: b.treatmentId,
      testName: b.testName ?? "",
      result: b.result ?? "",
      unit: b.unit ?? "",
      referenceRange: b.referenceRange ?? "",
      status: b.status ?? "tayyor",
      date: b.date ?? new Date().toISOString().split("T")[0],
      createdAt: b.createdAt ?? Date.now(),
      // To'lov ma'lumotlari - laborant kiritmay, avtomatik hosilaydi
      price: price, // Avtomatik patient traktatdan
      paymentStatus: paymentStatus, // Avtomatik "unpaid" boshlanadi
      // Navbat bog'lanishi (laborant kiritganda quyidagi ma'lumotlar keladi)
      queueItemId: b.queueItemId ?? null,
    };

    // Transaction avtomatik yaratilmaydi, chunki narx patient traktatdan keladi
    // Agar navbat item bo'lsa, uning statusini yangilash
    if (row.queueItemId) {
      await db
        .update(queueItemsTable)
        .set({ status: "laborattaydigan" }) // Laboraga yuborilgan
        .where(eq(queueItemsTable.id, row.queueItemId));
    }

    const [created] = await db
      .insert(labResultsTable)
      .values(row)
      .returning();

    res.status(201).json(created);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Laboratoriya natijalari yozishda xatolik") });
  }
});

// Natijani tahrirlash (laborant)
router.patch("/lab-results/:id", async (req, res) => {
  try {
    const patch = { ...req.body };
    delete patch.id;

    // Laborant narx o'zgartira olmasligi kerak - faqat test natijasi va status
    // Agar o'zgartirilgan bo'lsa, oldinchisini saqlaymiz
    const [existingResult] = await db
      .select()
      .from(labResultsTable)
      .where(eq(labResultsTable.id, req.params.id));

    if (!existingResult) return res.status(404).json({ error: "Not found" });

    // To'lovsiz tahlil ishga tushmaydi: narxli buyurtma faqat to'langandan keyin jarayonga o'tadi.
    if (patch.status && patch.status !== "kutilmoqda" && existingResult.price > 0 && existingResult.paymentStatus !== "paid") {
      return res.status(409).json({ error: "To'lov qilinmagan — tahlil boshlanmaydi" });
    }

    // Faqat test ma'lumotlarini tahrirlash - narx o'zgartirilmagan
    const updateData: any = {};
    if (patch.testName !== undefined) updateData.testName = patch.testName;
    if (patch.result !== undefined) updateData.result = patch.result;
    if (patch.unit !== undefined) updateData.unit = patch.unit;
    if (patch.referenceRange !== undefined) updateData.referenceRange = patch.referenceRange;
    if (patch.status !== undefined) updateData.status = patch.status;
    if (patch.date !== undefined) updateData.date = patch.date;

    const [row] = await db
      .update(labResultsTable)
      .set(updateData)
      .where(eq(labResultsTable.id, req.params.id))
      .returning();

    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Laboratoriya natijalari tahrirlashda xatolik") });
  }
});

router.get("/lab-results", async (_req, res) => {
  const rows = await db.select().from(labResultsTable).orderBy(labResultsTable.createdAt);
  const paid = await labPaidMap(rows.map((r) => r.id));
  res.json(rows.map((r) => ({ ...r, paidAmount: paid.get(r.id) ?? 0 })));
});

router.get("/lab-results/:id", async (req, res) => {
  const [row] = await db
    .select()
    .from(labResultsTable)
    .where(eq(labResultsTable.id, req.params.id));
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

router.delete("/lab-results/:id", async (req, res) => {
  // Transaction ham o'chirilishi mumkin (agar kerak bo'lsa)
  const [row] = await db
    .delete(labResultsTable)
    .where(eq(labResultsTable.id, req.params.id))
    .returning();
  if (!row) return res.status(404).json({ error: "Not found" });
  res.status(204).send();
});

// --- Laboratoriya buyurtmasi (laborant to'g'ridan-to'g'ri qabulda xizmat tanlaydi) ---
// Narx serverda xizmat katalogidan olinadi (klient narxini yubora olmaydi). Yangi buyurtma
// to'lanmagan holatda yaratiladi; kassa to'lagach (POST /lab-payments) laborant ishni boshlaydi.
async function isLabService(serviceId: string): Promise<{ id: string; name: string; price: number } | null> {
  const [svc] = await db.select().from(servicesTable).where(eq(servicesTable.id, serviceId));
  if (!svc || svc.archived) return null;
  const cats = await db.select().from(serviceCategoriesTable);
  const labCatIds = new Set(cats.filter((c) => /lab/i.test(c.name ?? "")).map((c) => c.id));
  if (!svc.categoryId || !labCatIds.has(svc.categoryId)) return null;
  return { id: svc.id, name: svc.name, price: Math.max(0, Math.round(Number(svc.price) || 0)) };
}

// Davolash xizmatlari: ID ro'yxati (notes.serviceIds — yangi yozuvlar) va nomlar (eski yozuvlar uchun).
function treatmentServices(t: { notes?: string | null; serviceId?: string | null }) {
  let parsed: any = {};
  try { parsed = JSON.parse(t.notes ?? "{}") ?? {}; } catch { /* ignore */ }
  const ids: string[] = Array.isArray(parsed.serviceIds) ? parsed.serviceIds.map(String) : [];
  const names: string[] = Array.isArray(parsed.services) ? parsed.services.map((n: any) => String(n).trim().toLowerCase()) : [];
  return { ids, names, hasIds: ids.length > 0 };
}

// Laboratoriya xizmati davolashda bormi? Yangi (ID bor) davolashda FAQAT ID bo'yicha solishtiriladi;
// eski (ID yo'q) davolashda xizmat nomi bo'yicha (orqaga moslik).
function treatmentCovers(t: any, svc: { id: string; name: string }): boolean {
  const s = treatmentServices(t);
  if (s.hasIds) return s.ids.includes(svc.id);
  return s.names.includes(svc.name.trim().toLowerCase());
}

// Xizmat bemorning davolashi ichida allaqachon hisoblanganmi? (ikki marta to'lovning oldini olish)
async function isIncludedInTreatment(patientId: string, svc: { id: string; name: string }): Promise<boolean> {
  if (!patientId || !svc?.id) return false;
  const today = new Date().toISOString().slice(0, 10);
  const rows = await db.select().from(treatmentsTable).where(eq(treatmentsTable.patientId, patientId));
  return rows.some((t) => !(t.status === "yakunlandi" && t.date !== today) && treatmentCovers(t, svc));
}

// Laboratoriya tahlili narxi: faqat xizmat katalogidan. Davolashda allaqachon bo'lsa — "included" (0 so'm).
async function labBilling(patientId: string, serviceId: unknown): Promise<{ price: number; paymentStatus: string; serviceName?: string }> {
  if (!serviceId) return { price: 0, paymentStatus: "unpaid" };
  const svc = await isLabService(String(serviceId));
  if (!svc) return { price: 0, paymentStatus: "unpaid" };
  if (await isIncludedInTreatment(patientId, svc)) return { price: 0, paymentStatus: "included", serviceName: svc.name };
  return { price: svc.price, paymentStatus: svc.price > 0 ? "unpaid" : "paid", serviceName: svc.name };
}

router.post("/lab-results/order", async (req, res) => {
  try {
    const b = req.body ?? {};
    const patientName = String(b.patientName ?? "").trim();
    if (!b.serviceId) return res.status(400).json({ error: "Xizmat tanlanmagan" });
    if (!patientName && !b.patientId) return res.status(400).json({ error: "Bemor tanlanmagan" });
    const svc = await isLabService(String(b.serviceId));
    if (!svc) return res.status(400).json({ error: "Tanlangan xizmat laboratoriya xizmati emas yoki topilmadi" });
    const billing = await labBilling(String(b.patientId ?? ""), svc.id);

    const now = Date.now();
    const [created] = await db.insert(labResultsTable).values({
      id: randomUUID(),
      patientId: b.patientId ?? `walkin_${now}`,
      patientJshshir: b.patientJshshir ?? null,
      doctorId: null,
      treatmentId: null,
      serviceId: svc.id,
      testName: svc.name,
      result: JSON.stringify({ patientName, source: "order" }),
      unit: "",
      referenceRange: "",
      status: "kutilmoqda",
      date: new Date().toISOString().slice(0, 10),
      createdAt: now,
      price: billing.price,
      paymentStatus: billing.paymentStatus,
      queueItemId: null,
    }).returning();
    res.status(201).json(created);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "Laboratoriya buyurtmasini yaratishda xatolik") });
  }
});

// Kassa to'lovi (qisman yoki to'liq). Har to'lov alohida tranzaksiya, lab_result_id bilan.
// Qoldiq (price − to'langan) dan ortiq to'lash mumkin emas; qator blokirovka qilinadi (parallel to'lov yo'q).
router.post("/lab-payments", async (req, res) => {
  try {
    const labResultId = String(req.body?.labResultId ?? "");
    const method = ["naqd", "karta", "transfer"].includes(req.body?.method) ? req.body.method : "naqd";
    if (!labResultId) return res.status(400).json({ error: "Buyurtma ko'rsatilmagan" });
    const reqAmount = req.body?.amount === undefined || req.body?.amount === null || req.body?.amount === ""
      ? null : Math.round(Number(req.body.amount));
    if (reqAmount !== null && (!Number.isFinite(reqAmount) || reqAmount <= 0)) {
      return res.status(400).json({ error: "To'lov summasi noto'g'ri" });
    }
    const out = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(labResultsTable)
        .where(eq(labResultsTable.id, labResultId)).for("update");
      if (!row) return { status: 404, body: { error: "Buyurtma topilmadi" } };
      if (!(row.price > 0)) return { status: 400, body: { error: "Bu tahlil uchun to'lov talab qilinmaydi" } };
      const [sumRow] = await tx.select({ sum: sql<number>`coalesce(sum(${transactionsTable.amount}), 0)` })
        .from(transactionsTable).where(eq(transactionsTable.labResultId, labResultId));
      const alreadyPaid = Number(sumRow?.sum) || 0;
      const remaining = row.price - alreadyPaid;
      if (remaining <= 0) return { status: 409, body: { error: "Allaqachon to'liq to'langan" } };
      const amount = reqAmount ?? remaining;
      if (amount > remaining) {
        return { status: 400, body: { error: `Qoldiqdan ko'p to'lab bo'lmaydi (qoldiq: ${remaining})`, remaining } };
      }
      const newPaid = alreadyPaid + amount;
      const status = newPaid >= row.price ? "paid" : "partial";
      const [lab] = await tx.update(labResultsTable)
        .set({ paymentStatus: status })
        .where(eq(labResultsTable.id, labResultId))
        .returning();
      // To'lov qatorida bemor/xizmat/shifokor ismlari ham JSON description ichida
      // saqlansin — UI (paymentFromRow) description'dan o'qiydi. employeeId ga
      // laborantga YO'NALTIRGAN shifokor ko'chiriladi, chunki boshqa to'lov turlari
      // ham xuddi shunday yozadi (receipt/history to'g'ri ko'rinishi uchun).
      let patientName = "";
      if (row.patientId) {
        const [pt] = await tx.select({ fullName: patientsTable.fullName })
          .from(patientsTable).where(eq(patientsTable.id, row.patientId));
        patientName = pt?.fullName ?? "";
      }
      let serviceName = row.testName ?? "";
      if (row.serviceId) {
        const [svc] = await tx.select({ name: servicesTable.name })
          .from(servicesTable).where(eq(servicesTable.id, row.serviceId));
        if (svc?.name) serviceName = svc.name;
      }
      let doctorName = "";
      if (row.doctorId) {
        const [doc] = await tx.select({ fullName: employeesTable.fullName })
          .from(employeesTable).where(eq(employeesTable.id, row.doctorId));
        doctorName = doc?.fullName ?? "";
      }
      const [trx] = await tx.insert(transactionsTable).values({
        id: randomUUID(),
        type: "income",
        amount,
        currency: "som",
        method,
        patientId: row.patientId,
        serviceId: row.serviceId ?? null,
        employeeId: row.doctorId ?? null,
        labResultId,
        description: JSON.stringify({
          kind: "lab",
          labResultId,
          testName: row.testName,
          patientName,
          serviceName,
          doctorName,
          amount,
          discount: 0,
          treatmentId: `lab:${labResultId}`,
        }),
        date: new Date().toISOString().slice(0, 10),
        createdAt: Date.now(),
      }).returning();
      return {
        status: 201,
        body: { lab: { ...lab, paidAmount: newPaid }, transactionId: trx.id, paid: amount, remaining: row.price - newPaid },
      };
    });
    if (out.status === 201) {
      void writeAudit(req, "lab_payment", "transaction", (out.body as any)?.transactionId ?? null, null, {
        labResultId, method, paid: (out.body as any)?.paid, remaining: (out.body as any)?.remaining,
      });
    }
    res.status(out.status).json(out.body);
  } catch (e: any) {
    res.status(400).json({ error: safeErrorMessage(e, "To'lovni qayd etishda xatolik") });
  }
});

export default router;
