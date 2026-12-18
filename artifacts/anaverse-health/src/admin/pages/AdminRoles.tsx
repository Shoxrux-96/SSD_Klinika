import { useEffect, useMemo, useState } from 'react';
import {
  Check, X, Lock, Info, Eye, Search, ShieldCheck, Stethoscope, FlaskConical, ClipboardList,
  Wallet, Calculator, UserCog, Users, Activity, CalendarCheck, FileText, Receipt, Wrench,
  Settings as SettingsIcon, Phone, Package, Shield, LayoutDashboard, Briefcase, TrendingUp,
  UserX, UserRound, Smile, Syringe, Link2, HeartPulse, ListOrdered,
} from 'lucide-react';

// Bu sahifa — tizimdagi HAR BIR SAHIFA bo'yicha rollarning ruxsatlarini ko'rsatadi.
// Manba: har rolning sidebar/route to'plami (AdminLayout, ClinicLayout, ReceptionLayout,
// CashierLayout) + backend RBAC (rbac.ts). Admin — super-user (hamma sahifa).

type RoleId = 'admin' | 'shifokor' | 'stomatolog' | 'laborant' | 'registrator' | 'kassir' | 'hamshira' | 'texnik' | 'hodim';

type RoleCard = { id: RoleId; name: string; bg: string; home: string; icon: typeof ShieldCheck; desc: string };

const ROLES: RoleCard[] = [
  { id: 'admin',       name: 'Administrator', bg: '#4f46e5', home: '/admin',     icon: ShieldCheck,  desc: 'Barcha sahifalar — tizimni to‘liq boshqaradi' },
  { id: 'shifokor',    name: 'Shifokor',      bg: '#059669', home: '/clinic',    icon: Stethoscope,  desc: 'Davolash, navbat, bemor, lab (ko‘rish), o‘z daromadi' },
  { id: 'stomatolog',  name: 'Stomatolog',    bg: '#0d9488', home: '/clinic',    icon: Smile,        desc: 'Shifokor bilan BIR XIL huquqlar + tish kartasi' },
  { id: 'laborant',    name: 'Laborant',      bg: '#9333ea', home: '/clinic',    icon: FlaskConical, desc: 'Laboratoriya tahlillari, navbat, bemor, o‘z daromadi' },
  { id: 'registrator', name: 'Registrator',   bg: '#ea580c', home: '/reception', icon: UserCog,      desc: 'Qabul, navbat, kassa, bemor, call-markaz, davomat' },
  { id: 'kassir',      name: 'Kassir',        bg: '#0891b2', home: '/cashier',   icon: Wallet,       desc: 'Moliya, kassa, hodimlar daromadi va davomati' },
  { id: 'hamshira',    name: 'Hamshira',      bg: '#db2777', home: '/clinic',    icon: Syringe,      desc: 'Hamshira ishlari, bemor, o‘z daromadi' },
  { id: 'texnik',      name: 'Texnik xodim',  bg: '#0d9488', home: '/admin/my-earnings', icon: Wrench, desc: 'Xizmat biriktirish orqali ulush oladi; o‘z daromadi va davomat' },
  { id: 'hodim',       name: 'Hodim',         bg: '#64748b', home: '—',          icon: UserX,        desc: 'Tizimga kirish huquqi yo‘q' },
];

// Matritsa ustunlari — shifokor va stomatolog BIR XIL bo'lgani uchun bitta ustunda.
type ColId = 'admin' | 'doctor' | 'laborant' | 'registrator' | 'kassir' | 'hamshira' | 'texnik' | 'hodim';
const COLS: { id: ColId; label: string; bg: string; icon: typeof ShieldCheck }[] = [
  { id: 'admin',       label: 'Admin',             bg: '#4f46e5', icon: ShieldCheck },
  { id: 'doctor',      label: 'Shifokor·Stomat.',  bg: '#059669', icon: Stethoscope },
  { id: 'laborant',    label: 'Laborant',          bg: '#9333ea', icon: FlaskConical },
  { id: 'registrator', label: 'Registrator',       bg: '#ea580c', icon: UserCog },
  { id: 'kassir',      label: 'Kassir',            bg: '#0891b2', icon: Wallet },
  { id: 'hamshira',    label: 'Hamshira',          bg: '#db2777', icon: Syringe },
  { id: 'texnik',      label: 'Texnik',            bg: '#0d9488', icon: Wrench },
  { id: 'hodim',       label: 'Hodim',             bg: '#64748b', icon: UserX },
];

type Access = 'full' | 'view';
type Page = {
  area: string;
  name: string;
  icon: typeof ShieldCheck;
  note: string;
  noAdmin?: boolean;                        // admin bu sahifaga ega emas (masalan shaxsiy daromad)
  acc: Partial<Record<Exclude<ColId, 'admin' | 'hodim'>, Access>>;
};

// 'full' = boshqaradi/yozadi · 'view' = faqat ko'radi · yo'q = kira olmaydi.
const PAGES: Page[] = [
  // Umumiy
  { area: 'umumiy', name: 'Dashboard', icon: LayoutDashboard, note: 'Har rolda o‘ziga xos bosh sahifa va statistika.', acc: { doctor: 'full', laborant: 'full', registrator: 'full', kassir: 'full', hamshira: 'full', texnik: 'view' } },
  { area: 'umumiy', name: 'Mening daromadim', icon: Wallet, note: 'Har xodim FAQAT o‘z maoshi va ulushini ko‘radi. Admin — Moliya orqali.', noAdmin: true, acc: { doctor: 'full', laborant: 'full', registrator: 'full', hamshira: 'full', texnik: 'full' } },

  // Bemor va qabul
  { area: 'bemor', name: 'Bemorlar', icon: UserRound, note: 'Hamma ko‘radi va tahrirlaydi. Yangi qo‘shish: admin, registrator, kassir.', acc: { doctor: 'full', laborant: 'full', registrator: 'full', kassir: 'full', hamshira: 'full' } },
  { area: 'bemor', name: 'Qabullar', icon: CalendarCheck, note: 'Qabulni admin va registrator yaratadi; shifokor navbat orqali qabul qiladi.', acc: { registrator: 'full' } },
  { area: 'bemor', name: 'Navbat', icon: ListOrdered, note: 'Shifokor/laborant o‘z navbatini; registrator barcha navbatni boshqaradi.', acc: { doctor: 'full', laborant: 'full', registrator: 'full' } },
  { area: 'bemor', name: 'Call-markaz', icon: Phone, note: 'Qo‘ng‘iroq vazifalari — registrator yuritadi.', acc: { registrator: 'full' } },

  // Klinik
  { area: 'klinik', name: 'Davolash yozuvlari', icon: FileText, note: 'Davolash yozuvini faqat shifokor/stomatolog yozadi va tahrirlaydi.', acc: { doctor: 'full' } },
  { area: 'klinik', name: 'Laboratoriya', icon: FlaskConical, note: 'Natijani laborant yozadi; shifokor faqat ko‘radi.', acc: { laborant: 'full', doctor: 'view' } },
  { area: 'klinik', name: 'Tish kartasi (3D)', icon: Smile, note: 'Shifokor/stomatolog va texnik tahrirlaydi (bemor kartasi ichida).', acc: { doctor: 'full', texnik: 'full' } },
  { area: 'klinik', name: 'Hamshira ishlari', icon: HeartPulse, note: 'Hamshira o‘z bajargan ishini kiritadi; admin nazorat qiladi.', acc: { hamshira: 'full' } },
  { area: 'klinik', name: 'Texnik ishlar', icon: Package, note: 'Mahsulot va narxni faqat admin yuritadi; texnik ko‘radi.', acc: { texnik: 'view' } },

  // Moliya va hisobot
  { area: 'moliya', name: 'Moliya', icon: TrendingUp, note: 'Tranzaksiya, qarz va umumiy moliya — kassir yuritadi.', acc: { kassir: 'full' } },
  { area: 'moliya', name: 'Kassa', icon: Receipt, note: 'To‘lov qabul qilish — kassir va registrator.', acc: { registrator: 'full', kassir: 'full' } },
  { area: 'moliya', name: 'Hodimlar daromadi (oylik/ulush)', icon: Calculator, note: 'Barcha hodim maosh va ulushi; oylikni admin va kassir belgilaydi.', acc: { kassir: 'full' } },
  { area: 'moliya', name: 'Davomat va oylik', icon: CalendarCheck, note: 'Davomatni admin, registrator, kassir belgilaydi; boshqalar (shifokor, laborant, hamshira, texnik) o‘zinikini ko‘radi.', acc: { registrator: 'full', kassir: 'full', doctor: 'view', laborant: 'view', hamshira: 'view', texnik: 'view' } },
  { area: 'moliya', name: 'Hisobotlar', icon: TrendingUp, note: 'Umumiy hisobot sahifasi — faqat admin panelida.', acc: {} },

  // Katalog va sozlamalar (asosan admin)
  { area: 'sozlama', name: 'Hodimlar (ro‘yxat)', icon: Users, note: 'Hodim qo‘shish/tahrirlash — admin va registrator; kassir ro‘yxatni ko‘radi.', acc: { registrator: 'full', kassir: 'view' } },
  { area: 'sozlama', name: 'Xizmatlar katalogi', icon: Briefcase, note: 'Xizmat va narxni faqat admin yaratadi.', acc: {} },
  { area: 'sozlama', name: 'Xizmat biriktirish (ulush %)', icon: Link2, note: 'Shifokor/stomatolog/laborantga xizmat va ulush — faqat admin.', acc: {} },
  { area: 'sozlama', name: 'Hamshira xizmatlari katalogi', icon: Syringe, note: 'Katalog va narx — faqat admin belgilaydi.', acc: {} },
  { area: 'sozlama', name: 'Rollar va huquqlar', icon: Shield, note: 'Shu sahifa — admin va registrator ko‘radi.', acc: { registrator: 'view' } },
  { area: 'sozlama', name: 'Sozlamalar', icon: SettingsIcon, note: 'Tizim sozlamalari — admin va registrator o‘zgartiradi.', acc: { registrator: 'full' } },
];

const AREAS: { key: string; name: string; icon: typeof ShieldCheck; color: string }[] = [
  { key: 'umumiy',  name: 'Umumiy',               icon: LayoutDashboard, color: '#4f46e5' },
  { key: 'bemor',   name: 'Bemor va qabul',       icon: UserRound,       color: '#ea580c' },
  { key: 'klinik',  name: 'Klinik',               icon: Stethoscope,     color: '#dc2626' },
  { key: 'moliya',  name: 'Moliya va hisobot',    icon: Wallet,          color: '#f59e0b' },
  { key: 'sozlama', name: 'Katalog va sozlamalar', icon: SettingsIcon,   color: '#0891b2' },
];

function accessOf(page: Page, col: ColId): Access | null {
  if (col === 'admin') return page.noAdmin ? null : 'full';
  if (col === 'hodim') return null;
  return page.acc[col] ?? null;
}

const LEVEL = {
  full: { label: 'To‘liq', icon: Check, color: '#15803d', bg: '#dcfce7' },
  view: { label: 'Ko‘rish', icon: Eye, color: '#0369a1', bg: '#e0f2fe' },
};

export function AdminRoles() {
  const [userCounts, setUserCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');

  useEffect(() => {
    const load = () => fetch('/api/employees')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: any[]) => {
        const map: Record<string, number> = {};
        for (const u of rows) {
          if (!u.username) continue;
          const r = u.role ?? 'hodim';
          map[r] = (map[r] ?? 0) + 1;
        }
        setUserCounts(map);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
    load();
    window.addEventListener('ssd:data-changed', load);
    return () => window.removeEventListener('ssd:data-changed', load);
  }, []);

  // Rol uchun kirish mumkin bo'lgan sahifalar soni (card uchun).
  const pageCountFor = (roleId: RoleId): number => {
    if (roleId === 'admin') return PAGES.filter((p) => !p.noAdmin).length;
    if (roleId === 'hodim') return 0;
    // Shifokor va stomatolog — matritsada bitta 'doctor' ustuni.
    const col: ColId = (roleId === 'shifokor' || roleId === 'stomatolog') ? 'doctor' : (roleId as ColId);
    return PAGES.filter((p) => p.acc[col as Exclude<ColId, 'admin' | 'hodim'>]).length;
  };

  const needle = q.trim().toLowerCase();
  const visibleAreas = useMemo(
    () => AREAS.map((a) => ({
      area: a,
      pages: PAGES.filter((p) => p.area === a.key && (!needle || p.name.toLowerCase().includes(needle) || p.note.toLowerCase().includes(needle))),
    })).filter((x) => x.pages.length > 0),
    [needle],
  );

  return (
    <div className="admin-page">
      <style>{css}</style>

      <div className="admin-page-head">
        <div>
          <h1>Rollar va huquqlar</h1>
          <p>Har bir sahifa bo‘yicha rollarning ruxsatlari — kim nimani ko‘radi va boshqaradi</p>
        </div>
      </div>

      <div className="rbac-banner">
        <div className="rbac-banner-ico"><Info size={18} /></div>
        <div>
          <strong>Sahifa darajasidagi huquqlar — kodda qat'iy belgilangan</strong>
          <p>
            Huquqlar har rolning sidebar/route to‘plami va backend <code>rbac.ts</code> orqali aniqlanadi;
            admin ularni UI'dan o‘zgartira olmaydi. <b>Stomatolog</b> — shifokor bilan bir xil huquqlarga ega
            (matritsада bitta ustun). <b>Hodim</b> — tizimga kira olmaydi.
          </p>
        </div>
      </div>

      {/* Rol kartochkalari */}
      <div className="rbac-role-cards">
        {ROLES.map((r) => {
          const Icon = r.icon;
          return (
            <div key={r.id} className="rbac-role-card" style={{ borderTopColor: r.bg }}>
              <div className="rbac-role-card-head">
                <div className="rbac-role-ico" style={{ background: r.bg }}><Icon size={17} strokeWidth={2.2} /></div>
                <div>
                  <strong>{r.name}</strong>
                  <small>{r.desc}</small>
                </div>
              </div>
              <div className="rbac-role-stats">
                <div><span className="rbac-stat-n">{userCounts[r.id] ?? 0}</span><small>hodim</small></div>
                <div><span className="rbac-stat-n" style={{ color: r.bg }}>{pageCountFor(r.id)}</span><small>sahifa</small></div>
                <div><code className="rbac-home">{r.home}</code></div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Legend + qidiruv */}
      <div className="rbac-toolbar">
        <div className="rbac-legend">
          <span className="rbac-legend-item" style={{ background: LEVEL.full.bg, color: LEVEL.full.color }}><Check size={12} /> To‘liq — boshqaradi/yozadi</span>
          <span className="rbac-legend-item" style={{ background: LEVEL.view.bg, color: LEVEL.view.color }}><Eye size={12} /> Ko‘rish — faqat o‘qiydi</span>
          <span className="rbac-legend-item" style={{ background: '#f1f5f9', color: '#94a3b8' }}><X size={12} /> Yo‘q</span>
        </div>
        <div className="admin-search rbac-search">
          <Search size={14} />
          <input placeholder="Sahifa qidirish..." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {/* Matritsa — bo'limlar bo'yicha */}
      {loading ? (
        <section className="admin-card" style={{ padding: 20 }}><p className="admin-cell-muted">Yuklanmoqda…</p></section>
      ) : visibleAreas.length === 0 ? (
        <section className="admin-card" style={{ padding: 20 }}><p className="admin-cell-muted">Qidiruv bo‘yicha sahifa topilmadi.</p></section>
      ) : (
        visibleAreas.map(({ area, pages }) => {
          const Icon = area.icon;
          return (
            <section key={area.key} className="admin-card rbac-group-card">
              <div className="rbac-group-head" style={{ background: `${area.color}0f`, borderBottomColor: `${area.color}33` }}>
                <div className="rbac-group-ico" style={{ background: area.color }}><Icon size={17} strokeWidth={2.4} /></div>
                <h2>{area.name}</h2>
                <span className="rbac-group-count">{pages.length} ta sahifa</span>
              </div>
              <div className="admin-table-wrap">
                <table className="admin-table rbac-table">
                  <thead>
                    <tr>
                      <th className="rbac-perm-col">Sahifa</th>
                      {COLS.map((c) => {
                        const CI = c.icon;
                        return (
                          <th key={c.id} className="rbac-role-col">
                            <div className="rbac-role-header-cell">
                              <span className="rbac-role-chip" style={{ background: c.bg }}><CI size={12} /></span>
                              <small>{c.label}</small>
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {pages.map((page) => {
                      const PIcon = page.icon;
                      return (
                        <tr key={page.name}>
                          <td className="rbac-perm-col">
                            <div className="rbac-perm-cell">
                              <span className="rbac-perm-ico" style={{ background: `${area.color}15`, color: area.color }}><PIcon size={15} /></span>
                              <div className="rbac-perm-text">
                                <strong>{page.name}</strong>
                                <span className="rbac-perm-note">{page.note}</span>
                              </div>
                            </div>
                          </td>
                          {COLS.map((c) => {
                            const lvl = accessOf(page, c.id);
                            if (!lvl) return <td key={c.id} className="admin-cell-center"><span className="rbac-tick no"><X size={13} strokeWidth={2.5} /></span></td>;
                            const m = LEVEL[lvl]; const MI = m.icon;
                            return (
                              <td key={c.id} className="admin-cell-center">
                                <span className="rbac-tick yes" style={{ background: m.bg, color: m.color }} title={`${c.label} — ${m.label}`}>
                                  <MI size={13} strokeWidth={lvl === 'full' ? 3 : 2.4} />
                                </span>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })
      )}

      <div className="rbac-footer-note">
        <Lock size={13} />
        <small>
          Manba: rol sidebarlari (AdminLayout/ClinicLayout/ReceptionLayout/CashierLayout) + <code>api-server/src/middlewares/rbac.ts</code>.
          Yangi rol kerak bo‘lsa dasturchiga murojaat qiling.
        </small>
      </div>
    </div>
  );
}

const css = `
.rbac-banner { display: flex; gap: 14px; align-items: flex-start; background: linear-gradient(135deg, #eff6ff, #e0e7ff); border: 1px solid #c7d2fe; padding: 15px 18px; border-radius: 14px; margin-bottom: 20px; }
.rbac-banner-ico { width: 36px; height: 36px; border-radius: 10px; background: #4f46e5; color: #fff; display: grid; place-items: center; flex-shrink: 0; }
.rbac-banner strong { display: block; margin-bottom: 4px; color: #312e81; font-size: 14px; }
.rbac-banner p { margin: 0; color: #4338ca; font-size: 12.5px; line-height: 1.55; }
.rbac-banner code, .rbac-banner b { font-weight: 700; }
.rbac-banner code { background: rgba(79,70,229,.12); padding: 1px 6px; border-radius: 5px; font-size: 12px; }

.rbac-role-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(225px, 1fr)); gap: 12px; margin-bottom: 20px; }
.rbac-role-card { background: #fff; border: 1px solid #e2e8f0; border-top: 3px solid; border-radius: 14px; padding: 14px; transition: transform .15s, box-shadow .15s; }
.rbac-role-card:hover { transform: translateY(-2px); box-shadow: 0 10px 24px -12px rgba(15,23,42,.18); }
.rbac-role-card-head { display: flex; gap: 11px; align-items: flex-start; margin-bottom: 12px; }
.rbac-role-ico { width: 36px; height: 36px; border-radius: 10px; color: #fff; display: grid; place-items: center; flex-shrink: 0; box-shadow: 0 5px 12px -5px rgba(15,23,42,.35); }
.rbac-role-card-head strong { display: block; font-size: 14px; color: #0f172a; line-height: 1.3; }
.rbac-role-card-head small { display: block; font-size: 11px; color: #64748b; margin-top: 3px; line-height: 1.45; }
.rbac-role-stats { display: grid; grid-template-columns: 1fr 1fr 1.4fr; gap: 6px; padding-top: 11px; border-top: 1px solid #f1f5f9; align-items: center; }
.rbac-role-stats > div { text-align: center; }
.rbac-stat-n { display: block; font-size: 19px; font-weight: 800; color: #0f172a; line-height: 1; }
.rbac-role-stats small { display: block; font-size: 9.5px; color: #94a3b8; margin-top: 4px; text-transform: uppercase; letter-spacing: .5px; font-weight: 600; }
.rbac-home { display: inline-block; font-size: 10.5px; background: #f1f5f9; color: #475569; padding: 3px 7px; border-radius: 6px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }

.rbac-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.rbac-legend { display: inline-flex; gap: 8px; flex-wrap: wrap; }
.rbac-legend-item { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 700; padding: 5px 11px; border-radius: 999px; }
.rbac-search { min-width: 240px; }

.rbac-group-card { padding: 0; overflow: hidden; margin-bottom: 14px; }
.rbac-group-head { display: flex; align-items: center; gap: 12px; padding: 13px 18px; border-bottom: 1px solid; }
.rbac-group-ico { width: 34px; height: 34px; border-radius: 10px; color: #fff; display: grid; place-items: center; }
.rbac-group-head h2 { margin: 0; font-size: 15px; font-weight: 700; color: #0f172a; flex: 1; }
.rbac-group-count { font-size: 11.5px; color: #475569; font-weight: 600; background: #fff; padding: 4px 11px; border-radius: 999px; border: 1px solid #e2e8f0; }

.rbac-table { table-layout: fixed; }
.rbac-table thead th { background: #f8fafc; padding: 9px 5px !important; vertical-align: middle; position: sticky; top: 0; z-index: 1; }
.rbac-table tbody tr:hover { background: #f8fafc; }
.rbac-perm-col { width: 34%; min-width: 230px; text-align: left; }
.rbac-role-col { width: 8.25%; min-width: 66px; }
.rbac-role-header-cell { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.rbac-role-chip { display: inline-flex; align-items: center; justify-content: center; width: 23px; height: 23px; border-radius: 7px; color: #fff; box-shadow: 0 2px 6px -2px rgba(0,0,0,.25); }
.rbac-role-header-cell small { font-size: 9.5px; color: #475569; font-weight: 700; text-align: center; line-height: 1.2; }

.rbac-perm-cell { display: flex; align-items: center; gap: 11px; }
.rbac-perm-ico { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; flex-shrink: 0; }
.rbac-perm-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.rbac-perm-text strong { font-size: 13px; color: #1e293b; font-weight: 600; line-height: 1.25; }
.rbac-perm-note { font-size: 11px; color: #94a3b8; line-height: 1.35; }

.rbac-tick { display: inline-flex; align-items: center; justify-content: center; width: 27px; height: 27px; border-radius: 8px; }
.rbac-tick.no { background: #f1f5f9; color: #cbd5e1; }

.rbac-footer-note { display: inline-flex; gap: 6px; align-items: center; margin-top: 14px; padding: 10px 14px; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 10px; color: #64748b; }
.rbac-footer-note code { background: #fff; padding: 2px 6px; border-radius: 5px; font-size: 11px; color: #4f46e5; border: 1px solid #e2e8f0; }

@media (max-width: 1050px) {
  .rbac-perm-col { min-width: 190px; }
  .rbac-role-col { min-width: 52px; }
  .rbac-perm-note { display: none; }
}
@media (max-width: 760px) {
  .rbac-role-cards { grid-template-columns: repeat(2, 1fr); }
  .rbac-search { min-width: 100%; }
}
@media (max-width: 500px) { .rbac-role-cards { grid-template-columns: 1fr; } }
`;
