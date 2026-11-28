import { pgTable, text, bigint, integer, index, uniqueIndex } from "drizzle-orm/pg-core";

export const techProductsTable = pgTable("tech_products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  qty: integer("qty").notNull().default(0),
  costPrice: integer("cost_price").notNull().default(0),
  salePrice: integer("sale_price").notNull().default(0),
  addedAt: bigint("added_at", { mode: "number" }).notNull(),
});

export const attendanceTable = pgTable(
  "attendance",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").notNull(),
    date: text("date").notNull(), // YYYY-MM-DD
    status: text("status").notNull(), // keldi | kech | kelmagan
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    uniqByEmpDate: uniqueIndex("attendance_emp_date_unique").on(t.employeeId, t.date),
  }),
);

// Texnik ishlar — har bir texnik xodim bajargan HAR BIR xizmat alohida qator.
// amount = shu xizmat uchun texnik xodim oladigan summa.
export const techJobsTable = pgTable(
  "tech_jobs",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").notNull(),
    serviceName: text("service_name").notNull(),
    amount: integer("amount").notNull().default(0),
    date: text("date").notNull(), // YYYY-MM-DD
    note: text("note"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byEmployee: index("tech_jobs_employee_idx").on(t.employeeId),
    byDate: index("tech_jobs_date_idx").on(t.date),
  }),
);

// Hamshira xizmatlari katalogi — admin yaratadi va narx belgilaydi.
// Masalan: "Osma ukol", "Mushak ichiga ukol", "Bemor g'amxo'rligi".
// price = shu xizmat uchun hamshira oladigan standart summa (hamshira jurnalda o'zgartira oladi).
export const nurseServicesTable = pgTable(
  "nurse_services",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    price: integer("price").notNull().default(0),
    active: integer("active").notNull().default(1), // 1=faol, 0=arxiv
    note: text("note"),
    addedAt: bigint("added_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byActive: index("nurse_services_active_idx").on(t.active),
  }),
);

// Hamshira ishlari jurnali — hamshira kun davomida bajargan HAR BIR xizmat alohida qator.
// Qabul/navbatga bog'liq emas — asosan statsionar (yotoqdagi) bemorlarga g'amxo'rlik xizmatlari.
// amount = shu xizmat uchun hamshira oladigan summa. Admin/registrator nazorat qiladi.
export const nurseJobsTable = pgTable(
  "nurse_jobs",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id").notNull(),        // hamshira
    serviceId: text("service_id"),                     // katalogdan (ixtiyoriy)
    serviceName: text("service_name").notNull(),       // bajarilgan xizmat nomi
    amount: integer("amount").notNull().default(0),    // summa
    patientId: text("patient_id"),                     // statsionar bemor (ixtiyoriy)
    patientName: text("patient_name"),                 // bemor ismi (ixtiyoriy)
    date: text("date").notNull(),                      // YYYY-MM-DD
    note: text("note"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byEmployee: index("nurse_jobs_employee_idx").on(t.employeeId),
    byDate: index("nurse_jobs_date_idx").on(t.date),
  }),
);

export type TechProduct = typeof techProductsTable.$inferSelect;
export type TechJob = typeof techJobsTable.$inferSelect;
export type Attendance = typeof attendanceTable.$inferSelect;
export type NurseService = typeof nurseServicesTable.$inferSelect;
export type NurseJob = typeof nurseJobsTable.$inferSelect;
