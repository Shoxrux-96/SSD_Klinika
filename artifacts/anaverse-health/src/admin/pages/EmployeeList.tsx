import { useMemo, useState } from 'react';
import { usePagination, TablePagination } from '../components/TablePagination';
import { useAuth } from '../../auth/AuthContext';
import {
  Archive,
  ArchiveRestore,
  Award,
  Briefcase,
  Calendar,
  CheckCircle,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  LayoutGrid,
  Lock,
  Mail,
  Phone,
  Plus,
  Search,
  Shield,
  Stethoscope,
  Table as TableIcon,
  Trash2,
  Upload,
  User,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  addEmployee,
  archiveEmployee,
  deleteEmployee,
  unarchiveEmployee,
  updateEmployee,
  useEmployees,
  type Employee,
  type EmployeeCategory,
  type EmployeeRole,
} from '../store';

// Turi va rol birlashtirilgan: har bir variant kategoriya (shifokor/hodim) va tizim roli (login) ni belgilaydi.
type TypeOption = { key: string; label: string; category: EmployeeCategory; role: EmployeeRole; login: boolean; loginOptional?: boolean };
export const TYPE_OPTIONS: TypeOption[] = [
  { key: 'shifokor',       label: 'Shifokor',                  category: 'medical', role: 'shifokor',    login: true },
  { key: 'stomatolog',     label: 'Stomatolog (tish shifokori)', category: 'medical', role: 'stomatolog', login: true },
  { key: 'laborant',       label: 'Laborant',                  category: 'service', role: 'laborant',    login: true },
  { key: 'registrator',    label: 'Registrator',               category: 'service', role: 'registrator', login: true },
  { key: 'kassir',         label: 'Kassir',                    category: 'service', role: 'kassir',      login: true },
  { key: 'hamshira',       label: 'Hamshira',                  category: 'service', role: 'hamshira',    login: true },
  { key: 'admin',          label: 'Administrator',             category: 'service', role: 'admin',       login: true },
  { key: 'texnik',         label: 'Texnik xodim',              category: 'service', role: 'texnik',      login: true },
  { key: 'hodim',          label: 'Hodim',                     category: 'service', role: 'hodim',       login: true, loginOptional: true },
];
// Shifokor va stomatolog rollari uchun lavozimlar alohida ko'rsatiladi.
const STOMATOLOGY = /stomatolog|ortodont|ortoped stomatolog|pedodont|endodont|implantolog|parodontolog/i;
function medicalPositions(all: string[], typeKey: string): string[] {
  if (typeKey === 'stomatolog') return ['Bosh shifokor', ...all.filter((p) => STOMATOLOGY.test(p))];
  return all.filter((p) => !STOMATOLOGY.test(p));
}
export function typeKeyFor(category: EmployeeCategory, role?: string | null): string {
  if (category === 'medical') return role === 'stomatolog' ? 'stomatolog' : 'shifokor';
  const hit = TYPE_OPTIONS.find((o) => o.category === 'service' && o.role === role);
  return hit ? hit.key : 'hodim';
}

type Props = {
  category: EmployeeCategory | 'all';
  title: string;
  subtitle: string;
  positionsMedical: string[];
  positionsService: string[];
};

function fmtDate(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function initials(name: string) {
  return name.split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();
}

export function EmployeeList({ category, title, subtitle, positionsMedical, positionsService }: Props) {
  const all = useEmployees();
  // Hodim qo'shish/tahrirlash/arxivlash — faqat admin va registrator (RBAC: /employees write).
  // Boshqalar (masalan kassir) faqat ko'radi — aks holda yozuv 403 bermasligi uchun tugmalar yashiriladi.
  const { user } = useAuth();
  const canManage = user?.role === 'admin' || user?.role === 'registrator';
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const activeCat: 'all' | EmployeeCategory = category !== 'all' ? category : roleFilter === 'all' ? 'all' : (TYPE_OPTIONS.find((o) => o.key === roleFilter)?.category ?? 'all');
  const positions = activeCat === 'medical' ? positionsMedical : activeCat === 'service' ? positionsService : [...new Set([...positionsMedical, ...positionsService])];
  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const [position, setPosition] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'card' | 'table'>('card');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [viewing, setViewing] = useState<Employee | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((e) => {
        if (category !== 'all' && e.category !== category) return false;
        if (roleFilter === 'all') return true;
        return typeKeyFor(e.category, e.role) === roleFilter;
      })
      .filter((e) => (tab === 'active' ? !e.archived : e.archived))
      .filter((e) => position === 'all' || e.position === position)
      .filter((e) =>
        !q ||
        e.fullName.toLowerCase().includes(q) ||
        e.phone.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.specialty.toLowerCase().includes(q),
      )
      .sort((a, b) => b.addedAt - a.addedAt);
  }, [all, category, roleFilter, tab, position, query]);

  const pg = usePagination(list, [roleFilter, tab, position, query, list.length]);

  const total = all.filter((e) => {
    if (category !== 'all' && e.category !== category) return false;
    if (roleFilter === 'all') return true;
    return typeKeyFor(e.category, e.role) === roleFilter;
  });
  const active = total.filter((e) => !e.archived).length;
  const archived = total.length - active;

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        {canManage && (
          <div className="admin-page-actions">
            <button className="admin-btn admin-btn-primary" onClick={() => setAdding(true)}>
              <Plus size={15} /> Yangi {activeCat === 'medical' ? 'hodim' : activeCat === 'service' ? 'ishchi' : 'xodim'}
            </button>
          </div>
        )}
      </div>

      <div className="admin-stat-grid">
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Users size={18} /></div>
          <div className="admin-stat-copy"><small>Jami</small><strong>{total.length}</strong><span className="admin-stat-trend trend-flat">umumiy</span></div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Users size={18} /></div>
          <div className="admin-stat-copy"><small>Faol</small><strong>{active}</strong><span className="admin-stat-trend trend-up">bazada</span></div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Archive size={18} /></div>
          <div className="admin-stat-copy"><small>Arxivda</small><strong>{archived}</strong><span className="admin-stat-trend trend-flat">arxiv</span></div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Briefcase size={18} /></div>
          <div className="admin-stat-copy"><small>Lavozimlar</small><strong>{positions.length}</strong><span className="admin-stat-trend trend-flat">turi</span></div>
        </div>
      </div>

      <section className="admin-card patients-toolbar">
        <div className="patients-tabs">
          <button className={roleFilter === 'all' ? 'active' : ''} onClick={() => { setRoleFilter('all'); setPosition('all'); }}>Barchasi</button>
          {TYPE_OPTIONS.map((o) => (
            <button key={o.key} className={roleFilter === o.key ? 'active' : ''} onClick={() => { setRoleFilter(o.key); setPosition('all'); }}>{o.label}</button>
          ))}
        </div>
        <div className="patients-tabs">
          <button className={tab === 'active' ? 'active' : ''} onClick={() => setTab('active')}>Faol ({active})</button>
          <button className={tab === 'archived' ? 'active' : ''} onClick={() => setTab('archived')}>Arxiv ({archived})</button>
        </div>
        <div className="appt-doctor-filter">
          <label>Lavozim:</label>
          <select value={position} onChange={(e) => setPosition(e.target.value)}>
            <option value="all">Barchasi</option>
            {positions.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div className="patients-search">
          <Search size={14} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ism, telefon, email, mutaxassislik…"
          />
        </div>
        <div className="appt-view-switch">
          <button className={view === 'card' ? 'active' : ''} onClick={() => setView('card')}>
            <LayoutGrid size={14} /> Karta
          </button>
          <button className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>
            <TableIcon size={14} /> Jadval
          </button>
        </div>
      </section>

      <section className="admin-card">
        <div className="admin-card-head">
          <div><h2>Natijalar</h2><small>Topilgan: <strong>{list.length}</strong> ta</small></div>
        </div>

        {list.length === 0 ? (
          <div className="emp-empty">
            {tab === 'active' ? `Hali hodimlar yo'q — «Yangi» tugmasi orqali qo'shing` : "Arxiv bo'sh"}
          </div>
        ) : view === 'card' ? (
          <div className="emp-grid">
            {pg.pageRows.map((e) => (
              <div key={e.id} className="emp-card photo-card">
                <div className="emp-photo-3x4">
                  {e.photo ? (
                    <img src={e.photo} alt={e.fullName} />
                  ) : e.category === 'medical' ? (
                    <img src="/assets/doctor-default.jpg" alt={e.fullName} />
                  ) : (
                    <div className="emp-photo-placeholder">{initials(e.fullName)}</div>
                  )}
                  <span className="emp-photo-position">{e.position}</span>
                </div>
                <div className="emp-card-body">
                  <div className="emp-card-top">
                    <strong className="emp-card-name">{e.fullName}</strong>
                    <div className="emp-card-foot">
                      <button className="admin-icon-btn sm" title="Ko'rish" onClick={() => setViewing(e)}><Eye size={14} /></button>
                      {canManage && <button className="admin-icon-btn sm ok" title="Tahrirlash" onClick={() => setEditing(e)}><Edit3 size={14} /></button>}
                      {canManage && (e.archived ? (
                        <button className="admin-icon-btn sm" title="Arxivdan chiqarish" onClick={() => unarchiveEmployee(e.id)}><ArchiveRestore size={14} /></button>
                      ) : (
                        <button className="admin-icon-btn sm missed" title="Arxivga olish" onClick={() => archiveEmployee(e.id)}><Archive size={14} /></button>
                      ))}
                      {canManage && (
                        <button className="admin-icon-btn sm" title="Butunlay o'chirish" style={{ color: '#dc2626' }} onClick={() => setConfirmDelete(e.id)}><Trash2 size={14} /></button>
                      )}
                    </div>
                  </div>
                  <div className="emp-card-meta">
                    <div><Stethoscope size={13} /> {e.specialty}</div>
                    <div><Award size={13} /> {e.experience}</div>
                    <div><Phone size={13} /> {e.phone}</div>
                    <div><Mail size={13} /> {e.email}</div>
                    <div><GraduationCap size={13} /> {e.diploma}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table emp-table">
              <thead>
                <tr>
                  <th>Rasm</th>
                  <th>To'liq ism</th>
                  <th>Lavozim</th>
                  <th>Mutaxassislik</th>
                  <th>Tajriba</th>
                  <th>Telefon</th>
                  <th>Email</th>
                  <th>Diplom</th>
                  <th className="admin-cell-right">Amallar</th>
                </tr>
              </thead>
              <tbody>
                {pg.pageRows.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <div className="emp-table-photo">
                        {e.photo ? (
                          <img src={e.photo} alt={e.fullName} />
                        ) : e.category === 'medical' ? (
                          <img src="/assets/doctor-default.jpg" alt={e.fullName} />
                        ) : (
                          <span>{initials(e.fullName)}</span>
                        )}
                      </div>
                    </td>
                    <td><strong>{e.fullName}</strong></td>
                    <td><span className="admin-chip chip-ok">{e.position}</span></td>
                    <td className="admin-cell-muted">{e.specialty}</td>
                    <td>{e.experience}</td>
                    <td className="admin-cell-muted">{e.phone}</td>
                    <td className="admin-cell-muted">{e.email}</td>
                    <td className="admin-cell-muted">{e.diploma}</td>
                    <td className="admin-cell-right">
                      <button className="admin-icon-btn sm" title="Ko'rish" onClick={() => setViewing(e)}><Eye size={14} /></button>
                      {canManage && <button className="admin-icon-btn sm ok" title="Tahrirlash" onClick={() => setEditing(e)}><Edit3 size={14} /></button>}
                      {canManage && (e.archived ? (
                        <button className="admin-icon-btn sm" title="Arxivdan chiqarish" onClick={() => unarchiveEmployee(e.id)}><ArchiveRestore size={14} /></button>
                      ) : (
                        <button className="admin-icon-btn sm missed" title="Arxivga olish" onClick={() => archiveEmployee(e.id)}><Archive size={14} /></button>
                      ))}
                      {canManage && (
                        <button className="admin-icon-btn sm" title="Butunlay o'chirish" style={{ color: '#dc2626' }} onClick={() => setConfirmDelete(e.id)}><Trash2 size={14} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.length > 0 && <TablePagination {...pg} />}
      </section>

      {adding && (
        <EmployeeModal
          mode="add"
          category={activeCat === 'service' ? 'service' : 'medical'}
          positionsMedical={positionsMedical}
          positionsService={positionsService}
          onClose={() => setAdding(false)}
          onSave={(data) => { addEmployee(data); setAdding(false); }}
        />
      )}
      {editing && (
        <EmployeeModal
          mode="edit"
          category={editing.category}
          positionsMedical={positionsMedical}
          positionsService={positionsService}
          initial={editing}
          onClose={() => setEditing(null)}
          onSave={(data) => { updateEmployee(editing.id, data); setEditing(null); }}
        />
      )}
      {viewing && (
        <EmployeeViewModal
          emp={viewing}
          canEdit={canManage}
          onClose={() => setViewing(null)}
          onEdit={() => { setEditing(viewing); setViewing(null); }}
        />
      )}
      {confirmDelete && (
        <div className="appt-modal-backdrop" onClick={() => setConfirmDelete(null)}>
          <div className="appt-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div className="appt-modal-head">
              <h3 style={{ color: '#dc2626' }}><Trash2 size={18} /> Xodimni o'chirish</h3>
              <button type="button" className="admin-icon-btn sm" onClick={() => setConfirmDelete(null)} aria-label="Yopish"><X size={16} /></button>
            </div>
            <div className="appt-modal-body" style={{ padding: '16px 20px', fontSize: 14 }}>
              <p><strong>{all.find((e) => e.id === confirmDelete)?.fullName}</strong> — butunlay o'chiriladi.</p>
              <p style={{ color: '#dc2626', marginTop: 8 }}>Bu amalni qaytarib bo'lmaydi!</p>
            </div>
            <div className="appt-modal-foot">
              <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setConfirmDelete(null)}>Bekor qilish</button>
              <button
                type="button"
                className="admin-btn"
                style={{ background: '#dc2626', color: '#fff' }}
                onClick={async () => {
                  await deleteEmployee(confirmDelete);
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

/* -------- View modal -------- */

function EmployeeViewModal({ emp, onClose, onEdit, canEdit }: { emp: Employee; onClose: () => void; onEdit: () => void; canEdit?: boolean }) {
  const [copied, setCopied] = useState<string | null>(null);
  const copyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text).then(() => { setCopied(key); setTimeout(() => setCopied(null), 1500); });
  };

  const roleName: Record<string, string> = {
    admin: 'Administrator', shifokor: 'Shifokor', stomatolog: 'Stomatolog',
    laborant: 'Laborant', registrator: 'Registrator', kassir: 'Kassir',
    hamshira: 'Hamshira', texnik: 'Texnik xodim', hodim: 'Hodim',
  };

  const InfoItem = ({ icon, label, value, copyable, copyKey }: {
    icon: React.ReactNode; label: string; value: string; copyable?: boolean; copyKey?: string;
  }) => (
    <div className="ev2-info-item">
      <div className="ev2-info-icon">{icon}</div>
      <div className="ev2-info-text">
        <span className="ev2-info-label">{label}</span>
        <span className="ev2-info-value">
          {value || '—'}
          {copyable && value && (
            <button type="button" className="ev2-copy-btn" onClick={() => copyText(value, copyKey ?? label)} title="Nusxa olish">
              {copied === (copyKey ?? label) ? <CheckCircle size={13} /> : <Copy size={13} />}
            </button>
          )}
        </span>
      </div>
    </div>
  );

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <div className="ev2-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header with gradient */}
        <div className="ev2-header">
          <div className="ev2-header-bg" />
          <button type="button" className="ev2-close-btn" onClick={onClose} aria-label="Yopish"><X size={18} /></button>
          <div className="ev2-avatar-wrap">
            {emp.photo ? (
              <img src={emp.photo} alt={emp.fullName} className="ev2-avatar img" />
            ) : (
              <div className="ev2-avatar">{initials(emp.fullName)}</div>
            )}
            <div className={`ev2-status-dot ${emp.archived ? 'archived' : 'active'}`} />
          </div>
          <h3 className="ev2-name">{emp.fullName}</h3>
          <p className="ev2-subtitle">{emp.position}{emp.specialty ? ` · ${emp.specialty}` : ''}</p>
          <div className="ev2-badges">
            <span className={`ev2-badge ${emp.archived ? 'archived' : 'active'}`}>
              {emp.archived ? <><XCircle size={12} /> Arxivda</> : <><CheckCircle size={12} /> Faol</>}
            </span>
            <span className="ev2-badge role">
              <Shield size={12} /> {roleName[emp.role ?? 'hodim'] ?? emp.role}
            </span>
          </div>
        </div>

        {/* Two-column body */}
        <div className="ev2-body">
          <div className="ev2-section">
            <h4 className="ev2-section-title"><User size={14} /> Shaxsiy ma'lumotlar</h4>
            <div className="ev2-grid">
              <InfoItem icon={<Phone size={15} />} label="Telefon" value={emp.phone} copyable copyKey="phone" />
              <InfoItem icon={<Mail size={15} />} label="Email" value={emp.email} copyable copyKey="email" />
              <InfoItem icon={<Briefcase size={15} />} label="Lavozim" value={emp.position} />
              <InfoItem icon={<Stethoscope size={15} />} label="Mutaxassislik" value={emp.specialty} />
              <InfoItem icon={<Award size={15} />} label="Tajriba" value={emp.experience} />
              <InfoItem icon={<GraduationCap size={15} />} label="Diplom" value={emp.diploma} />
            </div>
          </div>

          <div className="ev2-section">
            <h4 className="ev2-section-title"><KeyRound size={14} /> Tizim ma'lumotlari</h4>
            <div className="ev2-grid">
              <InfoItem icon={<User size={15} />} label="Login" value={emp.username ?? ''} copyable copyKey="login" />
              <InfoItem icon={<Lock size={15} />} label="Parol" value={emp.hasPassword ? 'O\'rnatilgan' : 'O\'rnatilmagan'} />
              <InfoItem icon={<Shield size={15} />} label="Rol" value={roleName[emp.role ?? 'hodim'] ?? emp.role ?? 'hodim'} />
              <InfoItem icon={<Calendar size={15} />} label="Qo'shilgan" value={fmtDate(emp.addedAt)} />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="ev2-footer">
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Yopish</button>
          {canEdit && (
            <button type="button" className="admin-btn admin-btn-primary" onClick={onEdit}>
              <Edit3 size={15} /> Tahrirlash
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------- Add / Edit modal (ixcham) -------- */

const modalGrid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px 12px' };
const full: React.CSSProperties = { gridColumn: '1 / -1' };
const miniLabel: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#475569' };

function EmployeeModal({
  mode,
  category,
  positionsMedical,
  positionsService,
  initial,
  onClose,
  onSave,
}: {
  mode: 'add' | 'edit';
  category: EmployeeCategory;
  positionsMedical: string[];
  positionsService: string[];
  initial?: Employee;
  onClose: () => void;
  onSave: (
    data: Omit<Employee, 'id' | 'addedAt' | 'archived' | 'hasPassword'> & { password?: string },
  ) => void;
}) {
  const [photo, setPhoto] = useState<string>(initial?.photo ?? '');
  const [fullName, setFullName] = useState(initial?.fullName ?? '');
  // Telefon: faqat 9 ta raqam; +998 avtomatik qo'shiladi. Login va parol = shu 9 ta raqam.
  const [phone, setPhone] = useState((initial?.phone ?? '').replace(/\D/g, '').replace(/^998/, '').slice(0, 9));
  const [typeKey, setTypeKey] = useState<string>(
    initial ? typeKeyFor(initial.category, initial.role) : (category === 'medical' ? 'shifokor' : 'hodim'),
  );
  const opt = TYPE_OPTIONS.find((o) => o.key === typeKey) ?? TYPE_OPTIONS[0];
  const base = opt.category === 'medical' ? medicalPositions(positionsMedical, typeKey) : positionsService;
  // Eski yozuvdagi lavozim ro'yxatda bo'lmasa ham saqlanib qoladi.
  const positions = initial?.position && !base.includes(initial.position) && typeKey === typeKeyFor(initial.category, initial.role) ? [initial.position, ...base] : base;
  const [position, setPosition] = useState(initial?.position || positions[0]);
  const [specialty, setSpecialty] = useState(initial?.specialty ?? '');
  const [experience, setExperience] = useState(initial?.experience ?? '');
  const [diploma, setDiploma] = useState(initial?.diploma ?? '');
  const [username, setUsername] = useState(initial?.username ?? '');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const phoneToDigits9 = (raw: string) => raw.replace(/\D/g, '').replace(/^998/, '').slice(0, 9);

  const onPhoneChange = (raw: string) => {
    const d9 = phoneToDigits9(raw);
    setPhone(d9);
    if (d9.length === 9) {
      setUsername(d9);
      // Yangi xodim yoki telefon o'zgargan bo'lsa — parol "SSD" + shu raqam bo'ladi.
      if (mode === 'add' || d9 !== phoneToDigits9(initial?.phone ?? '')) setPassword(`SSD${d9}`);
    }
  };

  // Hodim uchun login/parol ixtiyoriy: ikkalasi ham bo'sh bo'lsa — tizimga kirmaydi.
  const hasLogin = opt.login && (!opt.loginOptional || username.trim() !== '' || password !== '');
  const needPassword = hasLogin && (mode === 'add' || !initial?.hasPassword);

  const changeType = (key: string) => {
    const next = TYPE_OPTIONS.find((o) => o.key === key) ?? TYPE_OPTIONS[0];
    setTypeKey(key);
    const list = next.category === 'medical' ? medicalPositions(positionsMedical, key) : positionsService;
    if (!list.includes(position)) setPosition(list[0]);
  };

  const onPhotoFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setPhoto(String(reader.result ?? ''));
    reader.readAsDataURL(file);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!fullName.trim()) { setErr("To'liq ism majburiy"); return; }
    if (phone.length !== 9) { setErr("Telefon raqami 9 ta raqamdan iborat bo'lishi kerak"); return; }
    if (!position) { setErr("Lavozimni tanlang"); return; }
    if (hasLogin) {
      if (!username.trim()) { setErr("Login majburiy"); return; }
      if (needPassword && password.length === 0) { setErr("Parol majburiy (kamida 8 belgi)"); return; }
    }
    if (password.length > 0 && password.length < 8) { setErr("Parol kamida 8 ta belgi bo'lishi kerak"); return; }
    onSave({
      category: opt.category,
      role: hasLogin ? opt.role : 'hodim',
      photo: photo || undefined,
      fullName: fullName.trim(),
      phone: `+998${phone}`,
      email: initial?.email ?? '',
      position,
      specialty: specialty.trim(),
      experience: experience.trim(),
      diploma: diploma.trim(),
      username: hasLogin ? username.trim() : null,
      ...(hasLogin && password ? { password } : {}),
    });
  };

  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <form
        className="appt-modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        style={{ maxWidth: 560, width: '100%' }}
      >
        <div className="appt-modal-head" style={{ padding: '12px 16px' }}>
          <h3 style={{ fontSize: 16, margin: 0 }}>
            {mode === 'add' ? <Plus size={16} /> : <Edit3 size={16} />}
            {mode === 'add' ? "Yangi xodim qo'shish" : 'Xodimni tahrirlash'}
          </h3>
          <button type="button" className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
        </div>

        <div className="appt-modal-body" style={{ padding: 16, ...modalGrid }}>
          <div style={{ ...full, display: 'flex', alignItems: 'center', gap: 12 }}>
            <label className="emp-photo-pick" title="Rasm yuklash" style={{ cursor: 'pointer', flexShrink: 0 }}>
              <div style={{ width: 52, height: 52, borderRadius: '50%', overflow: 'hidden', display: 'grid', placeItems: 'center', background: '#eef2ff', color: '#4f46e5', fontWeight: 700 }}>
                {photo ? <img src={photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Plus size={18} />}
              </div>
              <input type="file" accept="image/*" hidden onChange={(e) => onPhotoFile(e.target.files?.[0] ?? null)} />
            </label>
            <label style={{ ...miniLabel, flex: 1 }}>
              <span>To'liq ism *</span>
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ism Familiya" autoFocus />
            </label>
          </div>

          <label style={miniLabel}>
            <span>Telefon *</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 600, color: '#475569' }}>+998</span>
              <input value={phone} inputMode="numeric" maxLength={9} onChange={(e) => onPhoneChange(e.target.value)} placeholder="901234567" required style={{ flex: 1 }} />
            </div>
          </label>
          <div style={{ fontSize: 12, color: '#64748b', alignSelf: 'end', paddingBottom: 8 }}>Login — shu 9 ta raqam; parol — SSD + shu raqam</div>

          <label style={{ ...miniLabel, ...full }}>
            <span>Ish boshlagan sana (avtomatik)</span>
            <input
              value={(() => { const d = initial?.addedAt ? new Date(initial.addedAt) : new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })()}
              readOnly disabled style={{ background: '#f1f5f9', color: '#475569', cursor: 'not-allowed' }}
            />
            <small style={{ color: '#64748b' }}>Hodim qo'shilgan kun avtomatik yoziladi va keyin o'zgarmaydi. Davomat va oylik shu sanadan boshlab hisoblanadi.</small>
          </label>

          <label style={miniLabel}>
            <span>Turi / rol *</span>
            <select value={typeKey} onChange={(e) => changeType(e.target.value)}>
              {TYPE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </label>
          <label style={miniLabel}>
            <span>Lavozim *</span>
            <select value={position} onChange={(e) => setPosition(e.target.value)}>
              {positions.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>

          <label style={miniLabel}>
            <span>Mutaxassislik</span>
            <input value={specialty} onChange={(e) => setSpecialty(e.target.value)} placeholder="Masalan: Ortodont" />
          </label>
          <label style={miniLabel}>
            <span>Tajriba</span>
            <input value={experience} onChange={(e) => setExperience(e.target.value)} placeholder="5 yil" />
          </label>
          <label style={{ ...miniLabel, ...full }}>
            <span>Diplom</span>
            <input value={diploma} onChange={(e) => setDiploma(e.target.value)} placeholder="TTA, 2018 — stomatologiya" />
          </label>

          {opt.login && (
            <>
              <label style={miniLabel}>
                <span>{opt.loginOptional ? 'Login' : 'Login *'}</span>
                <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="telefon raqamidan avtomatik" autoComplete="off" />
              </label>
              <label style={miniLabel}>
                <span>{mode === 'edit' && initial?.hasPassword ? 'Yangi parol (ixtiyoriy)' : opt.loginOptional ? 'Parol' : 'Parol *'}</span>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'edit' && initial?.hasPassword ? "O'zgarmaydi" : 'Kamida 8 belgi'}
                    autoComplete="new-password"
                    style={{ width: '100%', paddingRight: 40 }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    aria-label={showPwd ? 'Parolni yashirish' : "Parolni ko'rsatish"}
                    title={showPwd ? 'Yashirish' : "Ko'rsatish"}
                    style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', display: 'grid', placeItems: 'center', width: 28, height: 28, background: 'transparent', border: 0, color: '#64748b', cursor: 'pointer' }}
                  >
                    {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
            </>
          )}
          {opt.loginOptional && (
            <div style={{ ...full, fontSize: 12, color: '#64748b', background: '#f8fafc', borderRadius: 8, padding: '8px 10px' }}>
              Login va parol ixtiyoriy. Bo'sh qoldirsangiz, hodim tizimga kirmaydi. Biri to'ldirilsa — ikkalasi ham majburiy.
            </div>
          )}
        </div>

        {err && <div style={{ padding: '0 16px 8px', color: '#dc2626', fontSize: 13 }}>{err}</div>}

        <div className="appt-modal-foot" style={{ padding: '10px 16px' }}>
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="admin-btn admin-btn-primary">
            {mode === 'add' ? <><Plus size={15} /> {"Qo'shish"}</> : 'Saqlash'}
          </button>
        </div>
      </form>
    </div>
  );
}
