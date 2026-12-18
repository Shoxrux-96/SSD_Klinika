// DB / dastur xatolarini client'ga chiqarishdan oldin "oddiylashtirish".
// Prod rejimida har qanday ichki detal yashirin — ichki xato → generik xabar.
// Dev rejimida (NODE_ENV !== "production") esa to'liq xatoning matni qaytadi.

type Err = { status?: number; code?: string; message?: string; publicMessage?: string } | any;

const UNIQUE_RE = /duplicate key value violates unique constraint/i;
const FK_RE = /violates foreign key constraint/i;
const NOT_NULL_RE = /null value in column/i;
const CHECK_RE = /violates check constraint/i;

export function safeErrorMessage(e: Err, fallback: string): string {
  // Explicitly whitelisted public messages (e.g. validation errors) bypass sanitizer.
  if (e?.publicMessage && typeof e.publicMessage === "string") return e.publicMessage;
  // drizzle xatoni "Failed query: ..." deb o'raydi; haqiqiy sabab e.cause da.
  const causeMsg = String(e?.cause?.message ?? "");
  const raw = causeMsg || String(e?.message ?? "");
  if (UNIQUE_RE.test(raw)) return "Takroriy qiymat — bunday yozuv allaqachon mavjud";
  if (FK_RE.test(raw))     return "Bog'langan ma'lumotlar bilan ziddiyat";
  if (NOT_NULL_RE.test(raw)) return "Majburiy maydon to'ldirilmagan";
  if (CHECK_RE.test(raw))    return "Noto'g'ri qiymat";

  // SQL matni va parametrlar hech qachon mijozga chiqmasin (dev rejimida ham).
  if (process.env.NODE_ENV === "production" || /^Failed query/i.test(String(e?.message ?? ""))) return fallback;
  // Dev: aslida e.message qaytadi
  return raw || fallback;
}
