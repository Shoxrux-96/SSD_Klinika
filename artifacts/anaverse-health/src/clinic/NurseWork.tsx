import { useMemo, useState, useRef } from 'react';
import { Syringe, X, CalendarDays, CheckCircle2, FolderOpen } from 'lucide-react';
import { CalendarField } from '../components/ui/CalendarField';
import { useAuth } from '../auth/AuthContext';
import { useNurseJobs, addNurseJob } from '../admin/nurseStore';
import { useNurseAssignments, updateNurseAssignment } from '../admin/nurseAssignmentsStore';
import { useStationary } from '../admin/stationaryStore';
import { AdminPatientPage } from '../admin/pages/AdminPatientPage';

function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type Period = 'day' | 'month';

export function NurseWork() {
  const { user } = useAuth();
  const empId = user?.id ?? '';
  const allJobs = useNurseJobs();
  const assignments = useNurseAssignments();
  const stationary = useStationary();
  const [taskFilter, setTaskFilter] = useState<'today' | 'pending' | 'all'>('today');
  const [profilePatientId, setProfilePatientId] = useState<string | null>(null);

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

  const busyIds = useRef(new Set<string>());
  async function completeAssignment(a: typeof assignments[number]) {
    if (!empId) return;
    const station = stationary.find((s) => s.id === a.stationaryId);
    const pName = a.patientName || station?.patientName || '';
    const pId = a.patientId || station?.patientId || null;
    const izoh = (a.note || '').replace(/^\d+\/\d+\s+mahal(\s+—\s+)?/, '').trim();
    // Bir bosishda bajariladi; tez ikki marta bosilsa ham bitta yozuv.
    if (busyIds.current.has(a.id)) return;
    busyIds.current.add(a.id);
    try {
      const nurseAmt = Math.round(a.servicePrice * a.nurseShare / 100);
      // 1) nurse_job yaratamiz (daromadni yozib qo'yamiz)
      const row = await addNurseJob({
        employeeId: empId,
        serviceId: a.serviceId,
        serviceName: a.serviceName,
        servicePrice: a.servicePrice,
        nurseShare: a.nurseShare,
        amount: nurseAmt,
        patientId: pId,
        patientName: pName,
        stationaryId: a.stationaryId,
        assignmentId: a.id,
        date: a.date,
        note: izoh,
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
      busyIds.current.delete(a.id);
      alert("Xatolik yuz berdi. Qayta urinib ko'ring.");
    }
  }

  const myJobs = useMemo(
    () => allJobs.filter((j) => j.employeeId === empId),
    [allJobs, empId],
  );

  const [period, setPeriod] = useState<Period>('day');
  const [ref, setRef] = useState<string>(todayIso());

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

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h1>Hamshira ishlari</h1>
          <p>Sizga biriktirilgan kunlik xizmatlarni bajaring. Bemor profilini ko'rish uchun ismini bosing. Daromadingiz avtomatik hisoblanadi.</p>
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
                  <th>Amal</th>
                  <th>Xizmat</th>
                  <th className="admin-cell-right">Narx</th>
                  <th className="admin-cell-right">Ulush</th>
                  <th className="admin-cell-right">Sizga</th>
                </tr>
              </thead>
              <tbody>
                {myPending.map((a) => {
                  const st = stationary.find((x) => x.id === a.stationaryId);
                  const nurseAmt = Math.round(a.servicePrice * a.nurseShare / 100);
                  const pName = a.patientName || st?.patientName || '—';
                  const pId = a.patientId || st?.patientId || null;
                  const izohText = (a.note || '').replace(/^\d+\/\d+\s+mahal(\s+—\s+)?/, '').trim();
                  const mahalM = (a.note || '').match(/^(\d+)\/(\d+)\s+mahal/);
                  return (
                    <tr key={a.id}>
                      <td>{a.date}</td>
                      <td>
                        {pId ? (
                          <button type="button" className="nw-patient-link" onClick={() => setProfilePatientId(pId!)} title="Bemor profilini ko'rish">
                            <FolderOpen size={12} /> {pName}
                          </button>
                        ) : <strong>{pName}</strong>}
                      </td>
                      <td>
                        <button className="nw-done-btn" onClick={() => completeAssignment(a)}>
                          <CheckCircle2 size={12} /> Bajardim
                        </button>
                      </td>
                      <td>
                        <Syringe size={13} className="nw-row-ic" /> {a.serviceName}
                        {mahalM ? <span className="admin-chip chip-info" style={{ marginLeft: 6 }}>{mahalM[1]}/{mahalM[2]}</span> : null}
                        {izohText ? <div className="nw-izoh">💊 <span>{izohText}</span></div> : null}
                      </td>
                      <td className="admin-cell-right">{som(a.servicePrice)}</td>
                      <td className="admin-cell-right">{a.nurseShare}%</td>
                      <td className="admin-cell-right" style={{ color: '#047857' }}><strong>{som(nurseAmt)}</strong></td>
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
                <th className="admin-cell-right">Holat</th>
              </tr>
            </thead>
            <tbody>
              {periodJobs.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Bu davrda bajarilgan ish yo'q. Topshiriqlardan «Bajardim» bosing.</td></tr>
              ) : periodJobs.map((j) => (
                <tr key={j.id}>
                  <td className="admin-cell-muted">{j.date}</td>
                  <td><Syringe size={13} className="nw-row-ic" /> {j.serviceName}</td>
                  <td className="admin-cell-muted">{j.patientName || '—'}</td>
                  <td className="admin-cell-muted">{j.note || '—'}</td>
                  <td className="admin-cell-right"><strong>{som(j.amount)}</strong></td>
                  <td className="admin-cell-right"><span className="admin-chip chip-ok">bajarildi</span></td>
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

      {profilePatientId && (
        <div className="appt-modal-backdrop" onClick={() => setProfilePatientId(null)}>
          <div className="stat-card-modal" onClick={(e) => e.stopPropagation()}>
            <div className="stat-card-head">
              <strong>Bemor kartasi</strong>
              <button className="admin-icon-btn sm" onClick={() => setProfilePatientId(null)} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="stat-card-body">
              <AdminPatientPage patientId={profilePatientId} embedded />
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
.nw-patient-link { display: inline-flex; align-items: center; gap: 5px; background: #eff6ff; border: 1px solid #bfdbfe; color: #1d4ed8; font-weight: 600; font-size: 12.5px; padding: 3px 9px; border-radius: 7px; cursor: pointer; transition: background .15s; }
.nw-patient-link:hover { background: #dbeafe; }
.nw-done-btn { display: inline-flex; align-items: center; gap: 5px; background: #16a34a; border: 0; color: #fff; font-weight: 600; font-size: 11.5px; line-height: 1; padding: 5px 9px; border-radius: 7px; cursor: pointer; white-space: nowrap; transition: background .15s; }
.nw-done-btn:hover { background: #15803d; }
.nw-izoh { margin-top: 4px; font-size: 11.5px; color: #4c1d95; background: #f5f3ff; border: 1px solid #ddd6fe; border-radius: 6px; padding: 3px 7px; white-space: normal; word-break: break-word; max-width: 360px; }
.nw-izoh span { font-weight: 500; }
`;
