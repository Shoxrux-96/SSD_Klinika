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

// Texnik ish topshiriqlari — shifokor davolashda texnik hodimni belgilaganda yoziladi.
// Texnik hodim o'z sahifasida ko'radi, to'lov bo'lgach boshlaydi, natija kiritib yakunlaydi.
// status: kutilmoqda (yangi) | jarayonda (boshlangan) | yakunlandi (o'zgartirib bo'lmaydi)
// paymentStatus: unpaid | paid — kassada to'lov qilingach "paid" bo'ladi, shundan keyin boshlash mumkin.
export const techWorksTable = pgTable(
  "tech_works",
  {
    id: text("id").primaryKey(),
    treatmentId: text("treatment_id"),               // davolashga bog'lanish (to'lov holati shu orqali)
    patientId: text("patient_id"),
    patientName: text("patient_name"),
    doctorId: text("doctor_id"),                      // yo'naltirgan shifokor
    doctorName: text("doctor_name"),
    employeeId: text("employee_id").notNull(),        // texnik hodim
    serviceName: text("service_name").notNull(),      // bajariladigan texnik ish/xizmat
    amount: integer("amount").notNull().default(0),   // texnik hodim oladigan summa
    status: text("status").notNull().default("kutilmoqda"), // kutilmoqda | jarayonda | yakunlandi
    result: text("result"),                           // texnik hodim kiritgan natija
    paymentStatus: text("payment_status").notNull().default("unpaid"), // unpaid | paid
    date: text("date").notNull(),                     // YYYY-MM-DD
    startedAt: bigint("started_at", { mode: "number" }),
    completedAt: bigint("completed_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byEmployee: index("tech_works_employee_idx").on(t.employeeId),
    byTreatment: index("tech_works_treatment_idx").on(t.treatmentId),
    byStatus: index("tech_works_status_idx").on(t.status),
    uniqWork: uniqueIndex("tech_works_uniq").on(t.treatmentId, t.employeeId, t.serviceName),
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
    price: integer("price").notNull().default(0),           // bemor to'laydigan to'liq narx
    nurseShare: integer("nurse_share").notNull().default(60), // hamshira ulushi (%, qolgani klinikaga)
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
    servicePrice: integer("service_price").notNull().default(0), // bemor to'lagan to'liq narx (ulush hisobi uchun)
    nurseShare: integer("nurse_share").notNull().default(60),    // hamshira ulushi (%)
    amount: integer("amount").notNull().default(0),    // hamshiraga tegadigan summa = servicePrice*share/100
    patientId: text("patient_id"),                     // statsionar bemor (ixtiyoriy)
    patientName: text("patient_name"),                 // bemor ismi (ixtiyoriy)
    stationaryId: text("stationary_id"),               // statsionar davolash (bog'lanadi)
    assignmentId: text("assignment_id"),               // nurse_assignments.id (bog'langan topshiriq)
    date: text("date").notNull(),                      // YYYY-MM-DD
    note: text("note"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byEmployee: index("nurse_jobs_employee_idx").on(t.employeeId),
    byDate: index("nurse_jobs_date_idx").on(t.date),
    byStationary: index("nurse_jobs_stationary_idx").on(t.stationaryId),
    byAssignment: index("nurse_jobs_assignment_idx").on(t.assignmentId),
  }),
);


// Statsionar davolashda kunlik hamshira topshiriqlari — shifokor rejalashtiradi, hamshira bajaradi.
// Har yozuv bitta kun × bitta xizmat × bitta tayinlangan hamshira (ixtiyoriy).
export const nurseAssignmentsTable = pgTable(
  "nurse_assignments",
  {
    id: text("id").primaryKey(),
    stationaryId: text("stationary_id").notNull(),      // stationary_treatments.id
    patientId: text("patient_id"),                      // bemor id (statsionar modal input)
    patientName: text("patient_name"),                  // bemor ismi (statsionar modal input)
    serviceId: text("service_id"),                      // nurse_services.id (null = custom)
    serviceName: text("service_name").notNull(),
    servicePrice: integer("service_price").notNull().default(0),
    nurseShare: integer("nurse_share").notNull().default(60),
    date: text("date").notNull(),                       // YYYY-MM-DD
    assignedNurseId: text("assigned_nurse_id"),         // null = har qaysi hamshira
    status: text("status").notNull().default("kutilmoqda"), // kutilmoqda | bajarildi | bekor
    completedByNurseId: text("completed_by_nurse_id"),
    completedAt: bigint("completed_at", { mode: "number" }),
    nurseJobId: text("nurse_job_id"),                   // bog'langan nurse_job (bajargandan keyin)
    note: text("note"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (t) => ({
    byStationary: index("na_stationary_idx").on(t.stationaryId),
    byDate: index("na_date_idx").on(t.date),
    byStatus: index("na_status_idx").on(t.status),
    byAssigned: index("na_assigned_idx").on(t.assignedNurseId),
  }),
);

export type TechProduct = typeof techProductsTable.$inferSelect;
export type TechJob = typeof techJobsTable.$inferSelect;
export type TechWork = typeof techWorksTable.$inferSelect;
export type Attendance = typeof attendanceTable.$inferSelect;
export type NurseService = typeof nurseServicesTable.$inferSelect;
export type NurseJob = typeof nurseJobsTable.$inferSelect;
export type NurseAssignment = typeof nurseAssignmentsTable.$inferSelect;
