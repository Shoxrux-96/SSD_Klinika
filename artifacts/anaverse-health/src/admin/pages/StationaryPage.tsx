import { useAuth } from '../../auth/AuthContext';
import { StationaryTreatments } from './StationaryTreatments';

type Props = {
  title: string;
  subtitle: string;
  readOnly?: boolean;
  self?: boolean;
};

export function StationaryPage({ title, subtitle, readOnly, self }: Props) {
  const { user } = useAuth();
  // Hamshira: hamma statsionar bemorlarni ko'radi (CRUD qilmaydi) — kunlik topshiriqlarni bajarish uchun.
  const isNurse = user?.role === 'hamshira';
  const effReadOnly = isNurse ? true : readOnly;
  const effSelf = isNurse ? false : self;
  // Hamshira sahifasi registratorniki bilan bir xil ko'rinadi.
  const effTitle = isNurse ? "Statsionar to'lovlari" : title;
  const effSubtitle = isNurse ? "Barcha statsionar bemorlar va kunlik to'lovlar (faqat ko'rish)." : subtitle;
  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>{effTitle}</h1>
          <p>{effSubtitle}</p>
        </div>
      </div>
      <section className="admin-card">
        <StationaryTreatments readOnly={effReadOnly} onlyDoctor={effSelf ? { id: user?.id ?? '', name: user?.fullName ?? '' } : undefined} />
      </section>
    </div>
  );
}
