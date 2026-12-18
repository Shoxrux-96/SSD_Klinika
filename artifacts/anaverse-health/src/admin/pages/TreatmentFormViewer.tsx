import { useEffect, useState } from 'react';
import { Printer, X, FileText, Smile as ToothIcon } from 'lucide-react';
import { trDoctorLabel, type Treatment } from '../clinicalData';
import { usePatients } from '../store';
import { DOC_CSS, printF003, Form003Sheet } from './Form003View';

/* Admin davolash tarixida ikkala rol formasini tanlab ko'rish:
 *  - "003 Bayonnoma"  → shifokor/umumiy tibbiy karta (Form003Sheet)
 *  - "Stomatolog"     → tish kartasi (tanlangan tishlar + stomatologik bandlar)
 */

type FormTab = 'f003' | 'stom';

// Stomatolog tish kartasi varaqasi — f003 uslubida, tish bandlari bilan.
export function StomatologSheet({ treatment: t }: { treatment: Treatment }) {
  const patients = usePatients();
  const patient = patients.find((p) => (t.patientId && p.id === t.patientId)) ?? patients.find((p) => p.fullName === t.patient);
  const fullName = patient?.fullName || t.patient || '';
  const gender = patient?.gender === 'erkak' ? 'Erkak' : patient?.gender === 'ayol' ? 'Ayol' : '';
  const birth = patient?.birthDate || '';
  const addr = [patient?.region, patient?.district, patient?.address].filter(Boolean).join(', ');
  const teeth = (t.teeth ?? []).filter(Boolean);

  return (
    <div id="f003-print" className="f003-sheet" style={{ boxShadow: '0 2px 14px rgba(15,23,42,.14)' }}>
      <div className="f003-brand">SIRIUS STOMA DENT DIAGNOSTIKA MARKAZI</div>
      <hr className="f003-rule" />
      <div className="f003-title">STOMATOLOGIK DAVOLASH KARTASI № <u>{t.id}</u></div>

      <div className="f003-fld f003-fld-row"><b>F.I.O.:</b> <span className="u u-flex">{fullName || ' '}</span></div>
      <div className="f003-fld f003-fld-row">
        <b>Jinsi:</b> <span className="u" style={{ minWidth: 90 }}>{gender || ' '}</span>
        <b style={{ marginLeft: 10 }}>Tug‘ilgan sana:</b> <span className="u" style={{ minWidth: 120 }}>{birth || ' '}</span>
      </div>
      <div className="f003-fld f003-fld-row"><b>Manzil:</b> <span className="u u-flex">{addr || ' '}</span></div>
      <div className="f003-fld f003-fld-row"><b>Shifokor (stomatolog):</b> <span className="u u-flex">{trDoctorLabel(t) || ' '}</span>
        <b style={{ marginLeft: 8 }}>Sana:</b> <span className="u" style={{ minWidth: 100 }}>{t.date || ' '}</span></div>

      {/* Tanlangan tishlar */}
      <div className="f003-sec" style={{ marginTop: 10 }}>TANLANGAN TISHLAR (FDI)</div>
      {teeth.length > 0 ? (
        <div className="stom-teeth">
          {teeth.map((n) => <span key={n} className="stom-tooth">{n}</span>)}
        </div>
      ) : (
        <div style={{ textAlign: 'center', color: '#64748b', fontSize: '11pt', padding: '6px 0' }}>Tish tanlanmagan</div>
      )}

      {/* Stomatologik bandlar */}
      <div className="f003-mid" style={{ marginTop: 6 }}>
        <div className="f003-section">
          <div className="f003-sec">SHIKOYATLAR</div>
          <div className="f003-sec-lines">{t.complaints || ''}</div>
        </div>
        <div className="f003-section">
          <div className="f003-sec">TASHXIS</div>
          <div className="f003-sec-lines">{t.diagnosis || ''}</div>
        </div>
        <div className="f003-section">
          <div className="f003-sec">DAVOLASH USULI</div>
          <div className="f003-sec-lines">{t.methods || ''}</div>
        </div>
        <div className="f003-section">
          <div className="f003-sec">DAVOLASH REJASI VA TAVSIYA</div>
          <div className="f003-sec-lines">{[t.treatmentPlan, t.advice].filter(Boolean).join('\n')}</div>
        </div>
      </div>

      <div className="f003-foot-block">
        <div className="f003-sign">
          <b>Stomatolog:</b>
          <div className="sg"><span className="u">{trDoctorLabel(t) || ' '}</span><small>F.I.O.</small></div>
          <div className="sg" style={{ maxWidth: 160 }}><span className="u">{' '}</span><small>imzosi</small></div>
        </div>
        <div className="f003-foot">
          <span>SIRIUS STOMA DENT — Stomatologik davolash kartasi</span>
          <span>Sana: {t.date}</span>
        </div>
      </div>
    </div>
  );
}

const EXTRA_CSS = `
.stom-teeth { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; padding: 6px 0 2px; }
.stom-tooth { display: inline-flex; align-items: center; gap: 4px; border: 1px solid #1a2340; border-radius: 6px; padding: 2px 9px; font-size: 11pt; font-weight: 600; }
.tfv-tabs { display: inline-flex; gap: 4px; background: #eef2f7; padding: 4px; border-radius: 10px; }
.tfv-tab { background: transparent; border: 0; padding: 7px 14px; border-radius: 7px; font-size: 13px; font-weight: 600; color: #64748b; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.tfv-tab.is-active { background: #fff; color: #4f46e5; box-shadow: 0 1px 4px -1px rgba(0,0,0,.15); }
`;

export function TreatmentFormViewer({ treatment: t, onClose, defaultTab = 'f003' }: {
  treatment: Treatment;
  onClose: () => void;
  defaultTab?: FormTab;
}) {
  const [tab, setTab] = useState<FormTab>(defaultTab);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <style>{DOC_CSS + EXTRA_CSS}</style>
      <div className="f003-modal" onClick={(e) => e.stopPropagation()}>
        <div className="f003-head">
          <div className="tfv-tabs">
            <button className={`tfv-tab ${tab === 'f003' ? 'is-active' : ''}`} onClick={() => setTab('f003')}>
              <FileText size={14} /> 003 Bayonnoma
            </button>
            <button className={`tfv-tab ${tab === 'stom' ? 'is-active' : ''}`} onClick={() => setTab('stom')}>
              <ToothIcon size={14} /> Stomatolog (tish kartasi)
            </button>
          </div>
          <div className="f003-head-actions">
            <button className="admin-btn admin-btn-ghost" onClick={() => printF003()}>
              <Printer size={14} /> Chop etish / PDF
            </button>
            <button className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
          </div>
        </div>
        <div className="f003-body" style={{ overflow: 'auto', background: '#eef2f7', padding: 16 }}>
          {tab === 'f003' ? <Form003Sheet treatment={t} /> : <StomatologSheet treatment={t} />}
        </div>
      </div>
    </div>
  );
}
