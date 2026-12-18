import { useEffect, useMemo, useState } from 'react';
import { Check, Link2, Search, UserCog, Users } from 'lucide-react';
import {
  setAssignmentShare,
  setEmployeeAssignments,
  toggleAssignment,
  useAssignments,
  useEmployees,
  useServiceCategories,
  useServices,
} from '../store';
import { typeKeyFor } from './EmployeeList';

// Xizmat biriktiriladigan hodimlar: shifokor, stomatolog, laborant va texnik hodim.
// Texnik hodimning ulushi (%) har bir xizmat uchun admin tomonidan shu yerda belgilanadi.
const ASSIGNABLE = ['shifokor', 'stomatolog', 'laborant', 'texnik'];
const ROLE_LABEL: Record<string, string> = { shifokor: 'Shifokor', stomatolog: 'Stomatolog', laborant: 'Laborant', texnik: 'Texnik hodim' };

// Ulush maydoni: o'zgartirilganda saqlanadi, natija ko'rinadi, xato bo'lsa eski qiymatga qaytadi
function ShareInput({ value, onSave }: { value: number; onSave: (v: number) => Promise<void> }) {
  const [draft, setDraft] = useState(String(value));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  useEffect(() => setDraft(String(value)), [value]);

  const commit = async () => {
    const v = Math.min(100, Math.max(0, Math.round(Number(draft) || 0)));
    setDraft(String(v));
    if (v === value) return;
    setStatus('saving');
    try {
      await onSave(v);
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 1500);
    } catch {
      setStatus('error');
      setDraft(String(value));
    }
  };

  return (
    <div className="assign-share" onClick={(e) => e.preventDefault()} title="Ulush (%) — o‘zgartirilganda saqlanadi">
      <input
        type="number"
        min="0"
        max="100"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
      <span>%</span>
      {status === 'saving' && <small className="assign-share-note">saqlanmoqda…</small>}
      {status === 'saved' && <small className="assign-share-note ok">saqlandi ✓</small>}
      {status === 'error' && <small className="assign-share-note err">saqlanmadi</small>}
    </div>
  );
}

export function AdminAssignments() {
  const employees = useEmployees();
  const services = useServices();
  const categories = useServiceCategories();
  const assignments = useAssignments();

  const activeEmployees = employees.filter((e) => !e.archived && ASSIGNABLE.includes(typeKeyFor(e.category, e.role)));
  // Biriktirilmaydigan xizmatlar (hamshira xizmatlari) — hech kimga biriktirilmaydi, alohida ko'rsatiladi.
  const fixedCats = new Set(categories.filter((c) => /hamshira/i.test(c.name)).map((c) => c.id));
  const activeServices = services.filter((s) => !s.archived && !fixedCats.has(s.categoryId));
  const fixedServices = services.filter((s) => !s.archived && fixedCats.has(s.categoryId));
  const [showFixed, setShowFixed] = useState(false);

  const [selectedId, setSelectedId] = useState<string>(activeEmployees[0]?.id ?? '');
  const [empQuery, setEmpQuery] = useState('');
  const [svcQuery, setSvcQuery] = useState('');
  const [catFilter, setCatFilter] = useState<string>('all');
  const [assignFilter, setAssignFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');

  const filteredEmployees = useMemo(() => {
    const q = empQuery.trim().toLowerCase();
    return activeEmployees
      .filter((e) =>
        !q ||
        e.fullName.toLowerCase().includes(q) ||
        e.position.toLowerCase().includes(q) ||
        e.specialty.toLowerCase().includes(q),
      );
  }, [activeEmployees, empQuery]);

  const selected = activeEmployees.find((e) => e.id === selectedId) ?? filteredEmployees[0];
  const selectedAssignmentSet = new Set(assignments.filter((a) => a.employeeId === selected?.id).map((a) => a.serviceId));

  const assignedCount = (empId: string) => assignments.filter((a) => a.employeeId === empId).length;

  const filteredServices = useMemo(() => {
    const q = svcQuery.trim().toLowerCase();
    return activeServices
      .filter((s) => catFilter === 'all' || s.categoryId === catFilter)
      .filter((s) => !q || s.name.toLowerCase().includes(q))
      .filter((s) => {
        if (assignFilter === 'all' || !selected) return true;
        const isAssigned = selectedAssignmentSet.has(s.id);
        return assignFilter === 'assigned' ? isAssigned : !isAssigned;
      });
  }, [activeServices, catFilter, svcQuery, assignFilter, selected, selectedAssignmentSet]);

  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name ?? '—';
  const categoryColor = (id: string) => categories.find((c) => c.id === id)?.color ?? '#999';

  const selectAllInView = () => {
    if (!selected) return;
    const ids = filteredServices.map((s) => s.id);
    const current = new Set(selectedAssignmentSet);
    ids.forEach((id) => current.add(id));
    setEmployeeAssignments(selected.id, Array.from(current));
  };

  const clearAllInView = () => {
    if (!selected) return;
    const removeIds = new Set(filteredServices.map((s) => s.id));
    const next = Array.from(selectedAssignmentSet).filter((id) => !removeIds.has(id));
    setEmployeeAssignments(selected.id, next);
  };

  return (
    <div className="admin-page assign-page">
      <div className="assign-header">
        <div className="assign-title">
          <h1>Xizmat biriktirish</h1>
          <p>Har bir shifokor, stomatolog, laborant va texnik hodimga xizmat biriktiring. Texnik hodim ulushi (%) har bir xizmat uchun alohida belgilanadi.</p>
        </div>
        <div className="assign-stats">
          <span><Users size={14} /> <strong>{activeEmployees.length}</strong> hodim</span>
          <span><Link2 size={14} /> <strong>{assignments.length}</strong> biriktirish</span>
          <span><Check size={14} /> <strong>{activeServices.length}</strong> xizmat</span>
          <span><UserCog size={14} /> <strong>{activeEmployees.filter((e) => assignedCount(e.id) === 0).length}</strong> biriktirilmagan</span>
        </div>
      </div>

      <div style={{ marginBottom: 14 }}>
        <button type="button" className="admin-btn admin-btn-ghost" aria-expanded={showFixed} onClick={() => setShowFixed((v) => !v)}>
          Biriktirilmaydigan xizmatlar ({fixedServices.length})
        </button>
        {showFixed && (
          <section className="admin-card" style={{ marginTop: 10, padding: 16 }}>
            <h2 style={{ margin: 0, fontSize: 15 }}>Hamshira xizmatlari</h2>
            <small style={{ color: '#64748b' }}>Bu xizmatlar hech qaysi hodimga biriktirilmaydi.</small>
            {fixedServices.length === 0 ? <div className="svc-empty">Xizmat yo‘q</div> : (
              <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 }}>
                {fixedServices.map((s) => (
                  <li key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13 }}>
                    <span>{s.name}</span>
                    <strong style={{ whiteSpace: 'nowrap' }}>{(s.somValue ?? s.price).toLocaleString('ru-RU')} so‘m</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <div className="assign-layout">
        {/* Left: employees list */}
        <section className="admin-card assign-emp">
          <div className="admin-card-head">
            <div><h2>Hodimlar</h2><small>{filteredEmployees.length} ta ko‘rsatilmoqda</small></div>
          </div>
          <div className="admin-search assign-search">
            <Search size={14} />
            <input
              type="search"
              value={empQuery}
              onChange={(e) => setEmpQuery(e.target.value)}
              placeholder="Ism yoki lavozim…"
            />
          </div>
          <div className="assign-emp-list">
            {filteredEmployees.length === 0 && <div className="svc-empty">Hodim topilmadi</div>}
            {filteredEmployees.map((e) => {
              const n = assignedCount(e.id);
              return (
                <button
                  key={e.id}
                  type="button"
                  className={`assign-emp-item${selected?.id === e.id ? ' active' : ''}`}
                  onClick={() => setSelectedId(e.id)}
                >
                  <div className="assign-emp-avatar">
                    {e.photo ? <img src={e.photo} alt={e.fullName} /> : <span>{e.fullName.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()}</span>}
                  </div>
                  <div className="assign-emp-body">
                    <strong>{e.fullName}</strong>
                    <small>{ROLE_LABEL[typeKeyFor(e.category, e.role)] ?? ''} · {e.position}</small>
                  </div>
                  <span className={`assign-count${n > 0 ? ' has' : ''}`}>{n}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: services for selected employee */}
        <section className="admin-card assign-svc">
          <div className="admin-card-head">
            <div>
              <h2>{selected ? `${selected.fullName} uchun xizmatlar` : 'Hodim tanlang'}</h2>
              <small>
                {selected ? `${selectedAssignmentSet.size} ta biriktirilgan · ${activeServices.length} ta mavjud` : '—'}
              </small>
            </div>
            {selected && (
              <div className="admin-page-actions">
                <button className="admin-btn admin-btn-ghost" onClick={clearAllInView}>Tanlashlarni tozalash</button>
                <button className="admin-btn admin-btn-primary" onClick={selectAllInView}>Barchasini biriktirish</button>
              </div>
            )}
          </div>

          <div className="assign-svc-toolbar">
            <div className="appt-doctor-filter">
              <label>Kategoriya:</label>
              <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="all">Barchasi</option>
                {categories.filter((c) => !fixedCats.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="assign-filter-pills">
              {(['all', 'assigned', 'unassigned'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`assign-pill${assignFilter === v ? ' active' : ''}`}
                  onClick={() => setAssignFilter(v)}
                >
                  {v === 'all' ? 'Barchasi' : v === 'assigned' ? '✓ Biriktirilgan' : '○ Biriktirilmagan'}
                </button>
              ))}
            </div>
            <div className="patients-search">
              <Search size={14} />
              <input
                type="search"
                value={svcQuery}
                onChange={(e) => setSvcQuery(e.target.value)}
                placeholder="Xizmat nomi…"
              />
            </div>
          </div>

          {selected ? (
            <div className="assign-svc-grid">
              {filteredServices.length === 0 && <div className="svc-empty">Xizmatlar topilmadi</div>}
              {filteredServices.map((s) => {
                const checked = selectedAssignmentSet.has(s.id);
                const share = assignments.find((a) => a.employeeId === selected.id && a.serviceId === s.id)?.doctorShare ?? 0;
                return (
                  <label key={s.id} className={`assign-svc-row${checked ? ' checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAssignment(selected.id, s.id)}
                    />
                    <span className="assign-check-box">{checked && <Check size={14} />}</span>
                    <div className="assign-svc-main">
                      <strong>{s.name}</strong>
                      <small style={{ color: categoryColor(s.categoryId) }}>{categoryName(s.categoryId)}</small>
                    </div>
                    {checked ? (
                      // Shu shifokorning ushbu xizmatdan ulushi (foizda). Tanlash bilan bog'liq emas.
                      <ShareInput value={share} onSave={(v) => setAssignmentShare(selected.id, s.id, v)} />
                    ) : (
                      <span className="svc-share-chip muted">—</span>
                    )}
                  </label>
                );
              })}
            </div>
          ) : (
            <div className="svc-empty">Chapdan hodim tanlang</div>
          )}
        </section>
      </div>
    </div>
  );
}
