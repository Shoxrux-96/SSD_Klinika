import { useEffect, useMemo } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useTreatments, type TreatmentStatus } from '../admin/clinicalData';
import { useQueue, removeFromQueue, setQueueStatus } from '../admin/store';
import { TreatmentWizard } from '../admin/pages/TreatmentWizard';

type Props = {
  // Qaytib boriladigan ro'yxat yo'li (davolash tarixi)
  basePath?: string;
  // Shifokorni avtomatik joriy foydalanuvchiga belgilash (klinika rollari)
  selfDoctor?: boolean;
  // Navbatdagi keyingi bemorni avtomatik qabul qilish (klinika rollari)
  queueAutoPick?: boolean;
};

// "Yangi davolash" / "Davolashni tahrirlash" — modal emas, sidebar ichidagi to'liq sahifa.
// Barcha rollarda ishlatiladi. Stomatolog tish kartasi qadamida 3D maketni ko'radi.
export function NewTreatment({ basePath = '/clinic/treatments', selfDoctor = true, queueAutoPick = true }: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get('id');
  const patientParam = params.get('patient') || undefined;
  const treatments = useTreatments();
  const queue = useQueue();

  // Davolash yozuvini yaratish/tahrirlash faqat shifokor rollariga. Hamshira/laborant — faqat ko'rish:
  // to'g'ridan-to'g'ri URL bilan kelsa ham, ro'yxatga qaytariladi.
  const canEditTreatment = ['admin', 'shifokor', 'stomatolog'].includes(user?.role ?? '');
  useEffect(() => {
    if (!canEditTreatment) navigate(basePath, { replace: true });
  }, [canEditTreatment, basePath, navigate]);

  const existing = useMemo(
    () => (editId ? treatments.find((t) => t.id === editId) : undefined),
    [editId, treatments],
  );

  // Shu shifokor navbatidagi keyingi bemor (avto-qabul) — faqat klinika rollarida.
  const nextInQueue = useMemo(() => {
    if (existing || !queueAutoPick) return undefined;
    const mine = queue.filter((q) => q.doctor === user?.fullName && q.status !== 'tugatildi');
    return mine.find((q) => q.status === 'kabinetda') ?? mine.find((q) => q.status === 'navbatda');
  }, [queue, user, existing, queueAutoPick]);

  // Ochilganda navbatdagi bemorni "kabinetda" holatiga o'tkazamiz.
  useEffect(() => {
    if (nextInQueue && nextInQueue.status === 'navbatda') setQueueStatus(nextInQueue.id, 'kabinetda');
    // faqat birinchi yuklanishda
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSaved({ status }: { patient: string; doctor: string; status: TreatmentStatus }) {
    if (nextInQueue) {
      if (status === 'yakunlandi') removeFromQueue(nextInQueue.id);
      else if (status === 'rejalashtirildi') setQueueStatus(nextInQueue.id, 'navbatda');
    }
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
        asPage
        existing={existing}
        initialPatient={!existing ? (patientParam ?? (nextInQueue ? nextInQueue.patient : undefined)) : undefined}
        initialDoctor={selfDoctor ? user?.fullName : undefined}
        onClose={() => navigate(basePath)}
        onSaved={handleSaved}
      />
    </div>
  );
}
