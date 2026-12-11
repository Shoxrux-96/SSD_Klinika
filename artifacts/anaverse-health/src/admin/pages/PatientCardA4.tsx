// ===========================================================================
// BEMOR TIBBIY KARTASI — A4 (.pdf) KO'RINISHI
// ===========================================================================
// Bemorning BARCHA tashriflari sana bo'yicha (eskidan yangiga) ketma-ket
// joylashadi: har bir tashrif shikoyat, tashxis, davolash rejasi va shu
// tashrifda foydalanilgan xizmatlar (to'liq nomi + soni) bilan yoziladi.
// Karta CHEKSIZ davom etadi — yangi tashrif qo'shilsa, u avtomatik keyingi
// qatordan/bo'limdan boshlanadi va brauzer sahifalarga o'zi bo'ladi.
//
// PDF: hujjat alohida iframe ichida (sahifa uslublaridan butunlay ajralgan)
// yasaladi va brauzerning "Chop etish → PDF sifatida saqlash" oynasi orqali
// A4 .pdf ga saqlanadi.
// ===========================================================================
import { useEffect, useMemo, useRef } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { useServices, type Patient } from '../store';
import {
  useTreatments, useLabTests, usePrescriptions, labTestDate,
  type LabTestRecord, type Prescription, type Treatment,
} from '../clinicalData';
import { servicePriceSom } from '../earnings';

/* ------------------------------------------------------------------ */
/* Ma'lumot yig'ish                                                    */
/* ------------------------------------------------------------------ */

export type CardServiceLine = { name: string; qty: number; price: number; amount: number; kind: 'service' | 'lab' | 'tech' };

export type CardVisit = {
  date: string;
  doctors: string[];
  complaints: string;
  diagnosis: string;
  treatmentPlan: string;
  examPlan: string;
  methods: string;
  advice: string;
  note: string;
  teeth: string[];
  services: CardServiceLine[];
  labs: Array<{ name: string; doctor?: string; results: Array<[string, string]> }>;
  prescriptions: string[];
  total: number;
};

const normJshshir = (v?: string | null) => (v ?? '').replace(/\s+/g, '').toUpperCase();

function joinUniqLines(parts: Array<string | undefined>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = (p ?? '').trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.join('\n');
}

/** Yozuv shu bemorga tegishlimi — patientId → JSHSHIR → ism bo'yicha. */
function makeBelongs(patient: Patient) {
  const myJshshir = normJshshir(patient.jshshir);
  const myName = patient.fullName.trim().toLowerCase();
  return (rec: { patientId?: string; patientJshshir?: string; patient?: string; patientName?: string }) => {
    if (rec.patientId && rec.patientId === patient.id) return true;
    if (myJshshir && rec.patientJshshir && normJshshir(rec.patientJshshir) === myJshshir) return true;
    const legacy = (rec.patient ?? rec.patientName ?? '').trim().toLowerCase();
    return !!legacy && legacy === myName;
  };
}

/**
 * Tashriflarni sana bo'yicha O'SISH tartibida qaytaradi (birinchi tashrif —
 * birinchi bo'lim). Shu tartib kartani "cheksiz davom etadigan" qiladi.
 */
export function buildCardVisits(
  patient: Patient,
  treatments: Treatment[],
  labTests: LabTestRecord[],
  prescriptions: Prescription[],
  priceOf: (name: string) => number,
): CardVisit[] {
  const belongs = makeBelongs(patient);
  const map = new Map<string, CardVisit>();
  const ensure = (date: string): CardVisit => {
    let v = map.get(date);
    if (!v) {
      v = {
        date, doctors: [], complaints: '', diagnosis: '', treatmentPlan: '',
        examPlan: '', methods: '', advice: '', note: '', teeth: [],
        services: [], labs: [], prescriptions: [], total: 0,
      };
      map.set(date, v);
    }
    return v;
  };

  // --- Davolash yozuvlari ---
  const myTreatments = treatments.filter(belongs).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  const byDate = new Map<string, Treatment[]>();
  for (const t of myTreatments) {
    const d = t.date ?? '';
    if (!d) continue;
    byDate.set(d, [...(byDate.get(d) ?? []), t]);
  }
  for (const [date, list] of byDate) {
    const v = ensure(date);
    v.complaints = joinUniqLines(list.map((t) => t.complaints));
    v.diagnosis = joinUniqLines(list.map((t) => t.diagnosis));
    v.treatmentPlan = joinUniqLines(list.map((t) => t.treatmentPlan));
    v.examPlan = joinUniqLines(list.map((t) => t.examPlan));
    v.methods = joinUniqLines(list.map((t) => t.methods));
    v.advice = joinUniqLines(list.map((t) => t.advice));
    v.note = joinUniqLines(list.map((t) => t.doctorNote));
    for (const t of list) {
      if (t.doctor && !v.doctors.includes(t.doctor)) v.doctors.push(t.doctor);
      for (const tooth of (t.teeth ?? [])) if (!v.teeth.includes(tooth)) v.teeth.push(tooth);
      // Xizmatlar: to'liq nomi + soni (bir nomdan bir nechta bo'lsa — jamlanadi)
      const names = (t.services && t.services.length > 0) ? t.services : (t.service ? [t.service] : []);
      for (const name of names) {
        const clean = (name ?? '').trim();
        if (!clean) continue;
        const exist = v.services.find((x) => x.name === clean && x.kind === 'service');
        if (exist) { exist.qty += 1; exist.amount = exist.qty * exist.price; continue; }
        const price = priceOf(clean);
        v.services.push({ name: clean, qty: 1, price, amount: price, kind: 'service' });
      }
      // Texnik buyurtmalar — xizmat sifatida ko'rsatiladi
      for (const it of (t.techOrderItems ?? [])) {
        const clean = (it?.name ?? '').trim();
        if (!clean) continue;
        const qty = Number(it?.qty) || 1;
        const exist = v.services.find((x) => x.name === clean && x.kind === 'tech');
        if (exist) { exist.qty += qty; exist.amount = exist.qty * exist.price; continue; }
        v.services.push({ name: clean, qty, price: 0, amount: 0, kind: 'tech' });
      }
    }
  }

  // --- Laboratoriya ---
  for (const l of labTests) {
    if (!belongs(l)) continue;
    const d = labTestDate(l);
    if (!d) continue;
    const v = ensure(d);
    if (l.labDoctor && !v.doctors.includes(l.labDoctor)) v.doctors.push(l.labDoctor);
    v.labs.push({
      name: l.testType,
      doctor: l.laborant ?? l.labDoctor,
      results: Object.entries(l.results ?? {}).filter(([, val]) => (val ?? '').trim()) as Array<[string, string]>,
    });
    const price = Number(l.price) || priceOf(l.testType);
    const exist = v.services.find((x) => x.name === l.testType && x.kind === 'lab');
    if (exist) { exist.qty += 1; exist.amount = exist.qty * exist.price; }
    else v.services.push({ name: l.testType, qty: 1, price, amount: price, kind: 'lab' });
  }

  // --- Retseptlar ---
  for (const p of prescriptions) {
    if (!belongs(p)) continue;
    if (!p.date) continue;
    const v = ensure(p.date);
    if (p.doctor && !v.doctors.includes(p.doctor)) v.doctors.push(p.doctor);
    if (p.meds && !v.prescriptions.includes(p.meds)) v.prescriptions.push(p.meds);
  }

  const out = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const v of out) v.total = v.services.reduce((s, x) => s + x.amount, 0);
  return out;
}

/* ------------------------------------------------------------------ */
/* HTML hujjat                                                         */
/* ------------------------------------------------------------------ */

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function nl2br(v: unknown): string { return esc(v).replace(/\n/g, '<br/>'); }
function money(n: number): string { return `${Math.round(n).toLocaleString('ru-RU')}` ; }
function fmtDay(ymd: string): string {
  const [y, m, d] = (ymd ?? '').split('-');
  return y && m && d ? `${d}.${m}.${y}` : (ymd ?? '—');
}
function ageFrom(birth?: string): string {
  if (!birth) return '—';
  const b = new Date(birth);
  if (Number.isNaN(b.getTime())) return '—';
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) a--;
  return `${a} yosh`;
}

const KIND_LABEL: Record<CardServiceLine['kind'], string> = {
  service: '', lab: 'laboratoriya', tech: 'texnik ish',
};

export function buildCardHtml(patient: Patient, visits: CardVisit[], clinicName = 'SSD Klinika'): string {
  const cardNo = patient.jshshir || patient.id.slice(0, 8).toUpperCase();
  const firstVisit = visits[0]?.date;
  const lastVisit = visits[visits.length - 1]?.date;
  const grandTotal = visits.reduce((s, v) => s + v.total, 0);

  // Barcha tashriflar bo'yicha xizmatlar jamlanmasi
  const allMap = new Map<string, CardServiceLine>();
  for (const v of visits) {
    for (const s of v.services) {
      const key = `${s.kind}|${s.name}`;
      const cur = allMap.get(key);
      if (cur) { cur.qty += s.qty; cur.amount += s.amount; }
      else allMap.set(key, { ...s });
    }
  }
  const allServices = [...allMap.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount);

  const infoRows: Array<[string, string]> = [
    ['F.I.Sh.', patient.fullName],
    ['Karta raqami', cardNo],
    ["Tug'ilgan sana", patient.birthDate ? `${fmtDay(patient.birthDate)} (${ageFrom(patient.birthDate)})` : '—'],
    ['Jinsi', patient.gender === 'erkak' ? 'Erkak' : patient.gender === 'ayol' ? 'Ayol' : '—'],
    ['JSHSHIR', patient.jshshir || '—'],
    ['Telefon', patient.phone || '—'],
    ['Manzil', [patient.region, patient.district, patient.mahalla, patient.address].filter(Boolean).join(', ') || '—'],
    ['Birinchi tashrif', firstVisit ? fmtDay(firstVisit) : '—'],
    ['Oxirgi tashrif', lastVisit ? fmtDay(lastVisit) : '—'],
    ['Tashriflar soni', `${visits.length} ta`],
  ];

  const field = (label: string, value: string) => value.trim()
    ? `<div class="fld"><span class="fld-l">${esc(label)}</span><div class="fld-v">${nl2br(value)}</div></div>`
    : '';

  const servicesTable = (lines: CardServiceLine[]) => lines.length === 0
    ? '<p class="muted">Xizmat yozilmagan.</p>'
    : `<table class="tbl">
        <thead><tr>
          <th style="width:28px">№</th><th>Xizmat nomi (to'liq)</th>
          <th style="width:52px" class="r">Soni</th>
          <th style="width:88px" class="r">Narxi</th>
          <th style="width:96px" class="r">Summa</th>
        </tr></thead>
        <tbody>
          ${lines.map((s, i) => `<tr>
            <td>${i + 1}</td>
            <td>${esc(s.name)}${KIND_LABEL[s.kind] ? ` <i class="tag">${esc(KIND_LABEL[s.kind])}</i>` : ''}</td>
            <td class="r">${s.qty}</td>
            <td class="r">${s.price > 0 ? money(s.price) : '—'}</td>
            <td class="r">${s.amount > 0 ? money(s.amount) : '—'}</td>
          </tr>`).join('')}
        </tbody>
        <tfoot><tr>
          <th colspan="2">Jami</th>
          <th class="r">${lines.reduce((s, x) => s + x.qty, 0)}</th>
          <th></th>
          <th class="r">${money(lines.reduce((s, x) => s + x.amount, 0))}</th>
        </tr></tfoot>
      </table>`;

  const visitBlocks = visits.map((v, idx) => `
    <section class="visit">
      <div class="visit-head">
        <h3>Tashrif № ${idx + 1} — ${fmtDay(v.date)}</h3>
        <span>${v.doctors.length ? esc(v.doctors.join(', ')) : 'Shifokor ko’rsatilmagan'}</span>
      </div>
      ${field('Shikoyatlar', v.complaints)}
      ${field('Tashxis', v.diagnosis)}
      ${field('Davolash rejasi', v.treatmentPlan)}
      ${field("Ko'rik / tekshiruv rejasi", v.examPlan)}
      ${field('Davolash usullari', v.methods)}
      ${field('Tavsiya va maslahatlar', v.advice)}
      ${v.teeth.length ? field('Tishlar (FDI)', v.teeth.join(', ')) : ''}
      ${field('Shifokor izohi', v.note)}
      <div class="sub">Shu tashrifda foydalanilgan xizmatlar</div>
      ${servicesTable(v.services)}
      ${v.labs.length ? `<div class="sub">Laboratoriya natijalari</div>
        ${v.labs.map((l) => `<div class="lab">
          <b>${esc(l.name)}</b>${l.doctor ? ` <span class="muted">— ${esc(l.doctor)}</span>` : ''}
          ${l.results.length ? `<table class="tbl tbl-sm"><tbody>${l.results.map(([k, val]) => `<tr><td>${esc(k)}</td><td class="r">${esc(val)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Natija kiritilmagan.</p>'}
        </div>`).join('')}` : ''}
      ${v.prescriptions.length ? `<div class="sub">Retseptlar</div><ul class="rx">${v.prescriptions.map((r) => `<li>${nl2br(r)}</li>`).join('')}</ul>` : ''}
    </section>`).join('');

  const journalRows = visits.map((v, i) => `<tr>
      <td>${i + 1}</td>
      <td>${fmtDay(v.date)}</td>
      <td>${esc(v.doctors.join(', ')) || '—'}</td>
      <td>${esc((v.diagnosis || '—').replace(/\n/g, '; '))}</td>
      <td>${esc(v.services.map((s) => `${s.name} (${s.qty})`).join('; ')) || '—'}</td>
      <td class="r">${v.services.reduce((s, x) => s + x.qty, 0)}</td>
      <td class="r">${v.total > 0 ? money(v.total) : '—'}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="uz"><head><meta charset="utf-8"/>
<title>Tibbiy karta — ${esc(patient.fullName)}</title>
<style>
  @page { size: A4 portrait; margin: 13mm 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Times New Roman", Georgia, serif; font-size: 11pt; color: #111; background: #fff; }
  .doc { width: 186mm; margin: 0 auto; padding: 4mm 0 10mm; }
  h1 { font-size: 15pt; text-align: center; margin: 0 0 2mm; text-transform: uppercase; letter-spacing: .4px; }
  .clinic { text-align: center; font-size: 10pt; border-bottom: 2px solid #111; padding-bottom: 2mm; margin-bottom: 3mm; }
  .clinic b { font-size: 13pt; display: block; letter-spacing: .5px; }
  h2 { font-size: 11.5pt; margin: 6mm 0 2mm; padding-bottom: 1mm; border-bottom: 1px solid #333; text-transform: uppercase;
       page-break-after: avoid; break-after: avoid; }
  h3 { font-size: 11pt; margin: 0; }
  .info { width: 100%; border-collapse: collapse; }
  .info td { border: 1px solid #999; padding: 1.4mm 2mm; vertical-align: top; }
  .info td.k { width: 34mm; background: #f2f4f7; font-weight: bold; }
  .tbl { width: 100%; border-collapse: collapse; margin: 1.5mm 0 3mm; font-size: 10pt; }
  .tbl th, .tbl td { border: 1px solid #999; padding: 1.2mm 2mm; text-align: left; vertical-align: top; }
  .tbl thead th { background: #e9edf3; font-size: 9.5pt; }
  .tbl tfoot th { background: #f6f7f9; }
  .tbl-sm { font-size: 9.5pt; margin: 1mm 0 2mm; }
  .r { text-align: right; }
  .visit { border: 1px solid #999; border-left: 3px solid #111; padding: 2.5mm 3mm; margin-bottom: 3.5mm; page-break-inside: avoid; break-inside: avoid; }
  .visit-head { display: flex; justify-content: space-between; align-items: baseline; gap: 4mm; border-bottom: 1px dashed #999; padding-bottom: 1.2mm; margin-bottom: 1.8mm; }
  .visit-head span { font-size: 9.5pt; font-style: italic; }
  .fld { margin-bottom: 1.4mm; }
  .fld-l { display: inline-block; min-width: 42mm; font-weight: bold; font-size: 10pt; }
  .fld-v { display: inline; font-size: 10.5pt; }
  .sub { font-weight: bold; font-size: 10pt; margin: 2.2mm 0 0; text-decoration: underline; }
  .muted { color: #555; font-size: 9.5pt; font-style: italic; margin: 1mm 0; }
  .tag { font-size: 8.5pt; color: #444; }
  .rx { margin: 1mm 0 2mm 5mm; padding: 0; font-size: 10pt; }
  .lab { margin: 1mm 0 2mm; }
  .sign { margin-top: 8mm; display: flex; justify-content: space-between; font-size: 10pt; }
  .sign div { width: 70mm; border-top: 1px solid #111; padding-top: 1.5mm; text-align: center; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  @media screen { body { background: #e5e7eb; padding: 6mm 0; } .doc { background: #fff; width: 210mm; padding: 13mm 12mm; box-shadow: 0 2px 14px rgba(0,0,0,.18); } }
</style></head>
<body><div class="doc">
  <div class="clinic"><b>${esc(clinicName)}</b>Bemorning elektron tibbiy kartasi · chop etilgan: ${fmtDay(new Date().toISOString().slice(0, 10))}</div>
  <h1>Tibbiy karta № ${esc(cardNo)}</h1>

  <h2>1. Bemor ma'lumotlari</h2>
  <table class="info"><tbody>
    ${infoRows.map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}
  </tbody></table>

  <h2>2. Foydalanilgan barcha xizmatlar (jamlanma)</h2>
  ${servicesTable(allServices)}

  <h2>3. Tashriflar jurnali (sana bo'yicha)</h2>
  ${visits.length === 0 ? '<p class="muted">Tashrif yozuvlari topilmadi.</p>' : `<table class="tbl">
    <thead><tr>
      <th style="width:26px">№</th><th style="width:60px">Sana</th><th style="width:80px">Shifokor</th>
      <th>Tashxis</th><th>Xizmatlar (nomi va soni)</th>
      <th style="width:42px" class="r">Soni</th><th style="width:80px" class="r">Summa</th>
    </tr></thead>
    <tbody>${journalRows}</tbody>
    <tfoot><tr><th colspan="5">Jami</th>
      <th class="r">${allServices.reduce((s, x) => s + x.qty, 0)}</th>
      <th class="r">${money(grandTotal)}</th></tr></tfoot>
  </table>`}

  <h2>4. Tashriflar bo'yicha batafsil yozuvlar</h2>
  ${visits.length === 0 ? '<p class="muted">Yozuv yo’q. Bemor uchun davolash, laboratoriya yoki retsept yozilgach, karta avtomatik to’ldiriladi.</p>' : visitBlocks}

  <div class="sign">
    <div>Shifokor imzosi</div>
    <div>Bo'lim mudiri</div>
  </div>
</div></body></html>`;
}

/* ------------------------------------------------------------------ */
/* Komponent                                                           */
/* ------------------------------------------------------------------ */

export function PatientCardA4({ patient, onClose }: { patient: Patient; onClose: () => void }) {
  const treatments = useTreatments();
  const labTests = useLabTests();
  const prescriptions = usePrescriptions();
  const services = useServices();
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  const priceOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of services) m.set(s.name, servicePriceSom(s));
    return (name: string) => m.get(name) ?? 0;
  }, [services]);

  const visits = useMemo(
    () => buildCardVisits(patient, treatments, labTests, prescriptions, priceOf),
    [patient, treatments, labTests, prescriptions, priceOf],
  );
  const html = useMemo(() => buildCardHtml(patient, visits), [patient, visits]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const printIt = () => {
    const w = frameRef.current?.contentWindow;
    if (!w) return;
    w.focus();
    w.print();
  };

  const openInTab = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(html);
    w.document.close();
  };

  return (
    <div className="a4-backdrop" onClick={onClose}>
      <div className="a4-shell" onClick={(e) => e.stopPropagation()}>
        <div className="a4-bar">
          <div>
            <strong>Tibbiy karta — A4 (.pdf)</strong>
            <small>{patient.fullName} · {visits.length} ta tashrif · sana bo'yicha ketma-ket</small>
          </div>
          <div className="a4-bar-actions">
            <button type="button" className="admin-btn admin-btn-ghost" onClick={openInTab}>
              <Download size={14} /> Yangi oynada
            </button>
            <button type="button" className="admin-btn admin-btn-primary" onClick={printIt}>
              <Printer size={14} /> PDF saqlash / chop etish
            </button>
            <button type="button" className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish">
              <X size={16} />
            </button>
          </div>
        </div>
        <iframe ref={frameRef} className="a4-frame" title="Tibbiy karta A4" srcDoc={html} />
      </div>
      <style>{`
        .a4-backdrop { position: fixed; inset: 0; z-index: 1200; background: rgba(15,23,42,.62); display: flex; align-items: center; justify-content: center; padding: 16px; }
        .a4-shell { background: #fff; border-radius: 14px; width: min(980px, 100%); height: min(92vh, 100%); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 18px 48px rgba(0,0,0,.3); }
        .a4-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-bottom: 1px solid #e2e8f0; flex-wrap: wrap; }
        .a4-bar strong { display: block; font-size: 15px; color: #0f172a; }
        .a4-bar small { color: #64748b; font-size: 12px; }
        .a4-bar-actions { display: flex; align-items: center; gap: 8px; }
        .a4-frame { flex: 1; width: 100%; border: 0; background: #e5e7eb; }
        @media print { .a4-backdrop { display: none !important; } }
      `}</style>
    </div>
  );
}
