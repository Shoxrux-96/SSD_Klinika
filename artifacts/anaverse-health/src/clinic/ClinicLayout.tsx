import {
  BedDouble,
  LayoutDashboard, CalendarCheck, Users, ClipboardList, Pill, Wallet, ListOrdered, FlaskConical, Syringe, Smile, FileText,
} from 'lucide-react';
import { RoleLayout, type NavSection } from '../auth/RoleLayout';
import { useAuth } from '../auth/AuthContext';

const topItems = [
  { to: '/clinic', end: true, icon: LayoutDashboard, label: 'Dashboard' },
];

const shifokorSections: NavSection[] = [
  { key: 'bemorlar', label: 'Bemorlar va navbat', items: [
    { to: '/clinic/queue', icon: ListOrdered, label: 'Navbat' },
    { to: '/clinic/patients', icon: Users, label: 'Bemorlar' },
  ]},
  { key: 'davolash', label: 'Davolash', items: [
    { to: '/clinic/treatments', icon: ClipboardList, label: 'Davolash' },
    { to: '/clinic/stationary', icon: BedDouble, label: 'Statsionar' },
    { to: '/clinic/laboratory', icon: FlaskConical, label: 'Lab (koʻrish)' },
  ]},
  { key: 'shaxsiy', label: 'Shaxsiy', items: [
    { to: '/clinic/attendance', icon: CalendarCheck, label: 'Davomatni koʻrish' },
    { to: '/clinic/payroll', icon: Wallet, label: 'Mening daromadim' },
  ]},
];

const laborantSections: NavSection[] = [
  { key: 'asosiy', label: 'Asosiy', items: [
    { to: '/clinic/queue', icon: ListOrdered, label: 'Navbat' },
    { to: '/clinic/patients', icon: Users, label: 'Bemorlar' },
    { to: '/clinic/laboratory', icon: FlaskConical, label: 'Laboratoriya' },
    { to: '/clinic/attendance', icon: CalendarCheck, label: 'Davomatni koʻrish' },
    { to: '/clinic/payroll', icon: Wallet, label: 'Mening daromadim' },
  ]},
];

// Hamshira — statsionar g'amxo'rlik xizmatlari: o'zi bajargan ishni kiritadi, daromadini ko'radi.
const hamshiraSections: NavSection[] = [
  { key: 'ishlar', label: 'Ishlar', items: [
    { to: '/clinic/nurse-work', icon: Syringe, label: 'Hamshira ishlari' },
    { to: '/clinic/stationary', icon: BedDouble, label: 'Statsionar' },
    { to: '/clinic/patients', icon: Users, label: 'Bemorlar' },
  ]},
  { key: 'shaxsiy', label: 'Shaxsiy', items: [
    { to: '/clinic/attendance', icon: CalendarCheck, label: 'Davomatni koʻrish' },
    { to: '/clinic/payroll', icon: Wallet, label: 'Mening daromadim' },
  ]},
];

// Stomatolog (tish shifokori) — tish kartasi va 3 qadamlik davolashga yo'naltirilgan panel.
const stomatologSections: NavSection[] = [
  { key: 'bemorlar', label: 'Bemorlar va navbat', items: [
    { to: '/clinic/queue', icon: ListOrdered, label: 'Navbat' },
    { to: '/clinic/patients', icon: Smile, label: 'Bemorlar' },
  ]},
  { key: 'davolash', label: 'Davolash', items: [
    { to: '/clinic/treatments', icon: ClipboardList, label: 'Davolash tarixi' },
    { to: '/clinic/stationary', icon: BedDouble, label: 'Statsionar' },
    { to: '/clinic/laboratory', icon: FlaskConical, label: 'Lab (koʻrish)' },
  ]},
  { key: 'shaxsiy', label: 'Shaxsiy', items: [
    { to: '/clinic/attendance', icon: CalendarCheck, label: 'Davomatni koʻrish' },
    { to: '/clinic/payroll', icon: Wallet, label: 'Mening daromadim' },
  ]},
];

export function ClinicLayout() {
  const { user } = useAuth();
  const role = user?.role;
  const brandSub = role === 'laborant' ? 'Laborant paneli'
    : role === 'hamshira' ? 'Hamshira paneli'
    : role === 'stomatolog' ? 'Stomatolog paneli'
    : 'Shifokor paneli';
  const sections = role === 'laborant' ? laborantSections
    : role === 'hamshira' ? hamshiraSections
    : role === 'stomatolog' ? stomatologSections
    : shifokorSections;
  return (
    <RoleLayout
      brandSub={brandSub}
      topItems={topItems}
      sections={sections}
    />
  );
}
