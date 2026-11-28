import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Edit, Eye, Plus, Search } from 'lucide-react';
import { useTreatments, treatmentGrandTotal, type Treatment } from '../clinicalData';
import { useTechProducts } from '../techStore';
import { Form003View } from './Form003View';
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
  const techSaleByName = useMemo(() => new Map(techProducts.map((p) => [p.name, p.salePrice])), [techProducts]);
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
  const [tab, setTab] = useState<'ambulator' | 'statsionar'>('ambulator');

  const services = useMemo(() => {
    const set = new Set<string>();
    treatments.forEach((t) => { if (t.service) set.add(t.service); });
    return Array.from(set).sort();
  }, [treatments]);

  const doctors = useMemo(() => {
    const set = new Set<string>();
    treatments.forEach((t) => { if (t.doctor) set.add(t.doctor); });
    return Array.from(set).sort();
  }, [treatments]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return treatments.filter((t) => {
      if (onlyMine && t.doctor !== myName) return false;
      if (needle && !t.patient.toLowerCase().includes(needle)) return false;
      if (serviceFilter !== 'all' && t.service !== serviceFilter) return false;
      if (doctorFilter !== 'all' && t.doctor !== doctorFilter) return false;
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
        {tab === 'ambulator' && (
          <div className="admin-page-actions">
            <button className="admin-btn admin-btn-primary" onClick={() => navigate('/admin/treatments/new')}><Plus size={15} /> Yangi davolash</button>
          </div>
        )}
      </div>

      <div className="patients-tabs" style={{ marginBottom: 14 }}>
        <button className={tab === 'ambulator' ? 'active' : ''} onClick={() => setTab('ambulator')}>Ambulator</button>
        <button className={tab === 'statsionar' ? 'active' : ''} onClick={() => setTab('statsionar')}>Statsionar (yotib davolanish)</button>
      </div>

      {tab === 'statsionar' ? (
        <section className="admin-card"><StationaryTreatments onlyDoctor={onlyMine ? myName : undefined} /></section>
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
                <th className="admin-cell-right">Amallar</th>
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
                  <td>{t.service ?? t.diagnosis}</td>
                  <td className="admin-cell-muted">{t.doctor}</td>
                  <td>{t.date}</td>
                  <td className="admin-cell-right"><strong>{formatSom(treatmentGrandTotal(t, techSaleByName))}</strong></td>
                  <td><span className={`admin-chip chip-${t.status === 'yakunlandi' ? 'ok' : t.status === 'davolanmoqda' ? 'wait' : 'muted'}`}>{t.status}</span></td>
                  <td className="admin-cell-right">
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
      {viewing && <Form003View treatment={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
