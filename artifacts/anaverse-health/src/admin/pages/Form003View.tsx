import { useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import { trDoctorLabel, type Treatment } from '../clinicalData';
import { usePatients } from '../store';

/* ------------------------------------------------------------------ *
 * 003 — Bemorning tibbiy bayonnomasi (bir betli, SIRIUS STOMA DENT)
 * Ko'rish rejimi va chop etish rejimi — bir xil ko'rinish.
 * Har doim aniq 1 A4 sahifa: bo'lim chiziqlari bo'sh joyni to'ldiradi,
 * "Davolash shifokori" imzosi doim eng pastda turadi.
 * ------------------------------------------------------------------ */

const LINE_H = 28; // px — chiziqlar oralig'i va matn qator balandligi

// Hujjatning ichki ko'rinishi — ham modalda, ham chop etishda bir xil
export const DOC_CSS = `
  .f003-sheet { width: 210mm; height: 297mm; margin: 0 auto; padding: 14mm 16mm; overflow: hidden;
    background: #fff; color: #1a2340; font-family: 'Times New Roman', 'Liberation Serif', serif;
    display: flex; flex-direction: column; }
  .f003-brand { text-align: center; font-size: 15pt; font-weight: 700; letter-spacing: .4px; }
  .f003-rule { border: none; border-top: 2px solid #1a2340; margin: 5px 0 8px; }
  .f003-title { text-align: center; font-size: 13pt; font-weight: 700; margin: 2px 0 10px; }
  .f003-title u { text-decoration: none; border-bottom: 1px solid #1a2340; display: inline-block; min-width: 150px; padding: 0 6px; }
  .f003-fld { margin: 6px 0; font-size: 11.5pt; }
  .f003-fld b { font-weight: 700; }
  .f003-fld .u { text-decoration: none; border-bottom: 1px solid #1a2340; display: inline-block; min-width: 40px; padding: 0 4px; line-height: 1.5; }
  .f003-fld-row { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
  .f003-fld-row .u-flex { flex: 1; min-width: 160px; }

  /* O'rta qism — 3 bo'lim bo'sh joyni teng bo'lib to'ldiradi */
  .f003-mid { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; margin-top: 4px; }
  .f003-section { flex: 1 1 0; display: flex; flex-direction: column; min-height: 0; }
  .f003-sec { text-align: center; font-size: 12pt; font-weight: 700; margin: 6px 0 2px; flex: 0 0 auto; }
  .f003-sec-lines { flex: 1 1 auto; min-height: 0; overflow: hidden; padding: 0 2px;
    font-size: 11.5pt; line-height: ${LINE_H}px; white-space: pre-wrap; word-break: break-word;
    background-image: repeating-linear-gradient(to bottom, transparent 0, transparent ${LINE_H - 1}px, #1a2340 ${LINE_H - 1}px, #1a2340 ${LINE_H}px);
    background-position: 0 0; }

  /* Pastki qism — imzo doim eng pastda */
  .f003-foot-block { flex: 0 0 auto; }
  .f003-sign { display: flex; align-items: flex-end; gap: 10px; margin-top: 10px; font-size: 11.5pt; }
  .f003-sign .sg { flex: 1; text-align: center; }
  .f003-sign .sg .u { text-decoration: none; display: inline-block; width: 100%; border-bottom: 1px solid #1a2340; min-height: 18px; }
  .f003-sign .sg small { display: block; font-size: 9.5pt; color: #475569; margin-top: 2px; }
  .f003-foot { display: flex; justify-content: space-between; border-top: 1px solid #cbd5e1;
    padding-top: 4px; margin-top: 8px; font-size: 8.5pt; color: #64748b; font-style: italic; }
`;

// Chop etish uchun maxsus iframe — brauzer sarlavha/footerlarisiz, A4
export function printF003() {
  const src = document.getElementById('f003-print');
  if (!src) return;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html lang="uz"><head>
    <meta charset="utf-8" />
    <title>Tibbiy karta — Bemorning tibbiy bayonnomasi</title>
    <style>
      @page { size: A4 portrait; margin: 0; }
      *, *::before, *::after { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .f003-sheet { margin: 0 auto; }
      ${DOC_CSS}
    </style>
  </head><body>${src.outerHTML}</body></html>`);
  doc.close();
  const run = () => {
    try { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); }
    finally { setTimeout(() => iframe.remove(), 1500); }
  };
  if (doc.readyState === 'complete') setTimeout(run, 300);
  else iframe.onload = () => setTimeout(run, 300);
}

type Props = { treatment: Treatment; onClose: () => void };

// 003 bayonnoma varaqasining ichki qismi (modalsiz) — tabli ko'ruvchida ham qayta ishlatiladi.
export function Form003Sheet({ treatment: t }: { treatment: Treatment }) {
  const patients = usePatients();
  const patient = patients.find((p) => (t.patientId && p.id === t.patientId)) ?? patients.find((p) => p.fullName === t.patient);

  const fullName = patient?.fullName || t.patient || '';
  const gender = patient?.gender === 'erkak' ? 'Erkak' : patient?.gender === 'ayol' ? 'Ayol' : '';
  const bYY = patient?.birthDate?.slice(0, 4) ?? '';
  const bMM = patient?.birthDate?.slice(5, 7) ?? '';
  const bDD = patient?.birthDate?.slice(8, 10) ?? '';
  const addr = [patient?.region, patient?.district, patient?.address].filter(Boolean).join(', ');
  const workplace = t.workplace || '';
  const dxExam = [t.diagnosis, t.examPlan].filter(Boolean).join('\n');

  return (
    <div id="f003-print" className="f003-sheet" style={{ boxShadow: '0 2px 14px rgba(15,23,42,.14)' }}>
      <div className="f003-brand">SIRIUS STOMA DENT DIAGNOSTIKA MARKAZI</div>
      <hr className="f003-rule" />
      <div className="f003-title">BEMORNING TIBBIY BAYONNOMASI № <u>{t.id}</u></div>
      <div className="f003-fld f003-fld-row"><b>1. Familiyasi, ismi, otasining ismi:</b> <span className="u u-flex">{fullName || ' '}</span></div>
      <div className="f003-fld f003-fld-row">
        <b>2. Jinsi:</b> <span className="u" style={{ minWidth: 110 }}>{gender || ' '}</span>
        <b style={{ marginLeft: 10 }}>3. Tug‘ilgan sana: kun</b> <span className="u" style={{ minWidth: 46 }}>{bDD || ' '}</span>
        <b>oy</b> <span className="u" style={{ minWidth: 58 }}>{bMM || ' '}</span>
        <b>yil</b> <span className="u" style={{ minWidth: 68 }}>{bYY || ' '}</span>
      </div>
      <div className="f003-fld f003-fld-row"><b>4. Doimiy yashash joyi:</b> <span className="u u-flex">{addr || ' '}</span></div>
      <div className="f003-fld f003-fld-row"><b>5. Ish joyi, kasbi, lavozimi:</b> <span className="u u-flex">{workplace || ' '}</span></div>
      <div className="f003-fld f003-fld-row">
        <b>6. Nogironlikning turi va guruhi:</b> <span className="u u-flex">{t.disabilityType || ' '}</span>
        <b style={{ marginLeft: 8 }}>Urush nogironi:</b> <span className="u" style={{ minWidth: 90 }}>{t.warVeteran || ' '}</span>
      </div>
      <div className="f003-mid">
        <div className="f003-section">
          <div className="f003-sec">SHIKOYATLAR VA KASALLIK TARIXI</div>
          <div className="f003-sec-lines">{t.complaints || ''}</div>
        </div>
        <div className="f003-section">
          <div className="f003-sec">TASHXIS VA TEKSHIRISH REJASI</div>
          <div className="f003-sec-lines">{dxExam}</div>
        </div>
        <div className="f003-section">
          <div className="f003-sec">DAVOLASH REJASI</div>
          <div className="f003-sec-lines">{t.treatmentPlan || ''}</div>
        </div>
      </div>
      <div className="f003-foot-block">
        <div className="f003-sign">
          <b>Davolash shifokori:</b>
          <div className="sg"><span className="u">{trDoctorLabel(t) || ' '}</span><small>F.I.O.</small></div>
          <div className="sg" style={{ maxWidth: 160 }}><span className="u">{' '}</span><small>imzosi</small></div>
        </div>
        <div className="f003-foot">
          <span>SIRIUS STOMA DENT — Bemorning tibbiy bayonnomasi</span>
          <span>Sana: {t.date}</span>
        </div>
      </div>
    </div>
  );
}

export function Form003View({ treatment: t, onClose }: Props) {
  const patients = usePatients();
  // Bemor ma'lumotlari bemorlar jadvalidan to'liq olinadi (avval ID, keyin ism bo'yicha)
  const patient = patients.find((p) => (t.patientId && p.id === t.patientId)) ?? patients.find((p) => p.fullName === t.patient);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const fullName = patient?.fullName || t.patient || '';
  const gender = patient?.gender === 'erkak' ? 'Erkak' : patient?.gender === 'ayol' ? 'Ayol' : '';
  const bYY = patient?.birthDate?.slice(0, 4) ?? '';
  const bMM = patient?.birthDate?.slice(5, 7) ?? '';
  const bDD = patient?.birthDate?.slice(8, 10) ?? '';
  const addr = [patient?.region, patient?.district, patient?.address].filter(Boolean).join(', ');
  const workplace = t.workplace || '';
  const dxExam = [t.diagnosis, t.examPlan].filter(Boolean).join('\n');

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <style>{DOC_CSS}</style>
      <div className="f003-modal" onClick={(e) => e.stopPropagation()}>
        <div className="f003-head">
          <h2>Tibbiy karta</h2>
          <div className="f003-head-actions">
            <button className="admin-btn admin-btn-ghost" onClick={() => printF003()}>
              <Printer size={14} /> Chop etish / PDF
            </button>
            <button className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
          </div>
        </div>

        <div className="f003-body" style={{ overflow: 'auto', background: '#eef2f7', padding: 16 }}>
          <div id="f003-print" className="f003-sheet" style={{ boxShadow: '0 2px 14px rgba(15,23,42,.14)' }}>
            {/* Sarlavha va bemor bandlari */}
            <div className="f003-brand">SIRIUS STOMA DENT DIAGNOSTIKA MARKAZI</div>
            <hr className="f003-rule" />
            <div className="f003-title">BEMORNING TIBBIY BAYONNOMASI № <u>{t.id}</u></div>

            <div className="f003-fld f003-fld-row"><b>1. Familiyasi, ismi, otasining ismi:</b> <span className="u u-flex">{fullName || ' '}</span></div>
            <div className="f003-fld f003-fld-row">
              <b>2. Jinsi:</b> <span className="u" style={{ minWidth: 110 }}>{gender || ' '}</span>
              <b style={{ marginLeft: 10 }}>3. Tug‘ilgan sana: kun</b> <span className="u" style={{ minWidth: 46 }}>{bDD || ' '}</span>
              <b>oy</b> <span className="u" style={{ minWidth: 58 }}>{bMM || ' '}</span>
              <b>yil</b> <span className="u" style={{ minWidth: 68 }}>{bYY || ' '}</span>
            </div>
            <div className="f003-fld f003-fld-row"><b>4. Doimiy yashash joyi:</b> <span className="u u-flex">{addr || ' '}</span></div>
            <div className="f003-fld f003-fld-row"><b>5. Ish joyi, kasbi, lavozimi:</b> <span className="u u-flex">{workplace || ' '}</span></div>
            <div className="f003-fld f003-fld-row">
              <b>6. Nogironlikning turi va guruhi:</b> <span className="u u-flex">{t.disabilityType || ' '}</span>
              <b style={{ marginLeft: 8 }}>Urush nogironi:</b> <span className="u" style={{ minWidth: 90 }}>{t.warVeteran || ' '}</span>
            </div>

            {/* O'rta — 3 bo'lim bo'sh joyni to'ldiradi */}
            <div className="f003-mid">
              <div className="f003-section">
                <div className="f003-sec">SHIKOYATLAR VA KASALLIK TARIXI</div>
                <div className="f003-sec-lines">{t.complaints || ''}</div>
              </div>
              <div className="f003-section">
                <div className="f003-sec">TASHXIS VA TEKSHIRISH REJASI</div>
                <div className="f003-sec-lines">{dxExam}</div>
              </div>
              <div className="f003-section">
                <div className="f003-sec">DAVOLASH REJASI</div>
                <div className="f003-sec-lines">{t.treatmentPlan || ''}</div>
              </div>
            </div>

            {/* Pastki — imzo doim eng pastda */}
            <div className="f003-foot-block">
              <div className="f003-sign">
                <b>Davolash shifokori:</b>
                <div className="sg"><span className="u">{t.doctor || ' '}</span><small>F.I.O.</small></div>
                <div className="sg" style={{ maxWidth: 160 }}><span className="u">{' '}</span><small>imzosi</small></div>
              </div>
              <div className="f003-foot">
                <span>SIRIUS STOMA DENT — Bemorning tibbiy bayonnomasi</span>
                <span>Sana: {t.date}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
