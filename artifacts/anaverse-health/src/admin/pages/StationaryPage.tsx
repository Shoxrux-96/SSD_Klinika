import { useAuth } from '../../auth/AuthContext';
import { StationaryTreatments } from './StationaryTreatments';

type Props = {
  title: string;
  subtitle: string;
  // Hamma statsionar to'lovlarini ko'radi, lekin o'zgartira olmaydi (registrator, kassir)
  readOnly?: boolean;
  // Faqat o'zi davolagan/yo'naltirgan bemorlar (shifokor, stomatolog)
  self?: boolean;
};

// Statsionar sahifasi — rolga qarab: to'liq ko'rish (admin/registrator/kassir) yoki faqat o'z ulushi (shifokor).
export function StationaryPage({ title, subtitle, readOnly, self }: Props) {
  const { user } = useAuth();
  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
      </div>
      <section className="admin-card">
        <StationaryTreatments readOnly={readOnly} onlyDoctor={self ? (user?.fullName ?? '') : undefined} />
      </section>
    </div>
  );
}
