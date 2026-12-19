import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Check, Search, Trash2, X } from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { useServices, useAssignments, useEmployees } from '../store';
import { getTeethByDentition } from '../dental3d/dentalData';
import type { CustomGlbRegistry } from '../dental3d/glbPipeline';
import type {
  DentitionMode,
  FdiToothId,
  GingivaMode,
  JawVisibilityMode,
} from '../dental3d/types';

// DentAtlas 3D — og'ir three.js modullari faqat shu tab ochilganda yuklanadi.
const DentalArchViewport = lazy(() =>
  import('../dental3d/components/DentalArchViewport').then((m) => ({ default: m.DentalArchViewport })),
);
const FdiToothChart = lazy(() =>
  import('../dental3d/components/FdiToothChart').then((m) => ({ default: m.FdiToothChart })),
);
const ToothInspectorViewport = lazy(() =>
  import('../dental3d/components/ToothInspectorViewport').then((m) => ({ default: m.ToothInspectorViewport })),
);

// Tish kartasi — FDI raqamlari. Yozuvlar /api/dental-chart/:patientId orqali saqlanadi.
export type DentalRow = {
  id: string;
  patientId: string;
  tooth: string;
  condition: string;
  procedure: string | null;
  notes: string | null;
  date: string;
};

const COMMON_DIAGNOSES = ['Karies', 'Pulpit', 'Periodontit', 'Tish yo‘qolgan', 'Protez kerak', 'Sog‘lom'];
const SERVICE_SEP = '; ';

const todayIso = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const isChildTooth = (fdi: number) => fdi >= 51;

function ViewerFallback({ label, height }: { label: string; height: string }) {
  return (
    <div
      className="flex w-full items-center justify-center rounded-xl border border-white/10 bg-[#111722] text-xs text-slate-400"
      style={{ height }}
    >
      {label}
    </div>
  );
}

type Props = {
  patientId: string;
  patientJshshir?: string;
  canEdit: boolean;
};

export function DentalChart({ patientId, patientJshshir, canEdit }: Props) {
  const services = useServices();
  const assignments = useAssignments();
  const employees = useEmployees();

  // --- Tish kartasi yozuvlari (mavjud API o'zgarmagan) ---
  const [rows, setRows] = useState<DentalRow[]>([]);
  const [loading, setLoading] = useState(true);

  // --- Tanlov ---
  const [dentition, setDentition] = useState<DentitionMode>('adult');
  const [selectedFdi, setSelectedFdi] = useState<FdiToothId>(16);
  const [hoveredFdi, setHoveredFdi] = useState<FdiToothId | null>(null);
  const [selected, setSelected] = useState<string[]>([]);

  // --- 3D ko'rinish sozlamalari ---
  const [jawVisibility, setJawVisibility] = useState<JawVisibilityMode>('both');
  const [gingivaMode, setGingivaMode] = useState<GingivaMode>('clinical');
  const [jawSeparation, setJawSeparation] = useState(0.34);
  const [customGlbRegistry, setCustomGlbRegistry] = useState<CustomGlbRegistry>({});

  // --- Tahrirlash formasi ---
  const [condition, setCondition] = useState('');
  const [procedures, setProcedures] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(todayIso());
  const [serviceQ, setServiceQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function load() {
    try {
      const r = await fetch(`/api/dental-chart/${patientId}`);
      const j = r.ok ? await r.json() : [];
      setRows(Array.isArray(j) ? j : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { setLoading(true); load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [patientId]);
  // Real-time: boshqa foydalanuvchi tish xaritasini o'zgartirsa, bu yerda ham yangilanadi.
  useEffect(() => {
    const on = () => { load(); };
    window.addEventListener('ssd:data-changed', on);
    return () => window.removeEventListener('ssd:data-changed', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  const byTooth = useMemo(() => new Map(rows.map((r) => [r.tooth, r])), [rows]);
  const recordedFdi = useMemo(() => new Set(rows.map((r) => Number(r.tooth))), [rows]);
  const recordedInfo = useMemo(() => {
    const out: Record<number, string> = {};
    for (const r of rows) out[Number(r.tooth)] = r.condition;
    return out;
  }, [rows]);
  const batchSelectedFdi = useMemo(() => new Set(selected.map(Number)), [selected]);

  // Bitta tish tanlanganda uning mavjud yozuvini forma ichiga olib kelamiz
  useEffect(() => {
    if (selected.length === 1) {
      const r = byTooth.get(selected[0]);
      setCondition(r?.condition ?? '');
      setProcedures(r?.procedure ? r.procedure.split(SERVICE_SEP) : []);
      setNotes(r?.notes ?? '');
      setDate(r?.date ?? todayIso());
    } else if (selected.length === 0) {
      setCondition(''); setProcedures([]); setNotes(''); setDate(todayIso());
    }
  }, [selected, byTooth]);

  function toggleTooth(t: string) {
    setSelected((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
    setSelectedFdi(Number(t) as FdiToothId);
  }

  // 3D jag' yoki FDI kartadan tish bosilganda: tanlovga qo'shish/olib tashlash + tekshiruv oynasiga uzatish
  function handleSelectTooth(fdi: FdiToothId) {
    setSelectedFdi(fdi);
    if (dentition !== (isChildTooth(fdi) ? 'child' : 'adult')) {
      setDentition(isChildTooth(fdi) ? 'child' : 'adult');
    }
    if (!canEdit) return;
    const t = String(fdi);
    setSelected((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  }

  function changeDentition(m: DentitionMode) {
    setDentition(m);
    setHoveredFdi(null);
    setSelected([]);
    setSelectedFdi(m === 'child' ? 54 : 16);
  }

  function pickRecord(tooth: string) {
    const fdi = Number(tooth) as FdiToothId;
    setDentition(isChildTooth(fdi) ? 'child' : 'adult');
    setSelectedFdi(fdi);
    if (canEdit) setSelected([tooth]);
  }

  function selectAll() {
    setSelected(getTeethByDentition(dentition).map((t) => String(t.fdi)));
  }

  // Tish kartasida faqat STOMATOLOG (shifokor) roliga BIRIKTIRILGAN xizmatlar ko'rsatiladi.
  // Stomatolog = medical toifadagi shifokor hodim (laborant medical bo'lsa-da, laboratoriya roli — chiqariladi).
  const stomatologServiceIds = useMemo(() => {
    const stomatologIds = new Set(
      employees
        .filter((e) => !e.archived && e.category === 'medical' && e.role !== 'laborant')
        .map((e) => e.id),
    );
    const ids = new Set<string>();
    for (const a of assignments) {
      if (stomatologIds.has(a.employeeId)) ids.add(a.serviceId);
    }
    return ids;
  }, [employees, assignments]);

  const serviceList = useMemo(() => {
    const q = serviceQ.trim().toLowerCase();
    return services
      .filter(
        (s) =>
          !s.archived &&
          stomatologServiceIds.has(s.id) &&
          (!q || s.name.toLowerCase().includes(q)),
      )
      .slice(0, 60);
  }, [services, serviceQ, stomatologServiceIds]);

  function toggleService(name: string) {
    setProcedures((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  }

  async function save() {
    if (selected.length === 0 || !condition.trim()) return;
    setBusy(true); setErr('');
    try {
      const r = await fetch(`/api/dental-chart/${patientId}/batch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          teeth: selected,
          condition: condition.trim(),
          procedure: procedures.join(SERVICE_SEP),
          notes: notes.trim() || null,
          date,
          patientJshshir,
        }),
      });
      if (!r.ok) throw new Error(String(r.status));
      setSelected([]);
      await load();
    } catch {
      setErr("Saqlashda xatolik. Qayta urinib ko'ring.");
    } finally {
      setBusy(false);
    }
  }

  async function clearSelected() {
    const targets = selected.filter((t) => byTooth.has(t));
    if (targets.length === 0) { setSelected([]); return; }
    if (!confirm(`${targets.join(', ')} tishlar yozuvini o'chirasizmi?`)) return;
    setBusy(true); setErr('');
    try {
      const r = await fetch(`/api/dental-chart/${patientId}/clear`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ teeth: targets }),
      });
      if (!r.ok) throw new Error(String(r.status));
      setSelected([]);
      await load();
    } catch {
      setErr("O'chirishda xatolik.");
    } finally {
      setBusy(false);
    }
  }

  const recordList = [...rows].sort((a, b) => Number(a.tooth) - Number(b.tooth));

  return (
    <div className="tc-root">
      <section className="tc-card tc3d-card">
        <div className="tc-head">
          <div>
            <h3>3D tish kartasi {!canEdit && <span className="tc-badge">Faqat ko'rish</span>}</h3>
            <p>
              Jag' modelini sichqoncha bilan aylantirib, kerakli tishni bosing.
              {canEdit ? " Har bir bosish tishni tanlovga qo'shadi yoki olib tashlaydi." : ' Tishni bosib 360° tekshiruv oynasida ko‘rish mumkin.'}
            </p>
          </div>
          <div className="tc3d-head-legend">
            <span className="tc-legend"><i className="tc-dot tc-dot-sel" /> Tanlangan</span>
            <span className="tc-legend"><i className="tc-dot tc-dot-rec" /> Tashxis qo'yilgan</span>
          </div>
        </div>

        <div className="tc3d-workstation">
          <div className="tc3d-left">
            <div className="tc3d-arch">
              <Suspense fallback={<ViewerFallback label="3D jag' modeli yuklanmoqda…" height="100%" />}>
                <DentalArchViewport
                  dentition={dentition}
                  selectedFdi={selectedFdi}
                  hoveredFdi={hoveredFdi}
                  jawVisibility={jawVisibility}
                  gingivaMode={gingivaMode}
                  jawSeparation={jawSeparation}
                  customGlbRegistry={customGlbRegistry}
                  onSelectTooth={handleSelectTooth}
                  onHoverTooth={setHoveredFdi}
                  onChangeJawVisibility={setJawVisibility}
                  onChangeGingivaMode={setGingivaMode}
                  onChangeJawSeparation={setJawSeparation}
                />
              </Suspense>
            </div>

            <div className="tc3d-chart">
              <Suspense fallback={<ViewerFallback label="FDI tish kartasi yuklanmoqda…" height="150px" />}>
                <FdiToothChart
                  dentition={dentition}
                  selectedFdi={selectedFdi}
                  hoveredFdi={hoveredFdi}
                  customGlbRegistry={customGlbRegistry}
                  recordedFdi={recordedFdi}
                  recordedInfo={recordedInfo}
                  batchSelectedFdi={batchSelectedFdi}
                  onChangeDentition={changeDentition}
                  onSelectTooth={handleSelectTooth}
                  onHoverTooth={setHoveredFdi}
                />
              </Suspense>
            </div>
          </div>

          <div className="tc3d-right">
            <Suspense fallback={<ViewerFallback label="Tish tekshiruv oynasi yuklanmoqda…" height="100%" />}>
              <ToothInspectorViewport
                selectedFdi={selectedFdi}
                customGlbRegistry={customGlbRegistry}
                onImportCustomGlb={(fdi, model) =>
                  setCustomGlbRegistry((prev) => ({ ...prev, [fdi]: model }))
                }
                onResetCustomGlb={(fdi) =>
                  setCustomGlbRegistry((prev) => {
                    const next = { ...prev };
                    delete next[fdi];
                    return next;
                  })
                }
              />
            </Suspense>
          </div>
        </div>
      </section>

      <div className="tc-toolbar">
        <span className="tc-legend"><i className="tc-dot tc-dot-rec" /> Tashxis qo'yilgan</span>
        {canEdit && <span className="tc-legend"><i className="tc-dot tc-dot-sel" /> Tanlangan</span>}
        {canEdit && (
          <div className="tc-toolbar-actions">
            <button type="button" className="admin-btn admin-btn-ghost" onClick={selectAll}>
              Hammasini tanlash
            </button>
            {selected.length > 0 && (
              <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setSelected([])}>
                <X size={13} /> Tanlovni tozalash
              </button>
            )}
          </div>
        )}
      </div>

      {canEdit && selected.length > 0 && (
        <section className="tc-card tc-editor">
          <div className="tc-section-head">
            <h4>Tanlangan tishlar: {[...selected].sort((a, b) => Number(a) - Number(b)).join(', ')}</h4>
            <span className="tc-pill">{selected.length} ta</span>
          </div>

          <div className="tc-editor-body tc-editor-body-solo">
            <div className="tc-form">
              <label className="tc-field">
                <span>Tashxis</span>
                <input className="tc-input" type="text" value={condition} onChange={(e) => setCondition(e.target.value)} placeholder="Tashxisni yozing yoki tanlang" />
              </label>
              <div className="tc-chips">
                {COMMON_DIAGNOSES.map((d) => (
                  <button key={d} type="button" className={'tc-chip' + (condition === d ? ' is-on' : '')} onClick={() => setCondition(d)}>{d}</button>
                ))}
              </div>

              <div className="tc-field">
                <span>Xizmatlar <em>· stomatolog</em> {procedures.length > 0 && <em>({procedures.length} ta tanlandi)</em>}</span>
                <div className="tc-search">
                  <Search size={14} />
                  <input type="text" value={serviceQ} onChange={(e) => setServiceQ(e.target.value)} placeholder="Xizmat nomini qidirish..." />
                </div>
                <div className="tc-services">
                  {serviceList.length === 0 && (
                    <div className="tc-empty">
                      {stomatologServiceIds.size === 0
                        ? 'Stomatologga biriktirilgan xizmat yo‘q. «Xizmat biriktirish» bo‘limida qo‘shing.'
                        : 'Xizmat topilmadi'}
                    </div>
                  )}
                  {serviceList.map((s) => {
                    const on = procedures.includes(s.name);
                    return (
                      <button key={s.id} type="button" className={'tc-service' + (on ? ' is-on' : '')} onClick={() => toggleService(s.name)}>
                        <span>{s.name}</span>
                        {on && <Check size={14} />}
                      </button>
                    );
                  })}
                </div>
                {procedures.length > 0 && (
                  <div className="tc-chips">
                    {procedures.map((p) => (
                      <span key={p} className="tc-chip is-on">
                        {p}
                        <button type="button" aria-label={`${p} xizmatini olib tashlash`} onClick={() => toggleService(p)}><X size={11} /></button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="tc-two">
                <label className="tc-field">
                  <span>Izoh (ixtiyoriy)</span>
                  <input className="tc-input" type="text" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </label>
                <label className="tc-field">
                  <span>Sana</span>
                  <CalendarField className="tc-input" value={date} onChange={setDate} />
                </label>
              </div>
            </div>
          </div>

          {err && <div className="tc-error">{err}</div>}
          <div className="tc-editor-foot">
            <button type="button" className="tc-btn tc-btn-danger" onClick={clearSelected} disabled={busy}>
              <Trash2 size={14} /> Yozuvni o'chirish
            </button>
            <button type="button" className="tc-btn tc-btn-primary" onClick={save} disabled={busy || !condition.trim()}>
              <Check size={14} /> {busy ? 'Saqlanmoqda…' : 'Saqlash'}
            </button>
          </div>
        </section>
      )}

      <section className="tc-card tc-records">
        <div className="tc-section-head">
          <h4>Tish yozuvlari</h4>
          {recordList.length > 0 && <span className="tc-pill">{recordList.length} ta</span>}
        </div>
        {loading ? <div className="tc-empty">Yuklanmoqda…</div> : recordList.length === 0 ? (
          <div className="tc-empty">Tish yozuvi yo'q</div>
        ) : (
          <div className="tc-table-wrap">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>Tish</th>
                  <th>Tashxis</th>
                  <th>Xizmatlar</th>
                  <th>Izoh</th>
                  <th>Sana</th>
                </tr>
              </thead>
              <tbody>
                {recordList.map((r) => (
                  <tr key={r.id} className="is-clickable" onClick={() => pickRecord(r.tooth)}>
                    <td><strong>{r.tooth}</strong></td>
                    <td>{r.condition}</td>
                    <td>{r.procedure ? r.procedure.split(SERVICE_SEP).join(', ') : '—'}</td>
                    <td className="tc-muted">{r.notes || '—'}</td>
                    <td className="tc-muted">{r.date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
