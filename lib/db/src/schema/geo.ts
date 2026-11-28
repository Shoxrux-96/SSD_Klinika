import { pgTable, text, index } from "drizzle-orm/pg-core";

// O'zbekiston ma'muriy birliklari (ma'lumotnoma jadvallari).
// Manba: scripts/data/uz-divisions.json → scripts/seed-geo.mjs orqali yuklanadi.
// Viloyat → tuman/shahar → mahalla.
export const geoProvincesTable = pgTable("geo_provinces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  nameEn: text("name_en").notNull().default(""),
});

export const geoDistrictsTable = pgTable(
  "geo_districts",
  {
    id: text("id").primaryKey(),
    provinceId: text("province_id").notNull(),
    name: text("name").notNull(),
    nameEn: text("name_en").notNull().default(""),
    soato: text("soato"),
  },
  (t) => ({ provinceIdx: index("geo_districts_province_idx").on(t.provinceId) }),
);

export const geoMahallasTable = pgTable(
  "geo_mahallas",
  {
    id: text("id").primaryKey(),
    districtId: text("district_id").notNull(),
    name: text("name").notNull(),
  },
  (t) => ({ districtIdx: index("geo_mahallas_district_idx").on(t.districtId) }),
);
