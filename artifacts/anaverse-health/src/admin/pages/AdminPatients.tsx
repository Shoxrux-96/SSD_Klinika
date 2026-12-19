import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity, AlertCircle, Archive, ArchiveRestore, Calendar, CheckCircle2, ChevronDown, ClipboardList, Edit3, Eye,
  FileHeart, FileText, Fingerprint, FlaskConical, Heart, Home, IdCard, Map as MapIcon,
  Phone, Pill, Plus, Printer, Save, Search, Stethoscope, Trash2, UserCircle2, Users, X,
} from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { PatientCardA4 } from './PatientCardA4';
import {
  labTestDate, useLabTests, usePrescriptions, useTreatments, trDoctorLabel, trServiceLabel,
  type LabTestRecord, type Prescription, type Treatment,
} from '../clinicalData';
import { useStationary, type StationaryTreatment } from '../stationaryStore';
import {
  addPatient,
  archivePatient,
  useEmployees,
  deletePatient,
  unarchivePatient,
  updatePatient,
  usePatients,
  type Gender,
  type Patient,
} from '../store';
import { useGeoTree, useMahallas } from '../geo';
import { useAuth } from '../../auth/AuthContext';

// "Yangi bemor qo'shish" — faqat admin, registrator va kassir. Boshqa rollar faqat ko'radi/tahrirlaydi.
const ROLES_CAN_ADD_PATIENT = new Set(['admin', 'registrator', 'kassir']);
const ROLES_CAN_DELETE_PATIENT = new Set(['admin', 'registrator']);
import { usePagination, TablePagination } from '../components/TablePagination';

type DateFilter = 'all' | 'today' | 'week' | 'month' | 'year';

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function daysAgo(n: number) {
  return startOfToday() - n * 86_400_000;
}
function startOfMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}
function startOfYear() {
  return new Date(new Date().getFullYear(), 0, 1).getTime();
}

function matchDate(ms: number, f: DateFilter) {
  if (f === 'all') return true;
  if (f === 'today') return ms >= startOfToday();
  if (f === 'week') return ms >= daysAgo(7);
  if (f === 'month') return ms >= startOfMonth();
  return ms >= startOfYear();
}

export function fmtDate(ms: number | string | null | undefined) {
  const n = typeof ms === 'string' ? Number(ms) : ms;
  if (n == null || !Number.isFinite(n)) return '—';
  const d = new Date(n);
  if (isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${h}:${mi}`;
}

export function AdminPatients() {
  const patients = usePatients();
  const { user } = useAuth();
  const loc = useLocation();
  // Bemor sahifasi joriy portal ichida ochiladi (/clinic, /reception, /cashier, /admin)
  const portalBase = loc.pathname.startsWith('/clinic') ? '/clinic'
    : loc.pathname.startsWith('/reception') ? '/reception'
    : loc.pathname.startsWith('/cashier') ? '/cashier' : '/admin';
  const canAddPatient = ROLES_CAN_ADD_PATIENT.has(user?.role ?? 'admin');
  // Hamshira faqat profilni ko'radi — tahrirlash/arxivlash yo'q.
  const canEditPatient = user?.role !== 'hamshira';
  const canDeletePatient = ROLES_CAN_DELETE_PATIENT.has(user?.role ?? '');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [query, setQuery] = useState('');
  const [onlyMissingJshshir, setOnlyMissingJshshir] = useState(false);
  const [viewing, setViewing] = useState<{ patient: Patient; mode: 'view' | 'edit' } | null>(null);
  const [cardFor, setCardFor] = useState<Patient | null>(null);
  const [adding, setAdding] = useState(false);

  const isJshshirValid = (p: Patient) => {
    const d = (p.jshshir ?? '').replace(/\D/g, '');
    return d.length === 14;
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return patients
      .filter((p) => (tab === 'active' ? !p.archived : p.archived))
      .filter((p) => matchDate(p.addedAt, dateFilter))
      .filter((p) => !onlyMissingJshshir || !isJshshirValid(p))
      .filter((p) =>
        !q ||
        p.fullName.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q) ||
        (p.jshshir ?? '').toLowerCase().includes(q),
      )
      .sort((a, b) => b.addedAt - a.addedAt);
  }, [patients, tab, dateFilter, query, onlyMissingJshshir]);

  const pg = usePagination(filtered, [tab, dateFilter, query, onlyMissingJshshir, filtered.length]);
  const missingJshshirCount = patients.filter((p) => !p.archived && !isJshshirValid(p)).length;

  const activeCount = patients.filter((p) => !p.archived).length;
  const archivedCount = patients.filter((p) => p.archived).length;
  const todayCount = patients.filter((p) => !p.archived && matchDate(p.addedAt, 'today')).length;
  const monthCount = patients.filter((p) => !p.archived && matchDate(p.addedAt, 'month')).length;

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>Bemorlar</h1>
          <p>Klinikaga tashrif buyurgan bemorlar bazasi. Navbatdagi bemorlar kabinetga chaqirilgach bu yerga qo‘shiladi.</p>
        </div>
        {canAddPatient && (
          <div className="admin-page-actions">
            <button className="admin-btn admin-btn-primary" onClick={() => setAdding(true)}>
              <Plus size={15} /> Yangi bemor
            </button>
          </div>
        )}
      </div>

      <div className="admin-stat-grid">
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Users size={18} /></div>
          <div className="admin-stat-copy"><small>Jami bemorlar</small><strong>{patients.length}</strong><span className="admin-stat-trend trend-flat">umumiy</span></div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Users size={18} /></div>
          <div className="admin-stat-copy"><small>Faol</small><strong>{activeCount}</strong><span className="admin-stat-trend trend-up">bazada</span></div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Users size={18} /></div>
          <div className="admin-stat-copy"><small>Bu oyda</small><strong>{monthCount}</strong><span className="admin-stat-trend trend-up">yangi</span></div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Users size={18} /></div>
          <div className="admin-stat-copy"><small>Bugun</small><strong>{todayCount}</strong><span className="admin-stat-trend trend-flat">yangi</span></div>
        </div>
      </div>

      <section className="admin-card patients-toolbar">
        <div className="patients-tabs">
          <button
            className={tab === 'active' ? 'active' : ''}
            onClick={() => setTab('active')}
          >
            Faol ({activeCount})
          </button>
          <button
            className={tab === 'archived' ? 'active' : ''}
            onClick={() => setTab('archived')}
          >
            Arxiv ({archivedCount})
          </button>
        </div>

        <div className="patients-date-filter">
          {([
            ['all', 'Barchasi'],
            ['today', 'Bugun'],
            ['week', 'Hafta'],
            ['month', 'Oy'],
            ['year', 'Yil'],
          ] as Array<[DateFilter, string]>).map(([k, label]) => (
            <button
              key={k}
              className={dateFilter === k ? 'active' : ''}
              onClick={() => setDateFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="patients-search">
          <Search size={14} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ism, telefon yoki manzil bo‘yicha qidirish…"
          />
        </div>

      </section>

      <style>{`
        .patients-missing-jshshir {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 8px 14px; border-radius: 10px;
          background: #fef3c7; color: #92400e;
          border: 1px solid #fde68a; cursor: pointer;
          font-size: 13px; font-weight: 600;
          margin-left: 8px;
          transition: all .15s;
        }
        .patients-missing-jshshir:hover { background: #fde68a; }
        .patients-missing-jshshir.is-active {
          background: #dc2626; color: #fff; border-color: #dc2626;
          box-shadow: 0 4px 10px -2px rgba(220, 38, 38, 0.4);
        }
        .patient-view-chip.is-warn {
          background: #fef3c7; color: #92400e; border: 1px solid #fde68a;
          display: inline-flex; align-items: center; gap: 4px;
          padding: 3px 10px; border-radius: 999px;
          font-size: 12px; font-weight: 600;
        }
        .patient-missing-banner {
          display: flex; align-items: center; justify-content: space-between;
          gap: 12px; margin: 14px 20px 0; padding: 12px 14px;
          background: linear-gradient(135deg, #fef3c7, #fde68a);
          border: 1px solid #fcd34d; border-radius: 12px;
          color: #92400e;
        }
        .patient-missing-banner > div { display: flex; align-items: flex-start; gap: 10px; flex: 1; min-width: 0; }
        .patient-missing-banner strong { display: block; font-size: 13px; }
        .patient-missing-banner small { display: block; font-size: 12px; margin-top: 2px; opacity: 0.9; }
      `}</style>

      <section className="admin-card">
        <div className="admin-card-head">
          <div>
            <h2>Natijalar</h2>
            <small>Topilgan: <strong>{filtered.length}</strong> ta bemor</small>
          </div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>To‘liq ism</th>
                <th>Telefon raqami</th>
                <th>Manzil</th>
                <th>Qo‘shilgan vaqt</th>
                <th className="admin-cell-right">Harakatlar</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="admin-cell-muted" style={{ textAlign: 'center', padding: 24 }}>
                    {tab === 'active'
                      ? 'Hali bemorlar yo‘q — Navbat sahifasida bemor kabinetga chaqirilsa shu yerda paydo bo‘ladi'
                      : 'Arxiv bo‘sh'}
                  </td>
                </tr>
              )}
              {pg.pageRows.map((p) => (
                <tr key={p.id}>
                  <td><Link to={`${portalBase}/patients/${p.id}`} className="pt-name-link"><strong>{p.fullName}</strong></Link></td>
                  <td className="admin-cell-muted">
                    <Phone size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                    {p.phone}
                  </td>
                  <td>{p.address}</td>
                  <td className="admin-cell-time">{fmtDate(p.addedAt)}</td>
                  <td className="admin-cell-right">
                    <div className="patient-actions">
                      <button
                        className="admin-icon-btn sm"
                        aria-label="Profilni koʻrish"
                        title="Profilni koʻrish"
                        onClick={() => setViewing({ patient: p, mode: 'view' })}
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        className="admin-icon-btn sm brand"
                        aria-label="Tibbiy karta"
                        title="Tibbiy karta — koʻrik tarixi"
                        onClick={() => setCardFor(p)}
                      >
                        <FileHeart size={14} />
                      </button>
                      {canEditPatient && (
                        <button
                          className="admin-icon-btn sm ok"
                          aria-label="Tahrirlash"
                          title="Tahrirlash"
                          onClick={() => setViewing({ patient: p, mode: 'edit' })}
                        >
                          <Edit3 size={14} />
                        </button>
                      )}
                      {canEditPatient && (p.archived ? (
                        <button
                          className="admin-icon-btn sm"
                          aria-label="Arxivdan chiqarish"
                          title="Arxivdan chiqarish"
                          onClick={() => unarchivePatient(p.id)}
                        >
                          <ArchiveRestore size={14} />
                        </button>
                      ) : (
                        <button
                          className="admin-icon-btn sm missed"
                          aria-label="Arxivga olish"
                          title="Arxivga olish"
                          onClick={() => archivePatient(p.id)}
                        >
                          <Archive size={14} />
                        </button>
                      ))}
                      {canDeletePatient && (
                        <button
                          className="admin-icon-btn sm"
                          aria-label="O'chirish"
                          title="Butunlay o'chirish"
                          style={{ color: '#dc2626' }}
                          onClick={() => setConfirmDelete(p.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <TablePagination {...pg} />
        </div>
      </section>

      {viewing && (
        <PatientProfileModal
          patient={viewing.patient}
          initialMode={viewing.mode}
          canEdit={canEditPatient}
          onClose={() => setViewing(null)}
          onSave={async (patch) => { await updatePatient(viewing.patient.id, patch); setViewing(null); }}
        />
      )}
      {adding && (
        <PatientAddModal
          existingPatients={patients}
          onClose={() => setAdding(false)}
          onSave={async (p) => { await addPatient(p); setAdding(false); }}
        />
      )}
      {cardFor && (
        <MedicalCardModal patient={cardFor} onClose={() => setCardFor(null)} />
      )}
      {confirmDelete && (
        <div className="appt-modal-backdrop" onClick={() => setConfirmDelete(null)}>
          <div className="appt-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div className="appt-modal-head">
              <h3 style={{ color: '#dc2626' }}><Trash2 size={18} /> Bemorni o'chirish</h3>
              <button type="button" className="admin-icon-btn sm" onClick={() => setConfirmDelete(null)} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="appt-modal-body" style={{ padding: '16px 20px', fontSize: 14 }}>
              <p><strong>{patients.find((p) => p.id === confirmDelete)?.fullName}</strong> — butunlay o'chiriladi.</p>
              <p style={{ color: '#dc2626', marginTop: 8 }}>Bu amalni qaytarib bo'lmaydi! Bemor barcha ma'lumotlari bilan birga o'chiriladi.</p>
            </div>
            <div className="appt-modal-foot">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setConfirmDelete(null)}>Bekor qilish</button>
              <button
                type="button"
                className="admin-btn"
                style={{ background: '#dc2626', color: '#fff' }}
                onClick={async () => {
                  await deletePatient(confirmDelete, true);
                  setConfirmDelete(null);
                }}
              >
                <Trash2 size={15} /> Ha, o'chirish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Bemorning o'ziga xosligi: ism-familiya + tug'ilgan sana + yashash manzili (viloyat, tuman, manzil).
// Bir xil shu to'rt narsa bo'lsa — ikkinchi marta qo'shib bo'lmaydi.
const normText = (s?: string | null) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
type PatientIdentity = { fullName: string; birthDate?: string | null; region?: string | null; district?: string | null; mahalla?: string | null; address?: string | null };
export function isSamePatient(a: PatientIdentity, b: PatientIdentity): boolean {
  return normText(a.fullName) === normText(b.fullName)
    && (a.birthDate ?? '') === (b.birthDate ?? '')
    && normText(a.region) === normText(b.region)
    && normText(a.district) === normText(b.district)
    && normText(a.mahalla) === normText(b.mahalla)
    && normText(a.address) === normText(b.address);
}

// Qidiruvli (type-to-search) tanlov — viloyat/tuman/mahalla kabi uzun ro'yxatlar uchun.
// Faqat ro'yxatdagi qiymatni tanlab kiritish mumkin; yozib qidiriladi, bosib tanlanadi.
function geoNorm(s: string): string {
  return s.toLocaleLowerCase('uz').replace(/[’'`ʻ]/g, '').replace(/\s+/g, ' ').trim();
}
function SearchSelect({
  value, onChange, options, placeholder, disabled, emptyText,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder: string;
  disabled?: boolean;
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) { setOpen(false); setQuery(''); }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const filtered = query.trim() ? options.filter((o) => geoNorm(o).includes(geoNorm(query))) : options;
  const shown = filtered.slice(0, 80);

  const pick = (v: string) => { onChange(v); setOpen(false); setQuery(''); setActive(0); };

  return (
    <div className={`geo-select${disabled ? ' is-disabled' : ''}`} ref={boxRef}>
      <input
        className="geo-select-input"
        type="text"
        role="combobox"
        aria-expanded={open}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : value}
        placeholder={value || placeholder}
        onFocus={() => { if (!disabled) { setOpen(true); setActive(0); } }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, shown.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter') { if (open && shown[active]) { e.preventDefault(); pick(shown[active]); } }
          else if (e.key === 'Escape') { setOpen(false); setQuery(''); }
        }}
      />
      <ChevronDown size={15} className="geo-select-caret" aria-hidden="true" />
      {open && !disabled && (
        <div className="geo-select-drop" role="listbox" ref={listRef}>
          {shown.length === 0 && <div className="geo-select-empty">{emptyText || 'Hech narsa topilmadi'}</div>}
          {shown.map((o, i) => (
            <button
              type="button"
              key={o}
              className={`geo-select-opt${i === active ? ' is-active' : ''}${o === value ? ' is-selected' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o)}
            >
              {o}
            </button>
          ))}
          {filtered.length > shown.length && (
            <div className="geo-select-more">+{filtered.length - shown.length} ta — qidirib toping…</div>
          )}
        </div>
      )}
    </div>
  );
}

function PatientAddModal({ onClose, onSave, existingPatients }: { onClose: () => void; onSave: (p: { fullName: string; phone: string; address: string; region?: string; district?: string; mahalla?: string; regionId?: string; districtId?: string; mahallaId?: string; gender?: Gender; birthDate?: string }) => void | Promise<void>; existingPatients: Patient[] }) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('+998 ');
  const [address, setAddress] = useState('');
  const [region, setRegion] = useState('');
  const [district, setDistrict] = useState('');
  const [gender, setGender] = useState<Gender | ''>('');
  const [birthDate, setBirthDate] = useState('');
  const [mahalla, setMahalla] = useState('');

  const geo = useGeoTree();
  const provinces = geo.map((p) => p.name);
  const provinceObj = geo.find((p) => p.name === region);
  const districtObj = provinceObj?.districts.find((d) => d.name === district);
  const districts = provinceObj?.districts.map((d) => d.name) ?? [];
  const { list: mahallaList, loaded: mahallaLoaded } = useMahallas(districtObj?.id);
  const mahallas = mahallaList.map((m) => m.name);

  const [formErr, setFormErr] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    if (!fullName.trim()) { setFormErr("To'liq ism majburiy."); return; }
    if (!phone.trim() || phone.trim() === '+998') { setFormErr("Telefon raqami majburiy."); return; }
    // Telefon bo'yicha dublikat — bitta odam faqat bir marta kiritiladi (imlo har xil bo'lsa ham).
    const digits = phone.replace(/\D/g, '');
    const phoneDup = existingPatients.find((p) => (p.phone ?? '').replace(/\D/g, '') === digits);
    if (phoneDup) {
      setFormErr(`Bu telefon raqamli bemor allaqachon mavjud: ${phoneDup.fullName}. Bitta bemor faqat bir marta kiritiladi.`);
      return;
    }
    if (!gender) { setFormErr("Jinsini tanlang."); return; }
    if (!birthDate) { setFormErr("Tug'ilgan sana majburiy."); return; }
    const candidate = { fullName, birthDate, region, district, mahalla, address };
    if (existingPatients.some((p) => isSamePatient(candidate, p))) {
      setFormErr("Bu ism, familiya, tug'ilgan sana va manzil bilan bemor allaqachon ro'yxatdan o'tgan.");
      return;
    }
    setSaving(true);
    try {
      await onSave({
        fullName: fullName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        region: region || undefined,
        district: district || undefined,
        mahalla: mahalla.trim() || undefined,
        regionId: provinceObj?.id,
        districtId: districtObj?.id,
        mahallaId: mahallaList.find((m) => m.name === mahalla)?.id,
        gender,
        birthDate,
      });
    } catch (err) {
      // Server dublikatni rad etsa — modal ochiq qoladi, xabar ko'rsatiladi.
      setFormErr((err as Error)?.message || 'Saqlashda xatolik yuz berdi.');
    } finally {
      setSaving(false);
    }
  };

  const allFilled =
    !!fullName.trim() &&
    phone.trim().length > 4 &&
    !!gender &&
    !!birthDate;

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <form className="appt-modal patient-add-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="appt-modal-head">
          <h3><Plus size={18} /> Yangi bemor qo‘shish</h3>
          <button type="button" className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish">
            <X size={16} />
          </button>
        </div>
        <div className="appt-modal-body">
          <label>
            <span>To‘liq ism <span style={{ color: '#dc2626' }}>*</span></span>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ism Familiya" autoFocus required />
          </label>
          <div className="appt-modal-row">
            <label>
              <span>Telefon raqami <span style={{ color: '#dc2626' }}>*</span></span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+998 90 123 45 67" required />
            </label>
            <label>
              <span>Jinsi <span style={{ color: '#dc2626' }}>*</span></span>
              <select value={gender} onChange={(e) => setGender(e.target.value as Gender | '')} required>
                <option value="">Tanlang</option>
                <option value="erkak">Erkak</option>
                <option value="ayol">Ayol</option>
              </select>
            </label>
          </div>
          <label>
            <span>Tugʻilgan sana <span style={{ color: '#dc2626' }}>*</span></span>
            <CalendarField
              value={birthDate}
              onChange={setBirthDate}
              placeholder="YYYY-MM-DD"
              max={new Date().toISOString().slice(0, 10)}
            />
          </label>
          <div className="appt-modal-row">
            <label>
              <span>Viloyat</span>
              <SearchSelect
                value={region}
                onChange={(v) => { setRegion(v); setDistrict(''); setMahalla(''); }}
                options={provinces}
                placeholder="Viloyatni tanlang"
                emptyText="Viloyat topilmadi"
              />
            </label>
            <label>
              <span>Tuman / Shahar</span>
              <SearchSelect
                value={district}
                onChange={(v) => { setDistrict(v); setMahalla(''); }}
                options={districts}
                placeholder={region ? 'Tumanni tanlang' : 'Avval viloyat'}
                disabled={!region}
                emptyText="Tuman topilmadi"
              />
            </label>
          </div>
          <label>
            <span>Mahalla</span>
            {mahallas.length > 0 || !mahallaLoaded ? (
              <SearchSelect
                value={mahalla}
                onChange={setMahalla}
                options={mahallas}
                placeholder={district ? (mahallaLoaded ? 'Mahallani tanlang' : 'Yuklanmoqda…') : 'Avval tuman'}
                disabled={!district}
                emptyText="Mahalla topilmadi"
              />
            ) : (
              <input
                value={mahalla}
                onChange={(e) => setMahalla(e.target.value)}
                disabled={!district}
                placeholder={district ? 'Mahalla nomini yozing' : 'Avval tuman'}
              />
            )}
            {district && mahallaLoaded && mahallas.length === 0 && (
              <small className="admin-cell-muted">Bu tuman uchun mahallalar ro‘yxati hali yo‘q — qo‘lda yozing.</small>
            )}
          </label>
          <label>
            <span>Ko‘cha, uy raqami</span>
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Ko‘cha nomi, uy raqami..." />
            <small className="admin-cell-muted">Ism, tug‘ilgan sana va manzil bir xil bo‘lgan bemor qayta qo‘shilmaydi.</small>
          </label>
        </div>
        {formErr && (
          <div style={{ padding: '0 20px', color: '#dc2626', fontSize: 13, marginBottom: 8 }}>
            {formErr}
          </div>
        )}
        <div className="appt-modal-foot">
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Bekor qilish</button>
          <button
            type="submit"
            className="admin-btn admin-btn-primary"
            disabled={!allFilled}
            title={!allFilled ? "Barcha majburiy maydonlarni to'ldiring" : undefined}
          >
            <Plus size={15} /> Qo‘shish
          </button>
        </div>
      </form>
    </div>
  );
}

export function PatientProfileModal({
  patient, initialMode, onClose, onSave, canEdit = true,
}: {
  patient: Patient;
  initialMode: 'view' | 'edit';
  onClose: () => void;
  onSave: (patch: Partial<Patient>) => void | Promise<void>;
  canEdit?: boolean;
}) {
  const [mode, setMode] = useState<'view' | 'edit'>(initialMode);
  const [fullName, setFullName] = useState(patient.fullName);
  const [phone, setPhone] = useState(patient.phone);
  const [address, setAddress] = useState(patient.address);
  const [region, setRegion] = useState(patient.region ?? '');
  const [district, setDistrict] = useState(patient.district ?? '');
  const [mahalla, setMahalla] = useState(patient.mahalla ?? '');
  const [gender, setGender] = useState<Gender | ''>(patient.gender ?? '');
  const [birthDate, setBirthDate] = useState(patient.birthDate ?? '');

  const geo = useGeoTree();
  const provinceObj = geo.find((r) => r.name === region);
  const districtObj = provinceObj?.districts.find((d) => d.name === district);
  const districts = provinceObj?.districts.map((d) => d.name) ?? [];
  const { list: mahallaList } = useMahallas(districtObj?.id);
  const mahallas = mahallaList.map((m) => m.name);
  const [formErr, setFormErr] = useState('');

  const initials = (fullName || patient.fullName).split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();
  const age = birthDate ? calcAge(birthDate) : null;
  const genderLabel = gender ? (gender === 'erkak' ? 'Erkak' : 'Ayol') : '—';
  const fullAddress = [region, district, mahalla, address].filter(Boolean).join(', ') || '—';
  const allFilled =
    !!fullName.trim() &&
    phone.trim().length > 4 &&
    !!gender &&
    !!birthDate;

  const submit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setFormErr('');
    if (!fullName.trim()) { setFormErr("To'liq ism majburiy."); return; }
    if (!phone.trim() || phone.trim() === '+998') { setFormErr("Telefon raqami majburiy."); return; }
    if (!gender) { setFormErr("Jinsini tanlang."); return; }
    if (!birthDate) { setFormErr("Tug'ilgan sana majburiy."); return; }
    // JSHSHIR talab qilinmaydi — bemor JSHSHIRsiz saqlanadi.
    try {
      await onSave({
        fullName: fullName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        region: region || undefined,
        district: district || undefined,
        mahalla: mahalla.trim() || undefined,
        regionId: provinceObj?.id,
        districtId: districtObj?.id,
        mahallaId: mahallaList.find((m) => m.name === mahalla)?.id,
        gender,
        birthDate,
      });
    } catch (err) {
      // Server telefon dublikatini rad etsa — modal ochiq qoladi, xabar chiqadi.
      setFormErr((err as Error)?.message || 'Saqlashda xatolik yuz berdi.');
    }
  };

  const isEdit = mode === 'edit';

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <form
        className="appt-modal patient-view patient-view-pro patient-profile-brand"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="patient-view-hero patient-view-hero-brand" data-mode={mode}>
          <button type="button" className="patient-view-close" onClick={onClose} aria-label="Yopish">
            <X size={18} />
          </button>
          <div className="patient-view-hero-inner">
            <div className="patient-view-avatar-xl">{initials || <UserCircle2 size={44} />}</div>
            <div className="patient-view-hero-text">
              <small>
                {isEdit ? <><Edit3 size={13} /> Bemorni tahrirlash</> : <><Eye size={13} /> Bemor profili</>}
              </small>
              {isEdit ? (
                <input
                  className="patient-view-hero-input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Toʻliq ism"
                  required
                />
              ) : (
                <h2>{patient.fullName}</h2>
              )}
              <div className="patient-view-chips">
                <span className={`patient-view-chip ${patient.archived ? 'is-archived' : 'is-active'}`}>
                  <CheckCircle2 size={13} /> {patient.archived ? 'Arxivda' : 'Faol bemor'}
                </span>
                <span className="patient-view-chip neutral">
                  <UserCircle2 size={13} /> {genderLabel}
                </span>
                {age !== null && (
                  <span className="patient-view-chip neutral">
                    <Calendar size={13} /> {age} yosh
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="patient-view-body-pro single">
          <div className="patient-view-group">
            <div className="patient-view-grid">
              <Field
                icon={<UserCircle2 size={16} />}
                label="Toʻliq ism"
                editable={isEdit}
                value={fullName}
                onChange={setFullName}
                required
                wide
              />
              <Field
                icon={<UserCircle2 size={16} />}
                label="Jinsi *"
                editable={isEdit}
                value={gender}
                onChange={(v) => setGender(v as Gender | '')}
                display={genderLabel}
                required
                select={[
                  { value: '', label: 'Tanlang' },
                  { value: 'erkak', label: 'Erkak' },
                  { value: 'ayol', label: 'Ayol' },
                ]}
              />
              <Field
                icon={<Calendar size={16} />}
                label="Tugʻilgan sana *"
                editable={isEdit}
                value={birthDate}
                onChange={setBirthDate}
                display={birthDate || '—'}
                type="date"
                max={new Date().toISOString().slice(0, 10)}
                required
                hint={age !== null ? `${age} yosh` : undefined}
              />
              <Field
                icon={<Phone size={16} />}
                label="Telefon raqami *"
                editable={isEdit}
                value={phone}
                onChange={setPhone}
                display={phone || '—'}
                placeholder="+998 90 ..."
                required
                href={!isEdit && phone ? `tel:${phone.replace(/\s/g, '')}` : undefined}
              />
              <Field
                icon={<MapIcon size={16} />}
                label="Viloyat"
                editable={isEdit}
                value={region}
                onChange={(v) => { setRegion(v); setDistrict(''); setMahalla(''); }}
                display={region || '—'}
                searchOptions={geo.map((r) => r.name)}
                placeholder="Viloyatni tanlang"
                emptyText="Viloyat topilmadi"
              />
              <Field
                icon={<MapIcon size={16} />}
                label="Tuman / Shahar"
                editable={isEdit}
                value={district}
                onChange={(v) => { setDistrict(v); setMahalla(''); }}
                display={district || '—'}
                searchOptions={districts}
                placeholder={region ? 'Tumanni tanlang' : 'Avval viloyat'}
                emptyText="Tuman topilmadi"
                disabled={!region}
              />
              <Field
                icon={<MapIcon size={16} />}
                label="Mahalla"
                editable={isEdit}
                value={mahalla}
                onChange={setMahalla}
                display={mahalla || '—'}
                searchOptions={mahallas.length > 0 ? mahallas : undefined}
                placeholder={district ? 'Mahallani tanlang yoki yozing' : 'Avval tuman'}
                emptyText="Mahalla topilmadi"
                disabled={!district}
              />
              <Field
                icon={<Home size={16} />}
                label="Qoʻshimcha manzil"
                editable={isEdit}
                value={address}
                onChange={setAddress}
                display={address || '—'}
                placeholder="Mahalla, koʻcha, uy..."
                wide
              />
              <InfoCard icon={<Calendar size={16} />} label="Qoʻshilgan vaqt" value={fmtDate(patient.addedAt)} />
              <InfoCard
                icon={<CheckCircle2 size={16} />}
                label="Holat"
                value={patient.archived ? 'Arxivda' : 'Faol'}
                tone={patient.archived ? 'warn' : 'ok'}
              />
            </div>
          </div>
        </div>

        {isEdit && formErr && (
          <div style={{ padding: '0 20px', color: '#dc2626', fontSize: 13, marginBottom: 6 }}>
            {formErr}
          </div>
        )}
        <div className="appt-modal-foot patient-view-foot">
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Yopish</button>
          {isEdit ? (
            <>
              <button
                type="button"
                className="admin-btn admin-btn-ghost"
                onClick={() => {
                  setFullName(patient.fullName); setPhone(patient.phone); setAddress(patient.address);
                  setRegion(patient.region ?? ''); setDistrict(patient.district ?? ''); setMahalla(patient.mahalla ?? '');
                  setGender(patient.gender ?? ''); setBirthDate(patient.birthDate ?? '');
                  setMode('view'); setFormErr('');
                }}
              >Bekor qilish</button>
              <button
                type="submit"
                className="admin-btn admin-btn-brand"
                disabled={!allFilled}
                title={!allFilled ? "Barcha majburiy maydonlarni to'ldiring" : undefined}
              >
                <CheckCircle2 size={15} /> Saqlash
              </button>
            </>
          ) : (canEdit && (
            <button type="button" className="admin-btn admin-btn-brand" onClick={() => setMode('edit')}>
              <Edit3 size={15} /> Tahrirlash
            </button>
          ))}
        </div>
      </form>
    </div>
  );
}

/* ---------- Field helper (view-or-edit) ---------- */
function Field({
  icon, label, editable, value, onChange, display, placeholder, type, max, hint,
  mono, wide, select, searchOptions, emptyText, href, disabled, required, inputStyle, maxLength, inputMode,
}: {
  icon: React.ReactNode;
  label: string;
  editable: boolean;
  value: string;
  onChange: (v: string) => void;
  display?: string;
  placeholder?: string;
  type?: string;
  max?: string;
  hint?: string;
  mono?: boolean;
  wide?: boolean;
  select?: { value: string; label: string }[];
  searchOptions?: string[];   // berilsa — qidiruvli SearchSelect (admin forma kabi)
  emptyText?: string;
  href?: string;
  disabled?: boolean;
  required?: boolean;
  inputStyle?: React.CSSProperties;
  maxLength?: number;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'email' | 'url' | 'search' | 'none';
}) {
  if (!editable) {
    return (
      <InfoCard
        icon={icon}
        label={label}
        value={display ?? value ?? '—'}
        href={href}
        hint={hint}
        mono={mono}
        wide={wide}
      />
    );
  }
  return (
    <label className={`info-card is-edit${wide ? ' wide' : ''}`}>
      <div className="info-card-head">
        <span className="info-card-icon">{icon}</span>
        <span className="info-card-label">{label}</span>
      </div>
      {searchOptions ? (
        <SearchSelect
          value={value}
          onChange={onChange}
          options={searchOptions}
          placeholder={placeholder ?? label}
          disabled={disabled}
          emptyText={emptyText}
        />
      ) : select ? (
        <select
          className="field-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        >
          {select.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : type === 'date' ? (
        <CalendarField
          className={`field-input${mono ? ' mono' : ''}`}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          max={max}
          disabled={disabled}
          style={inputStyle}
        />
      ) : (
        <input
          className={`field-input${mono ? ' mono' : ''}`}
          type={type ?? 'text'}
          value={value}
          placeholder={placeholder}
          max={max}
          maxLength={maxLength}
          inputMode={inputMode}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          style={inputStyle}
        />
      )}
      {hint && <div className="info-card-hint">{hint}</div>}
    </label>
  );
}

export function calcAge(birthDate: string): number | null {
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age < 0 ? null : age;
}

function InfoCard({
  icon, label, value, href, hint, mono, wide, muted, tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  href?: string;
  hint?: string;
  mono?: boolean;
  wide?: boolean;
  muted?: boolean;
  tone?: 'ok' | 'warn';
}) {
  const inner = (
    <>
      <div className="info-card-head">
        <span className="info-card-icon">{icon}</span>
        <span className="info-card-label">{label}</span>
      </div>
      <div className={`info-card-value${mono ? ' mono' : ''}${muted ? ' muted' : ''}${tone ? ` tone-${tone}` : ''}`}>
        {value}
      </div>
      {hint && <div className="info-card-hint">{hint}</div>}
    </>
  );
  return href && value !== '—'
    ? <a className={`info-card${wide ? ' wide' : ''} is-link`} href={href}>{inner}</a>
    : <div className={`info-card${wide ? ' wide' : ''}`}>{inner}</div>;
}

/* ====================================================================== */
/*  MEDICAL CARD — Patient visits history                                  */
/* ====================================================================== */

type SectionKey = 'services' | 'complaints' | 'diagnoses' | 'advice' | 'labResults' | 'treatments' | 'prescriptions' | 'stationary';

type SectionDef = { key: SectionKey; label: string; icon: typeof Heart; color: string; source: string };

const SECTION_DEFS: SectionDef[] = [
  { key: 'complaints',    label: 'Shikoyat',                icon: Heart,         color: '#dc2626', source: 'Davolash tarixi' },
  { key: 'diagnoses',     label: 'Tashxis',                 icon: Stethoscope,   color: '#2563eb', source: 'Davolash tarixi' },
  { key: 'services',      label: 'Bajarilgan xizmatlar',    icon: Activity,      color: '#0d9488', source: 'Davolash tarixi' },
  { key: 'advice',        label: 'Maslahatlar',             icon: ClipboardList, color: '#059669', source: 'Davolash tarixi' },
  { key: 'labResults',    label: 'Laboratoriya natijalari', icon: FlaskConical,  color: '#9333ea', source: 'Laboratoriya' },
  { key: 'treatments',    label: 'Davolash usullari',       icon: Activity,      color: '#f97316', source: 'Davolash tarixi' },
  { key: 'prescriptions', label: 'Retseptlar',              icon: Pill,          color: '#0ea5e9', source: 'Retseptlar' },
  { key: 'stationary',    label: 'Statsionar davolash',     icon: Home,          color: '#7c3aed', source: 'Statsionar' },
];

function todayYmd() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatYmd(ymd: string) {
  if (!ymd) return '—';
  const [y, m, d] = ymd.split('-');
  if (!y || !m || !d) return ymd;
  const months = ['yanv', 'fev', 'mart', 'apr', 'may', 'iyun', 'iyul', 'avg', 'sent', 'okt', 'noy', 'dek'];
  return `${+d} ${months[+m - 1] ?? m} ${y}`;
}

type VisitBundle = {
  date: string;
  doctors: Set<string>;
  treatments: Treatment[];
  prescriptions: Prescription[];
  labTests: LabTestRecord[];
  stationary: StationaryTreatment[];
};

function joinUniq(parts: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const s = (p || '').trim();
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.join('\n\n');
}

function formatLabResults(labs: LabTestRecord[], nameOf: (v: string) => string = (v) => v) {
  if (labs.length === 0) return '';
  return labs.map((t) => {
    const entries = Object.entries(t.results ?? {}).filter(([, v]) => v && v.trim());
    const head = `• ${t.testType}${t.labDoctor ? ` — ${nameOf(t.labDoctor)}` : ''}`;
    if (entries.length === 0) return head;
    const body = entries.slice(0, 8).map(([k, v]) => `   ${k}: ${v}`).join('\n');
    const more = entries.length > 8 ? `\n   … va yana ${entries.length - 8} koʻrsatkich` : '';
    return `${head}\n${body}${more}`;
  }).join('\n\n');
}

export function MedicalCardModal({ patient, onClose }: { patient: Patient; onClose: () => void }) {
  const treatments = useTreatments();
  const prescriptions = usePrescriptions();
  const labTests = useLabTests();
  const stationary = useStationary();
  const employees = useEmployees();
  // Xodim ID si (emp-...) bo'lsa — to'liq ism; ism bo'lsa — o'zi.
  const nameOf = (v: string) => employees.find((e) => e.id === v)?.fullName ?? v;

  // Yozuvni ushbu bemor bilan bog'lashni 3 qatlamda tekshiramiz:
  // 1) patientId === patient.id (UUID — eng ishonchli)
  // 2) patientJshshir === patient.jshshir (ikkinchi himoya qatlami)
  // 3) legacy fallback — ism-familya bo'yicha
  const normJshshir = (v?: string | null) => (v ?? '').replace(/\s+/g, '').toUpperCase();
  const myJshshir = normJshshir(patient.jshshir);
  const myNameLower = patient.fullName.toLowerCase();
  const belongs = (rec: { patientId?: string; patientJshshir?: string; patient?: string; patientName?: string }) => {
    if (rec.patientId && rec.patientId === patient.id) return true;
    if (myJshshir && rec.patientJshshir && normJshshir(rec.patientJshshir) === myJshshir) return true;
    const legacy = rec.patient ?? rec.patientName ?? '';
    return legacy.toLowerCase() === myNameLower;
  };

  const bundles = useMemo<VisitBundle[]>(() => {
    const byDate = new Map<string, VisitBundle>();
    const ensure = (date: string) => {
      let b = byDate.get(date);
      if (!b) {
        b = { date, doctors: new Set(), treatments: [], prescriptions: [], labTests: [], stationary: [] };
        byDate.set(date, b);
      }
      return b;
    };
    for (const t of treatments) {
      if (!belongs(t)) continue;
      const b = ensure(t.date);
      b.treatments.push(t);
      if (trDoctorLabel(t)) b.doctors.add(nameOf(trDoctorLabel(t)));
    }
    for (const p of prescriptions) {
      if (!belongs(p)) continue;
      const b = ensure(p.date);
      b.prescriptions.push(p);
      if (p.doctor) b.doctors.add(nameOf(p.doctor));
    }
    for (const l of labTests) {
      if (!belongs(l)) continue;
      const b = ensure(labTestDate(l));
      b.labTests.push(l);
      if (l.labDoctor) b.doctors.add(nameOf(l.labDoctor));
    }
    for (const st of stationary) {
      if (!belongs({ patientId: st.patientId, patientJshshir: st.patientJshshir, patientName: st.patientName })) continue;
      const b = ensure(st.admitDate);
      b.stationary.push(st);
      if (st.doctorName) b.doctors.add(nameOf(st.doctorName));
    }
    return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [patient.id, patient.fullName, patient.jshshir, treatments, prescriptions, labTests, stationary, employees]);

  // Har bir ko'rik uchun alohida: shikoyat/tashxis. Bir sanada bir nechta shifokor ko'rigi bo'lsa — "Shifokor: matn".
  // Yozilmagan bo'lsa ham bo'lim ko'rsatiladi ("Kiritilmagan"), chunki har ko'rikda bo'lishi kerak.
  const perVisit = (b: VisitBundle, pick: (t: Treatment) => string | undefined) => {
    const visits = b.treatments.filter((t) => (t as any).kind !== 'lab_referral');
    if (visits.length === 0) return 'Kiritilmagan';
    // Shifokor bo'yicha guruhlaymiz: bir shifokorning bir nechta yozuvidan faqat yozilgan matnlar olinadi
    // (bittasi to'ldirilgan, ikkinchisi bo'sh bo'lsa — "Kiritilmagan" aralashmaydi).
    const byDoc = new Map<string, string[]>();
    for (const t of visits) {
      const doc = nameOf(trDoctorLabel(t)) || '—';
      const list = byDoc.get(doc) ?? [];
      const txt = (pick(t) ?? '').trim();
      if (txt && !list.includes(txt)) list.push(txt);
      byDoc.set(doc, list);
    }
    const multi = byDoc.size > 1;
    return Array.from(byDoc.entries()).map(([doc, list]) => {
      const txt = list.length ? list.join('; ') : 'Kiritilmagan';
      return multi && doc !== '—' ? `${doc}: ${txt}` : txt;
    }).join('\n');
  };

  const sectionsFor = (b: VisitBundle): Record<SectionKey, string> => ({
    services:      joinUniq(b.treatments.map((t) => trServiceLabel(t))),
    stationary:    b.stationary.map((st) => `${formatYmd(st.admitDate)} → ${st.dischargeDate ? formatYmd(st.dischargeDate) : 'hali yotibdi'} · ${st.days} kun${st.roomNo ? ` · ${st.roomNo}` : ''}${st.department ? ` · ${st.department}` : ''}${st.diagnosis ? `\nTashxis: ${st.diagnosis}` : ''}${st.doctorName ? `\nShifokor: ${st.doctorName}` : ''}`).join('\n\n'),
    complaints:    perVisit(b, (t) => t.complaints),
    diagnoses:     perVisit(b, (t) => t.diagnosis),
    advice:        joinUniq(b.treatments.map((t) => t.advice ?? '')),
    treatments:    joinUniq(b.treatments.map((t) => t.methods ?? '')),
    labResults:    formatLabResults(b.labTests, nameOf),
    prescriptions: joinUniq(b.prescriptions.map((p) => p.meds)),
  });

  // Barcha ko'riklar sukut bo'yicha ochiq (onlayn karta); foydalanuvchi alohida yopishi mumkin.
  const [closedDates, setClosedDates] = useState<Set<string>>(new Set());
  const [a4Open, setA4Open] = useState(false);

  const initials = patient.fullName.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();
  const age = patient.birthDate ? calcAge(patient.birthDate) : null;
  const genderLabel = patient.gender ? (patient.gender === 'erkak' ? 'Erkak' : 'Ayol') : '—';

  // Chop etish: butun ko'rik tarixi (barcha sanalar ochiq) alohida hujjat sifatida, sahifa uslublaridan mustaqil.
  const print = () => {
    const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const addr = [patient.region, patient.district, patient.mahalla].filter(Boolean).join(', ') || patient.address || '';
    const visits = bundles.map((b) => {
      const sec = sectionsFor(b);
      const rows = SECTION_DEFS.filter((d) => (sec[d.key] || '').trim())
        .map((d) => `<tr><th>${esc(d.label)}</th><td>${esc(sec[d.key]).replace(/\n/g, '<br>')}</td></tr>`).join('');
      const docs = Array.from(b.doctors).join(', ');
      return `<section class="v"><div class="vh"><b>${esc(formatYmd(b.date))}</b>${docs ? ` <span>· ${esc(docs)}</span>` : ''}</div><table>${rows || '<tr><td>Shu sanada maʼlumot topilmadi.</td></tr>'}</table></section>`;
    }).join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Elektron tibbiy karta — ${esc(patient.fullName)}</title><style>
      @page { size: A4; margin: 14mm; }
      body { font: 12px/1.45 Arial, sans-serif; color: #0f172a; }
      h1 { font-size: 18px; margin: 0 0 2px; } .sub { color: #475569; margin-bottom: 10px; }
      .pi { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-bottom: 12px; }
      .pi span { color: #64748b; } h2 { font-size: 14px; margin: 10px 0 6px; }
      .v { break-inside: avoid; border: 1px solid #cbd5e1; border-radius: 6px; margin-bottom: 8px; }
      .vh { background: #f1f5f9; padding: 5px 9px; border-bottom: 1px solid #cbd5e1; } .vh span { color: #475569; }
      table { width: 100%; border-collapse: collapse; } th, td { text-align: left; vertical-align: top; padding: 4px 9px; border-top: 1px solid #e2e8f0; }
      tr:first-child th, tr:first-child td { border-top: 0; } th { width: 26%; color: #334155; font-weight: 600; }
      .ft { margin-top: 10px; color: #64748b; font-size: 10px; }
    </style></head><body>
      <h1>SSD Klinika — Elektron tibbiy karta</h1><div class="sub">Bemorning koʻrik tarixi</div>
      <div class="pi">
        <div><span>F.I.Sh.:</span> <b>${esc(patient.fullName)}</b></div><div><span>Tugʻilgan sana:</span> ${esc(patient.birthDate ? formatYmd(patient.birthDate) : '—')}${age !== null ? ` (${age} yosh)` : ''}</div>
        <div><span>Jinsi:</span> ${esc(genderLabel)}</div><div><span>Telefon:</span> ${esc(patient.phone || '—')}</div>
        <div><span>JSHSHIR:</span> ${esc(patient.jshshir || '—')}</div><div><span>Manzil:</span> ${esc(addr || '—')}</div>
      </div>
      <h2>Koʻrik tarixi (${bundles.length} ta)</h2>${visits || '<p>Hali koʻriklar yozilmagan.</p>'}
      <div class="ft">Chop etilgan: ${esc(new Date().toLocaleString('uz-UZ'))}</div>
    </body></html>`;
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    f.srcdoc = html;
    f.onload = () => {
      const w = f.contentWindow;
      if (!w) { f.remove(); return; }
      w.focus(); w.print();
      setTimeout(() => f.remove(), 2000);
    };
    document.body.appendChild(f);
  };

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <div className="appt-modal med-card-modal" onClick={(e) => e.stopPropagation()}>
        <div className="patient-view-hero patient-view-hero-brand med-card-hero">
          <button type="button" className="patient-view-close" onClick={onClose} aria-label="Yopish">
            <X size={18} />
          </button>
          <div className="patient-view-hero-inner">
            <div className="patient-view-avatar-xl">{initials || <UserCircle2 size={44} />}</div>
            <div className="patient-view-hero-text">
              <small><FileHeart size={13} /> Elektron tibbiy karta</small>
              <h2>{patient.fullName}</h2>
              <div className="patient-view-chips">
                <span className="patient-view-chip neutral"><UserCircle2 size={13} /> {genderLabel}</span>
                {age !== null && <span className="patient-view-chip neutral"><Calendar size={13} /> {age} yosh</span>}
                {patient.jshshir && <span className="patient-view-chip neutral"><Fingerprint size={13} /> {patient.jshshir}</span>}
                <span className="patient-view-chip is-active"><FileText size={13} /> {bundles.length} ta koʻrik</span>
              </div>
            </div>
          </div>
        </div>

        <div className="med-card-toolbar no-print">
          <div className="med-card-toolbar-left">
            <strong>Koʻrik tarixi</strong>
            <small>Avtomatik yigʻiladi: <b>Davolash tarixi</b>, <b>Laboratoriya</b>, <b>Retseptlar</b>, <b>Statsionar</b> sahifalaridan sana boʻyicha</small>
          </div>
          <div className="med-card-toolbar-right">
            <button type="button" className="admin-btn admin-btn-ghost" onClick={print}>
              <Printer size={14} /> Chop etish
            </button>
            <button type="button" className="admin-btn admin-btn-primary" onClick={() => setA4Open(true)}>
              <FileText size={14} /> A4 PDF karta
            </button>
          </div>
        </div>

        <div className="med-card-body">
          {bundles.length === 0 && (
            <div className="med-card-empty">
              <FileHeart size={42} />
              <strong>Hali koʻriklar yozilmagan</strong>
              <p>
                Ushbu bemor uchun hech qanday <b>Davolash tarixi</b>, <b>Laboratoriya natijasi</b> yoki
                <b> Retsept</b> topilmadi. Shu bemor nomidan tegishli sahifalarda yozuvlar yarating —
                tibbiy karta avtomatik toʻldiriladi.
              </p>
            </div>
          )}

          <div className="med-card-timeline">
            {bundles.map((b) => {
              const sections = sectionsFor(b);
              const filled = SECTION_DEFS.filter((s) => (sections[s.key] || '').trim());
              const isOpen = !closedDates.has(b.date);
              const doctorList = Array.from(b.doctors).join(', ');
              return (
                <article key={b.date} className={`med-visit${isOpen ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="med-visit-head"
                    onClick={() => setClosedDates((prev) => { const n = new Set(prev); if (isOpen) n.add(b.date); else n.delete(b.date); return n; })}
                  >
                    <div className="med-visit-date">
                      <Calendar size={16} />
                      <strong>{formatYmd(b.date)}</strong>
                      {doctorList && <small> · {doctorList}</small>}
                    </div>
                    <div className="med-visit-head-tags">
                      {filled.slice(0, 4).map((s) => (
                        <span key={s.key} className="med-visit-tag" style={{ background: `${s.color}1a`, color: s.color }}>
                          <s.icon size={11} /> {s.label}
                        </span>
                      ))}
                      {filled.length > 4 && (
                        <span className="med-visit-tag" style={{ background: '#f1f5f9', color: '#64748b' }}>
                          +{filled.length - 4}
                        </span>
                      )}
                    </div>
                  </button>
                  {isOpen && (
                    <div className="med-visit-body">
                      {filled.length === 0 && <div className="med-card-empty tight">Shu sanada maʼlumot topilmadi.</div>}
                      {filled.map((s) => (
                        <div key={s.key} className="med-visit-section">
                          <div className="med-visit-section-head" style={{ color: s.color }}>
                            <s.icon size={15} /> <span>{s.label}</span>
                            <span className="med-visit-section-source">{s.source}</span>
                          </div>
                          <div className="med-visit-section-text">{sections[s.key]}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>

        <div className="appt-modal-foot patient-view-foot no-print">
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Yopish</button>
        </div>
      </div>
      {a4Open && <PatientCardA4 patient={patient} onClose={() => setA4Open(false)} />}
    </div>
  );
}
