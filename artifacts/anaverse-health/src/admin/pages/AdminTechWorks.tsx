import { useState } from 'react';
import { AdminTechJobs } from './AdminTechJobs';
import { AdminTechProducts } from './AdminTechProducts';
import { TechWorkQueue } from './TechWorkQueue';
import { useAuth } from '../../auth/AuthContext';

type Tab = 'queue' | 'orders' | 'products';

export function AdminTechWorks() {
  const { user } = useAuth();
  const isTech = user?.role === 'texnik';
  // Texnik hodim uchun faqat "Mening ishlarim" va "Texnik mahsulotlar"; admin uchun "Texnik buyurtma" ham mavjud.
  const [tab, setTab] = useState<Tab>('queue');
  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>Texnik ishlar</h1>
          <p>Shifokor yo'naltirgan ishlar, texnik xodimlar xizmatlari va texnik mahsulotlar ombori.</p>
        </div>
      </div>
      <div className="patients-tabs" style={{ marginBottom: 14 }}>
        <button className={tab === 'queue' ? 'active' : ''} onClick={() => setTab('queue')}>
          {isTech ? 'Mening ishlarim' : 'Ish oqimi'}
        </button>
        {!isTech && (
          <button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}>Texnik buyurtma</button>
        )}
        <button className={tab === 'products' ? 'active' : ''} onClick={() => setTab('products')}>Texnik mahsulotlar</button>
      </div>
      <div className="admin-embed-section">
        {tab === 'queue' ? <TechWorkQueue /> : tab === 'orders' && !isTech ? <AdminTechJobs /> : <AdminTechProducts />}
      </div>
    </div>
  );
}
