#!/usr/bin/env node
// Telefon-login sinxronizatsiyasi (idempotent, har start.sh da ishlaydi).
// Qoida: har bir xodimning logini = telefon raqamining 9 ta raqami (+998 siz),
// boshlang'ich paroli = "SSD" + shu 9 ta raqam (masalan SSD901234567).
// Parol faqat login HALI telefonga teng bo'lmaganda (yangi xodim / eski email-login)
// o'rnatiladi. Eski qoida bo'yicha parol = faqat 9 raqam bo'lib qolganlar bir marta
// "SSD"+raqamga o'tkaziladi; qo'lda o'zgartirilgan parol HECH QACHON qayta yozilmaydi.
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import pg from "pg";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres@127.0.0.1:55434/ssd_klinika";
const hash = (pw) => { const s = randomBytes(16).toString("hex"); return `${s}:${scryptSync(pw, s, 64).toString("hex")}`; };
const PW_PREFIX = "SSD";
const verify = (pw, stored) => {
  const [salt, h] = String(stored ?? "").split(":");
  if (!salt || !h) return false;
  const a = Buffer.from(h, "hex"), b = scryptSync(pw, salt, 64);
  return a.length === b.length && timingSafeEqual(a, b);
};
const d9 = (p) => String(p ?? "").replace(/\D/g, "").replace(/^998/, "").slice(0, 9);

const c = new pg.Client({ connectionString: DATABASE_URL });
await c.connect();
const { rows } = await c.query("SELECT id, full_name, phone, username, role, password_hash FROM employees WHERE role <> 'oddiy' OR username IS NOT NULL ORDER BY added_at");
const taken = new Map(rows.filter((r) => r.username).map((r) => [r.username, r.id]));
let changed = 0;
for (const r of rows) {
  const login = d9(r.phone);
  if (login.length !== 9) { if (!r.username?.match(/^\d{9}$/)) console.log(`  ! ${r.full_name}: telefon 9 raqam emas — o'tkazib yuborildi`); continue; }
  if (r.username === login) {
    // Eski qoida (parol = 9 raqam) qolgan bo'lsa — bir martalik "SSD" prefiksiga o'tkazamiz.
    if (verify(login, r.password_hash)) {
      await c.query("UPDATE employees SET password_hash = $1 WHERE id = $2", [hash(PW_PREFIX + login), r.id]);
      changed++;
      console.log(`  ✓ ${r.full_name} (${r.role}) → parol ${PW_PREFIX}${login}`);
    }
    continue;
  }
  if (taken.has(login) && taken.get(login) !== r.id) { console.log(`  ! ${r.full_name}: ${login} logini band — o'tkazib yuborildi`); continue; }
  await c.query("UPDATE employees SET username = $1, password_hash = $2, phone = $3 WHERE id = $4", [login, hash(PW_PREFIX + login), `+998${login}`, r.id]);
  taken.set(login, r.id); changed++;
  console.log(`  ✓ ${r.full_name} (${r.role}) → login ${login}, parol ${PW_PREFIX}${login}`);
}
console.log(changed ? `[logins] ${changed} ta xodim yangilandi` : "[logins] hammasi sinxron");
await c.end();
