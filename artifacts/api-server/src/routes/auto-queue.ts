import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { transactionsTable, queueItemsTable, treatmentsTable, employeesTable, servicesTable, patientsTable } from "@workspace/db";
import { randomUUID } from "node:crypto";

const router: IRouter = Router();

/**
 * Auto-create queue item after payment
 * Called by frontend/cashier after confirming payment
 * 
 * Expected body:
 * {
 *   treatmentId: string,  // Treatment ID related to the payment
 *   patientName: string,  // Patient name (optional if from treatment/patient lookup)
 *   doctorName: string,   // Doctor name (optional if from treatment)
 *   serviceName: string,  // Service name (optional if from treatment)
 * }
 */
router.post("/", async (req: Request, res: Response) => {
  try {
    const b = req.body ?? {};
    const treatmentId = b.treatmentId;
    
    if (!treatmentId) {
      return res.status(400).json({ error: "treatmentId required" });
    }
    
    // Davolash ma'lumotlarini olish - patient ma'lumotlari uchun patients jadvaliga ham bog'liq
    const [treatment] = await db.select({
      patientId: treatmentsTable.patientId,
      patientJshshir: treatmentsTable.patientJshshir,
      doctorId: treatmentsTable.doctorId,
      serviceId: treatmentsTable.serviceId,
    }).from(treatmentsTable).where(eq(treatmentsTable.id, treatmentId));
    
    if (!treatment) {
      return res.status(404).json({ error: "Treatment not found" });
    }
    
    // Patient nomini patients jadvalidan olish (patientId bo'lsa)
    let patientName = treatment.patientJshshir || "";
    if (treatment.patientId) {
      const [patient] = await db.select({ fullName: patientsTable.fullName })
        .from(patientsTable)
        .where(eq(patientsTable.id, treatment.patientId));
      patientName = patient?.fullName || treatment.patientJshshir || "";
    }
    
    // Shifokor ismini olish
    let doctorName = "";
    if (treatment.doctorId) {
      const [emp] = await db.select({ fullName: employeesTable.fullName })
        .from(employeesTable)
        .where(eq(employeesTable.id, treatment.doctorId));
      doctorName = emp?.fullName || "";
    }
    
    // Xizmat nomini olish
    let serviceName = "";
    if (treatment.serviceId) {
      const [svc] = await db.select({ name: servicesTable.name })
        .from(servicesTable)
        .where(eq(servicesTable.id, treatment.serviceId));
      serviceName = svc?.name || "";
    }
    
    // Navbat raqami generirasib qo'shamiz
    const qNumber = `A${String(Math.floor(Math.random() * 900) + 100).padStart(3, '0')}`;
    
    const qRow = {
      id: `Q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      number: qNumber,
      patient: patientName,
      patientId: treatment.patientId ?? null,
      doctor: doctorName,
      service: serviceName,
      serviceId: treatment.serviceId ?? null,
      addedAt: Date.now(),
      status: "navbatda",
    };
    
    const [created] = await db.insert(queueItemsTable).values(qRow).returning();
    res.status(201).json(created);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;