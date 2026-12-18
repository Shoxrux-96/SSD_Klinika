import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Edit, Eye, Plus, Search, Trash2, X } from 'lucide-react';
import { useTreatments, treatmentGrandTotal, removeTreatment, trDoctorLabel, trServiceLabel, type Treatment } from '../clinicalData';
import { useTechProducts } from '../techStore';
import { useEmployees } from '../store';
import { TreatmentFormViewer } from './TreatmentFormViewer';
import { StationaryTreatments } from './StationaryTreatments';
import { useAuth } from '../../auth/AuthContext';

const PAGE_SIZES = [15, 30, 50];

function formatSom(n?: number): string {
  if (!n) return '—';
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";
}

export function AdminTreatments() {
  const treatments = useTreatments();
  const techProducts = useTechProducts();
  const employees = useEmployees();
  const techSaleByName = useMemo(() => new Map(techProducts.map((p) => [p.name, p.salePrice])), [techProducts]);
  // Davolashni qaysi rol yaratgani — shifokor/stomatolog formasi uchun (ism bo'yicha mos keladi)
  const roleByDoctor = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of employees) if (e.fullName) m.set(e.fullName, e.role ?? '');
    return m;
  }, [employees]);
  const defaultTabFor = (t: Treatment): 'f003' | 'stom' =>
    (roleByDoctor.get(t.doctor) === 'stomatolog' || (t.teeth != null && t.teeth.length > 0)) ? 'stom' : 'f003';
  const { user } = useAuth();
  const navigate = useNavigate();
  // Admin barcha davolashlarni ko'radi; boshqa rol (shifokor) — faqat o'ziniki
  const onlyMine = user?.role !== 'admin';
  const myName = user?.fullName ?? '';
  const [q, setQ] = useState('');
  const [serviceFilter, setServiceFilter] = useState('all');
  const [doctorFilter, setDoctorFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pageSize, setPageSize] = useState<number>(15);
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<Treatment | null>(null);
  const [deleting, setDeleting] = useState<Treatment | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const [tab, setTab] = useState<'ambulator' | 'statsionar'>('ambulator');
  const [statSlot, setStatSlot] = useState<HTMLSpanElement | null>(null); // "Yangi statsionar" tugmasi uchun joy
  // Faqat admin davolash yozuvini o'chira oladi
  const canDelete = user?.role === 'admin';

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteErr(null);
    try {
      await removeTreatment(deleting.id);
      setDeleting(null);
    } catch (e: any) {
      setDeleteErr(e?.message || "O'chirishda xatolik yuz berdi.");
    } finally {
      setDeleteBusy(false);
    }
  }

  const services = useMemo(() => {
    const set = new Set<string>();
    treatments.forEach((t) => { if (t.service || t.serviceName) set.add(trServiceLabel(t)); });
    return Array.from(set).sort();
  }, [treatments]);

  const doctors = useMemo(() => {
    const set = new Set<string>();
    treatments.forEach((t) => { if (t.doctor) set.add(trDoctorLabel(t)); });
    return Array.from(set).sort();
  }, [treatments]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return treatments.filter((t) => {
      if (onlyMine && t.doctor !== myName && t.doctor !== user?.id) return false;
      if (needle && !t.patient.toLowerCase().includes(needle)) return false;
      if (serviceFilter !== 'all' && trServiceLabel(t) !== serviceFilter) return false;
      if (doctorFilter !== 'all' && trDoctorLabel(t) !== doctorFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      return true;
    });
  }, [treatments, q, serviceFilter, doctorFilter, statusFilter, onlyMine, myName]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  useEffect(() => { setPage(1); }, [q, serviceFilter, doctorFilter, statusFilter, pageSize]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const start = (page - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);
  const rangeFrom = filtered.length === 0 ? 0 : start + 1;
  const rangeTo = Math.min(start + pageSize, filtered.length);

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>Davolash tarixi</h1>
          <p>Barcha davolash kartalari, tashxislar va kuzatuvdagi bemorlar.</p>
        </div>
        <div className="admin-page-actions" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginLeft: 'auto' }}>
          <div className="patients-tabs" style={{ marginBottom: 0 }}>
            <button className={tab === 'ambulator' ? 'active' : ''} onClick={() => setTab('ambulator')}>Ambulator</button>
            <button className={tab === 'statsionar' ? 'active' : ''} onClick={() => setTab('statsionar')}>Statsionar (yotib davolanish)</button>
          </div>
          {tab === 'statsionar' && <span ref={setStatSlot} style={{ display: 'contents' }} />}
          {tab === 'ambulator' && (
            <button className="admin-btn admin-btn-primary" onClick={() => navigate('/admin/treatments/new')}><Plus size={15} /> Yangi davolash</button>
          )}
        </div>
      </div>

      {tab === 'statsionar' ? (
        <section className="admin-card"><StationaryTreatments actionSlot={statSlot} onlyDoctor={onlyMine ? { id: user?.id ?? '', name: myName } : undefined} /></section>
      ) : (
      <section className="admin-card">
        <div className="tr-toolbar">
          <div className="tr-search">
            <Search size={14} />
            <input
              type="text"
              placeholder="Bemor nomi bo'yicha izlash..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="tr-filter">
            <label>Xizmat:</label>
            <select value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)}>
              <option value="all">Barchasi</option>
              {services.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          {!onlyMine && (
            <div className="tr-filter">
              <label>Shifokor:</label>
              <select value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)}>
                <option value="all">Barchasi</option>
                {doctors.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          )}
          <div className="tr-filter">
            <label>Holat:</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">Barchasi</option>
              <option value="rejalashtirildi">Rejalashtirildi</option>
              <option value="davolanmoqda">Davolanmoqda</option>
              <option value="yakunlandi">Yakunlandi</option>
            </select>
          </div>
          <div className="tr-count">
            Topildi: <strong>{filtered.length}</strong>
          </div>
        </div>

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
                <th className="admin-cell-right" style={{ minWidth: 120 }}>Amallar</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>
                    Hech narsa topilmadi.
                  </td>
                </tr>
              ) : pageRows.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.patient}</strong></td>
                  <td>{trServiceLabel(t)}</td>
                  <td className="admin-cell-muted">{trDoctorLabel(t)}</td>
                  <td>{t.date}</td>
                  <td className="admin-cell-right"><strong>{formatSom(treatmentGrandTotal(t, techSaleByName))}</strong></td>
                  <td><span className={`admin-chip chip-${t.status === 'yakunlandi' ? 'ok' : t.status === 'davolanmoqda' ? 'wait' : 'muted'}`}>{t.status}</span></td>
                  <td className="admin-cell-right" style={{ whiteSpace: 'nowrap', minWidth: 120 }}><div className="tr-actions">
                    <button className="admin-icon-btn sm" aria-label="Ko'rish" title="Tibbiy karta" onClick={() => setViewing(t)}><Eye size={14} /></button>
                    {(() => {
                      // 1 kunlik grace: yakunlangan bo'lsa ham, davolash sanasi bugun yoki
                      // kecha bo'lsa — tahrir imkoni saqlanadi. Keyin bloklanadi.
                      const today = new Date();
                      const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000)
                        .toISOString().slice(0, 10);
                      const withinGrace = t.status === 'yakunlandi' && (t.date ?? '') >= yesterday;
                      const locked = t.status === 'yakunlandi' && !withinGrace;
                      return (
                        <button
                          className="admin-icon-btn sm"
                          aria-label="Tahrirlash"
                          title={locked ? "Yakunlanganidan 1 kundan ko'p o'tgan — tahrir yopiq" : "Tahrirlash"}
                          disabled={locked}
                          onClick={() => navigate(`/admin/treatments/new?id=${t.id}`)}
                        ><Edit size={14} /></button>
                      );
                    })()}
                    {canDelete && (
                      <button
                        className="admin-icon-btn sm admin-icon-btn-danger"
                        aria-label="O'chirish"
                        title="Davolash yozuvini o'chirish"
                        onClick={() => { setDeleteErr(null); setDeleting(t); }}
                      ><Trash2 size={14} /></button>
                    )}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="tr-pagination">
          <div className="tr-page-size">
            <label>Qatorlar:</label>
            {PAGE_SIZES.map((n) => (
              <button
                key={n}
                type="button"
                className={'tr-page-size-btn' + (pageSize === n ? ' is-active' : '')}
                onClick={() => setPageSize(n)}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="tr-page-info">
            {rangeFrom}–{rangeTo} / <strong>{filtered.length}</strong>
          </div>
          <div className="tr-page-nav">
            <button
              type="button"
              className="admin-icon-btn sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Oldingi"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="tr-page-num">{page} / {totalPages}</span>
            <button
              type="button"
              className="admin-icon-btn sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Keyingi"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>
      )}
      {viewing && <TreatmentFormViewer treatment={viewing} defaultTab={defaultTabFor(viewing)} onClose={() => setViewing(null)} />}

      {deleting && (
        <div className="trdel-overlay" onClick={() => !deleteBusy && setDeleting(null)}>
          <div className="trdel-modal" onClick={(e) => e.stopPropagation()}>
            <button className="trdel-close" aria-label="Yopish" disabled={deleteBusy} onClick={() => setDeleting(null)}><X size={16} /></button>
            <div className="trdel-icon"><AlertTriangle size={22} /></div>
            <h3>Davolash yozuvini o'chirish</h3>
            <p>
              <strong>{deleting.patient}</strong> uchun <strong>{deleting.date}</strong> sanadagi
              {deleting.service ? <> «{deleting.service}»</> : ' davolash'} yozuvi butunlay o'chiriladi.
              Bu amalni bekor qilib bo'lmaydi.
            </p>
            {deleteErr && <div className="trdel-err">{deleteErr}</div>}
            <div className="trdel-actions">
              <button className="admin-btn admin-btn-ghost" disabled={deleteBusy} onClick={() => setDeleting(null)}>Bekor qilish</button>
              <button className="admin-btn admin-btn-danger" disabled={deleteBusy} onClick={confirmDelete}>
                <Trash2 size={14} /> {deleteBusy ? "O'chirilmoqda…" : "Ha, o'chirish"}
              </button>
            </div>
          </div>
          <style>{trDelCss}</style>
        </div>
      )}
    </div>
  );
}

const trDelCss = `
.trdel-overlay { position:fixed; inset:0; background:rgba(15,23,42,.55); display:flex; align-items:center; justify-content:center; z-index:1000; padding:16px; }
.trdel-modal { position:relative; background:#fff; border-radius:16px; width:100%; max-width:420px; padding:24px; box-shadow:0 20px 50px rgba(0,0,0,.25); text-align:center; }
.trdel-close { position:absolute; top:12px; right:12px; background:#f1f5f9; border:none; border-radius:8px; width:30px; height:30px; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; color:#64748b; }
.trdel-close:hover { background:#e2e8f0; }
.trdel-icon { width:52px; height:52px; border-radius:50%; background:#fef2f2; color:#dc2626; display:inline-flex; align-items:center; justify-content:center; margin-bottom:12px; }
.trdel-modal h3 { margin:0 0 8px; font-size:17px; color:#0f172a; }
.trdel-modal p { margin:0 0 16px; font-size:13.5px; color:#475569; line-height:1.55; }
.trdel-err { background:#fef2f2; border:1px solid #fecaca; color:#b91c1c; border-radius:8px; padding:8px 10px; font-size:12.5px; margin-bottom:12px; }
.trdel-actions { display:flex; gap:10px; justify-content:center; }
.tr-actions {
  display: inline-flex !important;
  flex-direction: row !important;
  align-items: center !important;
  justify-content: flex-end !important;
  gap: 4px !important;
  flex-wrap: nowrap !important;
  white-space: nowrap !important;
}
.tr-actions .admin-icon-btn {
  display: inline-grid !important;
  flex: 0 0 auto !important;
  margin: 0 !important;
}
td:has(.tr-actions) {
  white-space: nowrap !important;
  min-width: 120px !important;
}
.admin-icon-btn-danger:hover { background:#fef2f2 !important; color:#dc2626 !important; border-color:#fecaca !important; }
.admin-btn-danger { background:#dc2626; border:1px solid #dc2626; color:#fff; display:inline-flex; align-items:center; gap:6px; }
.admin-btn-danger:hover:not(:disabled) { background:#b91c1c; border-color:#b91c1c; }
.admin-btn-danger:disabled { opacity:.65; cursor:not-allowed; }
`;
