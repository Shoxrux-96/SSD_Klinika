import { useState } from 'react';
import { AdminTechJobs } from './AdminTechJobs';
import { AdminTechProducts } from './AdminTechProducts';

type Tab = 'orders' | 'products';

export function AdminTechWorks() {
  const [tab, setTab] = useState<Tab>('orders');
  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>Texnik ishlar</h1>
          <p>Texnik xodimlar, ularning xizmatlari va summalari hamda texnik mahsulotlar ombori.</p>
        </div>
      </div>
      <div className="patients-tabs" style={{ marginBottom: 14 }}>
        <button className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}>Texnik buyurtma</button>
        <button className={tab === 'products' ? 'active' : ''} onClick={() => setTab('products')}>Texnik mahsulotlar</button>
      </div>
      <div className="admin-embed-section">
        {tab === 'orders' ? <AdminTechJobs /> : <AdminTechProducts />}
      </div>
    </div>
  );
}
