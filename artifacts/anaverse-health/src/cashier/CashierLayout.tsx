import {
  BedDouble,
  LayoutDashboard, Receipt, Wallet,
  Users, UserCog, CalendarClock, CalendarCheck,
} from 'lucide-react';
import { RoleLayout, type NavItem, type NavSection } from '../auth/RoleLayout';

// Kassir — moliya roli. Sidebar admin paneldagi imkoniyatlardan foydalanib
// bitta tekis ro'yxatda, foydalanuvchi so'ragan aniq tartibda chiqadi.
// Hodimlar bo'limi admin panelning hisoblash usullaridan (shared store) foydalanadi,
// shuning uchun dashboard/admin bilan sinxron ishlaydi.
const topItems: NavItem[] = [
  { to: '/cashier', end: true, icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/cashier/finance', icon: Wallet, label: 'Moliya' },
  { to: '/cashier/kassa', icon: Receipt, label: 'Kassa' },
  { to: '/cashier/stationary', icon: BedDouble, label: 'Statsionar' },
  { to: '/cashier/patients', icon: Users, label: 'Bemorlar' },
  // Barcha hodimlar ro'yxati (shifokorlar + boshqa hodimlar bitta ro'yxatda)
  { to: '/cashier/staff', icon: UserCog, label: 'Hodimlar' },
  // Daromad: barcha hodimlarning daromadi bitta jadvalda (admin hisoblash usuli)
  { to: '/cashier/payroll', icon: Wallet, label: 'Hodimlar daromadi' },
  // Davomat: barcha hodimlarning davomati (belgilash imkoni bilan)
  { to: '/cashier/attendance', icon: CalendarClock, label: 'Hodimlar davomati' },
  { to: '/cashier/my-attendance', icon: CalendarCheck, label: 'Mening davomatim' },
];

const sections: NavSection[] = [];

export function CashierLayout() {
  return <RoleLayout brandSub="Kassa / Moliya" topItems={topItems} sections={sections} />;
}
