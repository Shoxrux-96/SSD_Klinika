import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  db,
  patientsTable,
  geoProvincesTable,
  geoDistrictsTable,
  geoMahallasTable,
} from "@workspace/db";
import { eq, and } from "drizzle-orm";

const router: IRouter = Router();

router.get("/patients", async (_req, res) => {
  const rows = await db.select().from(patientsTable).orderBy(patientsTable.addedAt);
  res.json(rows);
});

router.get("/patients/:id", async (req, res) => {
  const [row] = await db.select().from(patientsTable).where(eq(patientsTable.id, req.params.id));
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

// JSHSHIR ixtiyoriy. Kiritilsa — faqat raqamlar, aniq 14 ta.
function normalizeJshshir(v: unknown): string | null {
  if (v == null) return null;
  const digits = String(v).replace(/\D/g, "");
  return digits || null;
}

// --- Kiritish tekshiruvlari ---
const MAX_NAME_LEN = 200;
function validName(name: string): string | null {
  if (name.length > MAX_NAME_LEN) return `Ism ${MAX_NAME_LEN} belgidan oshmasligi kerak`;
  return null;
}
/** Telefon: 9 raqam yoki 998 + 9 raqam (bo'shliq, +, tire e'tiborsiz). */
function validPhone(phone: string): string | null {
  const d = phone.replace(/\D/g, "");
  if (!/^(\d{9}|998\d{9})$/.test(d)) return "Telefon raqami noto'g'ri (masalan: +998 90 123 45 67)";
  return null;
}
/** Tug'ilgan sana: YYYY-MM-DD, haqiqiy sana, 1900 dan bugungacha. */
function validBirthDate(bd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bd)) return "Tug'ilgan sana formati noto'g'ri (YYYY-MM-DD)";
  const t = Date.parse(bd + "T00:00:00Z");
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== bd) return "Tug'ilgan sana noto'g'ri";
  if (bd < "1900-01-01") return "Tug'ilgan sana juda eski";
  if (t > Date.now()) return "Tug'ilgan sana kelajakda bo'lishi mumkin emas";
  return null;
}
function validateOptionalJshshir(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  const j = normalizeJshshir(v);
  if (!j) return { ok: true, value: null };
  if (j.length !== 14) return { ok: false, error: "JSHSHIR 14 raqamdan iborat bo'lishi kerak" };
  return { ok: true, value: j };
}

// Bemorning o'ziga xosligi: ism-familiya + tug'ilgan sana + viloyat/tuman/manzil.
// Shu to'rttasi bir xil bo'lgan boshqa bemor bo'lsa — dublikat deb hisoblanadi.
const normText = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

// Telefon raqami — bemorning ENG ishonchli bir xilligi. Faqat raqamlar solishtiriladi,
// shuning uchun "+998 99...", "998 99..." va "+99899..." bir xil deb qaraladi.
// Shu orqali bir odam turli imloda qayta kiritilsa ham, bir xil telefon bilan bloklanadi.
const normPhone = (s: unknown) => String(s ?? "").replace(/\D/g, "");
async function findPhoneDuplicate(phone: string, excludeId?: string) {
  const digits = normPhone(phone);
  if (!digits) return undefined;
  const all = await db.select().from(patientsTable);
  return all.find((r) => r.id !== excludeId && normPhone(r.phone) === digits);
}
async function findIdentityDuplicate(
  v: { fullName: string; birthDate: string; region: string | null; district: string | null; mahalla: string | null; address: string },
  excludeId?: string,
) {
  const sameDay = await db.select().from(patientsTable).where(eq(patientsTable.birthDate, v.birthDate));
  return sameDay.find(
    (r) =>
      r.id !== excludeId &&
      normText(r.fullName) === normText(v.fullName) &&
      normText(r.region) === normText(v.region) &&
      normText(r.district) === normText(v.district) &&
      normText(r.mahalla) === normText(v.mahalla) &&
      normText(r.address) === normText(v.address),
  );
}
type GeoInput = { regionId?: unknown; districtId?: unknown; mahallaId?: unknown; region?: unknown; district?: unknown; mahalla?: unknown };
type GeoOut = { regionId: string | null; region: string | null; districtId: string | null; district: string | null; mahallaId: string | null; mahalla: string | null };

// Viloyat/tuman/mahalla ma'lumotnoma (geo_*) bo'yicha tekshiriladi va nomlari bazadan olinadi.
// id berilsa — shu id ishlatiladi (tuman viloyatga, mahalla tumanga tegishli bo'lishi shart).
// id berilmasa — nomi bo'yicha topishga harakat qilinadi; topilmasa erkin matn sifatida saqlanadi.
async function resolveGeo(input: GeoInput): Promise<{ ok: true; value: GeoOut } | { ok: false; error: string }> {
  const txt = (v: unknown) => {
    const s = String(v ?? "").trim();
    return s || null;
  };
  const out: GeoOut = {
    regionId: null,
    region: txt(input.region),
    districtId: null,
    district: txt(input.district),
    mahallaId: null,
    mahalla: txt(input.mahalla),
  };
  const districtIdIn = txt(input.districtId);
  const regionIdIn = txt(input.regionId);
  const mahallaIdIn = txt(input.mahallaId);

  let province: typeof geoProvincesTable.$inferSelect | undefined;
  let district: typeof geoDistrictsTable.$inferSelect | undefined;

  if (districtIdIn) {
    [district] = await db.select().from(geoDistrictsTable).where(eq(geoDistrictsTable.id, districtIdIn));
    if (!district) return { ok: false, error: "Tuman topilmadi" };
    if (regionIdIn && regionIdIn !== district.provinceId) {
      return { ok: false, error: "Tuman tanlangan viloyatga tegishli emas" };
    }
    [province] = await db.select().from(geoProvincesTable).where(eq(geoProvincesTable.id, district.provinceId));
  } else if (regionIdIn) {
    [province] = await db.select().from(geoProvincesTable).where(eq(geoProvincesTable.id, regionIdIn));
    if (!province) return { ok: false, error: "Viloyat topilmadi" };
  } else if (out.region) {
    [province] = await db.select().from(geoProvincesTable).where(eq(geoProvincesTable.name, out.region));
  }

  if (province) {
    out.regionId = province.id;
    out.region = province.name;
  }
  if (!district && province && out.district) {
    [district] = await db
      .select()
      .from(geoDistrictsTable)
      .where(and(eq(geoDistrictsTable.provinceId, province.id), eq(geoDistrictsTable.name, out.district)));
  }
  if (district) {
    out.districtId = district.id;
    out.district = district.name;
    if (mahallaIdIn) {
      const [m] = await db
        .select()
        .from(geoMahallasTable)
        .where(and(eq(geoMahallasTable.id, mahallaIdIn), eq(geoMahallasTable.districtId, district.id)));
      if (!m) return { ok: false, error: "Mahalla tanlangan tumanga tegishli emas" };
      out.mahallaId = m.id;
      out.mahalla = m.name;
    } else if (out.mahalla) {
      const [m] = await db
        .select()
        .from(geoMahallasTable)
        .where(and(eq(geoMahallasTable.districtId, district.id), eq(geoMahallasTable.name, out.mahalla)));
      if (m) {
        out.mahallaId = m.id;
        out.mahalla = m.name;
      }
    }
  }
  return { ok: true, value: out };
}

const DUPLICATE_MSG = "Bu ism, familiya, tug'ilgan sana va manzil bilan bemor allaqachon ro'yxatdan o'tgan";

router.post("/patients", async (req, res) => {
  const b = req.body ?? {};
  const name = String(b.fullName ?? "").trim();
  const phone = String(b.phone ?? "").trim();
  const gender = b.gender ? String(b.gender).trim() : "";
  const birthDate = b.birthDate ? String(b.birthDate).trim() : "";
  if (!name) return res.status(400).json({ error: "To'liq ism majburiy" });
  { const e = validName(name); if (e) return res.status(400).json({ error: e }); }
  if (!phone || phone === "+998") return res.status(400).json({ error: "Telefon raqami majburiy" });
  { const e = validPhone(phone); if (e) return res.status(400).json({ error: e }); }
  if (gender !== "erkak" && gender !== "ayol") return res.status(400).json({ error: "Jinsini tanlang" });
  if (!birthDate) return res.status(400).json({ error: "Tug'ilgan sana majburiy" });
  { const e = validBirthDate(birthDate); if (e) return res.status(400).json({ error: e }); }
  const jv = validateOptionalJshshir(b.jshshir);
  if (!jv.ok) return res.status(400).json({ error: jv.error });
  const geo = await resolveGeo(b);
  if (!geo.ok) return res.status(400).json({ error: geo.error });
  const g = geo.value;
  const address = String(b.address ?? "").trim();
  // 1) Telefon bo'yicha — bir odam turli imloda qayta kiritilmasin.
  const phoneDup = await findPhoneDuplicate(phone);
  if (phoneDup) {
    return res.status(409).json({ error: "Bu telefon raqamli bemor allaqachon mavjud: " + phoneDup.fullName, existingId: phoneDup.id });
  }
  // 2) Ism+sana+manzil bo'yicha.
  if (await findIdentityDuplicate({ fullName: name, birthDate, region: g.region, district: g.district, mahalla: g.mahalla, address })) {
    return res.status(409).json({ error: DUPLICATE_MSG });
  }
  const row = {
    id: b.id ?? randomUUID(),
    fullName: name,
    phone,
    address,
    regionId: g.regionId,
    districtId: g.districtId,
    mahallaId: g.mahallaId,
    region: g.region,
    district: g.district,
    mahalla: g.mahalla,
    gender,
    birthDate,
    jshshir: jv.value,
    addedAt: b.addedAt ?? Date.now(),
    archived: Boolean(b.archived),
  };
  try {
    const [created] = await db.insert(patientsTable).values(row).returning();
    res.status(201).json(created);
  } catch (e: any) {
    if (String(e?.message ?? "").match(/unique|duplicate/i)) {
      return res.status(409).json({ error: "Bu JSHSHIR bilan bemor allaqachon roʻyxatdan oʻtgan" });
    }
    throw e;
  }
});

async function updatePatient(req: any, res: any) {
  const patch = { ...req.body };
  delete patch.id;
  delete patch.addedAt;
  if (Object.keys(patch).length === 0) return res.status(400).json({ error: "No fields" });
  if (patch.fullName !== undefined) {
    const name = String(patch.fullName).trim();
    if (!name) return res.status(400).json({ error: "To'liq ism majburiy" });
    { const e = validName(name); if (e) return res.status(400).json({ error: e }); }
    patch.fullName = name;
  }
  if (patch.phone !== undefined) {
    const phone = String(patch.phone).trim();
    if (!phone || phone === "+998") return res.status(400).json({ error: "Telefon raqami majburiy" });
    { const e = validPhone(phone); if (e) return res.status(400).json({ error: e }); }
    const phoneDup = await findPhoneDuplicate(phone, req.params.id);
    if (phoneDup) return res.status(409).json({ error: "Bu telefon raqamli boshqa bemor allaqachon mavjud: " + phoneDup.fullName, existingId: phoneDup.id });
    patch.phone = phone;
  }
  if (patch.gender !== undefined) {
    const g = String(patch.gender ?? "").trim();
    if (g !== "erkak" && g !== "ayol") return res.status(400).json({ error: "Jinsini tanlang" });
    patch.gender = g;
  }
  if (patch.birthDate !== undefined) {
    const bd = String(patch.birthDate ?? "").trim();
    if (!bd) return res.status(400).json({ error: "Tug'ilgan sana majburiy" });
    { const e = validBirthDate(bd); if (e) return res.status(400).json({ error: e }); }
    patch.birthDate = bd;
  }
  if (patch.jshshir !== undefined) {
    const jv = validateOptionalJshshir(patch.jshshir);
    if (!jv.ok) return res.status(400).json({ error: jv.error });
    patch.jshshir = jv.value;
  }
  const geoKeys = ["region", "district", "mahalla"] as const;
  const identityKeys = ["fullName", "birthDate", "address", ...geoKeys] as const;
  if (identityKeys.some((k) => patch[k] !== undefined)) {
    const [current] = await db.select().from(patientsTable).where(eq(patientsTable.id, req.params.id));
    if (!current) return res.status(404).json({ error: "Not found" });
    if (geoKeys.some((k) => patch[k] !== undefined)) {
      const g = await resolveGeo({
        regionId: patch.regionId,
        districtId: patch.districtId,
        mahallaId: patch.mahallaId,
        region: patch.region !== undefined ? patch.region : current.region,
        district: patch.district !== undefined ? patch.district : current.district,
        mahalla: patch.mahalla !== undefined ? patch.mahalla : current.mahalla,
      });
      if (!g.ok) return res.status(400).json({ error: g.error });
      Object.assign(patch, g.value);
    }
    const merged = {
      fullName: patch.fullName ?? current.fullName,
      birthDate: patch.birthDate ?? current.birthDate ?? "",
      region: patch.region !== undefined ? patch.region || null : current.region,
      district: patch.district !== undefined ? patch.district || null : current.district,
      mahalla: patch.mahalla !== undefined ? patch.mahalla || null : current.mahalla,
      address: patch.address !== undefined ? String(patch.address ?? "").trim() : current.address,
    };
    if (await findIdentityDuplicate(merged, req.params.id)) {
      return res.status(409).json({ error: DUPLICATE_MSG });
    }
  }
  try {
    const [row] = await db
      .update(patientsTable)
      .set(patch)
      .where(eq(patientsTable.id, req.params.id))
      .returning();
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(row);
  } catch (e: any) {
    if (String(e?.message ?? "").match(/unique|duplicate/i)) {
      return res.status(409).json({ error: "Bu JSHSHIR bilan bemor allaqachon roʻyxatdan oʻtgan" });
    }
    throw e;
  }
}
router.put("/patients/:id", updatePatient);
router.patch("/patients/:id", updatePatient);

router.delete("/patients/:id", async (req, res) => {
  const [row] = await db
    .delete(patientsTable)
    .where(eq(patientsTable.id, req.params.id))
    .returning();
  if (!row) return res.status(404).json({ error: "Not found" });
  res.status(204).send();
});

export default router;
