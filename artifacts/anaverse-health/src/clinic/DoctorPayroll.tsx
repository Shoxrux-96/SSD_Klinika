import { useEffect, useMemo, useState } from 'react';
import { Banknote, Calculator, Wallet, TrendingUp, Calendar } from 'lucide-react';
import { useAuth, getAuthToken } from '../auth/AuthContext';
import { useEmployees, useServices, useAppointments, useAssignments, makeShareLookup } from '../admin/store';
import { useTreatments, useLabTests, labTestDate } from '../admin/clinicalData';
import { salaryInRange, INCOME_TAX } from '../admin/attendanceStore';
import { DoctorIncome } from './DoctorIncome';
import { NurseIncome } from './NurseIncome';

function fmtSom(n: number) {
  return new Intl.NumberFormat('ru-RU').format(Math.round(n)) + " soʻm";
}
function toYM(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function monthRange(ym: string): [string, string] {
  const [y, m] = ym.split('-').map(Number);
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(y, m, 0);
  return [first, `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`];
}

export function DoctorPayroll() {
  const { user } = useAuth();
  // Shifokor va stomatolog — to'liq daromad sahifasi (xizmatlar + yo'naltirishlar + maosh).
  if (user?.role === 'shifokor' || user?.role === 'stomatolog') return <DoctorIncome />;
  if (user?.role === 'hamshira') return <NurseIncome />;
  return <DoctorPayrollInner />;
}

function DoctorPayrollInner() {
  const { user } = useAuth();
  const employees = useEmployees();
  const treatments = useTreatments();
  const labTests = useLabTests();
  const services = useServices();
  const appointments = useAppointments();
  const assignments = useAssignments();
  const isLaborant = user?.role === 'laborant';
  const [ym, setYm] = useState(toYM(new Date()));
  const [baseSalary, setBaseSalary] = useState<number>(0);

  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || e.fullName === user?.fullName),
    [employees, user],
  );

  // Ulush foizi — assignment → services.doctorShare fallback (makeShareLookup).
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);

  // Payroll config'ni DB'dan olib kelamiz (admin belgilagan).
  // Shifokor/stomatolog /payrolls ga kira olmaydi (moliya roli) — o'z-scoped /payrolls/me.
  useEffect(() => {
    if (!me) return;
    const tok = getAuthToken();
    fetch('/api/payrolls/me', { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })
      .then((r) => r.ok ? r.json() : [])
      .then((rows: any[]) => {
        const list = Array.isArray(rows) ? rows : [];
        const row = list.find((r) => r.employeeId === me.id) ?? list[0];
        setBaseSalary(Number(row?.baseSalary ?? 0));
      })
      .catch(() => {});
  }, [me]);

  const [from, to] = monthRange(ym);
  const salary = useMemo(
    () => me ? salaryInRange(me.id, baseSalary, from, to) : { gross: 0, net: 0, workedDays: 0 } as any,
    [me, baseSalary, from, to],
  );

  // Shifokor: treatments; Laborant: lab_results (ikki xil manba)
  const treatmentsMine = useMemo(() => {
    if (!me) return [];
    if (isLaborant) return []; // laborant uchun treatments ishlatilmaydi
    return treatments.filter((t) => t.doctor === me.fullName || t.doctor === me.id);
  }, [treatments, me, isLaborant]);

  const monthTreatments = useMemo(
    () => treatmentsMine.filter((t) => t.date >= from && t.date <= to && t.status === 'yakunlandi'),
    [treatmentsMine, from, to],
  );

  // Laborant daromadi — admin (Hodimlar daromadi) bilan BIR XIL formula:
  // o'zi bajargan lab tahlillari, narx XIZMAT KATALOGIDAN (l.testType), sana = labTestDate.
  const monthLabs = useMemo(
    () => labTests.filter((l) => {
      if (!me || (l.laborant !== me.fullName && l.laborant !== me.id)) return false;
      const d = labTestDate(l);
      return !!d && d >= from && d <= to;
    }),
    [labTests, me, from, to],
  );

  // Oyning qabullari (ko'rik va b.) — shifokor uchun qo'shimcha manba (MyEarnings, StomatologIncome bilan bir xil).
  const monthAppts = useMemo(() => {
    if (!me || isLaborant) return [];
    return appointments.filter((a) => a.doctor === me.fullName && a.status === 'keldi' && a.date >= from && a.date <= to);
  }, [appointments, me, isLaborant, from, to]);

  // Daromad va ulush — rolga qarab, treatments + appointments (qo'shilgan)
  const revenue = useMemo(() => {
    if (isLaborant) {
      let total = 0;
      for (const l of monthLabs) {
        const svc = serviceByName.get(l.testType);
        const price = svc ? (svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price)) : 0;
        total += price;
      }
      return total;
    }
    const trRev = monthTreatments.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    let apptRev = 0;
    for (const a of monthAppts) {
      const svc = serviceByName.get(a.service);
      if (!svc) continue;
      apptRev += svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price);
    }
    return trRev + apptRev;
  }, [isLaborant, monthLabs, monthTreatments, monthAppts, treatments, serviceByName]);

  const share = useMemo(() => {
    if (!me) return 0;
    let total = 0;
    if (isLaborant) {
      for (const l of monthLabs) {
        const svc = serviceByName.get(l.testType);
        const price = svc ? (svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price)) : 0;
        const pct = shareFor(me.fullName, l.testType);
        total += Math.round((price * pct) / 100);
      }
    } else {
      for (const t of monthTreatments) {
        const svcName = t.service ?? t.services?.[0] ?? '';
        const pct = shareFor(me.fullName, svcName);
        total += Math.round(((Number(t.amount) || 0) * pct) / 100);
      }
      for (const a of monthAppts) {
        const svc = serviceByName.get(a.service);
        if (!svc) continue;
        const price = svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price);
        const pct = shareFor(me.fullName, a.service);
        total += Math.round((price * pct) / 100);
      }
    }
    return total;
  }, [me, isLaborant, monthLabs, monthTreatments, monthAppts, treatments, shareFor, serviceByName]);

  const effectivePct = revenue > 0 ? ((share / revenue) * 100).toFixed(1) : '0';
  const total = (salary?.net ?? 0) + share;
  const workCount = isLaborant ? monthLabs.length : (monthTreatments.length + monthAppts.length);

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h1>Mening oyligim</h1>
          <p>{user?.fullName} · {ym}</p>
        </div>
        <input type="month" className="admin-input" value={ym} onChange={(e) => setYm(e.target.value)} style={{ width: 170 }} />
      </div>

      <div className="dp-stat-grid">
        <div className="dp-stat dp-emerald">
          <div className="dp-ico"><Banknote size={20} /></div>
          <small>Asos oylik (brutto)</small>
          <strong>{fmtSom(baseSalary)}</strong>
        </div>
        <div className="dp-stat dp-blue">
          <div className="dp-ico"><Calculator size={20} /></div>
          <small>Hisoblangan (net)</small>
          <strong>{fmtSom(salary?.net ?? 0)}</strong>
          <span>{salary?.workedDays ?? 0} ish kuni</span>
        </div>
        <div className="dp-stat dp-violet">
          <div className="dp-ico"><TrendingUp size={20} /></div>
          <small>{isLaborant ? 'Tahlil ulushi' : 'Davolash ulushi'} ({effectivePct}%)</small>
          <strong>{fmtSom(share)}</strong>
          <span>{workCount} ta ish · daromad: {fmtSom(revenue)}</span>
        </div>
        <div className="dp-stat dp-amber">
          <div className="dp-ico"><Wallet size={20} /></div>
          <small>Jami olish</small>
          <strong>{fmtSom(total)}</strong>
          <span>net + ulush</span>
        </div>
      </div>

      <section className="admin-card">
        <div className="admin-card-head">
          <div>
            <h2>Shu oydagi {isLaborant ? 'tahlillar' : 'davolashlar'}</h2>
            <small>Jami {workCount} ta, umumiy daromad {fmtSom(revenue)}</small>
          </div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Sana</th><th>Bemor</th><th>{isLaborant ? 'Tahlil' : 'Xizmat'}</th><th>Status</th><th className="admin-cell-right">Narx</th></tr></thead>
            <tbody>
              {workCount === 0 ? (
                <tr><td colSpan={5} className="admin-cell-muted" style={{ textAlign: 'center', padding: 24 }}>Shu oyda ish yo‘q</td></tr>
              ) : isLaborant ? (
                monthLabs.slice().sort((a, b) => (labTestDate(b) ?? '').localeCompare(labTestDate(a) ?? '')).map((l) => {
                  const svc = serviceByName.get(l.testType);
                  const price = svc ? (svc.currency === 'som' ? svc.price : (svc.somValue ?? svc.price)) : 0;
                  return (
                    <tr key={l.id}>
                      <td className="admin-cell-time">{labTestDate(l) ?? '—'}</td>
                      <td><strong>{l.patientName}</strong></td>
                      <td className="admin-cell-muted">{l.testType}</td>
                      <td>{l.status}</td>
                      <td className="admin-cell-right"><strong>{fmtSom(price)}</strong></td>
                    </tr>
                  );
                })
              ) : monthTreatments.sort((a, b) => b.date.localeCompare(a.date)).map((t) => (
                <tr key={t.id}>
                  <td className="admin-cell-time">{t.date}</td>
                  <td><strong>{t.patient}</strong></td>
                  <td className="admin-cell-muted">{t.service}</td>
                  <td>{t.status}</td>
                  <td className="admin-cell-right"><strong>{fmtSom(Number(t.amount) || 0)}</strong></td>
                </tr>
              ))}
            </tbody>
            {workCount > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={4} className="admin-cell-muted" style={{ textAlign: 'right', fontWeight: 600 }}>Jami:</td>
                  <td className="admin-cell-right"><strong style={{ color: '#047857' }}>{fmtSom(revenue)}</strong></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <div className="dp-note">
        <Calendar size={14} />
        <small>Daromad solig‘i {Math.round(INCOME_TAX * 100)}% ushlab qolindi. Ulush foizi har bir xizmat uchun admin paneli (Xizmatlar → Doktor ulushi %) orqali belgilangan qiymatdan olinadi.</small>
      </div>
    </div>
  );
}

const css = `
.dp-stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin: 16px 0 20px; }
.dp-stat { background: #fff; border: 1px solid #eef2f7; padding: 18px; border-radius: 12px; }
.dp-stat small { color: #64748b; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .3px; display: block; margin-top: 10px; }
.dp-stat strong { color: #0f172a; font-size: 22px; font-weight: 700; display: block; font-variant-numeric: tabular-nums; }
.dp-stat > span:last-child { color: #94a3b8; font-size: 11.5px; }
.dp-ico { width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; }
.dp-emerald .dp-ico { background: #dcfce7; color: #047857; }
.dp-blue    .dp-ico { background: #dbeafe; color: #2563eb; }
.dp-violet  .dp-ico { background: #ede9fe; color: #7c3aed; }
.dp-amber   .dp-ico { background: #fef3c7; color: #d97706; }

.dp-note { display: inline-flex; align-items: center; gap: 6px; margin-top: 12px; color: #94a3b8; }
@media (max-width: 900px) { .dp-stat-grid { grid-template-columns: repeat(2, 1fr); } }
`;
