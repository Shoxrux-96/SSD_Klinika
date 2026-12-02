import { useMemo, useState } from 'react';
import { Play, CheckCircle2, Lock, Clock, Wallet, Search, User, Save, Stethoscope, Calendar, BadgeCheck, CircleDollarSign } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { useEmployees } from '../store';
import {
  useTechWorks, startTechWork, completeTechWork, saveTechWorkResult,
  type TechWork, type TechWorkStatus,
} from '../techWorksStore';

const TECH_POSITION = 'Texnik xodim';

function formatSom(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";
}

const STATUS_ORDER: Record<TechWorkStatus, number> = { jarayonda: 0, kutilmoqda: 1, yakunlandi: 2 };

export function TechWorkQueue() {
  const { user } = useAuth();
  const works = useTechWorks();
  const employees = useEmployees();
  const isTech = user?.role === 'texnik';

  const techById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | TechWorkStatus>('active');
  // Jarayondagi ishlar uchun mahalliy natija matni
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');

  const mine = useMemo(() => {
    // Texnik — faqat o'ziga tegishli; admin/boshqa — hammasi
    const list = isTech ? works.filter((w) => w.employeeId === user?.id) : works;
    const needle = q.trim().toLowerCase();
    return list
      .filter((w) => {
        if (statusFilter === 'active') { if (w.status === 'yakunlandi') return false; }
        else if (statusFilter !== 'all') { if (w.status !== statusFilter) return false; }
        if (!needle) return true;
        const tech = techById.get(w.employeeId)?.fullName ?? '';
        return (w.serviceName + (w.patientName ?? '') + (w.doctorName ?? '') + tech).toLowerCase().includes(needle);
      })
      .sort((a, b) =>
        (STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
        || (b.createdAt - a.createdAt));
  }, [works, isTech, user, q, statusFilter, techById]);

  const stats = useMemo(() => {
    const src = isTech ? works.filter((w) => w.employeeId === user?.id) : works;
    return {
      waiting: src.filter((w) => w.status === 'kutilmoqda').length,
      inProgress: src.filter((w) => w.status === 'jarayonda').length,
      done: src.filter((w) => w.status === 'yakunlandi').length,
      earned: src.filter((w) => w.status === 'yakunlandi').reduce((s, w) => s + w.amount, 0),
    };
  }, [works, isTech, user]);

  async function onStart(w: TechWork) {
    setErr(''); setBusy(w.id);
    try { await startTechWork(w.id); }
    catch (e: any) { setErr(e?.message?.includes('409') ? 'Avval kassada to\'lov qilinishi kerak.' : 'Boshlashda xatolik.'); }
    finally { setBusy(null); }
  }
  async function onSaveResult(w: TechWork) {
    setErr(''); setBusy(w.id);
    try { await saveTechWorkResult(w.id, (drafts[w.id] ?? w.result ?? '').trim()); }
    catch { setErr('Natijani saqlashda xatolik.'); }
    finally { setBusy(null); }
  }
  async function onComplete(w: TechWork) {
    const result = (drafts[w.id] ?? w.result ?? '').trim();
    if (!result) { setErr('Yakunlashdan oldin natijani kiriting.'); return; }
    if (!confirm('Ishni yakunlaysizmi? Yakunlangach o\'zgartirib bo\'lmaydi.')) return;
    setErr(''); setBusy(w.id);
    try { await completeTechWork(w.id, result); }
    catch { setErr('Yakunlashda xatolik.'); }
    finally { setBusy(null); }
  }

  return (
    <div className="admin-page">
      <style>{css}</style>
      <div className="admin-page-head">
        <div>
          <h2>{isTech ? 'Mening texnik ishlarim' : 'Texnik ishlar oqimi'}</h2>
          <p>Shifokor yo'naltirgan ishlar. Kassada to'lov qilingach — ishni boshlang, natijani kiriting va yakunlang.</p>
        </div>
      </div>

      <div className="tw-kpi-row">
        <div className="tw-kpi"><span className="tw-kpi-ico tw-ico-amber"><Clock size={16} /></span><div><strong>{stats.waiting}</strong><small>Kutilmoqda</small></div></div>
        <div className="tw-kpi"><span className="tw-kpi-ico tw-ico-blue"><Play size={16} /></span><div><strong>{stats.inProgress}</strong><small>Jarayonda</small></div></div>
        <div className="tw-kpi"><span className="tw-kpi-ico tw-ico-green"><CheckCircle2 size={16} /></span><div><strong>{stats.done}</strong><small>Yakunlangan</small></div></div>
        <div className="tw-kpi tw-kpi-primary"><span className="tw-kpi-ico tw-ico-white"><Wallet size={16} /></span><div><strong>{formatSom(stats.earned)}</strong><small>Yakunlangan ishlar summasi</small></div></div>
      </div>

      <div className="tw-toolbar">
        <div className="patients-tabs">
          {([['active', 'Faol'], ['kutilmoqda', 'Kutilmoqda'], ['jarayonda', 'Jarayonda'], ['yakunlandi', 'Yakunlangan'], ['all', 'Hammasi']] as const).map(([v, label]) => (
            <button key={v} className={statusFilter === v ? 'active' : ''} onClick={() => setStatusFilter(v as any)}>{label}</button>
          ))}
        </div>
        <div className="tw-search">
          <Search size={14} />
          <input type="text" placeholder="Bemor, xizmat yoki shifokor..." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {err && <div className="tw-err">{err}</div>}

      {mine.length === 0 ? (
        <div className="admin-card tw-empty">Hozircha ish yo'q. Shifokor sizni biror ishga yo'naltirganda, bu yerda avtomatik paydo bo'ladi.</div>
      ) : (
        <div className="tw-list">
          {mine.map((w) => {
            const tech = techById.get(w.employeeId);
            const paid = w.paymentStatus === 'paid';
            const draft = drafts[w.id] ?? w.result ?? '';
            return (
              <div key={w.id} className={`tw-card tw-card-${w.status}`}>
                <div className="tw-card-top">
                  <div className="tw-card-main">
                    <div className="tw-card-title">{w.serviceName}</div>
                    <div className="tw-card-info">
                      <div className="tw-info-item"><span className="tw-info-k"><User size={12} /> Bemor</span><span className="tw-info-v">{w.patientName || '—'}</span></div>
                      <div className="tw-info-item"><span className="tw-info-k"><Stethoscope size={12} /> Shifokor</span><span className="tw-info-v">{w.doctorName || '—'}</span></div>
                      {!isTech && <div className="tw-info-item"><span className="tw-info-k"><User size={12} /> Texnik</span><span className="tw-info-v">{tech?.fullName || '—'}</span></div>}
                      <div className="tw-info-item"><span className="tw-info-k"><Calendar size={12} /> Sana</span><span className="tw-info-v">{w.date}</span></div>
                    </div>
                  </div>
                  <div className="tw-card-side">
                    <div className="tw-amount">{formatSom(w.amount)}</div>
                    <div className="tw-amount-lbl">xizmat narxi</div>
                    <PaymentBadge paid={paid} />
                    <StatusBadge status={w.status} paid={paid} />
                  </div>
                </div>

                {/* Oqim boshqaruvi */}
                {w.status === 'kutilmoqda' && (
                  <div className="tw-card-action">
                    {paid ? (
                      <button className="admin-btn admin-btn-primary" disabled={busy === w.id} onClick={() => onStart(w)}>
                        <Play size={15} /> Ishni boshlash
                      </button>
                    ) : (
                      <div className="tw-pay-wait"><Wallet size={14} /> Kassada to'lov kutilmoqda — to'lovdan keyin boshlash mumkin.</div>
                    )}
                  </div>
                )}

                {w.status === 'jarayonda' && (
                  <div className="tw-card-work">
                    <label className="tw-work-label">Natija</label>
                    <textarea
                      className="tw-textarea"
                      rows={3}
                      placeholder="Bajarilgan ish natijasini yozing..."
                      value={draft}
                      disabled={!isTech && user?.role !== 'admin'}
                      onChange={(e) => setDrafts((d) => ({ ...d, [w.id]: e.target.value }))}
                    />
                    <div className="tw-work-actions">
                      <button className="admin-btn admin-btn-ghost" disabled={busy === w.id} onClick={() => onSaveResult(w)}>
                        <Save size={14} /> Saqlash
                      </button>
                      <button className="admin-btn admin-btn-primary" disabled={busy === w.id || !draft.trim()} onClick={() => onComplete(w)}>
                        <CheckCircle2 size={15} /> Yakunlash
                      </button>
                    </div>
                  </div>
                )}

                {w.status === 'yakunlandi' && (
                  <div className="tw-card-done">
                    <div className="tw-done-result">
                      <span className="tw-done-label"><Lock size={12} /> Natija (yakunlangan)</span>
                      <p>{w.result || '—'}</p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: TechWorkStatus; paid?: boolean }) {
  if (status === 'yakunlandi') return <span className="tw-badge tw-badge-green"><Lock size={11} /> Yakunlangan</span>;
  if (status === 'jarayonda') return <span className="tw-badge tw-badge-blue"><Play size={11} /> Jarayonda</span>;
  return <span className="tw-badge tw-badge-gray"><Clock size={11} /> Kutilmoqda</span>;
}

// Narx to'langanmi — aniq ko'rsatkich (barcha rollarda).
function PaymentBadge({ paid }: { paid: boolean }) {
  return paid
    ? <span className="tw-badge tw-pay-paid"><BadgeCheck size={11} /> Narx to'langan</span>
    : <span className="tw-badge tw-pay-unpaid"><CircleDollarSign size={11} /> To'lanmagan</span>;
}

const css = `
.tw-kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
.tw-kpi { background: #fff; border: 1px solid #eef2f7; border-radius: 12px; padding: 14px 16px; display: flex; align-items: center; gap: 12px; }
.tw-kpi strong { font-size: 20px; font-weight: 700; color: #0f172a; display: block; line-height: 1.1; font-variant-numeric: tabular-nums; }
.tw-kpi small { font-size: 11.5px; color: #64748b; font-weight: 600; }
.tw-kpi-ico { width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; flex: 0 0 34px; }
.tw-ico-amber { background: #fef3c7; color: #d97706; }
.tw-ico-blue { background: #dbeafe; color: #2563eb; }
.tw-ico-green { background: #dcfce7; color: #16a34a; }
.tw-ico-white { background: rgba(255,255,255,.22); color: #fff; }
.tw-kpi-primary { background: linear-gradient(135deg, #ea580c, #f97316); border-color: transparent; }
.tw-kpi-primary strong, .tw-kpi-primary small { color: #fff; }

.tw-toolbar { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; margin-bottom: 14px; }
.tw-search { display: flex; align-items: center; gap: 6px; background: #fff; border: 1px solid #e2e8f0; border-radius: 9px; padding: 7px 11px; color: #64748b; min-width: 240px; }
.tw-search input { border: 0; outline: 0; font-size: 13px; width: 100%; background: transparent; }

.tw-err { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; border-radius: 9px; padding: 9px 13px; font-size: 13px; margin-bottom: 12px; }
.tw-empty { text-align: center; padding: 34px !important; color: #64748b; }

.tw-list { display: flex; flex-direction: column; gap: 12px; }
.tw-card { background: #fff; border: 1px solid #eef2f7; border-radius: 14px; padding: 16px; border-left: 4px solid #e2e8f0; }
.tw-card-kutilmoqda { border-left-color: #f59e0b; }
.tw-card-jarayonda { border-left-color: #3b82f6; }
.tw-card-yakunlandi { border-left-color: #22c55e; background: #f8fafc; }
.tw-card-top { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
.tw-card-title { font-size: 15.5px; font-weight: 700; color: #0f172a; }
.tw-card-meta { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 5px; color: #64748b; font-size: 12.5px; align-items: center; }
.tw-card-meta span { display: inline-flex; align-items: center; gap: 4px; }
.tw-card-info { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 20px; margin-top: 10px; max-width: 520px; }
.tw-info-item { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.tw-info-k { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; font-weight: 600; color: #94a3b8; text-transform: uppercase; letter-spacing: .3px; }
.tw-info-v { font-size: 13.5px; font-weight: 600; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tw-card-side { text-align: right; flex: 0 0 auto; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.tw-amount { font-size: 16px; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; }
.tw-amount-lbl { font-size: 10px; color: #94a3b8; margin-top: -4px; text-transform: uppercase; letter-spacing: .3px; }
.tw-pay-paid { background: #dcfce7; color: #15803d; }
.tw-pay-unpaid { background: #fee2e2; color: #b91c1c; }
@media (max-width: 560px) { .tw-card-info { grid-template-columns: 1fr; } }

.tw-badge { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.tw-badge-green { background: #dcfce7; color: #15803d; }
.tw-badge-blue { background: #dbeafe; color: #1d4ed8; }
.tw-badge-amber { background: #fef3c7; color: #b45309; }
.tw-badge-gray { background: #f1f5f9; color: #64748b; }

.tw-card-action { margin-top: 14px; }
.tw-pay-wait { display: inline-flex; align-items: center; gap: 7px; background: #f8fafc; border: 1px dashed #cbd5e1; color: #64748b; font-size: 12.5px; font-weight: 600; padding: 9px 13px; border-radius: 9px; }

.tw-card-work { margin-top: 14px; border-top: 1px solid #f1f5f9; padding-top: 13px; }
.tw-work-label { font-size: 12px; font-weight: 600; color: #475569; display: block; margin-bottom: 6px; }
.tw-textarea { width: 100%; border: 1px solid #e2e8f0; border-radius: 9px; padding: 9px 11px; font-size: 13px; resize: vertical; font-family: inherit; }
.tw-textarea:focus { outline: 0; border-color: #f97316; box-shadow: 0 0 0 3px rgba(249,115,22,.12); }
.tw-work-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 10px; }

.tw-card-done { margin-top: 12px; border-top: 1px solid #eef2f7; padding-top: 12px; }
.tw-done-label { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 700; color: #16a34a; text-transform: uppercase; letter-spacing: .3px; }
.tw-done-result p { margin: 5px 0 0; color: #334155; font-size: 13px; white-space: pre-wrap; }

@media (max-width: 760px) {
  .tw-kpi-row { grid-template-columns: repeat(2, 1fr); }
}
`;
