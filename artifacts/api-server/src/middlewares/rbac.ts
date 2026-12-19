import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { db, auditLogsTable } from "@workspace/db";

// Rol asosida ruxsat berish (Role-Based Access Control).
// Har bir route uchun "qaysi rollar qaysi usullarda qila oladi" jadvali.
//
// Ruxsat berilmagan kombinatsiya → 403 Forbidden.
// `admin` rolli hamma narsani qila oladi (asosiy super-user).

export type Role = "admin" | "shifokor" | "laborant" | "registrator" | "kassir" | "hamshira" | "texnik" | "hodim" | "stomatolog";

type Methods = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type Rule = {
  // Path prefix (regexsiz, startsWith). Masalan "/patients".
  path: string;
  // Hard-coded method ro'yxati; bo'sh bo'lsa barcha usul.
  methods?: Methods[];
  // Ruxsat etilgan rollar.
  roles: Role[];
};

// --- Rol guruhlari (nomlangan) ---
// Har bir guruh ma'noga ega — RBAC qoidalari oson o'qiladi va mos ravishda tozalanadi.
const ADMIN_ONLY: Role[] = ["admin"];
const ALL_STAFF: Role[] = ["admin", "shifokor", "laborant", "registrator", "kassir", "hamshira", "texnik"];
const CLINIC_STAFF: Role[] = ["admin", "shifokor", "laborant", "hamshira"]; // tibbiy jamoa
const FRONT_DESK: Role[] = ["admin", "registrator"];                       // qabulxona
const FINANCE: Role[] = ["admin", "kassir"];                               // moliya (kassir — yagona to'liq moliya roli)
const FINANCE_PLUS_REG: Role[] = ["admin", "kassir", "registrator"];       // kassa + qabulxona
const DOCTOR_WRITE: Role[] = ["admin", "shifokor"];                        // davolash yozish
const LAB_WRITE: Role[] = ["admin", "laborant"];                           // lab natija yozish
const REGISTRAR_PLUS_DOCTOR: Role[] = ["admin", "registrator", "shifokor"]; // qabul boshqarish
// Hamshira ishlari nazorati: hamshira o'zi kiritadi, admin va registrator nazorat qiladi.
const NURSE_OVERSIGHT: Role[] = ["admin", "kassir", "registrator", "hamshira"];

const RULES: Rule[] = [
  // --- Tizim boshqaruvi (faqat admin) ---
  { path: "/users",       roles: ADMIN_ONLY },
  { path: "/api-keys",    roles: ADMIN_ONLY },
  { path: "/roles",       roles: ADMIN_ONLY },
  { path: "/audit-logs",  roles: ADMIN_ONLY },
  { path: "/server-expenses", roles: ADMIN_ONLY },
  { path: "/settings", methods: ["GET"], roles: ALL_STAFF },
  // Navbat xona sozlamasi — barcha tibbiy/xizmat xodimlari yozadi (o'z xonasi)
  { path: "/settings/queue-rooms", methods: ["GET"], roles: ALL_STAFF },
  { path: "/settings/queue-rooms", methods: ["PUT", "PATCH"], roles: ALL_STAFF },
  // Daromad solig'i stavkasi — FAQAT admin o'zgartiradi.
  { path: "/settings/ssd-income-tax", methods: ["PUT", "PATCH", "DELETE", "POST"], roles: ADMIN_ONLY },
  // Laboratoriyaga yo'naltirish ulushi (%) — FAQAT admin o'zgartiradi.
  { path: "/settings/referral-rates", methods: ["PUT", "PATCH", "DELETE", "POST"], roles: ADMIN_ONLY },
  { path: "/settings/lab-referral-pct", methods: ["PUT", "PATCH", "DELETE", "POST"], roles: ADMIN_ONLY },
  // Tizim sozlamalarini o'zgartirish — admin va registrator (admin qo'shimcha ruxsat bergan).
  { path: "/settings", methods: ["PUT", "PATCH", "DELETE", "POST"], roles: ["admin", "registrator"] },

  // --- Hodimlar ---
  { path: "/employees", methods: ["GET"], roles: ALL_STAFF },
  // Hodim qo'shish/tahrirlash — admin va registrator (admin qo'shimcha ruxsat bergan).
  { path: "/employees", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ["admin", "registrator"] },

  // --- Bemorlar (hamma o'qiydi; registrator/shifokor yozadi; faqat admin o'chiradi) ---
  { path: "/patients", methods: ["GET"], roles: ALL_STAFF },
  // Yaratish — faqat admin, registrator, kassir.
  { path: "/patients", methods: ["POST"], roles: FINANCE_PLUS_REG },
  // Tahrirlash — barcha xodimlar (ko'rish va tahrirlash hamma uchun ochiq).
  { path: "/patients", methods: ["PUT", "PATCH"], roles: ALL_STAFF },
  { path: "/patients", methods: ["DELETE"], roles: ["admin", "registrator"] },

  // --- Qabul va navbat ---
  { path: "/appointments", methods: ["GET"], roles: ALL_STAFF },
  { path: "/appointments", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: REGISTRAR_PLUS_DOCTOR },
  { path: "/queue",        methods: ["GET"], roles: ALL_STAFF },
  // Navbatni admin, registrator, shifokor(+stomatolog) VA laborant boshqaradi —
  // laborantga ham qabul yoziladi (lab bemorlari), u o'z navbatini chaqiradi.
  { path: "/queue",        methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ["admin", "registrator", "shifokor", "laborant"] },

  // --- Xizmatlar katalogi (hamma o'qiydi; faqat admin yozadi) ---
  { path: "/services",          methods: ["GET"], roles: ALL_STAFF },
  { path: "/services",          methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ADMIN_ONLY },
  { path: "/service-categories", methods: ["GET"], roles: ALL_STAFF },
  { path: "/service-categories", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ADMIN_ONLY },
  // GET /assignments: anonim → bo'sh ro'yxat (services.ts); xodim → to'liq.
  { path: "/assignments",       methods: ["GET"], roles: [...ALL_STAFF, "hodim"] },
  { path: "/assignments",       methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ["admin", "registrator"] },

  // --- Klinik yozuvlar (ko'rish — hamma, yozish — shifokor/laborant alohida) ---
  { path: "/treatments", methods: ["GET"], roles: ALL_STAFF },
  { path: "/treatments", methods: ["POST", "PUT", "PATCH"], roles: [...DOCTOR_WRITE, "texnik"] },
  // Davolash yozuvini o'chirish — faqat admin (shifokor o'chira olmaydi).
  { path: "/treatments", methods: ["DELETE"], roles: ADMIN_ONLY },

  // Yo'naltirishlar — barcha xodimlar ko'radi, shifokor/admin yaratadi
  { path: "/referrals", methods: ["GET"], roles: ALL_STAFF },
  { path: "/referrals", methods: ["POST"], roles: [...DOCTOR_WRITE, "texnik"] },
  { path: "/referrals", methods: ["PATCH"], roles: ALL_STAFF },
  { path: "/referrals", methods: ["DELETE"], roles: ADMIN_ONLY },

  // Statsionar kunlik to'lov — hamma ko'radi, faqat admin o'zgartiradi (aniqroq prefiks, /stationary dan oldin)
  { path: "/stationary/daily-fee", methods: ["GET"], roles: ALL_STAFF },
  { path: "/stationary/daily-fee", methods: ["PUT"], roles: ADMIN_ONLY },
  { path: "/stationary/rooms", methods: ["GET"], roles: ALL_STAFF },
  { path: "/stationary/rooms", methods: ["PUT"], roles: ADMIN_ONLY },
  { path: "/stationary", methods: ["GET"], roles: ALL_STAFF },
  { path: "/stationary", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: DOCTOR_WRITE },

  { path: "/prescriptions", methods: ["GET"], roles: ALL_STAFF },
  { path: "/prescriptions", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: DOCTOR_WRITE },

  // Laboratoriya — ko'rish hamma, yozish faqat laborant (shifokor faqat ko'radi)
  // Laboratoriya buyurtmasi (laborant qabulda xizmat tanlaydi) va kassa to'lovi
  { path: "/lab-results/order", methods: ["POST"], roles: LAB_WRITE },
  { path: "/lab-payments", methods: ["POST"], roles: FINANCE_PLUS_REG },
  { path: "/lab-results", methods: ["GET"], roles: ALL_STAFF },
  { path: "/lab-results", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: LAB_WRITE },

  // Tish xaritasi — ko'rish hamma, yozish shifokor

  // --- Moliya (kassir — yagona to'liq moliya roli; registrator kassada ishlaydi) ---
  // To'lov tarixini shifokor ham o'qiydi (bemor sahifasidagi "To'lovlar" tabi uchun) — faqat GET.
  // O'z to'lovlari (daromad hisobi uchun) — barcha xodimlar; findRule eng uzun prefiksni tanlaydi.
  { path: "/transactions/mine", methods: ["GET"], roles: [...ALL_STAFF, "stomatolog", "texnik"] },
  { path: "/transactions", methods: ["GET"], roles: FINANCE_PLUS_REG },
  { path: "/transactions", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: FINANCE_PLUS_REG },
  // Har bir xodim o'z oyligini ko'ra oladi (crud'dan oldin, aniqroq prefiks).
  { path: "/payrolls/me",  methods: ["GET"], roles: ALL_STAFF },
  { path: "/my-earnings", methods: ["GET"], roles: ["shifokor", "laborant", "registrator", "kassir", "texnik", "hamshira"], },
  { path: "/payrolls",     methods: ["GET"], roles: [...FINANCE_PLUS_REG] },
  { path: "/payrolls",     methods: ["POST", "PUT", "PATCH", "DELETE"], roles: FINANCE },
  { path: "/finance",      roles: FINANCE_PLUS_REG },
  // Qarzlarni shifokor o'qiydi (bemor sahifasi), yozish — moliya/registrator.
  { path: "/debts",        methods: ["GET"], roles: FINANCE_PLUS_REG },
  { path: "/debts",        methods: ["POST", "PUT", "PATCH", "DELETE"], roles: FINANCE_PLUS_REG },
  // Promo kodlar — barcha hodim ko'ra oladi, kassa va registrator yozadi
  { path: "/promo-codes",  methods: ["GET"], roles: ALL_STAFF },
  { path: "/promo-codes",  methods: ["POST", "PUT", "PATCH", "DELETE"], roles: FINANCE_PLUS_REG },

  // --- Hisobotlar ---
  { path: "/reports", methods: ["GET"], roles: [...FINANCE, "shifokor"] },

  // --- Call markaz (registrator yozadi, shifokor ko'radi) ---
  { path: "/call-tasks", methods: ["GET"], roles: ["admin", "registrator", "shifokor"] },
  { path: "/call-tasks", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: FRONT_DESK },
  { path: "/call-logs",  methods: ["GET"], roles: ["admin", "registrator", "shifokor"] },
  { path: "/call-logs",  methods: ["POST", "PUT", "PATCH", "DELETE"], roles: FRONT_DESK },

  // --- Inventar (texnik mahsulotlar va buyurtmalar) ---
  { path: "/tech-products", methods: ["GET"], roles: ["admin", "shifokor", "kassir", "texnik", "registrator", "hamshira"] },
  { path: "/tech-products", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ADMIN_ONLY },
  { path: "/tech-orders",   methods: ["GET"], roles: ["admin", "shifokor", "kassir", "texnik"] },
  { path: "/tech-orders",   methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ["admin", "shifokor", "texnik"] },

  // --- Hamshira xizmatlari katalogi — admin yaratadi/narxlaydi; hamshira va registrator ko'radi.
  { path: "/nurse-services", methods: ["GET"], roles: [...ALL_STAFF, "stomatolog", "texnik"] }, // narx ro'yxati — shifokor statsionar kunlik rejasida tanlaydi
  { path: "/nurse-services", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ADMIN_ONLY },
  // --- Hamshira ishlari jurnali — hamshira o'zi kiritadi; admin/registrator nazorat qiladi.
  { path: "/nurse-jobs",    methods: ["GET"], roles: NURSE_OVERSIGHT },
  { path: "/nurse-jobs",    methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ["admin", "hamshira"] },
  // --- Statsionar kunlik hamshira topshiriqlari — shifokor/stomatolog rejalashtiradi, hamshira bajaradi.
  { path: "/nurse-assignments", methods: ["GET"], roles: ["admin", "shifokor", "hamshira", "registrator", "kassir"] },
  { path: "/nurse-assignments", methods: ["POST", "PUT", "DELETE"], roles: ["admin", "shifokor"] },
  // PATCH — shifokor rejani o'zgartirishi yoki hamshira "bajardim" deb belgilashi uchun.
  { path: "/nurse-assignments", methods: ["PATCH"], roles: ["admin", "shifokor", "hamshira"] },

  // --- Tish kartasi: hamma ko'radi; yozish — admin, shifokor (stomatolog), texnik ---
  { path: "/dental-chart", methods: ["GET"], roles: ALL_STAFF },
  { path: "/dental-chart", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ["admin", "shifokor", "texnik"] },

  // --- Davomat: barcha hodim ko'radi, faqat admin va registrator yozadi/o'chiradi ---
  // Texnik ham o'z davomatini ko'radi (faqat o'zinikini).
  { path: "/attendance", methods: ["GET"], roles: ALL_STAFF },
  { path: "/attendance", methods: ["POST", "PUT", "PATCH", "DELETE"], roles: ["admin", "registrator", "kassir"] },
];

// Autentifikatsiya talab qilinmaydigan path'lar (auth.ts'da batafsil belgilangan).
// /geo — viloyat/tuman/mahalla ma'lumotnomasi (ommaviy reference data, barcha rollar + bosh sahifa o'qiydi).
const PUBLIC_PREFIXES = ["/healthz", "/docs", "/openapi", "/auth/", "/public/", "/geo/"];

// Bosh sahifa uchun public GET endpoints (auth.ts'ga mos)
// /employees — anonim uchun faqat publicProfile (doctors.ts); /assignments — ichki (ulush foizlari), faqat xodimlarga.
const PUBLIC_GET = new Set(["/employees", "/services", "/service-categories", "/assignments"]);
const PUBLIC_SETTING_KEYS = new Set(["ssd-contact-settings", "ssd-promo-settings", "ssd-clinic-info"]);

function isPublic(path: string, method?: string): boolean {
  if (PUBLIC_PREFIXES.some((p) => path.startsWith(p))) return true;
  if (method === "GET" || method === "HEAD") {
    if (PUBLIC_GET.has(path)) return true;
    const m = path.match(/^\/settings\/([^/]+)$/);
    if (m && PUBLIC_SETTING_KEYS.has(decodeURIComponent(m[1]))) return true;
  }
  return false;
}

function findRule(path: string, method: string): Rule | undefined {
  // Eng aniq (uzun) prefix birinchi tanlanadi.
  const matches = RULES.filter((r) => path.startsWith(r.path));
  matches.sort((a, b) => b.path.length - a.path.length);
  for (const r of matches) {
    if (!r.methods || r.methods.includes(method as Methods)) return r;
  }
  return undefined;
}

export function rbac(req: Request, res: Response, next: NextFunction) {
  if (process.env.AUTH_DISABLED === "true") return next();
  if (req.method === "OPTIONS") return next();
  if (isPublic(req.path, req.method)) return next();

  const authUser = (req as any).authUser as { role?: Role } | undefined;
  const apiKey = (req as any).apiKey as { scope?: string } | undefined;

  // API key bo'lsa (mobil/integratsiya) — scope orqali boshqaramiz
  // (readonly tekshirish auth.ts'da amalga oshirilgan)
  if (apiKey && !authUser) return next();

  if (!authUser || !authUser.role) {
    return res.status(401).json({ error: "Avtorizatsiya talab qilinadi" });
  }

  // Stomatolog (tish shifokori) — klinik ruxsatlar bo'yicha shifokorga teng.
  // Butun RBAC jadvalini takrorlamaslik uchun rolni shifokorga "alias" qilamiz.
  const role: Role = authUser.role === "stomatolog" ? "shifokor" : authUser.role;

  // Admin har doim ruxsat etilgan
  if (role === "admin") return next();

  const rule = findRule(req.path, req.method);
  const denied = !rule || !rule.roles.includes(role);

  if (denied) {
    // Audit log — kim, qayerga, qaysi usul bilan urindi (block qilindi)
    logDeny(req, authUser as any).catch(() => {});
    return res.status(403).json({ error: "Ushbu amalga ruxsat yo'q" });
  }

  next();
}

// Ruxsatsiz urinishni audit'ga yozish (asinxron, best-effort)
async function logDeny(req: Request, authUser: { sub?: string; role?: string }) {
  try {
    await db.insert(auditLogsTable).values({
      id: randomUUID(),
      actor: authUser.sub ?? null,
      action: "access:denied",
      entity: "endpoint",
      entityId: `${req.method} ${req.path}`,
      before: null,
      after: { role: authUser.role, ip: req.ip ?? null, ua: req.header("user-agent") ?? null },
      at: Date.now(),
    });
  } catch { /* swallow */ }
}
