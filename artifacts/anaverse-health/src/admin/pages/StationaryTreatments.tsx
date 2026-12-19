import { createPortal } from 'react-dom';
import { useMemo, useRef, useState } from 'react';
import { BedDouble, CheckCircle2, Edit, Eye, FolderOpen, Plus, Save, Search, Trash2, X } from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { useEmployees, usePatients, useServices, useServiceCategories } from '../store';
import { useTreatments } from '../clinicalData';
import { AdminPatientPage } from './AdminPatientPage';
import { useAuth } from '../../auth/AuthContext';
import {
  addStationary, computeStationary, daysBetween, removeStationary, updateStationary,
  useStationary, useStationaryDailyFee, setStationaryDailyFee, useStationaryRooms, setStationaryRooms, roomPrice, type StationaryTreatment,
} from '../stationaryStore';
import { useNurseServices } from '../nurseStore';
import { statReferrerAmount } from '../referralRates';
import {
  useNurseAssignments, addNurseAssignment, removeNurseAssignment, updateNurseAssignment,
} from '../nurseAssignmentsStore';
import { addNurseJob } from '../nurseStore';

function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
function todayIso(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

type FormState = {
  id?: string;
  patientId: string;
  patientName: string;
  patientJshshir?: string;
  doctorName: string;
  referrerName: string;
  diagnosis: string;
  department: string;
  roomNo: string;
  admitDate: string;
  dischargeDate: string;
  days: string;
  dailyPrice: string;
  doctorSharePercent: string;
  referrerAmount: string;
  status: 'yotibdi' | 'chiqarildi';
  note: string;
};

const emptyForm = (): FormState => ({
  patientId: '', patientName: '', doctorName: '', referrerName: '',
  diagnosis: '', department: '', roomNo: '',
  admitDate: todayIso(), dischargeDate: '', days: '1', dailyPrice: '',
  doctorSharePercent: '40', referrerAmount: '50000', status: 'yotibdi', note: '',
});

export function StationaryTreatments({ onlyDoctor, readOnly = false, actionSlot }: { onlyDoctor?: { id: string; name: string }; readOnly?: boolean; actionSlot?: HTMLElement | null } = {}) {
  // Shifokor/stomatolog uchun o'zinikilarni id va ism bo'yicha tanlaymiz:
  // backend doctor_id ustunini ba'zan id, ba'zan ism bilan to'ldirgan.
  const matchesMe = (r: { doctorId?: string | null; doctorName?: string | null; referrerId?: string | null; referrerName?: string | null }) => {
    if (!onlyDoctor) return true;
    const { id, name } = onlyDoctor;
    const idMatch = !!id && (r.doctorId === id || r.referrerId === id);
    const nameMatch = !!name && (r.doctorName === name || r.referrerName === name);
    return idMatch || nameMatch;
  };
  const { user } = useAuth();
  const role = user?.role;
  const canEditPlan = role === 'admin' || role === 'shifokor' || role === 'stomatolog';
  const canCompletePlan = role === 'hamshira';
  const nurseServices = useNurseServices();
  const allServices = useServices();
  const allCategories = useServiceCategories();
  // Barcha xizmatlar hamshira rejasiga qo'shilishi mumkin (ulush 0% — hamshiraga tegmaydi)
  // Hamshira xizmatlari birinchi ko'rsatiladi (o'z ulushi bilan), keyin barcha xizmatlar.
  const generalServicesForNurse = useMemo(() => {
    const nurseIds = new Set(nurseServices.map((n) => n.id));
    return allServices
      .filter((s) => !s.archived && !nurseIds.has(s.id))
      .map((s) => ({
        id: s.id,
        name: s.name,
        price: s.somValue ?? s.price,
        nurseShare: 0,
        catName: allCategories.find((c) => c.id === s.categoryId)?.name ?? '',
      }));
  }, [allServices, allCategories, nurseServices]);
  const assignments = useNurseAssignments();
  const [naSvcId, setNaSvcId] = useState<string>('');
  const [naDate, setNaDate] = useState<string>(todayIso());
  const [naNurseId, setNaNurseId] = useState<string>('');
  const [naBulkFrom, setNaBulkFrom] = useState<string>('');
  const [naBulkTo, setNaBulkTo] = useState<string>('');
  const [naTimesPerDay, setNaTimesPerDay] = useState<string>('1');
  const [naNote, setNaNote] = useState<string>('');
  const isAdmin = user?.role === 'admin';
  const rows = useStationary();
  // Yagona kunlik to'lov — admin belgilaydi, barcha bemorlarga bir xil qo'llanadi.
  const dailyFee = useStationaryDailyFee();
  const [feeEdit, setFeeEdit] = useState<string | null>(null);
  const [feeBusy, setFeeBusy] = useState(false);
  const [feeErr, setFeeErr] = useState('');
  const rooms = useStationaryRooms();
  const [roomEdit, setRoomEdit] = useState<{ name: string; price: string }[] | null>(null);
  function openTariffs() {
    setFeeErr(''); setFeeEdit(String(dailyFee));
    setRoomEdit(rooms.map((r) => ({ name: r.name, price: String(r.price) })));
  }
  function closeTariffs() { setFeeEdit(null); setRoomEdit(null); setFeeErr(''); }
  async function saveTariffs() {
    const fee = Math.round(Number(feeEdit));
    const list = (roomEdit ?? []).filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), price: Math.round(Number(r.price)) || 0 }));
    if (!Number.isFinite(fee) || fee < 0 || list.some((r) => r.price < 0)) { setFeeErr("Narx 0 yoki undan katta bo'lishi kerak"); return; }
    if (new Set(list.map((r) => r.name)).size !== list.length) { setFeeErr('Xona nomlari takrorlanmasin'); return; }
    setFeeBusy(true); setFeeErr('');
    try {
      await setStationaryRooms(list);
      if (fee !== dailyFee) await setStationaryDailyFee(fee);
      closeTariffs();
    } catch (e) {
      console.error(e);
      setFeeErr("Saqlashda xatolik yuz berdi. Qayta urinib ko'ring.");
    } finally { setFeeBusy(false); }
  }
  const patients = usePatients();
  const employees = useEmployees();
  const treatments = useTreatments();
  const [cardPatientId, setCardPatientId] = useState<string | null>(null);
  // Shifokor + stomatolog — ikkalasi ham olib boruvchi yoki yo'naltirgan bo'la oladi.
  const doctors = useMemo(
    () => employees
      .filter((e) => !e.archived && (e.category === 'medical' || e.role === 'shifokor' || e.role === 'stomatolog'))
      .filter((e) => e.role === 'shifokor' || e.role === 'stomatolog')
      .map((e) => e.fullName)
      .sort(),
    [employees],
  );

  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'yotibdi' | 'chiqarildi'>('all');
  const [modal, setModal] = useState<FormState | null>(null);
  const [patientQ, setPatientQ] = useState('');
  const [err, setErr] = useState('');

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (onlyDoctor && !matchesMe(r)) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!needle) return true;
      return r.patientName.toLowerCase().includes(needle) || r.doctorName.toLowerCase().includes(needle);
    });
  }, [rows, q, statusFilter, onlyDoctor]);

  const scopedRows = useMemo(
    () => (onlyDoctor ? rows.filter((r) => matchesMe(r)) : rows),
    [rows, onlyDoctor],
  );
  const totals = useMemo(() => {
    let revenue = 0, docNet = 0, refPay = 0, lying = 0;
    for (const r of scopedRows) {
      const c = computeStationary(r);
      revenue += c.total;
      docNet += c.doctorNet;
      refPay += c.referrerPay;
      if (r.status === 'yotibdi') lying += 1;
    }
    return { revenue, docNet, refPay, lying };
  }, [scopedRows]);

  // Tanlangan bemorning davolash tarixidan tashxis va bo'lim takliflari
  const historyFor = useMemo(() => {
    const pid = modal?.patientId;
    const name = modal?.patientName?.trim();
    const mine = treatments
      .filter((t) => (pid ? t.patientId === pid : name ? t.patient === name : false))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const dx = Array.from(new Set(mine.map((t) => t.diagnosis).filter(Boolean))) as string[];
    const dept = Array.from(new Set(mine.map((t) => t.department).filter(Boolean))) as string[];
    return { count: mine.length, dx, dept, recent: mine.slice(0, 4), last: mine[0] };
  }, [treatments, modal?.patientId, modal?.patientName]);

  const patientSuggestions = useMemo(() => {
    const needle = patientQ.trim().toLowerCase();
    if (!needle) return [];
    return patients.filter((p) => !p.archived && p.fullName.toLowerCase().includes(needle)).slice(0, 6);
  }, [patients, patientQ]);

  // Yo'naltirgan summa: xodimga belgilangan qoida (qat'iy yoki foiz) bo'yicha avtomatik;
  // admin qo'lda o'zgartirsa — shu qiymat qoladi.
  const refManual = useRef(false);
  function withAutoRef(f: FormState): FormState {
    if (refManual.current) return f;
    const refId = employees.find((e) => e.fullName === f.referrerName)?.id;
    const total = (Number(f.days) || 0) * roomPrice(f.roomNo, rooms, dailyFee);
    return { ...f, referrerAmount: String(statReferrerAmount(refId, total)) };
  }
  function openCreate() {
    refManual.current = false;
    setErr('');
    setPatientQ('');
    setModal(emptyForm());
  }
  function openEdit(r: StationaryTreatment) {
    refManual.current = true; // saqlangan summa o'zgarmasin
    setErr('');
    setPatientQ(r.patientName);
    setModal({
      id: r.id,
      patientId: r.patientId,
      patientName: r.patientName,
      patientJshshir: r.patientJshshir,
      doctorName: r.doctorName,
      referrerName: r.referrerName,
      diagnosis: r.diagnosis,
      department: r.department,
      roomNo: r.roomNo,
      admitDate: r.admitDate,
      dischargeDate: r.dischargeDate,
      days: String(r.days),
      dailyPrice: String(r.dailyPrice),
      doctorSharePercent: String(r.doctorSharePercent),
      referrerAmount: String(r.referrerAmount),
      status: r.status,
      note: r.note,
    });
  }
  function close() { setModal(null); setErr(''); }

  // Modal ichidagi tirik hisob-kitob
  const calc = modal ? computeStationary({
    days: Number(modal.days) || 0,
    dailyPrice: roomPrice(modal.roomNo, rooms, dailyFee),
    doctorSharePercent: Number(modal.doctorSharePercent) || 0,
    referrerAmount: Number(modal.referrerAmount) || 0,
  }) : null;

  function setModalDates(patch: Partial<FormState>) {
    if (!modal) return;
    const next = { ...modal, ...patch };
    // Kun soni avtomatik: chiqarilgan sana bo'lsa — yotgan→chiqarilgan,
    // bo'lmasa (hali yotibdi) — yotgan sanadan bugungacha.
    const end = next.dischargeDate || todayIso();
    const d = daysBetween(next.admitDate, end);
    if (d > 0) next.days = String(d);
    setModal(withAutoRef(next));
  }

  // Majburiy maydonlar — barchasi to'ldirilmaguncha saqlab bo'lmaydi
  const missing = modal ? ([
    [!modal.patientName.trim(), 'Bemor'],
    [!modal.doctorName.trim(), 'Davolovchi shifokor'],
    [!modal.referrerName.trim(), "Yo'naltirgan shifokor"],
    [!modal.diagnosis.trim(), 'Tashxis'],
    [!modal.admitDate, 'Yotgan sana'],
    [!(Number(modal.days) > 0), 'Kun soni'],
  ] as [boolean, string][]).filter(([bad]) => bad).map(([, label]) => label) : ['—'];
  const valid = !!modal && missing.length === 0;

  async function save() {
    if (!modal || !valid) return;
    const payload = {
      patientId: modal.patientId,
      patientName: modal.patientName.trim(),
      patientJshshir: modal.patientJshshir,
      doctorName: modal.doctorName.trim(),
      referrerName: modal.referrerName.trim(),
      diagnosis: modal.diagnosis.trim(),
      department: modal.department.trim(),
      roomNo: modal.roomNo.trim(),
      admitDate: modal.admitDate,
      dischargeDate: modal.dischargeDate,
      days: Math.max(1, Math.round(Number(modal.days) || 1)),
      dailyPrice: roomPrice(modal.roomNo.trim(), rooms, dailyFee), // server ham xona narxini qo'yadi
      doctorSharePercent: Math.min(100, Math.max(0, Math.round(Number(modal.doctorSharePercent) || 0))),
      referrerAmount: Math.max(0, Math.round(Number(modal.referrerAmount) || 0)),
      status: modal.status,
      note: modal.note.trim(),
    };
    try {
      if (modal.id) await updateStationary(modal.id, payload);
      else await addStationary(payload);
      close();
    } catch (e) {
      console.error(e);
      setErr("Saqlashda xatolik yuz berdi. Qayta urinib ko'ring.");
    }
  }

  async function handleDelete(r: StationaryTreatment) {
    if (!confirm(`${r.patientName} — statsionar yozuvini o'chirasizmi?`)) return;
    try { await removeStationary(r.id); } catch (e) { console.error(e); }
  }

  return (
    <div>
      <section className={'stp-panel' + (feeEdit !== null ? ' is-edit' : '')} aria-labelledby="stp-tariff">
        <header className="stp-head">
          <div>
            <h3 id="stp-tariff">Kunlik tariflar</h3>
            <p>Narx o‘zgarsa hozir yotganlar qayta hisoblanadi.</p>
          </div>
          {isAdmin && feeEdit === null && (
            <button className="admin-btn admin-btn-ghost" onClick={openTariffs}><Edit size={13} /> Tahrirlash</button>
          )}
        </header>

        {feeEdit === null ? (
          <ul className="stp-tariffs">
            <li className="stp-tariff is-base"><span>Xonasiz</span><strong>{som(dailyFee)}</strong><em>/ kun</em></li>
            {rooms.map((r) => <li key={r.name} className="stp-tariff"><span>{r.name}</span><strong>{som(r.price)}</strong><em>/ kun</em></li>)}
          </ul>
        ) : (
          <form className="stp-form" onSubmit={(e) => { e.preventDefault(); void saveTariffs(); }}>
            <div className="stp-row">
              <input value="Xonasiz" disabled aria-label="Umumiy tarif" />
              <input type="number" min={0} value={feeEdit} onChange={(e) => setFeeEdit(e.target.value)} aria-label="Xonasiz kunlik narx" autoFocus />
              <span />
            </div>
            {(roomEdit ?? []).map((r, i) => (
              <div key={i} className="stp-row">
                <input value={r.name} placeholder="Xona nomi" aria-label="Xona nomi" onChange={(e) => setRoomEdit((l) => l!.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
                <input type="number" min={0} value={r.price} placeholder="Kunlik narx" aria-label="Kunlik narx" onChange={(e) => setRoomEdit((l) => l!.map((x, k) => (k === i ? { ...x, price: e.target.value } : x)))} />
                <button type="button" className="admin-icon-btn danger" title="Xonani o‘chirish" aria-label="Xonani o‘chirish" onClick={() => setRoomEdit((l) => l!.filter((_, k) => k !== i))}>×</button>
              </div>
            ))}
            <div className="stp-actions">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setRoomEdit((l) => [...(l ?? []), { name: '', price: '' }])}><Plus size={13} /> Xona qo‘shish</button>
              <span style={{ flex: 1 }} />
              <button type="button" className="admin-btn admin-btn-ghost" disabled={feeBusy} onClick={closeTariffs}>Bekor</button>
              <button type="submit" className="admin-btn admin-btn-primary" disabled={feeBusy}><Save size={13} /> {feeBusy ? 'Saqlanmoqda…' : 'Saqlash'}</button>
            </div>
          </form>
        )}
        {feeErr && <div className="stat-fee-err" role="alert">{feeErr}</div>}
      </section>

      <div className="stp-toolbar">
        <div className="tr-search">
          <Search size={14} />
          <input type="text" placeholder="Bemor yoki shifokor nomi..." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="stp-seg" role="group" aria-label="Holat">
          {([['all', 'Barchasi'], ['yotibdi', 'Yotibdi'], ['chiqarildi', 'Chiqarildi']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={statusFilter === k} onClick={() => setStatusFilter(k)}>{label}</button>
          ))}
        </div>
        <span className="stp-count">Topildi: <strong>{filtered.length}</strong></span>
        <dl className="stp-mini">
          <div><dt>Hozir yotganlar</dt><dd>{totals.lying}</dd><small>jami yozuv: {scopedRows.length}</small></div>
          <div className="is-primary"><dt>Statsionar daromadi</dt><dd>{som(totals.revenue)}</dd></div>
        </dl>
        {/* Sahifa sarlavhasida joy berilgan bo'lsa tugma o'sha yerga chiqadi */}
        {!readOnly && (actionSlot === undefined
          ? <button className="admin-btn admin-btn-primary stp-new" onClick={openCreate}><Plus size={15} /> Yangi statsionar</button>
          : actionSlot && createPortal(<button className="admin-btn admin-btn-primary" onClick={openCreate}><Plus size={15} /> Yangi statsionar</button>, actionSlot))}
      </div>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Bemor</th>
              <th>Shifokor</th>
              <th>Yo'naltirgan</th>
              <th>Yotgan kuni</th>
              <th className="admin-cell-right">Kunlik narx</th>
              <th className="admin-cell-right">Jami</th>
              <th className="admin-cell-right">Shifokor ulushi</th>
              <th>Holat</th>
              <th className="admin-cell-right" style={{ minWidth: 100 }}>Amallar</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={9} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Statsionar yozuvi topilmadi.</td></tr>
            ) : filtered.map((r) => {
              const c = computeStationary(r);
              return (
                <tr key={r.id}>
                  <td>
                    {r.patientId ? (
                      <button type="button" className="stat-patient-link" title="Bemor sahifasini ochish"
                        onClick={() => setCardPatientId(r.patientId)}>
                        <strong>{r.patientName}</strong>
                      </button>
                    ) : (
                      <strong>{r.patientName}</strong>
                    )}
                    {r.diagnosis && <div style={{ fontSize: 12, color: '#64748b' }}>{r.diagnosis}</div>}
                  </td>
                  <td className="admin-cell-muted">{r.doctorName || '—'}</td>
                  <td className="admin-cell-muted">{r.referrerName || '—'}</td>
                  <td>{r.days} kun<div style={{ fontSize: 12, color: '#64748b' }}>{r.admitDate}{r.dischargeDate ? ` → ${r.dischargeDate}` : ''}</div></td>
                  <td className="admin-cell-right">{som(r.dailyPrice)}</td>
                  <td className="admin-cell-right"><strong>{som(c.total)}</strong></td>
                  <td className="admin-cell-right">
                    <strong>{som(c.doctorNet)}</strong>
                    <div style={{ fontSize: 12, color: '#64748b' }}>{r.doctorSharePercent}% · yo'nalt. {som(c.referrerPay)}</div>
                  </td>
                  <td><span className={`admin-chip chip-${r.status === 'chiqarildi' ? 'ok' : 'wait'}`}>{r.status}</span></td>
                  <td className="admin-cell-right" style={{ whiteSpace: 'nowrap' }}>
                    <div className="tr-actions">
                    {!readOnly ? (
                      <>
                        <button className="admin-icon-btn sm" aria-label="Tahrirlash" onClick={() => openEdit(r)}><Edit size={14} /></button>
                        {isAdmin && <button className="admin-icon-btn sm" aria-label="O'chirish" onClick={() => handleDelete(r)}><Trash2 size={14} /></button>}
                      </>
                    ) : (
                      <button className="admin-icon-btn sm" aria-label="Ko'rish" title={canCompletePlan ? "Kunlik topshiriqlarni ko'rish va bajarilganini belgilash" : "Ko'rish"} onClick={() => openEdit(r)}><Eye size={14} /></button>
                    )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {modal && (
        <div className="appt-modal-backdrop" onClick={close}>
          <div className="tp-modal stat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tw-head">
              <h2><BedDouble size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />{modal.id ? 'Statsionarni tahrirlash' : 'Yangi statsionar davolash'}</h2>
              <button className="admin-icon-btn sm" onClick={close} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="tw-body">
              <div className="appt-modal-row">
                {/* Bemor */}
                <label className="tw-label" style={{ position: 'relative' }}>
                  <span>Bemor <b className="stat-req">*</b></span>
                  <input
                    type="text"
                    value={patientQ}
                    onChange={(e) => { setPatientQ(e.target.value); setModal({ ...modal, patientName: e.target.value, patientId: '', patientJshshir: undefined }); }}
                    placeholder="Bemor ismini yozing..."
                  />
                  {patientSuggestions.length > 0 && modal.patientName !== patientSuggestions[0]?.fullName && (
                    <div className="stat-suggest">
                      {patientSuggestions.map((p) => (
                        <button key={p.id} type="button" onClick={() => {
                          setPatientQ(p.fullName);
                          setModal({ ...modal, patientId: p.id, patientName: p.fullName, patientJshshir: p.jshshir });
                        }}>
                          <strong>{p.fullName}</strong>{p.phone ? <small> · {p.phone}</small> : null}
                        </button>
                      ))}
                    </div>
                  )}
                </label>
                <label className="tw-label">
                  <span>Olib boruvchi shifokor <b className="stat-req">*</b></span>
                  <select value={modal.doctorName} onChange={(e) => setModal({ ...modal, doctorName: e.target.value })}>
                    <option value="">— Tanlang —</option>
                    {doctors.map((d) => <option key={d} value={d}>{d}</option>)}
                    {/* Eski yozuvlar uchun — joriy qiymat ro'yxatda bo'lmasa ham ko'rinsin */}
                    {modal.doctorName && !doctors.includes(modal.doctorName) && (
                      <option value={modal.doctorName} disabled>{modal.doctorName} (noto'g'ri — faqat shifokor/stomatolog)</option>
                    )}
                  </select>
                </label>
                <label className="tw-label">
                  <span>Yo'naltirgan shifokor <b className="stat-req">*</b></span>
                  <select value={modal.referrerName} onChange={(e) => setModal(withAutoRef({ ...modal, referrerName: e.target.value }))}>
                    <option value="">— Tanlang —</option>
                    {doctors.map((d) => <option key={d} value={d}>{d}</option>)}
                    {modal.referrerName && !doctors.includes(modal.referrerName) && (
                      <option value={modal.referrerName} disabled>{modal.referrerName} (noto'g'ri — faqat shifokor/stomatolog)</option>
                    )}
                  </select>
                </label>
              </div>

              {modal.patientId && (
                <div className="stat-history">
                  <div className="stat-history-head">
                    <span><strong>{modal.patientName}</strong> — davolash tarixi ({historyFor.count} ta)</span>
                    <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setCardPatientId(modal.patientId)}>
                      <FolderOpen size={14} /> Kartani ochish
                    </button>
                  </div>
                  {historyFor.dx.length > 0 && (
                    <div className="stat-dx-list">
                      <small>Tashxislar:</small>
                      {historyFor.dx.map((d) => (
                        <button type="button" key={d} className={'stat-dx-chip' + (modal.diagnosis === d ? ' is-on' : '')} title="Tashxis sifatida qo'yish" onClick={() => setModal({ ...modal, diagnosis: d })}>{d}</button>
                      ))}
                    </div>
                  )}
                  {historyFor.recent.length > 0 ? (
                    <table className="stat-history-table">
                      <thead><tr><th>Sana</th><th>Tashxis</th><th>Shifokor</th><th>Holat</th></tr></thead>
                      <tbody>
                        {historyFor.recent.map((t) => (
                          <tr key={t.id}>
                            <td>{t.date || '—'}</td>
                            <td><strong>{t.diagnosis || t.service || '—'}</strong></td>
                            <td>{t.doctor || '—'}</td>
                            <td>{t.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="stat-history-empty">Bu bemorda oldingi davolash yozuvi yo'q.</div>
                  )}
                </div>
              )}

              <div className="appt-modal-row">
                <label className="tw-label" style={{ flex: '2 1 0' }}>
                  <span>Tashxis <b className="stat-req">*</b></span>
                  <textarea className="stat-dx-input" rows={2} value={modal.diagnosis} onChange={(e) => setModal({ ...modal, diagnosis: e.target.value })} placeholder={historyFor.dx.length ? 'Tarixdagi tashxisni bosing yoki to\'liq yozing...' : 'Tashxisni to\'liq yozing...'} />
                </label>
                <label className="tw-label">
                  <span>Bo'lim</span>
                  <input type="text" list="stat-dept" value={modal.department} onChange={(e) => setModal({ ...modal, department: e.target.value })} placeholder="Ixtiyoriy" />
                </label>
                <label className="tw-label" style={{ maxWidth: 240 }}>
                  <span>Xona</span>
                  <select value={modal.roomNo} onChange={(e) => setModal(withAutoRef({ ...modal, roomNo: e.target.value }))}>
                    <option value="">Xonasiz — {som(dailyFee)}</option>
                    {rooms.map((r) => <option key={r.name} value={r.name}>{r.name} — {som(r.price)}</option>)}
                    {modal.roomNo && !rooms.some((r) => r.name === modal.roomNo) && <option value={modal.roomNo}>{modal.roomNo}</option>}
                  </select>
                </label>
              </div>
              <datalist id="stat-dept">{historyFor.dept.map((d) => <option key={d} value={d} />)}</datalist>

              <div className="appt-modal-row">
                <label className="tw-label">
                  <span>Yotgan sana <b className="stat-req">*</b></span>
                  <CalendarField value={modal.admitDate} onChange={(v) => setModalDates({ admitDate: v })} />
                </label>
                <label className="tw-label">
                  <span>Chiqarilgan sana</span>
                  <CalendarField value={modal.dischargeDate} onChange={(v) => setModalDates({ dischargeDate: v, status: v ? 'chiqarildi' : modal.status })} />
                </label>
                <label className="tw-label" style={{ maxWidth: 100 }}>
                  <span>Kun soni <small className="stat-auto">(avto)</small></span>
                  <div className="stat-days">{Number(modal.days) || 0} <em>kun</em></div>
                </label>
                <label className="tw-label" style={{ maxWidth: 160 }}>
                  <span>Holat</span>
                  <select value={modal.status} onChange={(e) => setModal({ ...modal, status: e.target.value as any })}>
                    <option value="yotibdi">Yotibdi</option>
                    <option value="chiqarildi">Chiqarildi</option>
                  </select>
                </label>
              </div>

              <div className="stat-pricing">
                <div className="stat-pricing-head">
                  <span>Moliyaviy sozlamalar</span>
                  <small>kunlik to'lov — admin belgilaydi</small>
                </div>
                <div className="appt-modal-row">
                  <label className="tw-label">
                    <span>1 kunlik narx (so'm)</span>
                    <input type="text" readOnly value={new Intl.NumberFormat('uz-UZ').format(dailyFee)} />
                  </label>
                  {isAdmin && (<>
                    <label className="tw-label" style={{ maxWidth: 140 }}>
                      <span>Shifokorlar ulushi (%)</span>
                      <input type="number" min={0} max={100} value={modal.doctorSharePercent} onChange={(e) => setModal({ ...modal, doctorSharePercent: e.target.value })} />
                    </label>
                    <label className="tw-label">
                      <span>Yo'naltirganga (so'm)</span>
                      <input type="number" min={0} value={modal.referrerAmount} onChange={(e) => { refManual.current = true; setModal({ ...modal, referrerAmount: e.target.value }); }} />
                    </label>
                  </>)}
                </div>
              </div>

              

              {calc && (
                <div className="stat-calc">
                  <div><small>Jami summa ({Number(modal.days) || 0} kun × {som(dailyFee)})</small><strong>{som(calc.total)}</strong></div>
                  <div><small>Shifokor ulushi ({modal.doctorSharePercent || 0}%)</small><strong>{som(calc.doctorShareGross)}</strong></div>
                  <div><small>Yo'naltirganga (bir marta)</small><strong>{som(calc.referrerPay)}</strong></div>
                  <div className="stat-calc-net"><small>Shifokorga qoladi</small><strong>{som(calc.doctorNet)}</strong></div>
                  <div><small>Korxonaga qoladi</small><strong>{som(calc.total - calc.doctorShareGross)}</strong></div>
                </div>
              )}

              {modal.id && (
                <div className="stat-nurse-plan">
                  <div className="stat-pricing-head">
                    <span>Kunlik hamshira xizmatlari</span>
                    <small>{canEditPlan ? 'shifokor rejalashtiradi, hamshira bajaradi' : canCompletePlan ? 'bajarganingizni belgilang' : 'faqat ko\'rish'}</small>
                  </div>
                  {canEditPlan && (
                    <div className="appt-modal-row stat-na-form">
                      <label className="tw-label">
                        <span>Xizmat</span>
                        <select value={naSvcId} onChange={(e) => setNaSvcId(e.target.value)}>
                          <option value="">— tanlang —</option>
                          <optgroup label="Hamshira xizmatlari">
                            {nurseServices.filter((x) => x.active).map((x) => (
                              <option key={x.id} value={x.id}>{x.name} — {som(x.price)} ({x.nurseShare}%)</option>
                            ))}
                          </optgroup>
                          <optgroup label="Barcha xizmatlar (ulushsiz)">
                            {generalServicesForNurse.map((x) => (
                              <option key={x.id} value={'gen:' + x.id}>{x.name} — {som(x.price)}{x.catName ? ` [${x.catName}]` : ''}</option>
                            ))}
                          </optgroup>
                        </select>
                      </label>
                      <label className="tw-label" style={{ maxWidth: 160 }}>
                        <span>Dan</span>
                        <CalendarField value={naBulkFrom || naDate} onChange={(v) => { setNaBulkFrom(v); setNaDate(v); }} />
                      </label>
                      <label className="tw-label" style={{ maxWidth: 160 }}>
                        <span>Gacha <small style={{ color: '#64748b' }}>(ixtiyoriy)</small></span>
                        <CalendarField value={naBulkTo} onChange={setNaBulkTo} />
                      </label>
                      <label className="tw-label" style={{ maxWidth: 110 }}>
                        <span>Kuniga <small style={{ color: '#64748b' }}>(mahal)</small></span>
                        <input type="number" min={1} max={12} value={naTimesPerDay} onChange={(e) => setNaTimesPerDay(e.target.value)} />
                      </label>
                      <label className="tw-label">
                        <span>Hamshira <small style={{ color: '#64748b' }}>(ixtiyoriy)</small></span>
                        <select value={naNurseId} onChange={(e) => setNaNurseId(e.target.value)}>
                          <option value="">Har qaysi hamshira</option>
                          {employees.filter((e) => !e.archived && e.role === 'hamshira').map((e) => (
                            <option key={e.id} value={e.id}>{e.fullName}</option>
                          ))}
                        </select>
                      </label>
                      <label className="tw-label" style={{ flex: '2 1 100%' }}>
                        <span>Izoh — dori va qo'llanish tartibi <small style={{ color: '#64748b' }}>(ixtiyoriy)</small></span>
                        <input type="text" value={naNote} onChange={(e) => setNaNote(e.target.value)} placeholder="Masalan: Ketorol 1 ml mushak ichiga, Furosemid 40 mg og'iz orqali, ovqatdan keyin..." />
                      </label>
                      <button type="button" className="admin-btn admin-btn-primary" disabled={!naSvcId || !(naBulkFrom || naDate)}
                        onClick={async () => {
                          // Hamshira xizmati yoki umumiy xizmat (gen: prefiksi bilan farqlanadi)
                          const isGeneral = naSvcId.startsWith('gen:');
                          const realId = isGeneral ? naSvcId.slice(4) : naSvcId;
                          const nurseSvc = !isGeneral ? nurseServices.find((x) => x.id === realId) : null;
                          const genSvc = isGeneral ? generalServicesForNurse.find((x) => x.id === realId) : null;
                          const svcName = nurseSvc?.name ?? genSvc?.name;
                          const svcPrice = nurseSvc?.price ?? genSvc?.price ?? 0;
                          const svcShare = nurseSvc?.nurseShare ?? 0; // umumiy xizmatlar ulushsiz
                          const svcId = realId;
                          if ((!nurseSvc && !genSvc) || !modal.id) return;
                          const from = naBulkFrom || naDate;
                          const to = naBulkTo || from;
                          const d1 = new Date(from); const d2 = new Date(to);
                          if (isNaN(d1.getTime()) || isNaN(d2.getTime()) || d2 < d1) return;
                          const times = Math.max(1, Math.min(12, Math.round(Number(naTimesPerDay) || 1)));
                          for (let d = new Date(d1); d <= d2; d.setDate(d.getDate() + 1)) {
                            const iso = d.toISOString().slice(0, 10);
                            for (let k = 0; k < times; k += 1) {
                              const mahal = times > 1 ? `${k + 1}/${times} mahal` : '';
                              const noteText = [mahal, naNote.trim()].filter(Boolean).join(' — ');
                              await addNurseAssignment({
                                stationaryId: modal.id,
                                patientId: modal.patientId || null,
                                patientName: modal.patientName.trim(),
                                serviceId: svcId,
                                serviceName: svcName!,
                                servicePrice: svcPrice,
                                nurseShare: svcShare,
                                date: iso,
                                assignedNurseId: naNurseId || null,
                                note: noteText,
                              });
                            }
                          }
                          setNaSvcId(''); setNaBulkFrom(''); setNaBulkTo(''); setNaDate(todayIso()); setNaTimesPerDay('1'); setNaNote('');
                        }}>
                        <Plus size={14} /> Qo'shish
                      </button>
                    </div>
                  )}
                  {(() => {
                    const rows = assignments.filter((a) => a.stationaryId === modal.id).sort((a, b) => a.date.localeCompare(b.date));
                    if (rows.length === 0) return <div style={{ color: '#64748b', fontSize: 12, padding: 6 }}>Hali topshiriq yo'q.</div>;
                    const sumSvc = rows.reduce((x, r) => x + r.servicePrice, 0);
                    const sumNurse = rows.reduce((x, r) => x + Math.round(r.servicePrice * r.nurseShare / 100), 0);
                    const sumClinic = sumSvc - sumNurse;
                    const done = rows.filter((r) => r.status === 'bajarildi').length;
                    // Xizmat bo'yicha guruhlab rejalashtirilgan sanalarni ko'rsatamiz (admin/shifokor/stomotolog/hamshira ko'radi)
                    // Har xizmat uchun: sana -> {total, done}; izohlar unikal to'planadi
                    const byService = new Map<string, { name: string; unitPrice: number; share: number; dates: Map<string, { total: number; done: number }>; notes: Set<string> }>();
                    for (const r of rows) {
                      const g = byService.get(r.serviceName) || { name: r.serviceName, unitPrice: r.servicePrice, share: r.nurseShare, dates: new Map(), notes: new Set<string>() };
                      const cur = g.dates.get(r.date) || { total: 0, done: 0 };
                      cur.total += 1;
                      if (r.status === 'bajarildi') cur.done += 1;
                      g.dates.set(r.date, cur);
                      const raw = (r.note || '').replace(/^\d+\/\d+\s+mahal(\s+—\s+)?/, '').trim();
                      if (raw) g.notes.add(raw);
                      byService.set(r.serviceName, g);
                    }
                    const fmtD = (iso: string) => {
                      const d = new Date(iso); const p = (x: number) => String(x).padStart(2, '0');
                      return `${p(d.getDate())}.${p(d.getMonth() + 1)}`;
                    };
                    const totalMahal = rows.length;
                    const totalUniqueDays = new Set(rows.map((r) => r.date)).size;
                    const totalPaidDone = rows.filter((r) => r.status === 'bajarildi').reduce((x, r) => x + r.servicePrice, 0);
                    const totalPaidDoneNurse = rows.filter((r) => r.status === 'bajarildi').reduce((x, r) => x + Math.round(r.servicePrice * r.nurseShare / 100), 0);
                    const totalPlanned = rows.reduce((x, r) => x + r.servicePrice, 0);
                    return (
                      <>
                        <div className="stat-na-summary">
                          <div><small>Jami kun</small><strong>{totalUniqueDays}</strong></div>
                          <div><small>Jami mahal (ish)</small><strong>{totalMahal}</strong></div>
                          <div><small>Bajarildi</small><strong style={{ color: '#047857' }}>{done}/{totalMahal}</strong></div>
                          <div><small>Rejalashtirilgan summa</small><strong>{som(totalPlanned)}</strong></div>
                          <div><small>Kassaga tushdi (bajarilgan)</small><strong style={{ color: '#047857' }}>{som(totalPaidDone)}</strong></div>
                          <div><small>Hamshiralarga (bajarilgan)</small><strong style={{ color: '#0ea5e9' }}>{som(totalPaidDoneNurse)}</strong></div>
                        </div>
                        <div className="stat-na-dates">
                          {Array.from(byService.values()).map((g) => (
                            <div key={g.name} className="stat-na-dates-row">
                              <strong className="stat-na-svc">{g.name}</strong>
                              <span className="stat-na-dates-list">
                                {Array.from(g.dates.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([date, info]) => {
                                  const allDone = info.done >= info.total;
                                  return (
                                    <span key={date} className={'stat-na-date-chip' + (allDone ? ' is-done' : info.done > 0 ? ' is-partial' : '')}
                                      title={info.total > 1 ? `${info.done}/${info.total} mahal bajarildi` : ''}>
                                      {fmtD(date)}{info.total > 1 ? <sup> ×{info.total}</sup> : null}
                                    </span>
                                  );
                                })}
                              </span>
                              <span className="stat-na-count">{(() => {
                                const dayCount = g.dates.size;
                                const totalMahal = Array.from(g.dates.values()).reduce((x, v) => x + v.total, 0);
                                const perDayCounts = Array.from(g.dates.values()).map((v) => v.total);
                                const avgPerDay = dayCount > 0 ? (totalMahal / dayCount) : 0;
                                const uniform = perDayCounts.every((n) => n === perDayCounts[0]);
                                const perDay = uniform ? perDayCounts[0] : avgPerDay;
                                const dailySum = Math.round(perDay) * g.unitPrice;
                                const total = totalMahal * g.unitPrice;
                                const nurse = Math.round(total * g.share / 100);
                                const clinic = total - nurse;
                                return (
                                  <>
                                    <strong>{dayCount} kun × {uniform ? perDayCounts[0] : `~${avgPerDay.toFixed(1)}`} mahal</strong> = <strong>{totalMahal} ish</strong>
                                    <span className="stat-na-break">
                                      <span>kuniga: <strong>{som(dailySum)}</strong></span>
                                      <span>jami ({totalMahal} × {som(g.unitPrice)}): <strong style={{ color: '#0f172a' }}>{som(total)}</strong></span>
                                      <span style={{ color: '#047857' }}>hamshiraga: <strong>{som(nurse)}</strong></span>
                                      <span style={{ color: '#1d4ed8' }}>klinikaga: <strong>{som(clinic)}</strong></span>
                                    </span>
                                  </>
                                );
                              })()}</span>
                              {g.notes.size > 0 && (
                                <div className="stat-na-notes">
                                  {Array.from(g.notes).map((n, i) => (
                                    <div key={i} className="stat-na-note">💊 {n}</div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                        <div className="stat-na-table-wrap">
                          <table className="admin-table stat-na-table">
                            <thead>
                              <tr><th>Sana</th><th>Xizmat</th><th>Mahal</th><th>Izoh (dori · qo'llanish)</th><th>Hamshira</th><th className="admin-cell-right">Narx</th><th className="admin-cell-right">Ulush %</th><th className="admin-cell-right">Hamshiraga</th><th>Status</th><th></th></tr>
                            </thead>
                            <tbody>
                              {(() => {
                                // Qatorlarni (sana + xizmat) bo'yicha guruhlaymiz — har kun × xizmat uchun BITTA qator
                                type Grp = { key: string; date: string; serviceName: string; serviceId: string | null; nurseShare: number; unitPrice: number; assignedNurseId: string | null; izoh: string; members: typeof rows };
                                const groups = new Map<string, Grp>();
                                for (const r of rows) {
                                  const key = `${r.date}|${r.serviceName}`;
                                  const izoh = (r.note || '').replace(/^\d+\/\d+\s+mahal(\s+—\s+)?/, '').trim();
                                  const g = groups.get(key) || { key, date: r.date, serviceName: r.serviceName, serviceId: r.serviceId, nurseShare: r.nurseShare, unitPrice: r.servicePrice, assignedNurseId: r.assignedNurseId, izoh, members: [] as typeof rows };
                                  g.members.push(r);
                                  if (izoh && !g.izoh) g.izoh = izoh;
                                  groups.set(key, g);
                                }
                                const groupArr = Array.from(groups.values()).sort((a, b) => a.date.localeCompare(b.date) || a.serviceName.localeCompare(b.serviceName));
                                return groupArr.map((g) => {
                                  const total = g.members.length;
                                  const doneCnt = g.members.filter((x) => x.status === 'bajarildi').length;
                                  const dailySum = total * g.unitPrice;
                                  const dailyNurse = Math.round(dailySum * g.nurseShare / 100);
                                  const nurse = employees.find((e) => e.id === g.assignedNurseId);
                                  const nextPending = g.members.find((x) => x.status !== 'bajarildi' && (!x.assignedNurseId || x.assignedNurseId === user?.id));
                                  const anyPending = g.members.some((x) => x.status !== 'bajarildi');
                                  return (
                                    <tr key={g.key}>
                                      <td>{g.date}</td>
                                      <td>{g.serviceName}</td>
                                      <td><span className="admin-chip chip-info">{doneCnt}/{total}</span></td>
                                      <td style={{ maxWidth: 280, fontSize: 12, color: '#4c1d95' }}>{g.izoh ? <>💊 {g.izoh}</> : <span style={{ color: '#94a3b8' }}>—</span>}</td>
                                      <td>{nurse?.fullName || <span style={{ color: '#64748b' }}>— har qaysi —</span>}</td>
                                      <td className="admin-cell-right">{som(g.unitPrice)} × {total}</td>
                                      <td className="admin-cell-right">{g.nurseShare}%</td>
                                      <td className="admin-cell-right" style={{ color: '#047857' }}>{som(dailyNurse)}<div style={{ fontSize: 10, color: '#64748b' }}>jami {som(dailySum)}</div></td>
                                      <td>
                                        {doneCnt === 0
                                          ? <span className="admin-chip chip-wait">kutilmoqda</span>
                                          : doneCnt === total
                                            ? <span className="admin-chip chip-ok">bajarildi</span>
                                            : <span className="admin-chip chip-info">{doneCnt}/{total} bajarildi</span>}
                                      </td>
                                      <td>
                                        {canEditPlan && anyPending && (
                                          <button className="admin-icon-btn sm" onClick={async () => {
                                            // Guruhdagi barcha kutilayotganlarni o'chirish
                                            for (const m of g.members.filter((x) => x.status !== 'bajarildi')) {
                                              await removeNurseAssignment(m.id);
                                            }
                                          }} aria-label="O'chirish"><Trash2 size={13} /></button>
                                        )}
                                        {canCompletePlan && nextPending && (
                                          <button className="admin-btn admin-btn-primary" style={{ padding: '4px 8px', fontSize: 11 }} onClick={async (ev) => {
                                            if (!user?.id) return;
                                            const btn = ev.currentTarget;
                                            btn.disabled = true; // tez ikki marta bosilsa ham bitta yozuv
                                            const r = nextPending;
                                            const nurseAmt = Math.round(r.servicePrice * r.nurseShare / 100);
                                            try {
                                              const row: any = await addNurseJob({
                                                employeeId: user.id,
                                                serviceId: r.serviceId,
                                                serviceName: r.serviceName,
                                                servicePrice: r.servicePrice,
                                                nurseShare: r.nurseShare,
                                                amount: nurseAmt,
                                                patientId: null,
                                                patientName: modal.patientName || '',
                                                stationaryId: r.stationaryId,
                                                assignmentId: r.id,
                                                date: r.date,
                                                note: '',
                                              } as any);
                                              await updateNurseAssignment(r.id, {
                                                status: 'bajarildi',
                                                completedByNurseId: user.id,
                                                completedAt: Date.now(),
                                                nurseJobId: row?.id ?? null,
                                              });
                                            } catch (e) { console.error(e); alert("Xatolik"); }
                                            btn.disabled = false;
                                          }}><CheckCircle2 size={13} /> Bajardim {total > 1 ? `(${doneCnt + 1}/${total})` : ''}</button>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                });
                              })()}
                            </tbody>
                            <tfoot>
                              <tr>
                                <td colSpan={5}><strong>Jami ({rows.length} ta · {done} bajarildi)</strong></td>
                                <td className="admin-cell-right"><strong>{som(sumSvc)}</strong></td>
                                <td />
                                <td className="admin-cell-right" style={{ color: '#047857' }}><strong>{som(sumNurse)}</strong></td>
                                <td className="admin-cell-right" style={{ color: '#1d4ed8' }} colSpan={2}><strong>klinikaga {som(sumClinic)}</strong></td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {err && <div style={{ color: '#b91c1c', fontSize: 13 }}>{err}</div>}
            </div>
            {!valid && (
              <div className="stat-missing">To'ldirilishi shart: {missing.join(', ')}</div>
            )}
            <div className="tw-foot">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={close}>{readOnly ? 'Yopish' : 'Bekor qilish'}</button>
              {!readOnly && (
                <button type="button" className="admin-btn admin-btn-primary" onClick={save} disabled={!valid}>
                  <Save size={15} /> Saqlash
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {cardPatientId && (
        <div className="appt-modal-backdrop" onClick={() => setCardPatientId(null)}>
          <div className="stat-card-modal" onClick={(e) => e.stopPropagation()}>
            <div className="stat-card-head">
              <strong>Bemor kartasi</strong>
              <button className="admin-icon-btn sm" onClick={() => setCardPatientId(null)} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="stat-card-body">
              <AdminPatientPage patientId={cardPatientId} embedded />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
