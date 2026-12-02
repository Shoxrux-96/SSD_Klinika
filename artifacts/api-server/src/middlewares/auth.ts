import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { db, apiKeysTable, authSessionsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const PUBLIC_PATHS = new Set([
  "/healthz",
  "/docs",
  "/openapi.yaml",
  "/auth/login",
  "/auth/me",
  "/auth/logout",
  "/public/appointment",
  "/public/busy-slots",
]);

// Bosh sahifa (public landing page) uchun kerakli GET endpointlar —
// shifokor karuseli, xizmatlar katalogi, aloqa ma'lumotlari. Faqat o'qish
// uchun. Yozish (POST/PUT/PATCH/DELETE) hamon avtorizatsiya talab qiladi.
// Ochiq GET yo'llar (anonim landing uchun). Handler token bo'lsa to'liq, bo'lmasa qisqartirilgan javob beradi.
// /assignments ham ochiq, lekin handler anonimga bo'sh ro'yxat qaytaradi (ulush foizlari yashiriladi).
const PUBLIC_GET_PATHS = new Set([
  "/employees",
  "/services",
  "/service-categories",
  "/assignments",
]);

// Ochiq yo'llarda ham token bo'lsa, foydalanuvchini aniqlaymiz (rad etmasdan).
// Handlerlar (masalan /employees) shu orqali to'liq yoki qisqa javobni tanlaydi.
async function attachOptionalUser(req: Request) {
  const bearer = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!bearer || req.header("x-api-key")) return;
  try {
    const payload = jwt.verify(bearer, JWT_SECRET) as { sub: string; role?: string; jti?: string };
    if (payload.jti) {
      const [s] = await db.select().from(authSessionsTable).where(eq(authSessionsTable.id, payload.jti));
      if (!s || s.revoked || s.expiresAt < Date.now()) return;
    }
    (req as any).authUser = payload;
  } catch { /* anonim */ }
}

// `/settings/<key>` uchun — faqat landing page kerak bo'lgan kalitlar
const PUBLIC_SETTING_KEYS = new Set([
  "ssd-contact-settings",
  "ssd-promo-settings",
  "ssd-clinic-info",
]);

const JWT_SECRET = process.env.JWT_SECRET ?? "ssd-klinika-dev-secret-change-me";

function stripApi(p: string) {
  return p.replace(/^\/api/, "");
}

function isPublicPath(reqPath: string, method: string): boolean {
  if (PUBLIC_PATHS.has(reqPath)) return true;
  if (reqPath.startsWith("/docs")) return true;
  if (reqPath.startsWith("/api/docs")) return true;
  const bare = stripApi(reqPath);
  if (PUBLIC_PATHS.has(bare)) return true;
  // Faqat GET so'rovlarga ochiq bo'lgan endpointlar
  if (method === "GET" || method === "HEAD") {
    if (PUBLIC_GET_PATHS.has(bare)) return true;
    // /settings/<key> — faqat belgilangan kalitlar uchun
    const m = bare.match(/^\/settings\/([^/]+)$/);
    if (m && PUBLIC_SETTING_KEYS.has(decodeURIComponent(m[1]))) return true;
  }
  return false;
}

export async function apiKeyAuth(req: Request, res: Response, next: NextFunction) {
  if (process.env.AUTH_DISABLED === "true") return next();
  if (req.method === "OPTIONS") return next();
  if (isPublicPath(req.path, req.method)) {
    await attachOptionalUser(req);
    return next();
  }

  const headerKey = req.header("x-api-key");
  const bearer = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  const token = headerKey ?? bearer;

  if (!token) {
    return res.status(401).json({
      error: "Avtorizatsiya talab qilinadi. x-api-key yoki Authorization: Bearer <token>",
    });
  }

  // 1) JWT — employee login tokeni
  if (bearer && !headerKey) {
    try {
      const payload = jwt.verify(bearer, JWT_SECRET) as {
        sub: string;
        role?: string;
        name?: string;
        jti?: string;
      };

      // Sessiya mavjud va revoked emasligini tekshiramiz (logout/revocation)
      if (payload.jti) {
        const [s] = await db
          .select()
          .from(authSessionsTable)
          .where(eq(authSessionsTable.id, payload.jti));
        if (!s || s.revoked || s.expiresAt < Date.now()) {
          return res.status(401).json({ error: "Sessiya tugagan yoki bekor qilingan" });
        }
      }

      (req as any).authUser = payload;
      return next();
    } catch (err) {
      // Muddati o'tgan login tokeni — API key bo'la olmaydi. 401 qaytaramiz:
      // frontend tokenni tozalab, foydalanuvchini login sahifasiga yo'naltiradi
      // (403 bo'lsa, avtomatik logout ishlamay, foydalanuvchi xato ekranida qotib qoladi).
      if (err instanceof jwt.TokenExpiredError) {
        return res.status(401).json({ error: "Sessiya muddati tugagan, qayta kiring" });
      }
      // Boshqa holatlar (noto'g'ri imzo/format) — balki API key'dir, quyida tekshiramiz.
    }
  }

  // 2) API key — mobil/integratsiya kalitlari
  const [row] = await db.select().from(apiKeysTable).where(eq(apiKeysTable.key, token));
  if (!row || !row.active) {
    return res.status(403).json({ error: "Yaroqsiz yoki faolsiz token" });
  }
  if (row.scope === "readonly" && !["GET", "HEAD"].includes(req.method)) {
    return res.status(403).json({ error: "Faqat o'qish uchun kalit" });
  }

  await db
    .update(apiKeysTable)
    .set({ lastUsedAt: Date.now() })
    .where(eq(apiKeysTable.id, row.id));

  (req as any).apiKey = row;
  next();
}
