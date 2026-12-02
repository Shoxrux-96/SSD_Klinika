import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { useUnpaidLabOrders, payLabOrder, patientNameOf, labRemaining, type LabOrderRow } from '../labOrdersStore';

const fmtSom = (n: number) => new Intl.NumberFormat('uz-UZ').format(Math.round(n)) + " so'm";

// Kassa: laboratoriya xizmatlari bo'yicha to'lov kutilayotgan buyurtmalar.
// To'langach, buyurtma laborant ro'yxatida "Hujjat" (boshlash) holatiga o'tadi.
export function LabPaymentsCard({ enabled = true }: { enabled?: boolean }) {
  const rows = useUnpaidLabOrders(enabled);
  const [method, setMethod] = useState<'naqd' | 'karta' | 'transfer'>('naqd');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState('');
  // Har buyurtma uchun kiritilgan to'lov summasi (bo'sh bo'lsa — qoldiqning hammasi)
  const [amounts, setAmounts] = useState<Record<string, string>>({});

  if (!enabled || rows.length === 0) return null;

  async function pay(row: LabOrderRow) {
    const remaining = labRemaining(row);
    const raw = (amounts[row.id] ?? '').replace(/\s+/g, '');
    const amount = raw === '' ? undefined : Number(raw);
    if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0 || amount > remaining)) {
      setErr(`To'lov summasi 1 dan ${remaining} gacha bo'lishi kerak`); return;
    }
    setBusyId(row.id); setErr('');
    try {
      await payLabOrder(row.id, method, amount);
      setAmounts((a) => ({ ...a, [row.id]: '' }));
    } catch (e: any) { setErr(e?.message || "To'lovda xatolik"); }
    finally { setBusyId(null); }
  }

  return (
    <section className="admin-card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <FlaskConical size={17} /> Laboratoriya — to'lov kutilmoqda <span className="admin-chip chip-wait">{rows.length}</span>
        </h3>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
          To'lov usuli
          <select value={method} onChange={(e) => setMethod(e.target.value as any)}>
            <option value="naqd">Naqd</option>
            <option value="karta">Karta</option>
            <option value="transfer">O'tkazma</option>
          </select>
        </label>
      </div>
      {err && <div style={{ color: '#b91c1c', fontSize: 12.5, marginBottom: 8 }}>{err}</div>}
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr><th>Sana</th><th>Bemor</th><th>Xizmat</th><th className="admin-cell-right">Jami</th><th className="admin-cell-right">To'langan</th><th className="admin-cell-right">Qoldiq</th><th className="admin-cell-right">To'lov summasi</th><th className="admin-cell-right">Amal</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="admin-cell-muted">{r.date}</td>
                <td><strong>{patientNameOf(r) || '—'}</strong></td>
                <td>{r.testName}</td>
                <td className="admin-cell-right">{fmtSom(r.price)}</td>
                <td className="admin-cell-right admin-cell-muted">{fmtSom(r.paidAmount ?? 0)}</td>
                <td className="admin-cell-right"><strong>{fmtSom(labRemaining(r))}</strong></td>
                <td className="admin-cell-right">
                  <input type="number" min={1} max={labRemaining(r)} placeholder={String(labRemaining(r))}
                    value={amounts[r.id] ?? ''} style={{ width: 120, textAlign: 'right' }}
                    onChange={(e) => setAmounts((a) => ({ ...a, [r.id]: e.target.value }))} />
                </td>
                <td className="admin-cell-right">
                  <button className="admin-btn admin-btn-primary" style={{ padding: '4px 10px', fontSize: 12.5 }}
                    disabled={busyId === r.id} onClick={() => pay(r)}>
                    {busyId === r.id ? '…' : "To'lash"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
