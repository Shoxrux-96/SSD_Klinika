import { Fragment, useMemo, useState } from 'react';
import { Edit, Plus, Save, Syringe, Trash2, X, Users, Search, ClipboardList } from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { useAuth } from '../../auth/AuthContext';
import { useEmployees, usePatients } from '../store';
import {
  useNurseServices, addNurseService, updateNurseService, removeNurseService, type NurseService,
  useNurseJobs, removeNurseJob, type NurseJob,
} from '../nurseStore';

function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type Tab = 'catalog' | 'jobs';
type Period = 'day' | 'month' | 'year';
const PERIOD_LABEL: Record<Period, string> = { day: 'Kunlik', month: 'Oylik', year: 'Yillik' };

type SvcForm = { id?: string; name: string; price: string; share: string; active: boolean };

export function AdminNurseServices() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin';            // katalogni faqat admin boshqaradi
  const canDeleteJobs = user?.role === 'admin';      // jurnaldan o'chirish — admin

  const services = useNurseServices();
  const jobs = useNurseJobs();
  const employees = useEmployees();

  const nurses = useMemo(
    () => employees.filter((e) => !e.archived && e.role === 'hamshira'),
    [employees],
  );
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const patients = usePatients();
  const patientNameById = useMemo(() => new Map(patients.map((pt) => [pt.id, pt.fullName])), [patients]);
  const patientNameOf = (j: { patientName?: string | null; patientId?: string | null }) => (j.patientName && j.patientName.trim()) || (j.patientId ? patientNameById.get(j.patientId) : '') || '';

  const [tab, setTab] = useState<Tab>(canEdit ? 'catalog' : 'jobs');

  // ---- Katalog ----
  const [svcModal, setSvcModal] = useState<SvcForm | null>(null);
  const [svcErr, setSvcErr] = useState('');
  function openSvcNew() { setSvcErr(''); setSvcModal({ name: '', price: '', share: '60', active: true }); }
  function openSvcEdit(s: NurseService) { setSvcErr(''); setSvcModal({ id: s.id, name: s.name, price: String(s.price), share: String(s.nurseShare ?? 60), active: s.active }); }
  const svcValid = !!svcModal && !!svcModal.name.trim() && svcModal.price !== '' && Number(svcModal.price) >= 0 && svcModal.share !== '' && Number(svcModal.share) >= 0 && Number(svcModal.share) <= 100;
  async function saveSvc() {
    if (!svcModal || !svcValid) return;
    const payload = { name: svcModal.name.trim(), price: Math.max(0, Math.round(Number(svcModal.price) || 0)), nurseShare: Math.min(100, Math.max(0, Math.round(Number(svcModal.share) || 0))), active: svcModal.active };
    try {
      if (svcModal.id) await updateNurseService(svcModal.id, payload);
      else await addNurseService(payload);
      setSvcModal(null);
    } catch (e) { console.error(e); setSvcErr("Saqlashda xatolik. Qayta urinib ko'ring."); }
  }
  async function delSvc(s: NurseService) {
    if (!confirm(`"${s.name}" xizmatini o'chirasizmi?`)) return;
    try { await removeNurseService(s.id); } catch (e) { console.error(e); }
  }

  // ---- Nazorat (jobs) ----
  const [period, setPeriod] = useState<Period>('day');
  const [ref, setRef] = useState<string>(todayIso());
  const [nurseFilter, setNurseFilter] = useState('all');
  const [q, setQ] = useState('');
  function changePeriod(p: Period) {
    setPeriod(p);
    setRef(p === 'day' ? todayIso() : p === 'month' ? todayIso().slice(0, 7) : todayIso().slice(0, 4));
  }
  const inPeriod = (d: string) => (period === 'day' ? d === ref : d.startsWith(ref));

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = nurseFilter === 'all' ? nurses : nurses.filter((n) => n.id === nurseFilter);
    return list.map((n) => {
      const own = jobs
        .filter((j) => j.employeeId === n.id && inPeriod(j.date))
        .filter((j) => !needle || n.fullName.toLowerCase().includes(needle) || j.serviceName.toLowerCase().includes(needle) || patientNameOf(j).toLowerCase().includes(needle))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
      return { nurse: n, jobs: own, count: own.length, total: own.reduce((s, j) => s + j.amount, 0) };
    }).sort((a, b) => b.total - a.total || a.nurse.fullName.localeCompare(b.nurse.fullName));
  }, [nurses, jobs, period, ref, nurseFilter, q]);

  const gTotals = useMemo(() => ({
    count: groups.reduce((s, g) => s + g.count, 0),
    total: groups.reduce((s, g) => s + g.total, 0),
    nurses: groups.filter((g) => g.count > 0).length,
  }), [groups]);

  async function delJob(j: NurseJob) {
    if (!confirm(`"${j.serviceName}" (${som(j.amount)}) yozuvini o'chirasizmi?`)) return;
    try { await removeNurseJob(j.id); } catch (e) { console.error(e); }
  }

  const activeCount = services.filter((s) => s.active).length;

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h1>Hamshira xizmatlari</h1>
          <p>Statsionar g'amxo'rlik xizmatlari katalogi va hamshiralar bajargan ishlar nazorati.</p>
        </div>
        {tab === 'catalog' && canEdit && (
          <div className="admin-page-actions">
            <button className="admin-btn admin-btn-primary" onClick={openSvcNew}><Plus size={15} /> Yangi xizmat</button>
          </div>
        )}
      </div>

      <div className="patients-tabs" style={{ marginBottom: 14 }}>
        <button className={tab === 'catalog' ? 'active' : ''} onClick={() => setTab('catalog')}>Xizmatlar katalogi</button>
        <button className={tab === 'jobs' ? 'active' : ''} onClick={() => setTab('jobs')}>Ishlar nazorati</button>
      </div>

      {tab === 'catalog' ? (
        <section className="admin-card">
          <div className="tj-table-head">
            <strong>Xizmatlar katalogi</strong>
            <span>{services.length} ta · {activeCount} faol</span>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Xizmat nomi</th>
                  <th className="admin-cell-right">To'liq narx</th>
                  <th className="admin-cell-right">Hamshira ulushi (%)</th>
                  <th className="admin-cell-right">Hamshiraga</th>
                  <th className="admin-cell-right">Klinikaga</th>
                  <th>Holat</th>
                  {canEdit && <th className="admin-cell-right">Amallar</th>}
                </tr>
              </thead>
              <tbody>
                {services.length === 0 ? (
                  <tr><td colSpan={canEdit ? 7 : 6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Hali xizmat qo'shilmagan.</td></tr>
                ) : services.map((s) => (
                  <tr key={s.id}>
                    <td><Syringe size={13} className="nw-row-ic" /> {s.name}</td>
                    <td className="admin-cell-right"><strong>{som(s.price)}</strong></td>
                    <td className="admin-cell-right">{s.nurseShare}%</td>
                    <td className="admin-cell-right" style={{ color: '#047857' }}><strong>{som(Math.round(s.price * s.nurseShare / 100))}</strong></td>
                    <td className="admin-cell-right" style={{ color: '#1d4ed8' }}><strong>{som(s.price - Math.round(s.price * s.nurseShare / 100))}</strong></td>
                    <td>
                      <span className={`admin-chip ${s.active ? 'chip-ok' : 'chip-wait'}`}>{s.active ? 'Faol' : 'Arxiv'}</span>
                    </td>
                    {canEdit && (
                      <td className="admin-cell-right">
                        <button className="admin-icon-btn sm" onClick={() => openSvcEdit(s)} aria-label="Tahrirlash"><Edit size={14} /></button>
                        <button className="admin-icon-btn sm" onClick={() => delSvc(s)} aria-label="O'chirish"><Trash2 size={14} /></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <>
          <div className="rep-kpi-row">
            <div className="rep-kpi">
              <small>Hamshiralar (ishlagan)</small>
              <strong>{gTotals.nurses}</strong>
              <span className="rep-kpi-sub">jami hamshira: {nurses.length}</span>
            </div>
            <div className="rep-kpi">
              <small>Bajarilgan ishlar</small>
              <strong>{gTotals.count}</strong>
              <span className="rep-kpi-sub">{PERIOD_LABEL[period]} · yozuvlar</span>
            </div>
            <div className="rep-kpi rep-kpi-primary">
              <small>Jami summa</small>
              <strong>{som(gTotals.total)}</strong>
              <span className="rep-kpi-sub">tanlangan davr bo'yicha</span>
            </div>
          </div>

          <section className="admin-card">
            <div className="tr-toolbar" style={{ padding: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <div className="patients-tabs">
                {(['day', 'month', 'year'] as Period[]).map((p) => (
                  <button key={p} className={period === p ? 'active' : ''} onClick={() => changePeriod(p)}>{PERIOD_LABEL[p]}</button>
                ))}
              </div>
              <input
                className="admin-input"
                type={period === 'day' ? 'date' : period === 'month' ? 'month' : 'number'}
                {...(period === 'year' ? { min: 2000, max: 2100 } : {})}
                value={ref}
                onChange={(e) => e.target.value && setRef(e.target.value)}
              />
              <select className="admin-input" value={nurseFilter} onChange={(e) => setNurseFilter(e.target.value)}>
                <option value="all">Barcha hamshiralar</option>
                {nurses.map((n) => <option key={n.id} value={n.id}>{n.fullName}</option>)}
              </select>
              <div className="tr-search" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Search size={14} />
                <input type="text" placeholder="Hamshira / xizmat / bemor..." value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            </div>

            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Hamshira / xizmat</th>
                    <th>Bemor</th>
                    <th>Sana</th>
                    <th className="admin-cell-right">To'liq narx</th>
                    <th className="admin-cell-right">Ulush</th>
                    <th className="admin-cell-right">Hamshiraga</th>
                    <th className="admin-cell-right">Klinikaga</th>
                    {canDeleteJobs && <th className="admin-cell-right">Amal</th>}
                  </tr>
                </thead>
                <tbody>
                  {groups.length === 0 || gTotals.count === 0 ? (
                    <tr><td colSpan={canDeleteJobs ? 8 : 7} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Ma'lumot topilmadi.</td></tr>
                  ) : groups.filter((g) => g.count > 0).map((g) => (
                    <Fragment key={g.nurse.id}>
                      <tr className="tj-group-row">
                        <td><Users size={14} className="nw-row-ic" /> <strong>{g.nurse.fullName}</strong></td>
                        <td />
                        <td className="admin-cell-muted">{PERIOD_LABEL[period]} · {g.count} ta</td>
                        <td className="admin-cell-right"><strong>{som(g.jobs.reduce((x, j) => x + (j.servicePrice || 0), 0))}</strong></td>
                        <td />
                        <td className="admin-cell-right" style={{ color: '#047857' }}><strong>{som(g.total)}</strong></td>
                        <td className="admin-cell-right" style={{ color: '#1d4ed8' }}><strong>{som(Math.max(0, g.jobs.reduce((x, j) => x + (j.servicePrice || 0), 0) - g.total))}</strong></td>
                        {canDeleteJobs && <td />}
                      </tr>
                      {g.jobs.map((j) => (
                        <tr key={j.id} className="tj-sub-row">
                          <td className="tj-sub-name">{j.serviceName}{j.note && <small className="admin-cell-muted"> — {j.note}</small>}</td>
                          <td className="admin-cell-muted">{patientNameOf(j) || '—'}</td>
                          <td className="admin-cell-muted">{j.date}</td>
                          <td className="admin-cell-right">{som(j.servicePrice || 0)}</td>
                          <td className="admin-cell-right">{j.nurseShare}%</td>
                          <td className="admin-cell-right" style={{ color: '#047857' }}>{som(j.amount)}</td>
                          <td className="admin-cell-right" style={{ color: '#1d4ed8' }}>{som(Math.max(0, (j.servicePrice || 0) - j.amount))}</td>
                          {canDeleteJobs && (
                            <td className="admin-cell-right">
                              <button className="admin-icon-btn sm" onClick={() => delJob(j)} aria-label="O'chirish"><Trash2 size={14} /></button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
                {gTotals.count > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan={3}><strong>Jami ({gTotals.count} ta)</strong></td>
                      <td className="admin-cell-right"><strong>{som(groups.reduce((x, g) => x + g.jobs.reduce((y, j) => y + (j.servicePrice || 0), 0), 0))}</strong></td>
                      <td />
                      <td className="admin-cell-right" style={{ color: '#047857' }}><strong>{som(gTotals.total)}</strong></td>
                      <td className="admin-cell-right" style={{ color: '#1d4ed8' }}><strong>{som(Math.max(0, groups.reduce((x, g) => x + g.jobs.reduce((y, j) => y + (j.servicePrice || 0), 0), 0) - gTotals.total))}</strong></td>
                      {canDeleteJobs && <td />}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
        </>
      )}

      {svcModal && (
        <div className="appt-modal-backdrop" onClick={() => setSvcModal(null)}>
          <div className="tp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tw-head">
              <h2>{svcModal.id ? 'Xizmatni tahrirlash' : 'Yangi hamshira xizmati'}</h2>
              <button className="admin-icon-btn sm" onClick={() => setSvcModal(null)} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="tw-body">
              <label className="tw-label">
                <span>Xizmat nomi</span>
                <input type="text" value={svcModal.name} onChange={(e) => setSvcModal({ ...svcModal, name: e.target.value })} placeholder="masalan: Osma ukol" />
              </label>
              <div className="appt-modal-row">
                <label className="tw-label">
                  <span>To'liq narx — bemor to'laydi (so'm)</span>
                  <input type="number" min={0} value={svcModal.price} onChange={(e) => setSvcModal({ ...svcModal, price: e.target.value })} placeholder="0" />
                </label>
                <label className="tw-label" style={{ maxWidth: 180 }}>
                  <span>Hamshira ulushi (%)</span>
                  <input type="number" min={0} max={100} value={svcModal.share} onChange={(e) => setSvcModal({ ...svcModal, share: e.target.value })} placeholder="60" />
                </label>
              </div>
              {(() => {
                const p = Math.max(0, Math.round(Number(svcModal.price) || 0));
                const sh = Math.min(100, Math.max(0, Math.round(Number(svcModal.share) || 0)));
                const nurse = Math.round(p * sh / 100);
                const clinic = p - nurse;
                return (
                  <div style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 8, padding: 8, fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <span>Hamshiraga: <strong style={{ color: '#047857' }}>{som(nurse)}</strong></span>
                    <span>Klinikaga: <strong style={{ color: '#1d4ed8' }}>{som(clinic)}</strong></span>
                  </div>
                );
              })()}
              <label className="tw-label tw-check">
                <input type="checkbox" checked={svcModal.active} onChange={(e) => setSvcModal({ ...svcModal, active: e.target.checked })} />
                <span>Faol (hamshiralar tanlovida ko'rinadi)</span>
              </label>
              {svcErr && <div style={{ color: '#b91c1c', fontSize: 13 }}>{svcErr}</div>}
            </div>
            <div className="tw-foot">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setSvcModal(null)}>Bekor qilish</button>
              <button type="button" className="admin-btn admin-btn-primary" onClick={saveSvc} disabled={!svcValid}><Save size={15} /> Saqlash</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const css = `
.nw-row-ic { display: inline-block; vertical-align: -2px; margin-right: 5px; color: #db2777; opacity: .85; }
.tw-check { flex-direction: row; align-items: center; gap: 8px; }
.tw-check input { width: auto; }
`;
