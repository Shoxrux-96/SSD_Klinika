import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Edit, Eye, Plus, Search } from 'lucide-react';
import { useTreatments, trServiceLabel, type Treatment, type TreatmentStatus } from '../admin/clinicalData';
import { TreatmentWizard } from '../admin/pages/TreatmentWizard';
import { Form003View } from '../admin/pages/Form003View';
import { useAuth } from '../auth/AuthContext';

const PAGE_SIZES = [15, 30, 50];

function formatSom(n?: number): string {
  if (!n) return '—';
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";
}

export function DoctorTreatments() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Stomatolog — "Yangi davolash" to'liq sahifada ochiladi (3D tish maketi bilan).
  const isStomatolog = user?.role === 'stomatolog';
  // Davolash yozuvini yaratish/tahrirlash — faqat shifokor rollari. Hamshira va laborant: faqat ko'rish.
  const canEditTreatment = ['admin', 'shifokor', 'stomatolog'].includes(user?.role ?? '');
  const allTreatments = useTreatments();

  // Faqat shu shifokor/stomatologga tegishli davolashlar —
  // backend doctor maydoniga id yoki ism yozishi mumkin (legacy), shuning
  // uchun ikkala formatni ham tekshiramiz.
  const mine = (ref: string | null | undefined) =>
    !!ref && (ref === user?.id || ref === user?.fullName);
  const treatments = useMemo(
    () => allTreatments.filter((t) => mine(t.doctor)),
    [allTreatments, user],
  );
  const [q, setQ] = useState('');
  const [serviceFilter, setServiceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pageSize, setPageSize] = useState<number>(15);
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<Treatment | null>(null);

  const services = useMemo(() => {
    const set = new Set<string>();
    treatments.forEach((t) => { if (t.service) set.add(t.service); });
    return Array.from(set).sort();
  }, [treatments]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return treatments.filter((t) => {
      if (needle && !t.patient.toLowerCase().includes(needle)) return false;
      if (serviceFilter !== 'all' && t.service !== serviceFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      return true;
    });
  }, [treatments, q, serviceFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  useEffect(() => { setPage(1); }, [q, serviceFilter, statusFilter, pageSize]);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const start = (page - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);
  const rangeFrom = filtered.length === 0 ? 0 : start + 1;
  const rangeTo = Math.min(start + pageSize, filtered.length);

  // "Yangi davolash" — barcha rollar uchun sidebar ichidagi to'liq sahifada ochiladi.
  function openNew() {
    navigate('/clinic/treatments/new');
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>Davolash tarixi</h1>
          <p>Faqat siz davolagan bemorlar ro‘yxati.</p>
        </div>
        {canEditTreatment && (
          <div className="admin-page-actions">
            <button className="admin-btn admin-btn-primary" onClick={openNew}>
              <Plus size={15} /> Yangi davolash
            </button>
          </div>
        )}
      </div>

      <section className="admin-card">
        <div className="tr-toolbar">
          <div className="tr-search">
            <Search size={14} />
            <input type="text" placeholder="Bemor nomi bo'yicha izlash..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="tr-filter">
            <label>Xizmat:</label>
            <select value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)}>
              <option value="all">Barchasi</option>
              {services.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="tr-filter">
            <label>Holat:</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">Barchasi</option>
              <option value="rejalashtirildi">Rejalashtirildi</option>
              <option value="davolanmoqda">Davolanmoqda</option>
              <option value="yakunlandi">Yakunlandi</option>
            </select>
          </div>
          <div className="tr-count">Topildi: <strong>{filtered.length}</strong></div>
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Bemor</th><th>Xizmat</th><th>Sana</th>
                <th className="admin-cell-right">Summa</th><th>Holat</th>
                <th className="admin-cell-right">Amallar</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>Siz davolagan bemor yo‘q</td></tr>
              ) : pageRows.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.patient}</strong></td>
                  <td>{trServiceLabel(t)}</td>
                  <td>{t.date}</td>
                  <td className="admin-cell-right"><strong>{formatSom(t.amount)}</strong></td>
                  <td><span className={`admin-chip chip-${t.status === 'yakunlandi' ? 'ok' : t.status === 'davolanmoqda' ? 'wait' : 'muted'}`}>{t.status}</span></td>
                  <td className="admin-cell-right">
                    <button className="admin-icon-btn sm" title="Tibbiy karta" onClick={() => setViewing(t)}><Eye size={14} /></button>
                    {canEditTreatment && (() => {
                      // 1 kunlik grace: yakunlangan bo'lsa ham bugun yoki kecha bo'lsa tahrir mumkin
                      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
                        .toISOString().slice(0, 10);
                      const locked = t.status === 'yakunlandi' && (t.date ?? '') < yesterday;
                      return (
                        <button className="admin-icon-btn sm"
                          title={locked ? "Yakunlanganidan 1 kundan ko'p o'tgan" : 'Tahrirlash'}
                          disabled={locked}
                          onClick={() => navigate(`/clinic/treatments/new?id=${t.id}`)}><Edit size={14} /></button>
                      );
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="tr-pagination">
          <div className="tr-page-size">
            <label>Qatorlar:</label>
            {PAGE_SIZES.map((n) => (
              <button key={n} type="button"
                className={'tr-page-size-btn' + (pageSize === n ? ' is-active' : '')}
                onClick={() => setPageSize(n)}>{n}</button>
            ))}
          </div>
          <div className="tr-page-info">{rangeFrom}–{rangeTo} / <strong>{filtered.length}</strong></div>
          <div className="tr-page-nav">
            <button type="button" className="admin-icon-btn sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft size={14} /></button>
            <span className="tr-page-num">{page} / {totalPages}</span>
            <button type="button" className="admin-icon-btn sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}><ChevronRight size={14} /></button>
          </div>
        </div>
      </section>

      {viewing && <Form003View treatment={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
