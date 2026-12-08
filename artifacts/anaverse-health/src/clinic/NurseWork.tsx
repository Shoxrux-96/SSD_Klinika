import { useMemo, useState } from 'react';
import { Edit, Plus, Save, Syringe, Trash2, X, Wallet, ClipboardList, CalendarDays } from 'lucide-react';
import { CalendarField } from '../components/ui/CalendarField';
import { useAuth } from '../auth/AuthContext';
import { usePatients } from '../admin/store';
import {
  useNurseServices, useNurseJobs, addNurseJob, updateNurseJob, removeNurseJob, type NurseJob,
} from '../admin/nurseStore';
import { useNurseAssignments, updateNurseAssignment } from '../admin/nurseAssignmentsStore';
import { useStationary } from '../admin/stationaryStore';
import { CheckCircle2 } from 'lucide-react';

function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const CUSTOM = '__custom__';

type FormState = {
  id?: string;
  serviceId: string;      // katalog id yoki CUSTOM
  serviceName: string;
  amount: string;
  share: string;
  patientName: string;
  date: string;
  note: string;
};

type Period = 'day' | 'month';

export function NurseWork() {
  const { user } = useAuth();
  const empId = user?.id ?? '';
  const services = useNurseServices();
  const allJobs = useNurseJobs();
  const patients = usePatients();
  const assignments = useNurseAssignments();
  const stationary = useStationary();
  const [taskFilter, setTaskFilter] = useState<'today' | 'pending' | 'all'>('today');

  const myPending = useMemo(() => {
    return assignments
      .filter((a) => a.status !== 'bajarildi' && (!a.assignedNurseId || a.assignedNurseId === empId))
      .filter((a) => {
        if (taskFilter === 'today') return a.date === todayIso();
        if (taskFilter === 'pending') return true;
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [assignments, empId, taskFilter]);

  async function completeAssignment(a: typeof assignments[number]) {
    if (!empId) return;
    try {
      const nurseAmt = Math.round(a.servicePrice * a.nurseShare / 100);
      const station = stationary.find((s) => s.id === a.stationaryId);
      // 1) nurse_job yaratamiz (daromadni yozib qo'yamiz)
      const row = await addNurseJob({
        employeeId: empId,
        serviceId: a.serviceId,
        serviceName: a.serviceName,
        servicePrice: a.servicePrice,
        nurseShare: a.nurseShare,
        amount: nurseAmt,
        patientId: station?.patientId ?? null,
        patientName: station?.patientName ?? '',
        stationaryId: a.stationaryId,
        assignmentId: a.id,
        date: a.date,
        note: '',
      } as any);
      // 2) topshiriqni bajarildi deb belgilaymiz (nurse_job id bilan bog'laymiz — ikki marta kirim bo'lmasligi uchun)
      await updateNurseAssignment(a.id, {
        status: 'bajarildi',
        completedByNurseId: empId,
        completedAt: Date.now(),
        nurseJobId: (row as any)?.id ?? null,
      });
    } catch (e) {
      console.error(e);
      alert("Xatolik yuz berdi. Qayta urinib ko'ring.");
    }
  }

  const activeServices = useMemo(() => services.filter((s) => s.active), [services]);
  const myJobs = useMemo(
    () => allJobs.filter((j) => j.employeeId === empId),
    [allJobs, empId],
  );

  const [period, setPeriod] = useState<Period>('day');
  const [ref, setRef] = useState<string>(todayIso());
  const [modal, setModal] = useState<FormState | null>(null);
  const [error, setError] = useState('');

  const inPeriod = (d: string) => (period === 'day' ? d === ref : d.startsWith(ref));
  const periodJobs = useMemo(
    () => myJobs.filter((j) => inPeriod(j.date)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt),
    [myJobs, period, ref],
  );

  const todayStr = todayIso();
  const monthStr = todayStr.slice(0, 7);
  const todayTotals = useMemo(() => {
    const t = myJobs.filter((j) => j.date === todayStr);
    return { count: t.length, sum: t.reduce((s, j) => s + j.amount, 0) };
  }, [myJobs, todayStr]);
  const monthTotals = useMemo(() => {
    const t = myJobs.filter((j) => j.date.startsWith(monthStr));
    return { count: t.length, sum: t.reduce((s, j) => s + j.amount, 0) };
  }, [myJobs, monthStr]);
  const periodSum = periodJobs.reduce((s, j) => s + j.amount, 0);

  function openNew() {
    setError('');
    const first = activeServices[0];
    setModal({
      id: undefined,
      serviceId: first ? first.id : CUSTOM,
      serviceName: first ? first.name : '',
      amount: first ? String(first.price) : '',
      share: first ? String(first.nurseShare ?? 60) : '60',
      patientName: '',
      date: todayIso(),
      note: '',
    });
  }
  function openEdit(j: NurseJob) {
    setError('');
    setModal({
      id: j.id,
      serviceId: j.serviceId ?? CUSTOM,
      serviceName: j.serviceName,
      amount: String(j.servicePrice || j.amount),
      share: String(j.nurseShare ?? 60),
      patientName: j.patientName,
      date: j.date,
      note: j.note,
    });
  }
  function close() { setModal(null); setError(''); }

  function pickService(id: string) {
    if (!modal) return;
    if (id === CUSTOM) { setModal({ ...modal, serviceId: CUSTOM }); return; }
    const svc = services.find((s) => s.id === id);
    if (svc) setModal({ ...modal, serviceId: id, serviceName: svc.name, amount: String(svc.price), share: String(svc.nurseShare ?? 60) });
  }

  const valid = !!modal && !!modal.serviceName.trim() && modal.amount !== '' && Number(modal.amount) >= 0 && !!modal.date;

  async function save() {
    if (!modal || !valid || !empId) return;
    const fullPrice = Math.max(0, Math.round(Number(modal.amount) || 0));
    const share = Math.min(100, Math.max(0, Math.round(Number(modal.share) || 0)));
    const nurseAmount = Math.round(fullPrice * share / 100);
    const payload = {
      employeeId: empId,
      serviceId: modal.serviceId === CUSTOM ? null : modal.serviceId,
      serviceName: modal.serviceName.trim(),
      servicePrice: fullPrice,
      nurseShare: share,
      amount: nurseAmount,
      patientId: null as string | null,
      patientName: modal.patientName.trim(),
      date: modal.date,
      note: modal.note.trim(),
    };
    try {
      if (modal.id) await updateNurseJob(modal.id, payload);
      else await addNurseJob(payload);
      close();
    } catch (e) {
      console.error(e);
      setError("Saqlashda xatolik yuz berdi. Qayta urinib ko'ring.");
    }
  }

  async function del(j: NurseJob) {
    if (!confirm(`"${j.serviceName}" (${som(j.amount)}) yozuvini o'chirasizmi?`)) return;
    try { await removeNurseJob(j.id); } catch (e) { console.error(e); }
  }

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h1>Hamshira ishlari</h1>
          <p>Statsionar bemorlarga ko'rsatilgan xizmatlarni kiriting — har bir xizmat uchun alohida summa. Daromadingiz avtomatik hisoblanadi.</p>
        </div>
        <div className="admin-page-actions">
          <button className="admin-btn admin-btn-primary" onClick={openNew}><Plus size={15} /> Bajarilgan xizmat</button>
        </div>
      </div>

      <div className="rep-kpi-row">
        <div className="rep-kpi">
          <small>Bugungi ishlar</small>
          <strong>{todayTotals.count}</strong>
          <span className="rep-kpi-sub">{som(todayTotals.sum)}</span>
        </div>
        <div className="rep-kpi">
          <small>Shu oy ishlar</small>
          <strong>{monthTotals.count}</strong>
          <span className="rep-kpi-sub">{som(monthTotals.sum)}</span>
        </div>
        <div className="rep-kpi rep-kpi-primary">
          <small>Shu oy bonus (ishlar summasi)</small>
          <strong>{som(monthTotals.sum)}</strong>
          <span className="rep-kpi-sub">oylik maosh ustiga qo'shiladi</span>
        </div>
      </div>

      <section className="admin-card nw-tasks-card">
        <div className="tj-table-head">
          <strong>Topshiriqlar — shifokor rejalashtirgan kunlik ishlar</strong>
          <div className="patients-tabs" style={{ marginLeft: 'auto' }}>
            <button className={taskFilter === 'today' ? 'active' : ''} onClick={() => setTaskFilter('today')}>Bugun</button>
            <button className={taskFilter === 'pending' ? 'active' : ''} onClick={() => setTaskFilter('pending')}>Barcha kutilayotganlar</button>
          </div>
        </div>
        {myPending.length === 0 ? (
          <div style={{ padding: 16, color: '#64748b' }}>Topshiriq yo'q — bugun bemalol.</div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Sana</th>
                  <th>Bemor</th>
                  <th>Xizmat</th>
                  <th className="admin-cell-right">Narx</th>
                  <th className="admin-cell-right">Ulush</th>
                  <th className="admin-cell-right">Sizga</th>
                  <th className="admin-cell-right">Amal</th>
                </tr>
              </thead>
              <tbody>
                {myPending.map((a) => {
                  const st = stationary.find((x) => x.id === a.stationaryId);
                  const nurseAmt = Math.round(a.servicePrice * a.nurseShare / 100);
                  return (
                    <tr key={a.id}>
                      <td>{a.date}</td>
                      <td>{st?.patientName || '—'}</td>
                      <td><Syringe size={13} className="nw-row-ic" /> {a.serviceName}</td>
                      <td className="admin-cell-right">{som(a.servicePrice)}</td>
                      <td className="admin-cell-right">{a.nurseShare}%</td>
                      <td className="admin-cell-right" style={{ color: '#047857' }}><strong>{som(nurseAmt)}</strong></td>
                      <td className="admin-cell-right">
                        <button className="admin-btn admin-btn-primary" onClick={() => completeAssignment(a)}>
                          <CheckCircle2 size={14} /> Bajardim
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="admin-card">
        <div className="tr-toolbar" style={{ padding: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="patients-tabs">
            <button className={period === 'day' ? 'active' : ''} onClick={() => { setPeriod('day'); setRef(todayIso()); }}>Kunlik</button>
            <button className={period === 'month' ? 'active' : ''} onClick={() => { setPeriod('month'); setRef(todayIso().slice(0, 7)); }}>Oylik</button>
          </div>
          {period === 'day'
            ? <CalendarField className="admin-input" value={ref} onChange={(v) => v && setRef(v)} />
            : <CalendarField className="admin-input" mode="month" value={ref} onChange={(v) => v && setRef(v)} />}
          <span className="nw-period-tag"><CalendarDays size={14} /> {periodJobs.length} ta · {som(periodSum)}</span>
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Sana</th>
                <th>Xizmat</th>
                <th>Bemor</th>
                <th>Izoh</th>
                <th className="admin-cell-right">Summa</th>
                <th className="admin-cell-right">Amallar</th>
              </tr>
            </thead>
            <tbody>
              {periodJobs.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Bu davrda yozuv yo'q. "Bajarilgan xizmat" tugmasi orqali qo'shing.</td></tr>
              ) : periodJobs.map((j) => (
                <tr key={j.id}>
                  <td className="admin-cell-muted">{j.date}</td>
                  <td><Syringe size={13} className="nw-row-ic" /> {j.serviceName}</td>
                  <td className="admin-cell-muted">{j.patientName || '—'}</td>
                  <td className="admin-cell-muted">{j.note || '—'}</td>
                  <td className="admin-cell-right"><strong>{som(j.amount)}</strong></td>
                  <td className="admin-cell-right">
                    <button className="admin-icon-btn sm" onClick={() => openEdit(j)} aria-label="Tahrirlash"><Edit size={14} /></button>
                    <button className="admin-icon-btn sm" onClick={() => del(j)} aria-label="O'chirish"><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
            {periodJobs.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={4}><strong>Jami</strong></td>
                  <td className="admin-cell-right"><strong>{som(periodSum)}</strong></td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {modal && (
        <div className="appt-modal-backdrop" onClick={close}>
          <div className="tp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tw-head">
              <h2>{modal.id ? 'Xizmatni tahrirlash' : 'Bajarilgan xizmat'}</h2>
              <button className="admin-icon-btn sm" onClick={close} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="tw-body">
              <label className="tw-label">
                <span>Xizmat (katalogdan)</span>
                <select value={modal.serviceId} onChange={(e) => pickService(e.target.value)}>
                  {activeServices.map((s) => <option key={s.id} value={s.id}>{s.name} — {som(s.price)}</option>)}
                  <option value={CUSTOM}>+ Boshqa (qo'lda kiritish)</option>
                </select>
              </label>
              {modal.serviceId === CUSTOM && (
                <label className="tw-label">
                  <span>Xizmat nomi</span>
                  <input type="text" value={modal.serviceName} onChange={(e) => setModal({ ...modal, serviceName: e.target.value })} placeholder="masalan: Osma ukol" />
                </label>
              )}
              <div className="appt-modal-row">
                <label className="tw-label">
                  <span>Summa (so'm)</span>
                  <input type="number" min={0} value={modal.amount} onChange={(e) => setModal({ ...modal, amount: e.target.value })} placeholder="0" />
                </label>
                <label className="tw-label">
                  <span>Hamshira ulushi (%)</span>
                  <input type="number" min={0} max={100} value={modal.share} onChange={(e) => setModal({ ...modal, share: e.target.value })} placeholder="60" />
                </label>
                {(() => {
                  const fp = Math.max(0, Math.round(Number(modal.amount) || 0));
                  const sh = Math.min(100, Math.max(0, Math.round(Number(modal.share) || 0)));
                  const na = Math.round(fp * sh / 100);
                  return (
                    <div style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 8, padding: 8, fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                      <span>Sizga: <strong style={{ color: '#047857' }}>{som(na)}</strong></span>
                      <span>Klinikaga: <strong style={{ color: '#1d4ed8' }}>{som(Math.max(0, fp - na))}</strong></span>
                    </div>
                  );
                })()}
                <label className="tw-label">
                  <span>Sana</span>
                  <CalendarField value={modal.date} onChange={(v) => setModal({ ...modal, date: v })} />
                </label>
              </div>
              <label className="tw-label">
                <span>Bemor (statsionar, ixtiyoriy)</span>
                <input type="text" list="nw-patient-list" value={modal.patientName} onChange={(e) => setModal({ ...modal, patientName: e.target.value })} placeholder="Bemor ismi" />
                <datalist id="nw-patient-list">
                  {patients.slice(0, 500).map((p) => <option key={p.id} value={p.fullName} />)}
                </datalist>
              </label>
              <label className="tw-label">
                <span>Izoh (ixtiyoriy)</span>
                <input type="text" value={modal.note} onChange={(e) => setModal({ ...modal, note: e.target.value })} placeholder="masalan: ertalabki navbat" />
              </label>
              {error && <div style={{ color: '#b91c1c', fontSize: 13 }}>{error}</div>}
            </div>
            <div className="tw-foot">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={close}>Bekor qilish</button>
              <button type="button" className="admin-btn admin-btn-primary" onClick={save} disabled={!valid}>
                <Save size={15} /> Saqlash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const css = `
.nw-period-tag { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; font-size: 12.5px; font-weight: 600; color: #db2777; background: #fdf2f8; padding: 5px 11px; border-radius: 999px; }
.nw-row-ic { display: inline-block; vertical-align: -2px; margin-right: 5px; color: #db2777; opacity: .85; }
`;
