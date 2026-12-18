import { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Play, Package, Search, Wallet } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useTreatments, updateTreatment, type Treatment } from '../clinicalData';
import { useEmployees } from '../store';
import { usePaymentRows } from '../paymentsStore';
import { useAssignments, useServices, usePatients } from '../store';
import { techShareFromPayments } from '../earnings';
import { CalendarField } from '../../components/ui/CalendarField';
import { usePagination, TablePagination } from '../components/TablePagination';

type TechOrderStatus = 'yangi' | 'bajarilmoqda' | 'tayyor';

interface TechOrder {
  enabled: boolean;
  techId: string;
  techName: string;
  totalAmount: number;
  status?: TechOrderStatus;
  rows: Array<{
    serviceId: string;
    serviceName: string;
    count: number;
    unitPrice: number;
    lineTotal: number;
    sharePct: number;
    techAmount: number;
  }>;
}

const pad = (n: number) => String(n).padStart(2, '0');
function ymd(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fmtSum(n: number) { return n.toLocaleString('uz-UZ') + ' soʻm'; }

const STATUS_LABEL: Record<TechOrderStatus, string> = {
  yangi: 'Yangi',
  bajarilmoqda: 'Bajarilmoqda',
  tayyor: 'Tayyor',
};
const STATUS_CLASS: Record<TechOrderStatus, string> = {
  yangi: 'chip-warn',
  bajarilmoqda: 'chip-wait',
  tayyor: 'chip-ok',
};

export function TechWorkPanel() {
  const { user } = useAuth();
  const meId = user?.id ?? '';
  const treatments = useTreatments();
  const employees = useEmployees();
  const patientList = usePatients();
  const payments = usePaymentRows();
  const services = useServices();
  const assignments = useAssignments();
  const today = ymd(new Date());

  const [filterStatus, setFilterStatus] = useState<'all' | TechOrderStatus>('all');
  const [query, setQuery] = useState('');
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [busy, setBusy] = useState<string | null>(null);

  const myOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return treatments
      .filter((t: any) => {
        const to = t.techOrder as TechOrder | undefined;
        if (!to || !to.enabled || to.techId !== meId) return false;
        const d = (t.date ?? '').slice(0, 10);
        if (d < dateFrom || d > dateTo) return false;
        const st: TechOrderStatus = to.status ?? 'yangi';
        if (filterStatus !== 'all' && st !== filterStatus) return false;
        if (q) {
          const hay = `${t.patient ?? ''} ${getDoctorName(t.doctor)} ${(to.rows ?? []).map((r: any) => r.serviceName).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((t: any) => {
        const to = t.techOrder as TechOrder;
        return {
          id: t.id,
          patient: patientList.find((p) => p.id === t.patient || p.id === t.patientId)?.fullName ?? t.patient ?? '',
          doctor: t.doctor,
          doctorName: getDoctorName(t.doctor),
          date: (t.date ?? '').slice(0, 10),
          status: (to.status ?? 'yangi') as TechOrderStatus,
          treatmentStatus: t.status,
          rows: to.rows ?? [],
          totalAmount: (to.rows ?? []).reduce((s: number, r: any) => s + (Number(r.lineTotal) || (Number(r.unitPrice) || 0) * (Number(r.count) || 1)), 0), // xizmat narxi jami (ulush emas)
          techAmount: (to.rows ?? []).reduce((s: number, r: any) => s + (r.techAmount ?? 0), 0),
        };
      })
      .sort((a, b) => {
        const ord: Record<TechOrderStatus, number> = { yangi: 0, bajarilmoqda: 1, tayyor: 2 };
        if (ord[a.status] !== ord[b.status]) return ord[a.status] - ord[b.status];
        return b.date.localeCompare(a.date);
      });
  }, [treatments, meId, filterStatus, query, dateFrom, dateTo, patientList]);

  const pg = usePagination(myOrders, [filterStatus, query, dateFrom, dateTo]);

  function getDoctorName(docId: string) {
    const e = employees.find((x) => x.id === docId);
    return e?.fullName ?? docId;
  }

  async function updateStatus(treatmentId: string, newStatus: TechOrderStatus) {
    setBusy(treatmentId);
    try {
      const t = treatments.find((x) => x.id === treatmentId) as any;
      if (!t) return;
      const to = { ...t.techOrder, status: newStatus };
      await updateTreatment(treatmentId, { techOrder: to } as any);
    } catch (e) {
      alert('Xatolik: ' + (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // KPI stats
  const todayOrders = useMemo(() => {
    return treatments.filter((t: any) => {
      const to = t.techOrder as TechOrder | undefined;
      return to && to.enabled && to.techId === meId && (t.date ?? '').slice(0, 10) === today;
    });
  }, [treatments, meId, today]);

  const kpi = useMemo(() => {
    let yangi = 0, bajarilmoqda = 0, tayyor = 0;
    for (const t of todayOrders as any[]) {
      const st = t.techOrder?.status ?? 'yangi';
      if (st === 'yangi') yangi++;
      else if (st === 'bajarilmoqda') bajarilmoqda++;
      else tayyor++;
    }
    const earnings = techShareFromPayments(payments, services, assignments, today, today, meId, treatments, new Set([meId]));
    return { yangi, bajarilmoqda, tayyor, total: todayOrders.length, earnings: earnings.total };
  }, [todayOrders, payments, services, assignments, meId, today, treatments]);

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1 className="admin-page-title">Texnik buyurtmalar</h1>
          <p className="admin-page-sub">Shifokorlar tomonidan sizga yo'naltirilgan buyurtmalar</p>
        </div>
      </div>

      {/* KPI cards */}
      <div className="tw-kpi-grid">
        <div className="tw-kpi tw-kpi-warn">
          <div className="tw-kpi-icon"><Clock size={20} /></div>
          <div><div className="tw-kpi-val">{kpi.yangi}</div><div className="tw-kpi-label">Yangi</div></div>
        </div>
        <div className="tw-kpi tw-kpi-blue">
          <div className="tw-kpi-icon"><Play size={20} /></div>
          <div><div className="tw-kpi-val">{kpi.bajarilmoqda}</div><div className="tw-kpi-label">Bajarilmoqda</div></div>
        </div>
        <div className="tw-kpi tw-kpi-ok">
          <div className="tw-kpi-icon"><CheckCircle2 size={20} /></div>
          <div><div className="tw-kpi-val">{kpi.tayyor}</div><div className="tw-kpi-label">Tayyor</div></div>
        </div>
        <div className="tw-kpi tw-kpi-income">
          <div className="tw-kpi-icon"><Wallet size={20} /></div>
          <div><div className="tw-kpi-val">{fmtSum(Math.round(kpi.earnings))}</div><div className="tw-kpi-label">Bugungi daromad</div></div>
        </div>
      </div>

      {/* Filters */}
      <div className="tw-filters">
        <div style={{ display: 'flex', gap: 4 }}>
          {(['all', 'yangi', 'bajarilmoqda', 'tayyor'] as const).map((s) => (
            <button key={s}
              className={`admin-btn ${filterStatus === s ? 'admin-btn-primary' : 'admin-btn-ghost'}`}
              onClick={() => setFilterStatus(s)}>
              {s === 'all' ? 'Barchasi' : STATUS_LABEL[s]}
              {s !== 'all' && <span style={{ marginLeft: 4, opacity: 0.7 }}>
                ({s === 'yangi' ? kpi.yangi : s === 'bajarilmoqda' ? kpi.bajarilmoqda : kpi.tayyor})
              </span>}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <CalendarField className="admin-input" value={dateFrom} onChange={(v) => setDateFrom(v || today)} />
          <span>—</span>
          <CalendarField className="admin-input" value={dateTo} onChange={(v) => setDateTo(v || today)} />
        </div>
        <div className="admin-search" style={{ minWidth: 200 }}>
          <Search size={14} />
          <input placeholder="Qidirish..." value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {/* Orders table */}
      <section className="tw-card">
        <div className="tw-card-head">
          <div>
            <h2>Buyurtmalar ro‘yxati</h2>
            <small>{myOrders.length} ta buyurtma · jami ulush {fmtSum(Math.round(myOrders.reduce((s, o) => s + o.techAmount, 0)))}</small>
          </div>
        </div>
        <div className="tw-table-wrap">
          <table className="tw-table">
            <thead>
              <tr>
                <th>Sana</th>
                <th>Bemor</th>
                <th>Shifokor</th>
                <th>Xizmatlar</th>
                <th className="r">Xizmat narxi</th>
                <th className="r">Texnik ulush</th>
                <th>Holat</th>
                <th className="r">Amal</th>
              </tr>
            </thead>
            <tbody>
              {myOrders.length === 0 ? (
                <tr><td colSpan={8}>
                  <div className="tw-empty"><Package size={28} /><strong>Buyurtmalar topilmadi</strong><span>Sana oralig‘i yoki filtrni o‘zgartirib ko‘ring</span></div>
                </td></tr>
              ) : pg.pageRows.map((o) => (
                <tr key={o.id}>
                  <td className="nowrap"><span className="tw-date">{o.date}</span></td>
                  <td>
                    <div className="tw-patient">
                      <span className="tw-ava">{(o.patient.trim()[0] || '?').toUpperCase()}</span>
                      <strong>{o.patient}</strong>
                    </div>
                  </td>
                  <td className="tw-doc">{o.doctorName}</td>
                  <td>
                    <div className="tw-svcs">
                      {o.rows.map((r, i) => (
                        <span key={i} className="tw-svc" title={r.serviceName}>
                          <span className="tw-svc-name">{r.serviceName}</span>
                          <em>×{r.count} · {r.sharePct}%</em>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="r nowrap tw-num">{fmtSum(o.totalAmount)}</td>
                  <td className="r nowrap tw-num tw-share">{fmtSum(Math.round(o.techAmount))}</td>
                  <td><span className={`admin-chip tw-status ${STATUS_CLASS[o.status]}`}><i />{STATUS_LABEL[o.status]}</span></td>
                  <td className="r nowrap">
                    {o.status === 'yangi' && (
                      <button className="admin-btn admin-btn-primary tw-act" disabled={busy === o.id} onClick={() => updateStatus(o.id, 'bajarilmoqda')}>
                        <Play size={13} /> Boshlash
                      </button>
                    )}
                    {o.status === 'bajarilmoqda' && (
                      <button className="admin-btn tw-act tw-act-done" disabled={busy === o.id} onClick={() => updateStatus(o.id, 'tayyor')}>
                        <CheckCircle2 size={13} /> Yakunlash
                      </button>
                    )}
                    {o.status === 'tayyor' && <span className="tw-done"><CheckCircle2 size={14} /> Bajarilgan</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="tw-card-foot">
          <TablePagination {...pg} sizes={[15, 30]} />
        </div>
      </section>

      <style>{`
.tw-kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 16px; }
.tw-kpi { display: flex; align-items: center; gap: 14px; padding: 16px 20px; border-radius: 12px; border: 1px solid #e2e8f0; background: #fff; }
.tw-kpi-icon { width: 44px; height: 44px; border-radius: 10px; display: grid; place-items: center; }
.tw-kpi-val { font-size: 22px; font-weight: 700; color: #0f172a; line-height: 1.2; }
.tw-kpi-label { font-size: 12px; color: #64748b; }
.tw-kpi-warn .tw-kpi-icon { background: #fef3c7; color: #d97706; }
.tw-kpi-blue .tw-kpi-icon { background: #dbeafe; color: #2563eb; }
.tw-kpi-ok .tw-kpi-icon { background: #d1fae5; color: #059669; }
.tw-kpi-income .tw-kpi-icon { background: #ede9fe; color: #7c3aed; }
.tw-filters { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
.chip-warn { background: #fef3c7; color: #92400e; }
.chip-wait { background: #dbeafe; color: #1e40af; }
.chip-ok { background: #d1fae5; color: #065f46; }
.tw-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
.tw-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: 1px solid #eef2f7; }
.tw-card-head h2 { margin: 0; font-size: 15px; font-weight: 700; color: #0f172a; }
.tw-card-head small { color: #64748b; font-size: 12.5px; }
.tw-card-foot { padding: 4px 14px 6px; border-top: 1px solid #eef2f7; background: #fafbfd; }
.tw-table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.tw-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13.5px; }
.tw-table thead th { position: sticky; top: 0; background: #f8fafc; color: #64748b; font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; text-align: left; padding: 11px 14px; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
.tw-table tbody td { padding: 13px 14px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; color: #1e293b; }
.tw-table tbody tr:last-child td { border-bottom: 0; }
.tw-table tbody tr:hover td { background: #f8fafc; }
.tw-table .r { text-align: right; }
.tw-table .nowrap { white-space: nowrap; }
.tw-date { font-variant-numeric: tabular-nums; color: #475569; }
.tw-patient { display: flex; align-items: center; gap: 10px; min-width: 150px; }
.tw-patient strong { font-weight: 600; color: #0f172a; }
.tw-ava { width: 30px; height: 30px; border-radius: 50%; background: #eef2ff; color: #4f46e5; display: grid; place-items: center; font-weight: 700; font-size: 12.5px; flex: none; }
.tw-doc { color: #475569; white-space: nowrap; }
.tw-svcs { display: flex; flex-direction: column; gap: 4px; min-width: 200px; }
.tw-svc { display: inline-flex; align-items: center; gap: 8px; max-width: 320px; padding: 3px 9px; background: #f1f5f9; border-radius: 8px; font-size: 12.5px; }
.tw-svc-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tw-svc em { font-style: normal; color: #64748b; font-weight: 600; flex: none; }
.tw-num { font-variant-numeric: tabular-nums; }
.tw-share { color: #059669; font-weight: 700; }
.tw-status { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 12px; }
.tw-status i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.tw-act { font-size: 12px; padding: 5px 12px; }
.tw-act-done { background: #059669; border-color: #059669; color: #fff; }
.tw-done { display: inline-flex; align-items: center; gap: 5px; color: #059669; font-size: 12.5px; font-weight: 600; }
.tw-empty { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 36px 12px; color: #94a3b8; }
.tw-empty strong { color: #475569; }
.tw-empty span { font-size: 12.5px; }
      `}</style>
    </div>
  );
}
