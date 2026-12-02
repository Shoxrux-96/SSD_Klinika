import {
  BedDouble,
  LayoutDashboard, Receipt, CalendarCheck, ListOrdered, Users, PhoneCall, Wallet, Syringe,
  UserCog, Shield, Settings,
} from 'lucide-react';
import { RoleLayout } from '../auth/RoleLayout';

// Registrator sidebar — foydalanuvchi so'ragan aniq tartibda.
// RoleLayout itemlarni tekis ro'yxatga yig'adi: avval topItems, keyin sections.
const topItems = [
  { to: '/reception', end: true, icon: LayoutDashboard, label: 'Dashboard' },
];

const sections = [
  { key: 'asosiy', label: 'Asosiy', items: [
    { to: '/reception/cashier', icon: Receipt, label: 'Kassa' },
    { to: '/reception/appointments', icon: CalendarCheck, label: 'Qabullar' },
    { to: '/reception/stationary', icon: BedDouble, label: 'Statsionar' },
    { to: '/reception/queue', icon: ListOrdered, label: 'Navbat' },
    { to: '/reception/patients', icon: Users, label: 'Bemorlar' },
    { to: '/reception/call-center', icon: PhoneCall, label: 'Call markaz' },
    { to: '/reception/nurse-jobs', icon: Syringe, label: 'Hamshira ishlari' },
    { to: '/reception/attendance', icon: CalendarCheck, label: 'Davomat (boshqarish)' },
    { to: '/reception/my-earnings', icon: Wallet, label: 'Mening daromadim' },
  ]},
  // Boshqaruv — admin bergan qo'shimcha ruxsatlar: hodimlar, rollar, sozlamalar.
  { key: 'boshqaruv', label: 'Boshqaruv', items: [
    { to: '/reception/staff', icon: UserCog, label: 'Hodimlar' },
    { to: '/reception/roles', icon: Shield, label: 'Rollar va huquqlar' },
    { to: '/reception/settings', icon: Settings, label: 'Sozlamalar' },
  ]},
];

export function ReceptionLayout() {
  return <RoleLayout brandSub="Qabulxona" topItems={topItems} sections={sections} />;
}
