import { useMemo, useState } from 'react';
import { usePagination, TablePagination } from '../components/TablePagination';
import { useAuth } from '../../auth/AuthContext';
import {
  Archive,
  ArchiveRestore,
  Award,
  Briefcase,
  Edit3,
  Eye,
  EyeOff,
  GraduationCap,
  LayoutGrid,
  Mail,
  Phone,
  Plus,
  Search,
  Stethoscope,
  Table as TableIcon,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  addEmployee,
  archiveEmployee,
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
  // 'all' bo'lsa — yuqorida Barchasi / Shifokorlar / Hodimlar bo'yicha bo'linadi
  const [scope, setScope] = useState<'all' | EmployeeCategory>('all');
  const activeCat: 'all' | EmployeeCategory = category === 'all' ? scope : category;
  const positions = activeCat === 'medical' ? positionsMedical : activeCat === 'service' ? positionsService : [...positionsMedical, ...positionsService];
  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const [position, setPosition] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'card' | 'table'>('card');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [viewing, setViewing] = useState<Employee | null>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((e) => activeCat === 'all' || e.category === activeCat)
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
  }, [all, activeCat, tab, position, query]);

  const pg = usePagination(list, [activeCat, tab, position, query, list.length]);

  const total = all.filter((e) => activeCat === 'all' || e.category === activeCat);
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
        {category === 'all' && (
          <div className="patients-tabs">
            <button className={scope === 'all' ? 'active' : ''} onClick={() => { setScope('all'); setPosition('all'); }}>Barchasi</button>
            <button className={scope === 'medical' ? 'active' : ''} onClick={() => { setScope('medical'); setPosition('all'); }}>Shifokorlar</button>
            <button className={scope === 'service' ? 'active' : ''} onClick={() => { setScope('service'); setPosition('all'); }}>Hodimlar</button>
          </div>
        )}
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
            {tab === 'active' ? `Hali hodimlar yo‘q — «Yangi» tugmasi orqali qo‘shing` : 'Arxiv bo‘sh'}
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
                      <button className="admin-icon-btn sm" title="Ko‘rish" onClick={() => setViewing(e)}><Eye size={14} /></button>
                      {canManage && <button className="admin-icon-btn sm ok" title="Tahrirlash" onClick={() => setEditing(e)}><Edit3 size={14} /></button>}
                      {canManage && (e.archived ? (
                        <button className="admin-icon-btn sm" title="Arxivdan chiqarish" onClick={() => unarchiveEmployee(e.id)}><ArchiveRestore size={14} /></button>
                      ) : (
                        <button className="admin-icon-btn sm missed" title="Arxivga olish" onClick={() => archiveEmployee(e.id)}><Archive size={14} /></button>
                      ))}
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
                  <th>To‘liq ism</th>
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
                      <button className="admin-icon-btn sm" title="Ko‘rish" onClick={() => setViewing(e)}><Eye size={14} /></button>
                      {canManage && <button className="admin-icon-btn sm ok" title="Tahrirlash" onClick={() => setEditing(e)}><Edit3 size={14} /></button>}
                      {canManage && (e.archived ? (
                        <button className="admin-icon-btn sm" title="Arxivdan chiqarish" onClick={() => unarchiveEmployee(e.id)}><ArchiveRestore size={14} /></button>
                      ) : (
                        <button className="admin-icon-btn sm missed" title="Arxivga olish" onClick={() => archiveEmployee(e.id)}><Archive size={14} /></button>
                      ))}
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
    </div>
  );
}

/* -------- View modal -------- */

function EmployeeViewModal({ emp, onClose, onEdit, canEdit }: { emp: Employee; onClose: () => void; onEdit: () => void; canEdit?: boolean }) {
  return (
    <div className="appt-modal-backdrop" onClick={onClose}>
      <div className="appt-modal emp-view-modal" onClick={(e) => e.stopPropagation()}>
        <div className="appt-modal-head">
          <h3><Eye size={18} /> Hodim ma’lumotlari</h3>
          <button type="button" className="admin-icon-btn sm" onClick={onClose} aria-label="Yopish"><X size={16} /></button>
        </div>
        <div className="appt-modal-body">
          <div className="emp-view-top">
            {emp.photo ? (
              <img src={emp.photo} alt={emp.fullName} className="emp-view-avatar img" />
            ) : (
              <div className="emp-view-avatar">{initials(emp.fullName)}</div>
            )}
            <div>
              <h4>{emp.fullName}</h4>
              <p>{emp.position} · {emp.specialty}</p>
            </div>
          </div>
          <div className="patient-view-field"><span>Telefon</span><strong>{emp.phone}</strong></div>
          <div className="patient-view-field"><span>Email</span><strong>{emp.email}</strong></div>
          <div className="patient-view-field"><span>Lavozim</span><strong>{emp.position}</strong></div>
          <div className="patient-view-field"><span>Mutaxassislik</span><strong>{emp.specialty}</strong></div>
          <div className="patient-view-field"><span>Tajriba</span><strong>{emp.experience}</strong></div>
          <div className="patient-view-field"><span>Diplom</span><strong>{emp.diploma}</strong></div>
          <div className="patient-view-field"><span>Qo‘shilgan</span><strong>{fmtDate(emp.addedAt)}</strong></div>
          <div className="patient-view-field"><span>Holat</span><strong>{emp.archived ? 'Arxivda' : 'Faol'}</strong></div>
          <div className="patient-view-field">
            <span>Tizimga kirish</span>
            <strong>
              {emp.username ? (
                <>
                  <code>{emp.username}</code> · rol: <code>{emp.role ?? 'hodim'}</code>
                  {emp.hasPassword ? ' · parol o\'rnatilgan' : ' · parol o\'rnatilmagan'}
                </>
              ) : "Login yaratilmagan"}
            </strong>
          </div>
        </div>
        <div className="appt-modal-foot">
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
  const [phone, setPhone] = useState(initial?.phone ?? '+998 ');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [typeKey, setTypeKey] = useState<string>(
    initial ? typeKeyFor(initial.category, initial.role) : (category === 'medical' ? 'shifokor' : 'hodim'),
  );
  const opt = TYPE_OPTIONS.find((o) => o.key === typeKey) ?? TYPE_OPTIONS[0];
  const positions = opt.category === 'medical' ? positionsMedical : positionsService;
  const [position, setPosition] = useState(initial?.position && positions.includes(initial.position) ? initial.position : positions[0]);
  const [specialty, setSpecialty] = useState(initial?.specialty ?? '');
  const [experience, setExperience] = useState(initial?.experience ?? '');
  const [diploma, setDiploma] = useState(initial?.diploma ?? '');
  const [username, setUsername] = useState(initial?.username ?? '');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Hodim uchun login/parol ixtiyoriy: ikkalasi ham bo'sh bo'lsa — tizimga kirmaydi.
  const hasLogin = opt.login && (!opt.loginOptional || username.trim() !== '' || password !== '');
  const needPassword = hasLogin && (mode === 'add' || !initial?.hasPassword);

  const changeType = (key: string) => {
    const next = TYPE_OPTIONS.find((o) => o.key === key) ?? TYPE_OPTIONS[0];
    setTypeKey(key);
    const list = next.category === 'medical' ? positionsMedical : positionsService;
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
    if (!fullName.trim()) { setErr("To‘liq ism majburiy"); return; }
    if (!phone.trim() || phone.trim() === '+998') { setErr("Telefon raqami majburiy"); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setErr("Email to‘g‘ri kiritilishi kerak"); return; }
    if (!position) { setErr("Lavozimni tanlang"); return; }
    if (hasLogin) {
      if (!username.trim()) { setErr("Login majburiy"); return; }
      if (needPassword && password.length === 0) { setErr("Parol majburiy (kamida 8 belgi)"); return; }
    }
    if (password.length > 0 && password.length < 8) { setErr("Parol kamida 8 ta belgi bo‘lishi kerak"); return; }
    onSave({
      category: opt.category,
      role: hasLogin ? opt.role : 'hodim',
      photo: photo || undefined,
      fullName: fullName.trim(),
      phone: phone.trim(),
      email: email.trim(),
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
            {mode === 'add' ? 'Yangi xodim qo‘shish' : 'Xodimni tahrirlash'}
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
              <span>To‘liq ism *</span>
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ism Familiya" autoFocus />
            </label>
          </div>

          <label style={miniLabel}>
            <span>Telefon *</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+998 90 ..." required />
          </label>
          <label style={miniLabel}>
            <span>Email *</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@ssdklinika.uz" required />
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
                <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="masalan: aqodirov" autoComplete="off" />
              </label>
              <label style={miniLabel}>
                <span>{mode === 'edit' && initial?.hasPassword ? 'Yangi parol (ixtiyoriy)' : opt.loginOptional ? 'Parol' : 'Parol *'}</span>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'edit' && initial?.hasPassword ? 'O‘zgarmaydi' : 'Kamida 8 belgi'}
                    autoComplete="new-password"
                    style={{ width: '100%', paddingRight: 40 }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    aria-label={showPwd ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                    title={showPwd ? 'Yashirish' : 'Ko‘rsatish'}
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
              Login va parol ixtiyoriy. Bo‘sh qoldirsangiz, hodim tizimga kirmaydi. Biri to‘ldirilsa — ikkalasi ham majburiy.
            </div>
          )}
        </div>

        {err && <div style={{ padding: '0 16px 8px', color: '#dc2626', fontSize: 13 }}>{err}</div>}

        <div className="appt-modal-foot" style={{ padding: '10px 16px' }}>
          <button type="button" className="admin-btn admin-btn-ghost" onClick={onClose}>Bekor qilish</button>
          <button type="submit" className="admin-btn admin-btn-primary">
            {mode === 'add' ? <><Plus size={15} /> Qo‘shish</> : 'Saqlash'}
          </button>
        </div>
      </form>
    </div>
  );
}
