import { useMemo, useState, type ReactNode } from 'react';
import { Banknote, CalendarDays, CheckCircle2, Clock, FlaskConical, Gift, Microscope, Share2, Stethoscope, Syringe, Wallet, Wrench } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useAssignments, useEmployees, useServices, makeShareLookup } from '../store';
import { useLabTests, labTestDate, useTreatments } from '../clinicalData';
import { useStationaryEarnings, attributeStationaryEarnings, type StationaryEarningRow } from '../stationaryStore';
import { usePaymentRows } from '../paymentsStore';
import {
  treatShareFromPayments, techShareFromPayments, labWorkEarnings, nurseEarnings,
  labReferralBonus, techReferralBonus, defaultLabBonus, makeLabContext, getLabRefPct } from '../earnings';
import { useNurseJobs } from '../nurseStore';
import { usePayroll } from './AdminPayroll';
import { useAttendance, salaryInRange, INCOME_TAX } from '../attendanceStore';
import { usePagination, TablePagination } from '../components/TablePagination';
import { CalendarField } from '../../components/ui/CalendarField';

type Period = 'monthly' | 'yearly' | 'daily';

const pad = (n: number) => String(n).padStart(2, '0');
function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
const isLabReady = (s: string) => s === 'tayyor' || s === 'yakunlandi';
function todayParts() {
  const d = new Date();
  return { ymd: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, ym: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, y: String(d.getFullYear()) };
}
function periodRange(period: Period, anchor: string): { from: string; to: string; label: string; months: number } {
  if (period === 'daily') return { from: anchor, to: anchor, label: anchor, months: 1 / 30 };
  if (period === 'monthly') {
    const [y, m] = anchor.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}`, label: anchor, months: 1 };
  }
  const y = Number(anchor);
  return { from: `${y}-01-01`, to: `${y}-12-31`, label: anchor, months: 12 };
}

type LabWorkRow = { date: string; patient: string; test: string; status: string; doctor?: string; price: number; pct: number; share: number };

// Bitta ro'yxatda — barcha daromad ulushlari.
type UnifiedRow = {
  key: string;
  date: string;
  kind: string;
  tone: 'green' | 'red' | 'orange' | 'violet' | 'cyan' | 'pink' | 'teal';
  patient: string;
  detail: string;
  meta?: string;
  paid?: number;   // kassa to'lovi
  pct?: number;    // ulush foizi
  amount: number;
};

// Rol bo'yicha to'g'ri daromad sahifasini tanlaydi (hooks tartibini buzmaslik uchun thin dispatcher).
export function MyEarnings() {
  const { user } = useAuth();
  return <StaffEarnings />;
}

function StaffEarnings() {
  const { user } = useAuth();
  // Laborant va hamshira shifokor ishlarini (xizmat ulushi, statsionar, lab yo'naltirish) bajarmaydi — ularni ko'rsatmaymiz.
  const isLaborant = user?.role === 'laborant';
  const isNurse = user?.role === 'hamshira';
  // Texnik xodim klinik/lab/statsionar/davomat ma'lumotiga kira olmaydi (RBAC) — ularni yuklamaymiz.
  const notTexnik = user?.role !== 'texnik';
  const employees = useEmployees();
  const services = useServices();
  const assignments = useAssignments();
  const treatments = useTreatments();
  const labTests = useLabTests(notTexnik);
  const statEarnRows = useStationaryEarnings();
  const payments = usePaymentRows();
  // Faqat tegishli rollar uchun yuklaymiz — aks holda RBAC 403 (console shovqini).
  const nurseJobs = useNurseJobs(isNurse);
  const payroll = usePayroll();
  // davomat (server o'zinikini qaytaradi; texnik ham o'z davomatini o'qiy oladi) — salaryInRange shundan o'qiydi.
  // Qaytgan ro'yxat useMemo bog'liqligida bo'lishi shart: davomat to'lovdan KEYIN kelsa oylik qayta hisoblansin.
  const attendance = useAttendance();

  const t = todayParts();
  const [period, setPeriod] = useState<Period>('monthly');
  const [dAnchor, setDAnchor] = useState(t.ymd);
  const [mAnchor, setMAnchor] = useState(t.ym);
  const [yAnchor, setYAnchor] = useState(t.y);
  const anchor = period === 'daily' ? dAnchor : period === 'monthly' ? mAnchor : yAnchor;
  const { from, to, months } = useMemo(() => periodRange(period, anchor), [period, anchor]);

  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || (user?.fullName && e.fullName === user.fullName)),
    [employees, user],
  );

  const serviceByName = useMemo(() => new Map(services.map((s) => [s.name, s])), [services]);
  const shareFor = useMemo(() => makeShareLookup(employees, services, assignments), [employees, services, assignments]);
  const labCtx = useMemo(() => makeLabContext(employees, services, assignments, treatments as any), [employees, services, assignments, treatments]);

  const data = useMemo(() => {
    if (!me) return null;
    const base = payroll[me.id]?.baseSalary ?? 0;
    const isMedical = me.category === 'medical';

    // 1) Oylik maosh (netto, soliq ayirilgan) — hamma rol davomat asosida hisoblanadi.
    let salaryNet = 0, salaryGross = 0, salaryTax = 0, workedDays = 0;
    {
      const s = salaryInRange(me.id, base, from, to);
      salaryGross = s.gross; salaryTax = s.tax; salaryNet = s.net; workedDays = s.worked;
    }

    // 2) Davolash ulushi — KASSA TO'LOVI asosida (admin/earnings.ts, yagona formula).
    // Statsionar to'lovlari chiqariladi — 3-bandda alohida hisoblanadi.
    const statIds = new Set(statEarnRows.map((r) => r.id));
    const treat = treatShareFromPayments(payments, from, to, me.id, me.fullName, shareFor, statIds, labCtx.ownColumnIds);
    const shareAmount = treat.total;
    const shareRows = treat.rows.map((r) => ({
      date: r.date, service: r.serviceName, price: r.paid, pct: r.pct, share: r.share, patient: r.patientName,
    }));

    // 3) Statsionar — olib boruvchi ulushi + yo'naltirgan bonusi (alohida)
    const stat = attributeStationaryEarnings(statEarnRows, from, to, me.id, me.fullName);
    const statRows = stat.records.map((srec) => {
      const isAttend = (!!me.id && srec.doctorId === me.id) || srec.doctorName === me.fullName;
      const isRef = (!!me.id && srec.referrerId === me.id) || srec.referrerName === me.fullName;
      return { srec, isAttend, isRef };
    });
    const statAttendCount = statRows.filter((r) => r.isAttend).length;
    const statRefCount = statRows.filter((r) => r.isRef).length;

    // 4) Texnik ishlar — tech_works: yakunlangan VA kassada to'langan ishlar.
    // Laborant texnik ulush olmaydi (u faqat laboratoriya xizmatlarini bajaradi).
    const tech = isLaborant
      ? { total: 0, count: 0, rows: [] as Array<{ date: string; serviceName: string; share: number; paymentId: string; patientName: string; paid: number; pct: number }> }
      : techShareFromPayments(payments, services, assignments, from, to, me.id, treatments, labCtx.texnikIds);
    const techAmount = tech.total;
    const techRows = tech.rows.map((r) => ({ date: r.date, service: r.serviceName, amount: r.share }));

    // 4b) Hamshira ishlari (nurse_jobs) — oylik ustiga bonus.
    const nurse = nurseEarnings(nurseJobs, from, to, me.id, { payments: payments, nurseIds: labCtx.nurseIds, shareFor: shareFor });
    const nurseAmount = nurse.total;
    const nurseRows = nurse.rows.map((r) => ({
      date: r.date, service: r.serviceName, patient: r.patientName, amount: r.amount,
    }));

    // 5) Laboratoriyaga yo'naltirishlar — soni x admin belgilagan bonus.
    const labBonusPer = payroll[me.id]?.labBonus ?? defaultLabBonus(me.role);
    const labRef = labReferralBonus(labTests, from, to, me.id, me.fullName, labBonusPer, { treatments: treatments as any[], payments: payments });
    const labBonus = labRef.total;
    const techBonusPer = payroll[me.id]?.techBonus ?? 0;
    const techRefResult = isLaborant
      ? { total: 0, count: 0, rows: [] as Array<{ id: string; date: string; patientName: string; service: string }> }
      : techReferralBonus(treatments, from, to, me.id, me.fullName, techBonusPer);
    const techRefBonus = techRefResult.total;
    const labRows = labRef.rows.map((r) => ({
      date: r.date, patient: r.patientName, test: r.testType, status: r.status, laborant: r.laborant,
    }));

    // 6) Laborant daromadi — o'zi bajargan lab tahlillari (narx x ulush %).
    const lab = labWorkEarnings(payments, labTests, serviceByName, shareFor, from, to, me.id, me.fullName, labCtx);
    const labWork = lab.total;
    const labWorkRows: LabWorkRow[] = lab.rows.map((r) => ({
      date: r.date, patient: r.patientName, test: r.testType, status: r.status,
      doctor: undefined, price: r.price, pct: r.pct, share: r.share,
    }));

    const total = salaryNet + shareAmount + stat.total + techAmount + techRefBonus + labBonus + labWork + nurseAmount;

    // Barcha ulushlarni bitta ro'yxatga birlashtiramiz (davomat orqali keluvchi
    // oylik maosh alohida ko'rsatiladi — bu yerga kiritilmaydi).
    const unified: UnifiedRow[] = [];
    for (const r of shareRows) {
      unified.push({
        key: `tr:${r.date}:${r.service}:${r.patient}:${r.share}`,
        date: r.date, kind: 'Xizmat ulushi', tone: 'green',
        patient: r.patient ?? '—', detail: r.service,
        meta: `${som(r.price)} \u00d7 ${r.pct}%`, paid: r.price, pct: r.pct, amount: r.share,
      });
    }
    for (const { srec, isAttend, isRef } of statRows) {
      const totalAmt = Math.max(0, Math.round(srec.days * srec.dailyPrice));
      const gross = Math.round((totalAmt * srec.doctorSharePercent) / 100);
      const refPay = Math.min(gross, Math.max(0, Math.round(srec.referrerAmount)));
      const mine = gross - refPay;
      if (isAttend && mine > 0) {
        unified.push({
          key: `st-a:${srec.id}`,
          date: srec.effectiveDate || srec.admitDate, kind: 'Statsionar (olib boruvchi)', tone: 'red',
          patient: srec.patientName || '—',
          detail: `${srec.department || '—'} \u00b7 ${srec.days} kun`,
          meta: `Jami ${som(totalAmt)} \u00d7 ${srec.doctorSharePercent}%`, paid: totalAmt, pct: srec.doctorSharePercent,
          amount: mine,
        });
      }
      if (isRef && refPay > 0) {
        unified.push({
          key: `st-r:${srec.id}`,
          date: srec.effectiveDate || srec.admitDate, kind: 'Statsionar (yo\'naltirgan)', tone: 'orange',
          patient: srec.patientName || '—',
          detail: `${srec.department || '—'} \u00b7 olib boruvchi: ${srec.doctorName || '—'}`,
          amount: refPay,
        });
      }
    }
    for (const r of labRef.rows) {
      unified.push({
        key: `lr:${r.id}`,
        date: r.date, kind: 'Lab yo\'naltirish bonusi', tone: 'violet',
        patient: r.patientName || '—', detail: r.testType,
        meta: (r.paid && getLabRefPct(me.id) != null) ? `${som(r.paid)} \u00d7 ${getLabRefPct(me.id)}%` : (r.laborant ? `laborant: ${r.laborant}` : undefined),
        amount: r.share,
      });
    }
    for (const r of lab.rows) {
      unified.push({
        key: `lw:${r.id}`,
        date: r.date, kind: 'Lab ishi (bajarilgan)', tone: 'cyan',
        patient: r.patientName || '—', detail: r.testType,
        meta: `${som(r.price)} \u00d7 ${r.pct}%`, paid: r.price, pct: r.pct,
        amount: r.share,
      });
    }
    for (const r of nurse.rows) {
      unified.push({
        key: `ns:${r.date}:${r.serviceName}:${r.patientName}`,
        date: r.date, kind: 'Hamshira ishi', tone: 'pink',
        patient: r.patientName || '—', detail: r.serviceName,
        amount: r.amount,
      });
    }
    for (const r of tech.rows) {
      unified.push({
        key: `tx:${r.paymentId}`,
        date: r.date, kind: 'Texnik ish (ulush)', tone: 'teal',
        patient: r.patientName || '—', detail: r.serviceName,
        meta: `${som(r.paid)} \u00d7 ${r.pct}%`, paid: r.paid, pct: r.pct,
        amount: r.share,
      });
    }
    for (const row of techRefResult.rows) {
      unified.push({
        key: `tr-ref:${row.id}`,
        date: row.date, kind: 'Texnikga yo\'naltirish bonusi', tone: 'orange',
        patient: row.patientName || '—', detail: row.service,
        amount: techBonusPer,
      });
    }
    unified.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const unifiedTotal = unified.reduce((s, r) => s + (r.amount || 0), 0);

    return {
      base, isMedical,
      salaryNet, salaryGross, salaryTax, workedDays,
      shareAmount, shareRows,
      stat, statRows, statAttendCount, statRefCount,
      techAmount, techRows,
      nurseAmount, nurseRows,
      labBonus, labBonusPer, labRows,
      techRefBonus, techBonusPer, techRefCount: techRefResult.count,
      labWork, labWorkRows,
      unified, unifiedTotal,
      total,
    };
  }, [me, payroll, attendance, months, from, to, serviceByName, shareFor, labCtx, statEarnRows, payments, nurseJobs, labTests]);

  if (!me) {
    return (
      <div className="admin-page">
        <div className="admin-page-head"><div><h1>Mening daromadim</h1></div></div>
        <div className="admin-card" style={{ padding: 24, color: '#64748b' }}>
          Hisob ma'lumotlari topilmadi. Sizning xodim profilingiz tizimda bog'lanmagan bo'lishi mumkin — administrator bilan bog'laning.
        </div>
      </div>
    );
  }

  const d = data!;
  const refBonus = d.stat.referrerPay;
  const statAttend = d.stat.attendingNet;
  const periodLabel = period === 'daily' ? 'Bugun' : period === 'monthly' ? 'Shu oy' : 'Shu yil';

  return (
    <div className="admin-page">
      <style>{meCss}</style>
      <div className="admin-page-head">
        <div>
          <h1>Mening daromadim</h1>
          <p>{me.fullName} — {me.position || me.specialty || '—'}. Barcha ishlaringizdan keladigan daromad turlari.</p>
        </div>
        <div className="patients-tabs">
          <button className={period === 'daily' ? 'active' : ''} onClick={() => setPeriod('daily')}>Kunlik</button>
          <button className={period === 'monthly' ? 'active' : ''} onClick={() => setPeriod('monthly')}>Oylik</button>
          <button className={period === 'yearly' ? 'active' : ''} onClick={() => setPeriod('yearly')}>Yillik</button>
        </div>
      </div>

      <div className="me-period">
        <CalendarDays size={15} />
        {period === 'daily' && <CalendarField className="admin-input" value={dAnchor} onChange={(v) => v && setDAnchor(v)} />}
        {period === 'monthly' && <CalendarField className="admin-input" mode="month" value={mAnchor} onChange={(v) => v && setMAnchor(v)} />}
        {period === 'yearly' && <input className="admin-input" type="number" min={2000} max={2100} value={yAnchor} onChange={(e) => e.target.value && setYAnchor(e.target.value)} />}
        <span className="me-period-tag">{periodLabel}</span>
      </div>

      <div className="me-cards">
        <div className="me-card">
          <div className="me-ic" style={{ background: '#eef2ff', color: '#4f46e5' }}><Wallet size={18} /></div>
          <div><small>Oylik maosh (netto)</small><strong>{som(d.salaryNet)}</strong>
            <span>{d.isMedical ? `brutto ${som(d.salaryGross)} − soliq` : `${d.workedDays} ish kuni`}</span></div>
        </div>
        {!isLaborant && !isNurse && notTexnik && (<>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#ecfdf5', color: '#16a34a' }}><Stethoscope size={18} /></div>
          <div><small>Xizmat ko'rsatishlar</small><strong>{som(d.shareAmount)}</strong>
            <span><b>{d.shareRows.length}</b> ta xizmat (ko'rik va b.)</span></div>
        </div>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#fef3f2', color: '#e11d48' }}><Banknote size={18} /></div>
          <div><small>Statsionar davolashlar</small><strong>{som(statAttend)}</strong>
            <span><b>{d.statAttendCount}</b> ta — olib boruvchi sifatida</span></div>
        </div>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#fff7ed', color: '#ea580c' }}><Gift size={18} /></div>
          <div><small>Statsionarga yo'naltirishlar</small><strong>{som(refBonus)}</strong>
            <span><b>{d.statRefCount}</b> ta yo'naltirgan bemor</span></div>
        </div>
        <div className="me-card">
          <div className="me-ic" style={{ background: '#f5f3ff', color: '#7c3aed' }}><FlaskConical size={18} /></div>
          <div><small>Laboratoriyaga yo'naltirishlar</small><strong>{som(d.labBonus)}</strong>
            <span><b>{d.labRows.length}</b> ta{getLabRefPct(me.id) != null ? ` · ${getLabRefPct(me.id)}%` : (d.labBonusPer > 0 ? ` × ${som(d.labBonusPer)}` : '')}</span></div>
        </div>
        </>)}
        {d.labWorkRows.length > 0 && (
          <div className="me-card">
            <div className="me-ic" style={{ background: '#ecfeff', color: '#0891b2' }}><Microscope size={18} /></div>
            <div><small>Lab ishlari (ulush)</small><strong>{som(d.labWork)}</strong>
              <span><b>{d.labWorkRows.length}</b> ta tahlil</span></div>
          </div>
        )}
        {d.techAmount > 0 && (
          <div className="me-card">
            <div className="me-ic" style={{ background: '#f0fdfa', color: '#0d9488' }}><Wrench size={18} /></div>
            <div><small>Texnik ishlar</small><strong>{som(d.techAmount)}</strong>
              <span><b>{d.techRows.length}</b> ta ish</span></div>
          </div>
        )}
        <div className="me-card me-card-total">
          <div><small>Jami daromad (ulushlar)</small><strong>{som(d.unifiedTotal)}</strong>
            <span>{periodLabel} · maoshdan tashqari · admin Hisoblashishiga mos</span></div>
        </div>
      </div>

      {/* Barcha ulushlar va bonuslar — yagona ro'yxat, tepadagi filtr boshqaradi */}
      <UnifiedSharesTable rows={d.unified} total={d.unifiedTotal} />
    </div>
  );
}

// Barcha daromad ulushlarini bitta ro'yxatda ko'rsatadi (davomat maoshidan tashqari).
function UnifiedSharesTable({ rows, total }: { rows: UnifiedRow[]; total: number }) {
  const pg = usePagination(rows, [rows.length, total]);
  return (
    <section className="admin-card">
      <div className="admin-card-head me-sec-head">
        <div>
          <h2><Share2 size={16} className="me-h-ic" /> Ulushlar va bonuslar</h2>
          <small>{rows.length} ta yozuv · jami <strong>{som(total)}</strong></small>
        </div>
      </div>
      <div className="admin-table-wrap">
        <table className="admin-table" style={{ background: '#fff', color: '#0f172a', borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
          <thead>
            <tr>
              {['Sana', 'Ulush turi', 'Bemor', 'Xizmat / tavsif', "Kassa to'lovi", 'Ulush %', 'Ulush summasi'].map((h, k) => (
                <th key={h} style={{ background: '#f1f5f9', color: '#0f172a', fontWeight: 700, fontSize: 12, padding: '10px 8px', borderBottom: '2px solid #cbd5e1', whiteSpace: 'nowrap', textAlign: k >= 4 ? 'right' : 'left' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="admin-cell-muted" style={{ textAlign: 'center', padding: 20 }}>Tanlangan davr uchun ulush yo'q</td></tr>
            ) : pg.pageRows.map((r) => {
              const c: React.CSSProperties = { background: '#fff', color: '#0f172a', padding: '10px 8px', borderBottom: '1px solid #e2e8f0', fontSize: 13, verticalAlign: 'top' };
              const b: React.CSSProperties = { ...c, color: '#1d4ed8', fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap' };
              return (
                <tr key={r.key}>
                  <td style={{ ...c, whiteSpace: 'nowrap' }}>{r.date}</td>
                  <td style={c}><span className={`me-kind me-kind-${r.tone}`}>{r.kind}</span></td>
                  <td style={{ ...c, fontWeight: 600 }}>{r.patient}</td>
                  <td style={{ ...c, minWidth: 160 }}>{r.detail}{r.meta && r.paid === undefined ? <div style={{ color: '#64748b', fontSize: 12 }}>{r.meta}</div> : null}</td>
                  <td style={b}>{r.paid !== undefined ? som(r.paid) : '—'}</td>
                  <td style={b}>{r.pct !== undefined ? `${r.pct}%` : '—'}</td>
                  <td style={{ ...b, fontSize: 14 }}>{r.amount > 0 ? som(r.amount) : '0 so\u02bbm'}</td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={6} style={{ background: '#f1f5f9', fontWeight: 700, padding: 12, borderTop: '2px solid #cbd5e1' }}>Jami</td>
                <td style={{ background: '#f1f5f9', color: '#1d4ed8', fontWeight: 800, fontSize: 14, padding: 12, borderTop: '2px solid #cbd5e1', textAlign: 'right', whiteSpace: 'nowrap' }}>{som(total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
        <TablePagination {...pg} />
      </div>
    </section>
  );
}


const meCss = `
.me-period-tag { margin-left: 8px; font-size: 12px; font-weight: 600; color: #4f46e5; background: #eef2ff; padding: 4px 10px; border-radius: 999px; }
.me-h-ic { vertical-align: -3px; margin-right: 4px; opacity: .7; }
.me-card span b { color: #0f172a; font-weight: 700; }
.me-tag-ref { display: inline-block; margin-left: 6px; font-size: 10.5px; font-weight: 600; color: #ea580c; background: #fff7ed; padding: 1px 7px; border-radius: 999px; vertical-align: 1px; }
.me-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.me-sec-filter { display: inline-flex; align-items: center; gap: 8px; }
.me-mini-tabs { display: inline-flex; gap: 2px; background: #f1f5f9; padding: 3px; border-radius: 9px; }
.me-mini-tabs button { background: transparent; border: 0; padding: 5px 11px; border-radius: 6px; font-size: 12px; font-weight: 600; color: #64748b; cursor: pointer; transition: all .12s; }
.me-mini-tabs button:hover { color: #0f172a; }
.me-mini-tabs button.active { background: #fff; color: #4f46e5; box-shadow: 0 1px 4px -1px rgba(0,0,0,.15); }
.me-mini-date { height: 32px; padding: 4px 8px; font-size: 12.5px; max-width: 150px; }
.me-kind { display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.me-kind-green  { color: #16a34a; background: #ecfdf5; }
.me-kind-red    { color: #e11d48; background: #fef3f2; }
.me-kind-orange { color: #ea580c; background: #fff7ed; }
.me-kind-violet { color: #7c3aed; background: #f5f3ff; }
.me-kind-cyan   { color: #0891b2; background: #ecfeff; }
.me-kind-pink   { color: #db2777; background: #fdf2f8; }
.me-kind-teal   { color: #0d9488; background: #f0fdfa; }
.me-warn { display: inline-block; font-style: normal; color: #b45309; background: #fef3c7; padding: 1px 7px; border-radius: 6px; font-weight: 600; font-size: 11px; margin-left: 6px; }
`;
