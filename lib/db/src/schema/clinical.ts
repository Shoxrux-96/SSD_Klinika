import { pgTable, text, bigint, integer, boolean, index, uniqueIndex } from "drizzle-orm/pg-core";

// Barcha tibbiy yozuvlar `patientId` + `patientJshshir` juftligi bilan bog'lanadi.
// Birlamchi JOIN kaliti — `patientId` (patients.id UUID). `patientJshshir` esa
// qo'shimcha tekshiruv va xavfsizlik uchun (ism-familya o'zgarsa ham karta qoladi).

export const treatmentsTable = pgTable(
  "treatments",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id").notNull(), // patients.id (UUID)
    patientJshshir: text("patient_jshshir"),
    doctorId: text("doctor_id").notNull(),
    serviceId: text("service_id"),
    date: text("date").notNull(),
    diagnosis: text("diagnosis"),
    procedure: text("procedure"),
    price: integer("price").notNull().default(0),
    status: text("status").notNull().default("tugatildi"),
    notes: text("notes"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({ byPatient: index("tr_patient_idx").on(t.patientId) }),
);

// Statsionar (yotib davolanish) — bemor klinikada N kun yotadi.
// jami = kun × kunlik narx. Olib boruvchi shifokorga foiz ulush (default 40%),
// shu ulushdan yo'naltirgan shifokorga belgilangan summa (default 50 000).
export const stationaryTreatmentsTable = pgTable(
  "stationary_treatments",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id"),
    patientJshshir: text("patient_jshshir"),
    patientName: text("patient_name").notNull().default(""),
    doctorId: text("doctor_id"),            // olib boruvchi shifokor
    doctorName: text("doctor_name").notNull().default(""),
    referrerId: text("referrer_id"),        // yo'naltirgan shifokor
    referrerName: text("referrer_name").notNull().default(""),
    diagnosis: text("diagnosis"),
    department: text("department"),
    roomNo: text("room_no"),
    admitDate: text("admit_date").notNull(),
    dischargeDate: text("discharge_date"),
    days: integer("days").notNull().default(1),
    dailyPrice: integer("daily_price").notNull().default(0),
    totalAmount: integer("total_amount").notNull().default(0),
    doctorSharePercent: integer("doctor_share_percent").notNull().default(40),
    referrerAmount: integer("referrer_amount").notNull().default(50000),
    status: text("status").notNull().default("yotibdi"), // yotibdi | chiqarildi
    note: text("note"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byPatient: index("stat_patient_idx").on(t.patientId),
    byStatus: index("stat_status_idx").on(t.status),
  }),
);

export const labResultsTable = pgTable(
  "lab_results",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id").notNull(), // patients.id (UUID)
    patientJshshir: text("patient_jshshir"),
    doctorId: text("doctor_id"),
    // Davolashga bog'lanish — Form003 ichida avtomatik ko'rinadi
    treatmentId: text("treatment_id"),
    testName: text("test_name").notNull(),
    result: text("result"),
    unit: text("unit"),
    referenceRange: text("reference_range"),
    status: text("status").notNull().default("tayyor"),
    date: text("date").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    // To'lov ma'lumotlari
    price: integer("price").notNull().default(0),
    paymentStatus: text("payment_status").notNull().default("unpaid"), // unpaid | paid | partial
    queueItemId: text("queue_item_id"), // Qaysi navbatdan kelyotgani
    serviceId: text("service_id"), // Xizmat katalogi ID (narx va davolash bog'lanishi shu orqali)
  },
  (t) => ({
    byPatient: index("lab_patient_idx").on(t.patientId),
    byTreatment: index("lab_treatment_idx").on(t.treatmentId),
    byQueue: index("lab_queue_idx").on(t.queueItemId),
  }),
);

export const dentalRecordsTable = pgTable(
  "dental_records",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id").notNull(), // patients.id (UUID)
    patientJshshir: text("patient_jshshir"),
    tooth: text("tooth").notNull(),
    condition: text("condition").notNull(),
    procedure: text("procedure"),
    notes: text("notes"),
    date: text("date").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byPatient: index("dental_patient_idx").on(t.patientId),
    // Har bir bemorning har bir tishi uchun bitta yozuv (upsert shu kalit bo'yicha)
    byTooth: uniqueIndex("dental_patient_tooth_uniq").on(t.patientId, t.tooth),
  }),
);

export const referralsTable = pgTable(
  "referrals",
  {
    id: text("id").primaryKey(),
    treatmentId: text("treatment_id"),
    patientId: text("patient_id").notNull(),
    patientName: text("patient_name").notNull().default(""),
    doctorId: text("doctor_id").notNull(),
    doctorName: text("doctor_name").notNull().default(""),
    serviceId: text("service_id").notNull(),
    serviceName: text("service_name").notNull().default(""),
    categoryName: text("category_name").notNull().default(""),
    price: integer("price").notNull().default(0),
    status: text("status").notNull().default("kutilmoqda"), // kutilmoqda | navbatda | bajarilmoqda | tayyor
    queueId: text("queue_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byPatient: index("ref_patient_idx").on(t.patientId),
    byDoctor: index("ref_doctor_idx").on(t.doctorId),
    byStatus: index("ref_status_idx").on(t.status),
  }),
);

export type StationaryTreatment = typeof stationaryTreatmentsTable.$inferSelect;
export type Treatment = typeof treatmentsTable.$inferSelect;
export type LabResult = typeof labResultsTable.$inferSelect;
export type DentalRecord = typeof dentalRecordsTable.$inferSelect;
export type Referral = typeof referralsTable.$inferSelect;
