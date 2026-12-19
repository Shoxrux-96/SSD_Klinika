import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Edit, Edit3, Eye, FileHeart, MapPin, Phone, Plus, Printer, X } from 'lucide-react';
import { CalendarField } from '../../components/ui/CalendarField';
import { updatePatient, usePatients, type Patient } from '../store';
import { labTestDate, useLabTests, useTreatments, treatmentGrandTotal, treatmentTechAmount, treatmentPayable, trDoctorLabel, trServiceLabel, type LabTestRecord, type Treatment } from '../clinicalData';
import { useTechProducts } from '../techStore';
import { useAuth, getAuthToken } from '../../auth/AuthContext';
import { MedicalCardModal, PatientProfileModal, calcAge, fmtDate } from './AdminPatients';
import { TreatmentWizard } from './TreatmentWizard';
import { Form003View } from './Form003View';
import { PatientCardA4 } from './PatientCardA4';
import { DentalChart } from '../components/DentalChart';

type Tab = 'visits' | 'formula' | 'teeth' | 'payments' | 'calls';
const TABS: { key: Tab; label: string }[] = [
  { key: 'visits', label: 'Tashriflar' },
  { key: 'formula', label: 'Formula' },
  { key: 'teeth', label: 'Tish kartasi' },
  { key: 'payments', label: "To'lovlar" },
  { key: 'calls', label: 'Aloqa tarixi' },
];

// Tish kartasini tahrirlash huquqi: admin, shifokor, stomatolog va texnik
const DENTAL_EDIT_ROLES = ['admin', 'shifokor', 'stomatolog', 'texnik'];

const fmtMoney = (n: number) => new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";
const fmtDuration = (sec?: number | null) =>
  sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '—';

async function getJson<T>(path: string): Promise<T[]> {
  try {
    const tok = getAuthToken();
    const r = await fetch(`/api${path}`, { headers: tok ? { Authorization: `Bearer ${tok}` } : {} });
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

export function AdminPatientPage({ patientId, embedded }: { patientId?: string; embedded?: boolean } = {}) {
  const params = useParams();
  const loc = useLocation();
  const navigate = useNavigate();
  const id = patientId ?? params.id ?? '';
  const portalBase = loc.pathname.startsWith('/clinic') ? '/clinic' : loc.pathname.startsWith('/reception') ? '/reception' : loc.pathname.startsWith('/cashier') ? '/cashier' : '/admin';
  // Davolash sahifasi (modal emas) faqat /admin va /clinic da mavjud
  const canRouteTreatment = portalBase === '/admin' || portalBase === '/clinic';
  const { user } = useAuth();
  const role = user?.role ?? '';
  // RBAC'ga mos yuklash — ruxsati bo'lmagan rollar uchun bu bo'limlarni so'ramaymiz (403 shovqini yo'q).
  const canFinance = ['admin', 'kassir', 'registrator', 'shifokor', 'stomatolog'].includes(role); // transactions, debts
  const canCalls = ['admin', 'registrator', 'shifokor', 'stomatolog'].includes(role);             // call-logs, call-tasks
  const canTech = ['admin', 'shifokor', 'stomatolog', 'kassir', 'registrator', 'hamshira'].includes(role); // tech-products
  const patients = usePatients();
  const patient = patients.find((p) => p.id === id);
  const treatments = useTreatments();
  const techProducts = useTechProducts(canTech);
  const techSaleByName = useMemo(() => new Map(techProducts.map((p) => [p.name, p.salePrice])), [techProducts]);
  const labs = useLabTests();
  const canEditTeeth = DENTAL_EDIT_ROLES.includes(user?.role ?? '');
  // Davolash yozuvini yaratish/tahrirlash — faqat shifokor rollari. Hamshira/laborant: faqat ko'rish.
  const canEditTreatment = ['admin', 'shifokor', 'stomatolog'].includes(role);
  const canEditPatient = role !== 'hamshira'; // hamshira faqat ko'radi

  const [tab, setTab] = useState<Tab>('visits');
  const [cardOpen, setCardOpen] = useState(false);
  const [a4Open, setA4Open] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [viewing, setViewing] = useState<Treatment | null>(null);
  const [editing, setEditing] = useState<Treatment | null>(null);
  const [labViewing, setLabViewing] = useState<LabTestRecord | null>(null);
  const [txns, setTxns] = useState<any[]>([]);
  const [calls, setCalls] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [promos, setPromos] = useState<any[]>([]);
  const [payDate, setPayDate] = useState('');
  const [collapsedDays, setCollapsedDays] = useState<Set<string>>(() => new Set());
  const [openTask, setOpenTask] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
    const empty = Promise.resolve([] as any[]);
    Promise.all([
      canFinance ? getJson<any>('/transactions') : empty,
      canCalls ? getJson<any>('/call-logs') : empty,
      canCalls ? getJson<any>('/call-tasks') : empty,
      getJson<any>('/promo-codes'), // promo-codes — barcha hodim o'qiy oladi
    ]).then(([t, c, tk, pr]) => {
      if (!alive) return;
      setTxns(t); setCalls(c); setTasks(tk); setPromos(pr);
    });
    };
    load();
    window.addEventListener('ssd:data-changed', load); // real-time
    return () => { alive = false; window.removeEventListener('ssd:data-changed', load); };
  }, [id, canFinance, canCalls]);

  // Bemorga tegishli yozuv: avval patientId, bo'lmasa ism bo'yicha (eski yozuvlar)
  const mine = <T extends { patientId?: string; patient?: string; patientName?: string }>(rec: T) => {
    if (!patient) return false;
    if (rec.patientId) return rec.patientId === patient.id;
    return (rec.patient ?? rec.patientName) === patient.fullName;
  };

  const visits = useMemo(
    () => treatments.filter(mine).sort((a, b) => b.date.localeCompare(a.date)),
    [treatments, patient], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const patientLabs = useMemo(
    () => labs.filter(mine).sort((a, b) => (labTestDate(b) || '').localeCompare(labTestDate(a) || '')),
    [labs, patient], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const payments = useMemo(
    () => txns.filter((x) => patient && x.patientId === patient.id),
    [txns, patient],
  );
  // Sana bo'yicha guruhlash (yangidan eskiga)
  const payDays = useMemo(() => {
    const dates = Array.from(new Set(payments.map((x) => String(x.date)))).sort((a, b) => b.localeCompare(a));
    const list = payDate ? dates.filter((d) => d === payDate) : dates;
    return list.map((d) => {
      const items = payments.filter((x) => String(x.date) === d)
        .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0));
      const income = items.filter((x) => x.type === 'income').reduce((s, x) => s + Number(x.amount || 0), 0);
      const refund = items.filter((x) => x.type === 'refund').reduce((s, x) => s + Number(x.amount || 0), 0);
      return { date: d, items, income, refund, net: income - refund };
    });
  }, [payments, payDate]);

  // Aloqa tarixi: bemorning vazifalari va ularga tegishli qo'ng'iroqlar
  const patientTasks = useMemo(
    () => tasks.filter((t) => patient && (t.patientId ? t.patientId === patient.id : t.patient === patient.fullName))
      .sort((a, b) => String(b.dueDate).localeCompare(String(a.dueDate))),
    [tasks, patient],
  );
  const taskIds = useMemo(() => new Set(patientTasks.map((t) => t.id)), [patientTasks]);
  const patientCalls = useMemo(
    () => calls
      .filter((c) => (c.taskId && taskIds.has(c.taskId)) || (patient && c.patient === patient.fullName))
      .sort((a, b) => Number(b.at) - Number(a.at)),
    [calls, taskIds, patient],
  );

  if (!patient) {
    return (
      <div className="admin-page">
        <div className="pp-empty admin-card">
          {patients.length === 0 ? 'Yuklanmoqda…' : 'Bemor topilmadi.'}
          <div><Link to={`${portalBase}/patients`}>← Bemorlar ro‘yxatiga qaytish</Link></div>
        </div>
      </div>
    );
  }

  const age = patient.birthDate ? calcAge(patient.birthDate) : null;
  const genderLabel = patient.gender === 'erkak' ? 'Erkak' : patient.gender === 'ayol' ? 'Ayol' : '';
  const address = [patient.region, patient.district, patient.mahalla, patient.address].filter(Boolean).join(', ');
  const initials = patient.fullName.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();

  const paid = payments.reduce((sum, x) => {
    if (x.type === 'income') return sum + Number(x.amount || 0);
    if (x.type === 'refund') return sum - Number(x.amount || 0);
    return sum;
  }, 0);
  // Qarz = bemorning davolash jami (xizmat + texnik) − to'langan; manfiy bo'lsa 0.
  const patientTreatTotal = treatments
    .filter((t) => (t.patientId ? t.patientId === patient.id : t.patient === patient.fullName))
    .reduce((s, t) => s + treatmentPayable(t, techSaleByName), 0);
  const debtSum = Math.max(0, patientTreatTotal - paid);
  const promoCodes = promoCodesFor(promos, patient.id);

  function toggleDay(d: string) {
    setCollapsedDays((prev) => {
      const next = new Set(prev);
      if (next.has(d)) next.delete(d); else next.add(d);
      return next;
    });
  }

  return (
    <div className="admin-page pp-page">
      <div className="pp-topbar">
        {embedded ? (
          <nav className="pp-crumbs" aria-label="Breadcrumb"><strong>{patient.fullName}</strong></nav>
        ) : (
          <nav className="pp-crumbs" aria-label="Breadcrumb">
            <Link to={`${portalBase}/patients`}>Bemorlar</Link>
            <span>›</span>
            <strong>{patient.fullName}</strong>
          </nav>
        )}
        <div className="pp-actions">
          <button className="admin-btn admin-btn-ghost pp-form-btn" onClick={() => setCardOpen(true)}>
            <FileHeart size={14} /> 043-forma
          </button>
          <button className="admin-btn admin-btn-ghost pp-form-btn" onClick={() => setA4Open(true)} title="Barcha tashriflar — A4 PDF">
            <Printer size={14} /> Tibbiy karta (A4 PDF)
          </button>
          {canEditPatient && (
            <button className="admin-btn admin-btn-ghost" onClick={() => setEditOpen(true)}>
              <Edit3 size={14} /> Tahrirlash
            </button>
          )}
        </div>
      </div>

      <section className="admin-card pp-hero">
        <div className="pp-person">
          <div className="pp-avatar" aria-hidden="true">{initials}</div>
          <div className="pp-person-info">
            <h1>{patient.fullName}</h1>
            <div className="pp-meta">
              {age != null && <span>Yosh: <strong>{age}</strong></span>}
              {patient.birthDate && <span>{patient.birthDate}</span>}
              {genderLabel && <span>{genderLabel}</span>}
            </div>
            {patient.phone && <a className="pp-phone" href={`tel:${patient.phone}`}><Phone size={13} /> {patient.phone}</a>}
            {address && <div className="pp-addr"><MapPin size={13} /> {address}</div>}
          </div>
        </div>

        <div className="pp-stats">
          <div className="pp-stat">
            <small>Bemor ID</small>
            <strong className="pp-mono">#{patient.id.slice(0, 8).toUpperCase()}</strong>
          </div>
          <div className="pp-stat">
            <small>Tashriflar soni</small>
            <strong>{visits.length}</strong>
            <span className="pp-badge">{visits.length <= 1 ? 'Birlamchi qabul' : 'Takroriy qabul'}</span>
          </div>
          <div className="pp-stat">
            <small>Jami to'langan</small>
            <strong className="pp-accent">{fmtMoney(paid)}</strong>
          </div>
          <div className="pp-stat">
            <small>Oxirgi tashrif</small>
            <strong>{visits[0]?.date ?? '—'}</strong>
          </div>
          <div className="pp-stat">
            <small>Qarzdorlik</small>
            {debtSum > 0
              ? <strong className="pp-bad">{fmtMoney(debtSum)}</strong>
              : <strong className="pp-good">Qarz yo'q</strong>}
          </div>
          <div className="pp-stat">
            <small>Promo kodlar</small>
            <strong className="pp-mono">{promoCodes || '—'}</strong>
          </div>
        </div>
      </section>

      <div className="patients-tabs pp-tabs">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      <section className={'admin-card pp-body' + (tab === 'teeth' ? ' pp-body-bare' : '')}>
        {tab === 'visits' && (
          <>
          <div className="pp-section-head">
            <h3>Davolanish tarixi <span className="pp-count">{visits.length} ta</span></h3>
            {canEditTreatment && (
              <button className="admin-btn admin-btn-primary" onClick={() => canRouteTreatment ? navigate(`${portalBase}/treatments/new?patient=${encodeURIComponent(patient.fullName)}`) : setWizardOpen(true)}>
                <Plus size={14} /> Davolash qo'shish
              </button>
            )}
          </div>
          {visits.length === 0 ? <Empty text="Davolash tarixi yo'q" /> : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Bemor</th>
                    <th>Xizmat nomi</th>
                    <th>Shifokor</th>
                    <th>Sana</th>
                    <th className="admin-cell-right">Jami summa</th>
                    <th>Holat</th>
                    <th className="admin-cell-right">Amallar</th>
                  </tr>
                </thead>
                <tbody>
                  {visits.map((t) => {
                    // Tahrir qoidasi davolash tarixi sahifasi bilan bir xil: yakunlangandan keyin 1 kun
                    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
                    const withinGrace = t.status === 'yakunlandi' && (t.date ?? '') >= yesterday;
                    const locked = t.status === 'yakunlandi' && !withinGrace;
                    return (
                      <tr key={t.id}>
                        <td><strong>{t.patient}</strong></td>
                        <td>{trServiceLabel(t)}</td>
                        <td className="admin-cell-muted">{trDoctorLabel(t)}</td>
                        <td>{t.date}</td>
                        <td className="admin-cell-right"><strong>{fmtMoney(treatmentGrandTotal(t, techSaleByName))}</strong></td>
                        <td><span className={`admin-chip chip-${t.status === 'yakunlandi' ? 'ok' : t.status === 'davolanmoqda' ? 'wait' : 'muted'}`}>{t.status}</span></td>
                        <td className="admin-cell-right">
                          <button className="admin-icon-btn sm" aria-label="Ko'rish" title="Tibbiy karta" onClick={() => setViewing(t)}><Eye size={14} /></button>
                          {canEditTreatment && (
                            <button
                              className="admin-icon-btn sm"
                              aria-label="Tahrirlash"
                              title={locked ? "Yakunlanganidan 1 kundan ko'p o'tgan — tahrir yopiq" : "Tahrirlash"}
                              disabled={locked}
                              onClick={() => canRouteTreatment ? navigate(`${portalBase}/treatments/new?id=${t.id}`) : setEditing(t)}
                            ><Edit size={14} /></button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </>
        )}

        {tab === 'formula' && (
          <>
          <div className="pp-section-head">
            <h3>Laboratoriya natijalari <span className="pp-count">{patientLabs.length} ta</span></h3>
            <small className="admin-cell-muted">Faqat ko'rish rejimi</small>
          </div>
          {patientLabs.length === 0 ? <Empty text="Laboratoriya natijalari yo'q" /> : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Sana</th>
                    <th>Tahlil turi</th>
                    <th>Shifokor</th>
                    <th>Laborant</th>
                    <th>Holat</th>
                    <th className="admin-cell-right">Ko'rish</th>
                  </tr>
                </thead>
                <tbody>
                  {patientLabs.map((l) => (
                    <tr key={l.id}>
                      <td className="admin-cell-muted">{labTestDate(l) || '—'}</td>
                      <td><strong>{l.testType}</strong></td>
                      <td>{l.labDoctor || '—'}</td>
                      <td>{l.laborant || '—'}</td>
                      <td><span className={`admin-chip chip-${l.status === 'tayyor' || l.status === 'yakunlandi' ? 'ok' : 'wait'}`}>{l.status}</span></td>
                      <td className="admin-cell-right">
                        <button className="admin-icon-btn sm" aria-label="Ko'rish" onClick={() => setLabViewing(l)}><Eye size={14} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </>
        )}

        {tab === 'teeth' && (
          <DentalChart patientId={patient.id} patientJshshir={patient.jshshir} canEdit={canEditTeeth} />
        )}

        {tab === 'payments' && (
          <>
          <div className="pp-section-head">
            <h3>To'lovlar <span className="pp-count">{payments.length} ta</span></h3>
            <div className="pp-payfilter">
              <CalendarField className="admin-input" value={payDate} onChange={setPayDate} />
              {payDate && <button className="admin-btn admin-btn-ghost" onClick={() => setPayDate('')}><X size={13} /> Barcha sanalar</button>}
            </div>
          </div>
          {payDays.length === 0 ? <Empty text="To'lovlar yo'q" /> : payDays.map((day) => {
            const open = !collapsedDays.has(day.date);
            return (
              <div key={day.date} className="pp-day">
                <button type="button" className="pp-day-head" onClick={() => toggleDay(day.date)} aria-expanded={open}>
                  <strong>{open ? '▾' : '▸'} {day.date}</strong>
                  <span>{day.items.length} ta · kirim {fmtMoney(day.income)}{day.refund ? ` · qaytarish ${fmtMoney(day.refund)}` : ''}</span>
                  <strong className="pp-accent">{fmtMoney(day.net)}</strong>
                </button>
                {open && (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Vaqt</th>
                          <th>Tur</th>
                          <th>Usul</th>
                          <th>Izoh</th>
                          <th className="admin-cell-right">Summa</th>
                        </tr>
                      </thead>
                      <tbody>
                        {day.items.map((x) => (
                          <tr key={x.id}>
                            <td className="admin-cell-muted">{x.createdAt ? fmtDate(Number(x.createdAt)).slice(11) : '—'}</td>
                            <td>{x.type === 'income' ? 'Kirim' : x.type === 'refund' ? 'Qaytarish' : x.type}</td>
                            <td>{x.method || '—'}</td>
                            <td className="admin-cell-muted">{x.description && !String(x.description).startsWith('{') ? x.description : '—'}</td>
                            <td className="admin-cell-right"><strong>{fmtMoney(Number(x.amount || 0))}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
          </>
        )}

        {tab === 'calls' && (
          <>
          <div className="pp-section-head">
            <h3>Vazifalar holati <span className="pp-count">{patientTasks.length} ta</span></h3>
          </div>
          {patientTasks.length === 0 ? <Empty text="Call markaz vazifalari yo'q" /> : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Muddat</th>
                    <th>Sabab</th>
                    <th>Muhimlik</th>
                    <th>Holat</th>
                    <th>Qo'ng'iroqlar</th>
                    <th>Izoh</th>
                  </tr>
                </thead>
                <tbody>
                  {patientTasks.map((t) => {
                    const count = calls.filter((c) => c.taskId === t.id).length;
                    const open = openTask === t.id;
                    return (
                      <Fragment key={t.id}>
                        <tr onClick={() => setOpenTask(open ? null : t.id)} style={{ cursor: count ? 'pointer' : 'default' }}>
                          <td>{t.dueDate}</td>
                          <td>{t.reason}</td>
                          <td>{t.priority}</td>
                          <td><span className={`admin-chip chip-${t.status === 'bajarildi' ? 'ok' : t.status === 'bekor' ? 'muted' : 'wait'}`}>{t.status}</span></td>
                          <td>{count} ta</td>
                          <td className="admin-cell-muted">{t.note || '—'}</td>
                        </tr>
                        {open && count > 0 && (
                          <tr className="tj-sub-row">
                            <td />
                            <td colSpan={5}>
                              {calls.filter((c) => c.taskId === t.id).sort((a, b) => Number(b.at) - Number(a.at)).map((c) => (
                                <div key={c.id} className="pp-call-line">
                                  <span className="admin-cell-muted">{fmtDate(Number(c.at))}</span>
                                  <strong>{c.outcome}</strong>
                                  <span>{fmtDuration(c.duration)}</span>
                                  <span className="admin-cell-muted">{c.note || ''}</span>
                                </div>
                              ))}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="pp-section-head" style={{ marginTop: 10 }}>
            <h3>Qo'ng'iroqlar tarixi <span className="pp-count">{patientCalls.length} ta</span></h3>
          </div>
          {patientCalls.length === 0 ? <Empty text="Qo'ng'iroqlar yo'q" /> : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead><tr><th>Vaqt</th><th>Natija</th><th>Davomiylik</th><th>Izoh</th></tr></thead>
                <tbody>
                  {patientCalls.map((c) => (
                    <tr key={c.id}>
                      <td className="admin-cell-muted">{fmtDate(Number(c.at))}</td>
                      <td>{c.outcome}</td>
                      <td>{fmtDuration(c.duration)}</td>
                      <td>{c.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </>
        )}
      </section>

      {wizardOpen && <TreatmentWizard initialPatient={patient.fullName} onClose={() => setWizardOpen(false)} />}
      {editing && <TreatmentWizard existing={editing} onClose={() => setEditing(null)} />}
      {viewing && <Form003View treatment={viewing} onClose={() => setViewing(null)} />}
      {labViewing && <LabViewModal lab={labViewing} onClose={() => setLabViewing(null)} />}
      {cardOpen && <MedicalCardModal patient={patient} onClose={() => setCardOpen(false)} />}
      {a4Open && <PatientCardA4 patient={patient} onClose={() => setA4Open(false)} />}
      {editOpen && (
        <PatientProfileModal
          patient={patient}
          initialMode="edit"
          onClose={() => setEditOpen(false)}
          onSave={(patch) => { updatePatient(patient.id, patch); setEditOpen(false); }}
        />
      )}
    </div>
  );
}

// Laboratoriya natijasini faqat ko'rish (tahrir va o'chirish yo'q)
function LabViewModal({ lab, onClose }: { lab: LabTestRecord; onClose: () => void }) {
  const entries = Object.entries(lab.results ?? {});
  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <div className="tp-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tw-head">
          <h2>{lab.testType}</h2>
          <button className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
        </div>
        <div className="tw-body">
          <div className="pp-meta">
            <span>Sana: <strong>{labTestDate(lab) || '—'}</strong></span>
            <span>Holat: <strong>{lab.status}</strong></span>
            {lab.labDoctor && <span>Shifokor: <strong>{lab.labDoctor}</strong></span>}
            {lab.laborant && <span>Laborant: <strong>{lab.laborant}</strong></span>}
          </div>
          {entries.length === 0 ? <div className="pp-empty">Natijalar kiritilmagan</div> : (
            <table className="admin-table">
              <thead><tr><th>Ko'rsatkich</th><th className="admin-cell-right">Natija</th></tr></thead>
              <tbody>
                {entries.map(([k, v]) => (
                  <tr key={k}><td>{k}</td><td className="admin-cell-right"><strong>{String(v) || '—'}</strong></td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="tw-foot">
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Yopish</button>
        </div>
      </div>
    </div>
  );
}

function promoCodesFor(promos: any[], patientId: string): string {
  return promos
    .filter((p) => p.patientId === patientId && !p.usedAt)
    .map((p) => p.code)
    .join(', ');
}

function Empty({ text }: { text: string }) {
  return <div className="pp-empty">{text}</div>;
}
