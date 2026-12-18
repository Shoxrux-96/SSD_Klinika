// Moliya hisob-kitobi uchun regressiya testlari: kassa qarzi, xodim ulushlari, lab daromadi.
// Har test oldin topilgan haqiqiy xatoni qaytarmaslik uchun yozilgan.
// Ishga tushirish: pnpm --filter @workspace/anaverse-health test  (yoki: npx tsx --test tests/*.test.ts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treatmentLines, allocatePatientLines, treatmentSharePct, shareBreakdown } from '../src/admin/kassaLines';
import { computePatientDebts } from '../src/admin/patientDebts';
import {
  treatShareFromPayments, nurseEarnings, techShareFromPayments, labWorkEarnings, labReferralBonus, makeLabContext,
} from '../src/admin/earnings';
import { makeShareLookup } from '../src/admin/store';

const services = [
  { id: 'K', name: "Shifokor ko'rigi", price: 70000, categoryId: 'c', currency: 'som', archived: false },
  { id: 'U', name: 'UZI', price: 130000, categoryId: 'c', currency: 'som', archived: false },
  { id: 'Q', name: 'Qonning umumiy tahlili', price: 50000, categoryId: 'l', currency: 'som', archived: false },
  { id: 'G', name: 'Glyukoza', price: 40000, categoryId: 'l', currency: 'som', archived: false },
  { id: 'S', name: 'Xirurgik shablon', price: 1250000, categoryId: 's', currency: 'som', archived: false },
] as any[];
const noSale = new Map<string, number>();
const lines = (t: any) => treatmentLines(t, services, noSale);
const pay = (o: Record<string, unknown>) => ({ id: String(Math.random()), date: Date.parse('2026-12-16T10:00'), patientId: 'P1', patientName: 'Ali', serviceId: '', serviceName: '', amount: 0, discount: 0, total: 0, method: 'naqd', ...o }) as any;
const debtOf = (trs: any[], pays: any[]) => allocatePatientLines(trs, pays, lines).reduce((s, l) => s + l.debt, 0);

test("bog'lanmagan to'lov BOSHQA xizmat qarzini yopmaydi (50 000 → 1 250 000 xatosi)", () => {
  const implant = { id: 'T1', patient: 'Ali', patientId: 'P1', date: '2026-12-15', amount: 1250000, serviceIds: ['S'], servicePrices: { S: 1250000 } };
  const p = pay({ serviceId: 'Q', serviceName: 'Qonning umumiy tahlili', total: 50000 });
  assert.equal(debtOf([implant], [p]), 1250000);
});

test("bog'lanmagan to'lov AYNAN shu xizmat qarzini yopadi", () => {
  const lab = { id: 'T2', patient: 'Ali', patientId: 'P1', date: '2026-12-16', amount: 50000, services: ['Qonning umumiy tahlili'] };
  const p = pay({ serviceId: 'Q', serviceName: 'Qonning umumiy tahlili', total: 50000 });
  assert.equal(debtOf([lab], [p]), 0);
});

test("tahrir takror qarz yaratmaydi: to'langan xizmat to'langanligicha qoladi", () => {
  const before = { id: 'T3', patient: 'Ali', date: '2026-12-16', amount: 200000, serviceCounts: { K: 1, U: 1 }, servicePrices: { K: 70000, U: 130000 } };
  const after = { ...before, amount: 240000, serviceCounts: { K: 1, U: 1, G: 1 }, servicePrices: { K: 70000, U: 130000, G: 40000 } };
  const paid = [pay({ treatmentId: 'T3', total: 70000 })];
  assert.equal(debtOf([before], paid), 130000);
  assert.equal(debtOf([after], paid), 170000); // faqat UZI + EKG(G)
});

test("olib tashlangan to'langan xizmat puli yo'qolmaydi — qolgan xizmatlarga o'tadi", () => {
  const t = { id: 'T4', patient: 'Ali', date: '2026-12-16', amount: 170000, serviceCounts: { U: 1, G: 1 }, servicePrices: { U: 130000, G: 40000 } };
  const p = [pay({ treatmentId: 'T4', line: 'K', total: 70000 })];
  assert.equal(debtOf([t], p), 100000);
});

test("eski texnik ish (techStaffItems) qarzga kiradi — 'ortiqcha to'langan' bo'lib ko'rinmaydi", () => {
  const t = { id: 'T5', patient: 'Ali', date: '2026-11-28', amount: 350000, techOrderEnabled: true, techOrderItems: [{ name: 'Kronka', qty: 1 }],
    techStaffItems: [{ employeeId: 'TECH', technician: 'X', service: 'Oltin tish', amount: 1200000 }], services: ['UZI'] };
  const ls = treatmentLines(t as any, services, new Map([['Kronka', 150000]]));
  assert.equal(ls.reduce((s, l) => s + l.amount, 0), 1700000);
});

test("bemor qarzlari (patientDebts) ham boshqa xizmat to'lovini olmaydi", () => {
  const implant: any = { id: 'T1', patient: 'Ali', patientId: 'P1', date: '2026-12-15', amount: 1250000, serviceIds: ['S'], services: ['Xirurgik shablon'], status: 'rejalashtirildi' };
  const r = computePatientDebts([implant], [{ patientId: 'P1', total: 50000, serviceId: 'Q', serviceName: 'Qonning umumiy tahlili' }], noSale, '2026-12-16');
  assert.equal(r.total, 1250000);
});

test("bitta to'lov bir nechta xizmat: shifokor ulushi har xizmat foizidan aniq", () => {
  const pct: Record<string, number> = { K: 50, U: 30, G: 20 };
  const shareFor = (_n: string, _s: string, id?: string) => pct[id ?? ''] ?? 0;
  const t: any = { id: 'T6', patient: 'Ali', date: '2026-12-16', amount: 240000, serviceCounts: { K: 1, U: 1, G: 1 }, servicePrices: { K: 70000, U: 130000, G: 40000 } };
  const sharePct = treatmentSharePct(t, 'Dr', services, noSale, shareFor);
  const r = treatShareFromPayments([pay({ treatmentId: 'T6', total: 240000, doctorId: 'DOC', sharePct })], '2026-12-01', '2026-12-31', 'DOC', 'Dr', shareFor);
  assert.ok(Math.abs(r.total - (35000 + 39000 + 8000)) <= 1, `ulush ${r.total}`);
});

test("texnik ulushi qisman to'lovlarda techOrder summasidan oshmaydi", () => {
  const t: any = { id: 'T7', amount: 770000, techOrder: { enabled: true, techId: 'TECH', rows: [{ serviceId: 'X', lineTotal: 500000, sharePct: 25, techAmount: 125000 }] } };
  const ps = [pay({ id: 'a', treatmentId: 'T7', total: 500000 }), pay({ id: 'b', date: Date.parse('2026-12-16T11:00'), treatmentId: 'T7', total: 420000 })];
  const r = techShareFromPayments(ps, services, [], '2026-12-01', '2026-12-31', 'TECH', [t]);
  assert.equal(Math.round(r.total), 125000);
});

test("laborantga yozilgan lab to'lovi ikkinchi laborantga ham, ikki marta ham berilmaydi", () => {
  const emps: any[] = [{ id: 'L1', fullName: 'Lab1', role: 'laborant' }, { id: 'L2', fullName: 'Lab2', role: 'laborant' }];
  const asg = [{ employeeId: 'L1', serviceId: 'G', doctorShare: 20 }, { employeeId: 'L2', serviceId: 'G', doctorShare: 20 }];
  const shareFor = makeShareLookup(emps, services, asg);
  const ctx = makeLabContext(emps, services, asg, []);
  const p = pay({ treatmentId: 'TL', serviceId: 'G', serviceName: 'Glyukoza', total: 40000, doctorId: 'L1', sharePct: 20 });
  const t1 = treatShareFromPayments([p], '2026-12-01', '2026-12-31', 'L1', 'Lab1', shareFor, undefined, ctx.ownColumnIds).total;
  const w1 = labWorkEarnings([p], [], new Map(), shareFor, '2026-12-01', '2026-12-31', 'L1', 'Lab1', ctx).total;
  const w2 = labWorkEarnings([p], [], new Map(), shareFor, '2026-12-01', '2026-12-31', 'L2', 'Lab2', ctx).total;
  assert.deepEqual([t1, w1, w2], [0, 8000, 0]); // laborant ulushi Laboratoriya ustunida, bir marta
});

test("lab bonusi: to'langan yo'naltirish uchun BITTA (tahlil soniga emas), to'lanmaganiga yo'q", () => {
  const ref = { id: 'R1', kind: 'lab_referral', patient: 'Ali', date: '2026-12-16', referredById: 'DOC', services: ['Glyukoza', 'Qonning umumiy tahlili'] };
  const unpaid = { ...ref, id: 'R2' };
  const r = labReferralBonus([], '2026-12-01', '2026-12-31', 'DOC', 'Dr', 50000, { treatments: [ref, unpaid], payments: [pay({ treatmentId: 'R1', total: 90000 })] });
  assert.equal(r.count, 1);
  assert.equal(r.total, 50000);
});

test("ulush qidirish: serviceId aniq; bir xil nomli xizmatlarda eng katta biriktirish", () => {
  const svcs: any[] = [{ id: 'A1', name: "Ko'rik", price: 1 }, { id: 'A2', name: "Ko'rik", price: 1 }];
  const emps: any[] = [{ id: 'D', fullName: 'Dr' }];
  const f = makeShareLookup(emps, svcs, [{ employeeId: 'D', serviceId: 'A1', doctorShare: 40 }]);
  assert.equal(f('Dr', "Ko'rik"), 40);
  assert.equal(f('Dr', "Ko'rik", 'A2'), 0);
  assert.equal(f('D', "Ko'rik", 'A1'), 40);
});

test("laborant FAQAT bajargan tahlili uchun ulush oladi — qayd etilmagan to'lov hech kimga bo'linmaydi", () => {
  const emps: any[] = [{ id: 'L1', fullName: 'Lab1', role: 'laborant' }, { id: 'L2', fullName: 'Lab2', role: 'laborant' }, { id: 'D', fullName: 'Dr', role: 'shifokor' }];
  const asg = [{ employeeId: 'L1', serviceId: 'G', doctorShare: 20 }, { employeeId: 'L2', serviceId: 'G', doctorShare: 20 }];
  const shareFor = makeShareLookup(emps, services, asg);
  const unrecorded = pay({ treatmentId: 'TX', serviceId: 'G', serviceName: 'Glyukoza', total: 40000, doctorId: 'D' });
  const recorded = pay({ treatmentId: 'TY', serviceId: 'G', serviceName: 'Glyukoza', total: 40000, doctorId: 'D' });
  const ctx = makeLabContext(emps, services, asg, [{ id: 'TY', laborantId: 'L1' }]);
  const run = (id: string, name: string) => labWorkEarnings([unrecorded, recorded], [], new Map(), shareFor, '2026-12-01', '2026-12-31', id, name, ctx).total;
  assert.deepEqual([run('L1', 'Lab1'), run('L2', 'Lab2')], [8000, 0]);
});

test("har rol ulushi faqat O'Z ustunida va bir marta", () => {
  const roles = ['shifokor', 'stomatolog', 'laborant', 'texnik', 'hamshira'];
  const emps: any[] = roles.map((r) => ({ id: r, fullName: r, role: r }));
  const shareFor = makeShareLookup(emps, services, []);
  const ctx = makeLabContext(emps, services, [], []);
  const columns: Record<string, string> = { shifokor: 'davolash', stomatolog: 'davolash', laborant: 'lab', texnik: 'texnik', hamshira: '-' };
  for (const r of roles) {
    const ps = [pay({ id: 'p-' + r, treatmentId: 'T-' + r, serviceId: 'G', serviceName: 'Glyukoza', total: 50000, doctorId: r, doctorName: r, sharePct: 20 })];
    const [from, to] = ['2026-12-01', '2026-12-31'];
    const got = {
      davolash: treatShareFromPayments(ps, from, to, r, r, shareFor, undefined, ctx.ownColumnIds).total,
      lab: labWorkEarnings(ps, [], new Map(), shareFor, from, to, r, r, ctx).total,
      texnik: techShareFromPayments(ps, services, [], from, to, r, [], ctx.texnikIds).total,
      hamshira: nurseEarnings([], from, to, r, { payments: ps, nurseIds: ctx.nurseIds, shareFor }).total,
    };
    assert.deepEqual(got, { davolash: 0, lab: 0, texnik: 0, hamshira: 0, ...(columns[r] === '-' ? {} : { [columns[r]]: 10000 }) }, r); // hamshira ulush olmaydi
  }
});

test("xizmatma-xizmat foizlar yig'indisi hisoblangan ulushga teng", () => {
  const pct: Record<string, number> = { K: 50, U: 30 };
  const shareFor = (_n: string, _s: string, id?: string) => pct[id ?? ''] ?? 0;
  const t: any = { id: 'T9', patient: 'Ali', date: '2026-12-16', amount: 200000, serviceCounts: { K: 1, U: 1 }, servicePrices: { K: 70000, U: 130000 } };
  const p = pay({ treatmentId: 'T9', total: 100000, doctorId: 'D', sharePct: treatmentSharePct(t, 'Dr', services, noSale, shareFor) });
  const rows = shareBreakdown([p], [t], services, noSale, shareFor, 'Dr');
  assert.deepEqual(rows.map((r) => [r.paid, r.pct]), [[35000, 50], [65000, 30]]);
  const earned = treatShareFromPayments([p], '2026-12-01', '2026-12-31', 'D', 'Dr', shareFor).total;
  assert.ok(Math.abs(rows.reduce((s, r) => s + (r.paid * r.pct) / 100, 0) - earned) < 1);
});

test("bitta xizmat ikki shifokorga biriktirilgan — ulush FAQAT to'lov yozilgan (bajargan) shifokorga", () => {
  // ikkalasining ismi bir xil bo'lsa ham id bo'yicha ajratiladi
  for (const names of [['Aziz', 'Bek'], ['Aziz', 'Aziz']]) {
    const emps: any[] = [{ id: 'A', fullName: names[0], role: 'stomatolog' }, { id: 'B', fullName: names[1], role: 'stomatolog' }];
    const asg = [{ employeeId: 'A', serviceId: 'U', doctorShare: 48 }, { employeeId: 'B', serviceId: 'U', doctorShare: 35 }];
    const shareFor = makeShareLookup(emps, services, asg);
    const ctx = makeLabContext(emps, services, asg, []);
    const ps = [pay({ treatmentId: 'T', serviceId: 'U', serviceName: 'UZI', total: 100000, doctorId: 'B', doctorName: names[1] })];
    const [from, to] = ['2026-12-01', '2026-12-31'];
    const all = (e: any) => treatShareFromPayments(ps, from, to, e.id, e.fullName, shareFor, undefined, ctx.ownColumnIds).total
      + labWorkEarnings(ps, [], new Map(), shareFor, from, to, e.id, e.fullName, ctx).total
      + techShareFromPayments(ps, services, asg, from, to, e.id, [], ctx.texnikIds).total;
    assert.deepEqual(emps.map(all), [0, 35000], names.join());
  }
});
