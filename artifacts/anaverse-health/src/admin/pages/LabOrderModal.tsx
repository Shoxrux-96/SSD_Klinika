import { useMemo, useState } from 'react';
import { FlaskConical, X } from 'lucide-react';
import { usePatients, useServices, useServiceCategories } from '../store';
import { createLabOrder } from '../labOrdersStore';

const fmtSom = (n: number) => new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";

// Qabulda xizmat tanlash: laborant bemor uchun laboratoriya xizmatini tanlaydi.
// Narx katalogdan olinadi; yaratilgach buyurtma kassaga "to'lov kutilmoqda" bo'lib tushadi.
export function LabOrderModal({ onClose, onCreated }: { onClose: () => void; onCreated?: () => void }) {
  const patients = usePatients();
  const services = useServices();
  const categories = useServiceCategories();
  const [patientName, setPatientName] = useState('');
  const [patientId, setPatientId] = useState<string | undefined>(undefined);
  const [serviceId, setServiceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const labCatIds = useMemo(
    () => new Set(categories.filter((c) => /lab/i.test(c.name ?? '')).map((c) => c.id)),
    [categories],
  );
  const labServices = useMemo(
    () => services.filter((s) => !s.archived && labCatIds.has(s.categoryId ?? '')),
    [services, labCatIds],
  );
  const suggestions = useMemo(() => {
    const q = patientName.trim().toLowerCase();
    if (!q || patientId) return [];
    return patients.filter((p) => p.fullName.toLowerCase().includes(q)).slice(0, 8);
  }, [patientName, patientId, patients]);
  const picked = labServices.find((s) => s.id === serviceId);
  const canSave = !!serviceId && patientName.trim().length > 1 && !busy;

  async function save() {
    if (!canSave) return;
    setBusy(true); setErr('');
    try {
      await createLabOrder({ patientId, patientName: patientName.trim(), serviceId });
      onCreated?.();
      onClose();
    } catch (e: any) {
      setErr(e?.message || 'Saqlashda xatolik');
    } finally { setBusy(false); }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }} onClick={() => !busy && onClose()}>
      <div style={{ position: 'relative', background: '#fff', borderRadius: 16, width: '100%', maxWidth: 460, padding: 22, boxShadow: '0 20px 50px rgba(0,0,0,.25)' }} onClick={(e) => e.stopPropagation()}>
        <button aria-label="Yopish" disabled={busy} onClick={onClose} style={{ position: 'absolute', top: 12, right: 12, background: '#f1f5f9', border: 'none', borderRadius: 8, width: 30, height: 30, cursor: 'pointer' }}><X size={15} /></button>
        <h3 style={{ margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}><FlaskConical size={18} /> Xizmat bo'yicha tahlil</h3>
        <p style={{ margin: '0 0 14px', fontSize: 13, color: '#64748b' }}>Bemor uchun laboratoriya xizmatini tanlang. Tahlil kassada to'lov qilingandan keyin boshlanadi.</p>

        <label className="tw-label" style={{ display: 'block', marginBottom: 12, position: 'relative' }}>
          <span>Bemor</span>
          <input type="text" value={patientName} placeholder="Bemor ismi..."
            onChange={(e) => { setPatientName(e.target.value); setPatientId(undefined); }} />
          {suggestions.length > 0 && (
            <ul style={{ position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 5, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, margin: 0, padding: 4, listStyle: 'none', maxHeight: 200, overflow: 'auto' }}>
              {suggestions.map((p) => (
                <li key={p.id} onClick={() => { setPatientName(p.fullName); setPatientId(p.id); }}
                  style={{ padding: '6px 8px', cursor: 'pointer', borderRadius: 6 }}>{p.fullName}</li>
              ))}
            </ul>
          )}
        </label>

        <label className="tw-label" style={{ display: 'block', marginBottom: 12 }}>
          <span>Laboratoriya xizmati</span>
          <select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">— tanlang —</option>
            {labServices.map((s) => <option key={s.id} value={s.id}>{s.name} — {fmtSom(s.price)}</option>)}
          </select>
        </label>

        {labServices.length === 0 && (
          <div style={{ fontSize: 12.5, color: '#b45309', marginBottom: 10 }}>Laboratoriya xizmatlari topilmadi. Admin «Xizmatlar» bo'limida laboratoriya kategoriyasiga xizmat qo'shsin.</div>
        )}

        {picked && (
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: '#475569' }}>To'lov summasi</span>
            <strong style={{ fontSize: 16 }}>{fmtSom(picked.price)}</strong>
          </div>
        )}

        {err && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 8, padding: '8px 10px', fontSize: 12.5, marginBottom: 10 }}>{err}</div>}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button className="admin-btn admin-btn-ghost" disabled={busy} onClick={onClose}>Bekor qilish</button>
          <button className="admin-btn admin-btn-primary" disabled={!canSave} onClick={save}>{busy ? 'Saqlanmoqda…' : 'Qabulga yozish'}</button>
        </div>
      </div>
    </div>
  );
}
