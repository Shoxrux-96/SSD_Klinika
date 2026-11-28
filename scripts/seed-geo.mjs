#!/usr/bin/env node
// O'zbekiston viloyat/tuman/mahalla ma'lumotnomasini bazaga yuklaydi (idempotent).
// Manba: scripts/data/uz-divisions.json. Har ishga tushganda ma'lumotnoma qayta yoziladi,
// so'ng eski bemorlarning nomi bo'yicha region_id/district_id/mahalla_id to'ldiriladi.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://postgres@127.0.0.1:55434/ssd_klinika";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(
  readFileSync(path.join(__dirname, "data", "uz-divisions.json"), "utf8"),
);

const provinces = data.provinces.map((p) => ({ id: p.id, name: p.name, name_en: p.nameEn ?? "" }));
const districts = data.districts.map((d) => ({
  id: d.id, province_id: d.provinceId, name: d.name, name_en: d.nameEn ?? "", soato: d.soato ?? null,
}));
const mahallas = [];
for (const [districtId, names] of Object.entries(data.mahallas)) {
  names.forEach((name, i) => {
    mahallas.push({ id: `${districtId}-${String(i + 1).padStart(4, "0")}`, district_id: districtId, name });
  });
}

const client = new Client({ connectionString: DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM geo_mahallas");
  await client.query("DELETE FROM geo_districts");
  await client.query("DELETE FROM geo_provinces");
  await client.query(
    `INSERT INTO geo_provinces (id, name, name_en)
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, name_en text)`,
    [JSON.stringify(provinces)],
  );
  await client.query(
    `INSERT INTO geo_districts (id, province_id, name, name_en, soato)
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text, province_id text, name text, name_en text, soato text)`,
    [JSON.stringify(districts)],
  );
  await client.query(
    `INSERT INTO geo_mahallas (id, district_id, name)
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text, district_id text, name text)`,
    [JSON.stringify(mahallas)],
  );
  // Eski bemorlar: nomi bo'yicha ma'lumotnoma id'larini to'ldirish (faqat id bo'sh bo'lsa)
  const b1 = await client.query(
    `UPDATE patients p SET region_id = pr.id FROM geo_provinces pr
     WHERE p.region_id IS NULL AND p.region = pr.name`,
  );
  const b2 = await client.query(
    `UPDATE patients p SET district_id = d.id FROM geo_districts d
     WHERE p.district_id IS NULL AND p.district = d.name AND d.province_id = p.region_id`,
  );
  const b3 = await client.query(
    `UPDATE patients p SET mahalla_id = m.id FROM geo_mahallas m
     WHERE p.mahalla_id IS NULL AND p.mahalla = m.name AND m.district_id = p.district_id`,
  );
  await client.query("COMMIT");
  console.log(
    `[geo] viloyat ${provinces.length}, tuman ${districts.length}, mahalla ${mahallas.length}; ` +
      `bemor backfill: region ${b1.rowCount}, tuman ${b2.rowCount}, mahalla ${b3.rowCount}`,
  );
} catch (e) {
  await client.query("ROLLBACK");
  throw e;
} finally {
  await client.end();
}
