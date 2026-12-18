import { useEffect, useMemo } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useTreatments } from '../admin/clinicalData';
import { TreatmentWizard } from '../admin/pages/TreatmentWizard';

type Props = {
  // Qaytib boriladigan ro'yxat yo'li (davolash tarixi)
  basePath?: string;
  // Shifokorni avtomatik joriy foydalanuvchiga belgilash (klinika rollari)
  selfDoctor?: boolean;
};

// "Yangi davolash" / "Davolashni tahrirlash" — modal emas, sidebar ichidagi to'liq sahifa.
// Barcha rollarda ishlatiladi. Stomatolog tish kartasi qadamida 3D maketni ko'radi.
export function NewTreatment({ basePath = '/clinic/treatments', selfDoctor = true }: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get('id');
  const patientParam = params.get('patient') || undefined;
  const treatments = useTreatments();

  // Davolash yozuvini yaratish/tahrirlash faqat shifokor rollariga. Hamshira/laborant — faqat ko'rish:
  // to'g'ridan-to'g'ri URL bilan kelsa ham, ro'yxatga qaytariladi.
  const canEditTreatment = ['admin', 'shifokor', 'stomatolog'].includes(user?.role ?? '');
  useEffect(() => {
    if (!canEditTreatment) navigate(basePath, { replace: true });
  }, [canEditTreatment, basePath, navigate]);

  // Bitta tashrif = bitta davolash yozuvi: bemor oldindan tanlangan bo'lsa va shu shifokorning
  // bugungi yakunlanmagan yozuvi bo'lsa — o'sha tahrirlanadi (kassada takror qarz chiqmasin).
  const existing = useMemo(() => {
    if (editId) return treatments.find((t) => t.id === editId);
    if (!patientParam) return undefined;
    const today = new Date().toISOString().slice(0, 10);
    return treatments.find((t) => !t.kind && !t.cancelled && t.doctor === user?.fullName
      && t.date === today && t.status !== 'yakunlandi' && t.patient === patientParam);
  }, [editId, treatments, patientParam, user]);

  function handleSaved() {
    navigate(basePath);
  }

  if (!canEditTreatment) return null; // ruxsat yo'q — yuqoridagi effekt ro'yxatga qaytaradi

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <button className="admin-btn admin-btn-ghost" onClick={() => navigate(basePath)}>
            <ArrowLeft size={15} /> Davolash tarixiga qaytish
          </button>
        </div>
      </div>
      <TreatmentWizard
        key={existing?.id ?? 'new'}
        asPage
        existing={existing}
        initialPatient={!existing ? patientParam : undefined}
        initialDoctor={selfDoctor ? user?.fullName : undefined}
        onClose={() => navigate(basePath)}
        onSaved={handleSaved}
      />
    </div>
  );
}
