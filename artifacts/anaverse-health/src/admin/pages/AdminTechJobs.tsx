import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Edit, Plus, Save, Search, Trash2, UserPlus, Users, X } from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { useEmployees, addEmployee } from '../store';
import { useTechJobs, addTechJob, updateTechJob, removeTechJob, type TechJob } from '../techJobsStore';
import { useAuth } from '../../auth/AuthContext';

const TECH_POSITION = 'Texnik xodim';

function formatSom(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";
}

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type HireService = { name: string; amount: string };
const NEW_TECH = '__new__';
type ReportPeriod = 'day' | 'month' | 'year';
const PERIOD_LABEL: Record<ReportPeriod, string> = { day: 'Kunlik', month: 'Oylik', year: 'Yillik' };
const defaultRef = (p: ReportPeriod): string => {
  const t = todayIso();
  return p === 'day' ? t : p === 'month' ? t.slice(0, 7) : t.slice(0, 4);
};
type HireState = { techId: string; fullName: string; date: string; services: HireService[] };

const emptyHire = (): HireState => ({
  techId: NEW_TECH, fullName: '', date: todayIso(), services: [{ name: '', amount: '' }],
});

type FormState = {
  id?: string;
  employeeId: string;
  serviceName: string;
  amount: string;
  date: string;
  note: string;
};


export function AdminTechJobs() {
  const employees = useEmployees();
  const allJobs = useTechJobs();
  const { user } = useAuth();
  const canWrite = user?.role === 'admin';
  const isTech = user?.role === 'texnik';

  // Texnik xodim faqat o'ziga tegishli xizmatlarni ko'radi.
  const jobs = useMemo(
    () => (isTech ? allJobs.filter((j) => j.employeeId === user?.id) : allJobs),
    [allJobs, isTech, user],
  );

  // Texnik xodimlar — lavozimi "Texnik xodim" bo'lgan, arxivlanmagan hodimlar (texnik uchun — faqat o'zi)
  const technicians = useMemo(
    () => employees
      .filter((e) => !e.archived && (e.role === 'texnik' || e.position === TECH_POSITION))
      .filter((e) => !isTech || e.id === user?.id),
    [employees, isTech, user],
  );
  const techById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const [techFilter, setTechFilter] = useState('all');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState<FormState | null>(null);
  const [error, setError] = useState('');
  const [hire, setHire] = useState<HireState | null>(null);
  const [hireSaving, setHireSaving] = useState(false);
  const [hireError, setHireError] = useState('');

  // Xizmat nomlari bo'yicha tezkor tanlov (oldin kiritilganlardan)
  const serviceNames = useMemo(
    () => Array.from(new Set(jobs.map((j) => j.serviceName.trim()).filter(Boolean))).sort(),
    [jobs],
  );

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return jobs.filter((j) => {
      if (techFilter !== 'all' && j.employeeId !== techFilter) return false;
      if (!needle) return true;
      const tech = techById.get(j.employeeId)?.fullName ?? '';
      return j.serviceName.toLowerCase().includes(needle) || tech.toLowerCase().includes(needle);
    });
  }, [jobs, techFilter, q, techById]);

  // Har bir texnik xodim bo'yicha jami (filtrlangan ro'yxat asosida)
  const perTech = useMemo(() => {
    const m = new Map<string, { count: number; total: number }>();
    for (const j of filtered) {
      const cur = m.get(j.employeeId) ?? { count: 0, total: 0 };
      cur.count += 1;
      cur.total += j.amount;
      m.set(j.employeeId, cur);
    }
    return m;
  }, [filtered]);

  const totals = useMemo(() => ({
    jobs: filtered.length,
    sum: filtered.reduce((s, j) => s + j.amount, 0),
    techs: perTech.size,
  }), [filtered, perTech]);


  function openHire() {
    setHireError('');
    const h = emptyHire();
    if (techFilter !== 'all') h.techId = techFilter;
    else if (technicians.length > 0) h.techId = technicians[0].id;
    setHire(h);
  }

  function openEdit(j: TechJob) {
    setError('');
    setModal({
      id: j.id,
      employeeId: j.employeeId,
      serviceName: j.serviceName,
      amount: String(j.amount),
      date: j.date,
      note: j.note,
    });
  }

  function closeModal() { setModal(null); setError(''); }

  const modalValid = !!modal && !!modal.employeeId && !!modal.serviceName.trim()
    && Number(modal.amount) >= 0 && modal.amount !== '' && !!modal.date;

  async function save() {
    if (!modal || !modalValid) return;
    const payload = {
      employeeId: modal.employeeId,
      serviceName: modal.serviceName.trim(),
      amount: Math.max(0, Math.round(Number(modal.amount) || 0)),
      date: modal.date,
      note: modal.note.trim(),
    };
    try {
      if (modal.id) await updateTechJob(modal.id, payload);
      else await addTechJob(payload);
      closeModal();
    } catch (e) {
      console.error(e);
      setError('Saqlashda xatolik yuz berdi. Qayta urinib ko\'ring.');
    }
  }

  async function handleDelete(j: TechJob) {
    const name = techById.get(j.employeeId)?.fullName ?? '';
    if (!confirm(`${name} — "${j.serviceName}" yozuvini o'chirasizmi?`)) return;
    try { await removeTechJob(j.id); } catch (e) { console.error(e); }
  }

  // --- Hisobot (birlashgan jadval): davr + texnik filtri + qidiruv ---
  const [period, setPeriod] = useState<ReportPeriod>('day');
  const [refValue, setRefValue] = useState<string>(() => defaultRef('day'));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  function changePeriod(p: ReportPeriod) {
    setPeriod(p);
    setRefValue(defaultRef(p));
  }
  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  const inPeriod = (d: string) => (period === 'day' ? d === refValue : d.startsWith(refValue));

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const techs = techFilter === 'all' ? technicians : technicians.filter((t) => t.id === techFilter);
    return techs
      .map((t) => {
        const own = jobs
          .filter((j) => j.employeeId === t.id && inPeriod(j.date))
          .filter((j) => !needle || t.fullName.toLowerCase().includes(needle) || j.serviceName.toLowerCase().includes(needle))
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
        return { tech: t, jobs: own, count: own.length, total: own.reduce((sum, j) => sum + j.amount, 0) };
      })
      .filter((g) => !needle || g.count > 0 || g.tech.fullName.toLowerCase().includes(needle))
      .sort((a, b) => b.total - a.total || a.tech.fullName.localeCompare(b.tech.fullName));
  }, [technicians, jobs, period, refValue, techFilter, q]);

  const groupTotals = useMemo(() => ({
    count: groups.reduce((sum, g) => sum + g.count, 0),
    total: groups.reduce((sum, g) => sum + g.total, 0),
  }), [groups]);

  // --- Yangi texnik hodim: ism-familiya + xizmatlar (har biriga alohida summa) ---
  const hireFilled = hire ? hire.services.filter((s) => s.name.trim()) : [];
  const isNewTech = !!hire && hire.techId === NEW_TECH;
  const hireValid = !!hire && (isNewTech ? !!hire.fullName.trim() : !!hire.techId) && !!hire.date
    && hireFilled.length > 0 && hireFilled.every((s) => s.amount !== '' && Number(s.amount) >= 0);

  function updateHireService(i: number, patch: Partial<HireService>) {
    if (!hire) return;
    setHire({ ...hire, services: hire.services.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });
  }
  function addHireService() {
    if (!hire) return;
    setHire({ ...hire, services: [...hire.services, { name: '', amount: '' }] });
  }
  function removeHireService(i: number) {
    if (!hire || hire.services.length <= 1) return;
    setHire({ ...hire, services: hire.services.filter((_, idx) => idx !== i) });
  }

  async function saveHire() {
    if (!hire || !hireValid || hireSaving) return;
    setHireSaving(true);
    setHireError('');
    let employeeId: string | null = null;
    try {
      let techId = hire.techId;
      if (isNewTech) {
        const emp = await addEmployee({
          category: 'service',
          fullName: hire.fullName.trim(),
          phone: '',
          email: '',
          position: TECH_POSITION,
          specialty: '',
          experience: '',
          diploma: '',
          role: 'texnik',
          username: null,
        });
        techId = emp.id;
      }
      employeeId = techId;
      for (const s of hireFilled) {
        await addTechJob({
          employeeId: techId,
          serviceName: s.name.trim(),
          amount: Math.max(0, Math.round(Number(s.amount) || 0)),
          date: hire.date,
          note: '',
        });
      }
      setHire(null);
    } catch (e) {
      console.error(e);
      setHireError(employeeId
        ? "Hodim yaratildi, lekin ba'zi xizmatlar saqlanmadi. Ularni \"Yangi xizmat\" orqali qo'shing."
        : "Hodimni saqlashda xatolik yuz berdi. Qayta urinib ko'ring.");
    } finally {
      setHireSaving(false);
    }
  }


  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h2>Texnik buyurtma</h2>
          <p>Texnik xodimlar bajargan xizmatlar — har bir xizmat uchun alohida summa.</p>
        </div>
        <div className="admin-page-actions">
          {canWrite && <button className="admin-btn admin-btn-primary" onClick={openHire}>
            <UserPlus size={15} /> Yangi texnik hodim
          </button>}
        </div>
      </div>

      <div className="rep-kpi-row">
        <div className="rep-kpi">
          <small>Texnik xodimlar</small>
          <strong>{totals.techs}</strong>
          <span className="rep-kpi-sub">jami texnik xodim: {technicians.length}</span>
        </div>
        <div className="rep-kpi">
          <small>Bajarilgan xizmatlar</small>
          <strong>{totals.jobs}</strong>
          <span className="rep-kpi-sub">yozuvlar soni</span>
        </div>
        <div className="rep-kpi rep-kpi-primary">
          <small>Texnik xodimlarga jami summa</small>
          <strong>{formatSom(totals.sum)}</strong>
          <span className="rep-kpi-sub">tanlangan filtr bo'yicha</span>
        </div>
      </div>

      {technicians.length > 0 && (
        <div className="tj-tech-grid">
          {technicians.map((t) => {
            const s = perTech.get(t.id) ?? { count: 0, total: 0 };
            return (
              <button
                key={t.id}
                type="button"
                className={`tj-tech-card${techFilter === t.id ? ' active' : ''}`}
                onClick={() => setTechFilter(techFilter === t.id ? 'all' : t.id)}
              >
                <Users size={15} />
                <div>
                  <strong>{t.fullName}</strong>
                  <span>{s.count} ta xizmat · {formatSom(s.total)}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <section className="admin-card tj-report">
        <div className="tr-toolbar">
          <div className="patients-tabs">
            {(['day', 'month', 'year'] as ReportPeriod[]).map((p) => (
              <button key={p} className={period === p ? 'active' : ''} onClick={() => changePeriod(p)}>{PERIOD_LABEL[p]}</button>
            ))}
          </div>
          <input
            className="admin-input"
            type={period === 'day' ? 'date' : period === 'month' ? 'month' : 'number'}
            {...(period === 'year' ? { min: 2000, max: 2100 } : {})}
            value={refValue}
            onChange={(e) => e.target.value && setRefValue(e.target.value)}
          />
          <select className="admin-input" value={techFilter} onChange={(e) => setTechFilter(e.target.value)}>
            <option value="all">Barcha texnik xodimlar</option>
            {technicians.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
          </select>
          <div className="tr-search">
            <Search size={14} />
            <input type="text" placeholder="Hodim yoki xizmat nomi..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>

        <div className="tj-table-head">
          <strong>{PERIOD_LABEL[period]} hisobot</strong>
          <span>{groupTotals.count} ta ish · {formatSom(groupTotals.total)}</span>
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Texnik xodim / xizmat</th>
                <th>Sana</th>
                <th className="admin-cell-right">Ishlar soni</th>
                <th className="admin-cell-right">Summa</th>
                <th className="admin-cell-right">Amallar</th>
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Ma'lumot topilmadi.</td></tr>
              ) : groups.map((g, i) => {
                const locked = techFilter !== 'all';
                const open = locked || expanded.has(g.tech.id);
                return (
                  <Fragment key={g.tech.id}>
                    <tr className="tj-group-row">
                      <td className="admin-cell-time">{i + 1}</td>
                      <td>
                        {locked ? (
                          <strong>{g.tech.fullName}</strong>
                        ) : (
                          <button type="button" className="tj-expand" onClick={() => toggleExpand(g.tech.id)} aria-expanded={open}>
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            <strong>{g.tech.fullName}</strong>
                          </button>
                        )}
                      </td>
                      <td className="admin-cell-muted">{PERIOD_LABEL[period]}</td>
                      <td className="admin-cell-right"><strong>{g.count} ta</strong></td>
                      <td className="admin-cell-right"><strong>{formatSom(g.total)}</strong></td>
                      <td />
                    </tr>
                    {open && g.jobs.map((j) => (
                      <tr key={j.id} className="tj-sub-row">
                        <td />
                        <td className="tj-sub-name">
                          {j.serviceName}
                          {j.note && <small className="admin-cell-muted"> — {j.note}</small>}
                        </td>
                        <td className="admin-cell-muted">{j.date}</td>
                        <td />
                        <td className="admin-cell-right">{formatSom(j.amount)}</td>
                        <td className="admin-cell-right">
                          {canWrite && (
                            <>
                              <button className="admin-icon-btn sm" onClick={() => openEdit(j)} aria-label="Tahrirlash"><Edit size={14} /></button>
                              <button className="admin-icon-btn sm" onClick={() => handleDelete(j)} aria-label="O'chirish"><Trash2 size={14} /></button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
            {groups.length > 0 && (
              <tfoot>
                <tr className="tj-total-row">
                  <td />
                  <td><strong>Jami</strong></td>
                  <td />
                  <td className="admin-cell-right"><strong>{groupTotals.count} ta</strong></td>
                  <td className="admin-cell-right"><strong>{formatSom(groupTotals.total)}</strong></td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {modal && (
        <div className="appt-modal-backdrop" onClick={closeModal}>
          <div className="tp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tw-head">
              <h2>{modal.id ? 'Xizmatni tahrirlash' : 'Yangi texnik xizmat'}</h2>
              <button className="admin-icon-btn sm" onClick={closeModal} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="tw-body">
              <label className="tw-label">
                <span>Texnik xodim</span>
                <select value={modal.employeeId} onChange={(e) => setModal({ ...modal, employeeId: e.target.value })}>
                  <option value="">— tanlang —</option>
                  {technicians.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
                </select>
              </label>
              <label className="tw-label">
                <span>Xizmat nomi</span>
                <input
                  type="text"
                  list="tj-service-list"
                  value={modal.serviceName}
                  onChange={(e) => setModal({ ...modal, serviceName: e.target.value })}
                  placeholder="masalan: Protez ta'mirlash"
                />
                <datalist id="tj-service-list">
                  {serviceNames.map((s) => <option key={s} value={s} />)}
                </datalist>
              </label>
              <div className="appt-modal-row">
                <label className="tw-label">
                  <span>Oladigan summa (so'm)</span>
                  <input type="number" min={0} value={modal.amount} onChange={(e) => setModal({ ...modal, amount: e.target.value })} placeholder="0" />
                </label>
                <label className="tw-label">
                  <span>Sana</span>
                  <CalendarField value={modal.date} onChange={(v) => setModal({ ...modal, date: v })} />
                </label>
              </div>
              <label className="tw-label">
                <span>Izoh (ixtiyoriy)</span>
                <input type="text" value={modal.note} onChange={(e) => setModal({ ...modal, note: e.target.value })} />
              </label>
              {error && <div style={{ color: '#b91c1c', fontSize: 13 }}>{error}</div>}
            </div>
            <div className="tw-foot">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={closeModal}>Bekor qilish</button>
              <button type="button" className="admin-btn admin-btn-primary" onClick={save} disabled={!modalValid}>
                <Save size={15} /> Saqlash
              </button>
            </div>
          </div>
        </div>
      )}

      {hire && (
        <div className="appt-modal-backdrop" onClick={() => !hireSaving && setHire(null)}>
          <div className="tp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tw-head">
              <h2>Texnik xizmat qo'shish</h2>
              <button className="admin-icon-btn sm" onClick={() => setHire(null)} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="tw-body">
              <label className="tw-label">
                <span>Texnik xodim</span>
                <select value={hire.techId} onChange={(e) => setHire({ ...hire, techId: e.target.value })}>
                  {technicians.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
                  <option value={NEW_TECH}>+ Yangi texnik hodim</option>
                </select>
              </label>
              {isNewTech && (
                <label className="tw-label">
                  <span>Ism familiya</span>
                  <input type="text" value={hire.fullName} onChange={(e) => setHire({ ...hire, fullName: e.target.value })} placeholder="masalan: Jasur Karimov" />
                </label>
              )}
              <label className="tw-label">
                <span>Sana</span>
                <CalendarField value={hire.date} onChange={(v) => setHire({ ...hire, date: v })} />
              </label>

              <div className="tw-label">
                <span>Xizmatlar va summasi (har bir xizmat uchun alohida)</span>
                <datalist id="tj-hire-services">
                  {serviceNames.map((n) => <option key={n} value={n} />)}
                </datalist>
                {hire.services.map((s, i) => (
                  <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                    <input
                      type="text"
                      list="tj-hire-services"
                      value={s.name}
                      onChange={(e) => updateHireService(i, { name: e.target.value })}
                      placeholder="Xizmat nomi"
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <input
                      type="number"
                      min={0}
                      value={s.amount}
                      onChange={(e) => updateHireService(i, { amount: e.target.value })}
                      placeholder="Summa"
                      style={{ width: 110, flex: '0 0 110px' }}
                    />
                    <button type="button" className="admin-icon-btn sm" onClick={() => removeHireService(i)} disabled={hire.services.length <= 1} aria-label="Xizmatni o'chirish"><X size={14} /></button>
                  </div>
                ))}
                <button type="button" className="admin-btn admin-btn-ghost" onClick={addHireService}><Plus size={14} /> Xizmat qo'shish</button>
              </div>

              {hireFilled.length > 0 && (
                <div className="tw-selected-summary">
                  Jami: <strong>{formatSom(hireFilled.reduce((sum, s) => sum + (Number(s.amount) || 0), 0))}</strong> ({hireFilled.length} ta xizmat)
                </div>
              )}
              {hireError && <div style={{ color: '#b91c1c', fontSize: 13 }}>{hireError}</div>}
            </div>
            <div className="tw-foot">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setHire(null)} disabled={hireSaving}>Bekor qilish</button>
              <button type="button" className="admin-btn admin-btn-primary" onClick={saveHire} disabled={!hireValid || hireSaving}>
                <Save size={15} /> {hireSaving ? 'Saqlanmoqda…' : 'Saqlash'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
