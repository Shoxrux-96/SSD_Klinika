// Joriy foydalanuvchi rolini JWT'dan o'qiydi (UI faqat ruxsat bor endpointlarni so'rashi uchun —
// aks holda RBAC 403 konsolni to'ldiradi). Haqiqiy himoya serverda (rbac.ts).
export function tokenRole(): string | null {
  try {
    const t = typeof window !== 'undefined' ? window.localStorage?.getItem('ssd:auth:token') : null;
    if (!t) return null;
    let p = t.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!p) return null;
    while (p.length % 4) p += '=';
    return JSON.parse(atob(p))?.role ?? null;
  } catch { return null; }
}
// api-server/src/middlewares/rbac.ts bilan mos bo'lishi shart.
export const canReadAllTransactions = (r: string | null) => r === 'admin' || r === 'kassir' || r === 'registrator';
export const canReadNurseJobs = (r: string | null) => r === 'admin' || r === 'kassir' || r === 'registrator' || r === 'hamshira';
export const canReadNurseAssignments = (r: string | null) => r === 'admin' || r === 'shifokor' || r === 'hamshira' || r === 'registrator' || r === 'kassir'; // GET /nurse-assignments (RBAC bilan bir xil)
export const canReadNurseServices = (r: string | null) => !!r; // GET /nurse-services — barcha xodim (narx ro'yxati)
