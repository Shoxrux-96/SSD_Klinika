import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Server, CalendarClock } from 'lucide-react';
import {
  useServerExpenses, computeReminders, daysUntilLabel,
} from '../serverExpensesStore';

const CUR: Record<string, string> = { som: "so'm", usd: 'USD', rubl: 'RUBL' };
const fmt = (n: number) => Math.round(n).toLocaleString('ru-RU');
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Real-time: har 30 soniyada qayta render (kun hisobi va eslatmalar yangilanadi).
function useNow(ms = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

// Server to'lovlari uchun real-time eslatma qo'ng'irog'i (faqat admin).
export function ServerExpenseBell() {
  const expenses = useServerExpenses();
  const now = useNow();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const reminders = useMemo(() => computeReminders(expenses, now), [expenses, now]);
  const count = reminders.length;

  useEffect(() => {
    function onDown(e: MouseEvent) { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  function goSettings() {
    setOpen(false);
    navigate('/admin/settings#server');
  }

  const tone = (d: number) => (d <= 3 ? 'seb-red' : d <= 5 ? 'seb-orange' : 'seb-amber');

  return (
    <div className="seb-wrap" ref={boxRef}>
      <style>{sebCss}</style>
      <button type="button" className="admin-icon-btn" aria-label="To'lov eslatmalari" onClick={() => setOpen((o) => !o)}>
        <Bell size={18} />
        {count > 0
          ? <span className="seb-badge">{count > 9 ? '9+' : count}</span>
          : <span className="admin-badge-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div className="seb-drop" role="dialog">
          <div className="seb-head">
            <strong><CalendarClock size={15} /> To'lov eslatmalari</strong>
            <span>{count} ta yaqin to'lov</span>
          </div>
          <div className="seb-body">
            {count === 0 ? (
              <div className="seb-empty">Yaqin kunlarda to'lov muddati yo'q.</div>
            ) : reminders.map((r) => (
              <button key={r.expense.id} type="button" className="seb-item" onClick={goSettings}>
                <span className={`seb-dot ${tone(r.daysUntil)}`} />
                <span className="seb-item-main">
                  <strong><Server size={12} /> {r.expense.name}</strong>
                  <small>Keyingi to'lov: {iso(r.due)} · {fmt(r.expense.amount)} {CUR[r.expense.currency]}</small>
                </span>
                <span className={`seb-days ${tone(r.daysUntil)}`}>{daysUntilLabel(r.daysUntil)}</span>
              </button>
            ))}
          </div>
          <button type="button" className="seb-foot" onClick={goSettings}>Server xarajatlarini ochish</button>
        </div>
      )}
    </div>
  );
}

const sebCss = `
.seb-wrap { position: relative; display: inline-flex; }
.seb-badge { position: absolute; top: -2px; right: -2px; min-width: 17px; height: 17px; padding: 0 4px; border-radius: 999px; background: #ef4444; color: #fff; font-size: 10.5px; font-weight: 800; display: inline-flex; align-items: center; justify-content: center; box-shadow: 0 0 0 2px #fff; }
.seb-drop { position: absolute; top: calc(100% + 10px); right: 0; width: 340px; max-width: 90vw; background: #fff; border: 1px solid #e6e9f3; border-radius: 14px; box-shadow: 0 16px 48px -12px rgba(15,23,42,.28); z-index: 60; overflow: hidden; }
.seb-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; border-bottom: 1px solid #eef1f7; }
.seb-head strong { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; color: #0e1430; }
.seb-head span { font-size: 11.5px; color: #64748b; }
.seb-body { max-height: 340px; overflow-y: auto; }
.seb-empty { padding: 22px 14px; text-align: center; color: #64748b; font-size: 13px; }
.seb-item { width: 100%; display: flex; align-items: center; gap: 10px; padding: 11px 14px; background: transparent; border: 0; border-bottom: 1px solid #f1f5f9; cursor: pointer; text-align: left; }
.seb-item:hover { background: #f8fafc; }
.seb-dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 8px; }
.seb-item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.seb-item-main strong { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; color: #0e1430; }
.seb-item-main small { color: #64748b; font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.seb-days { font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.seb-red { color: #dc2626; } .seb-dot.seb-red { background: #dc2626; }
.seb-orange { color: #ea580c; } .seb-dot.seb-orange { background: #ea580c; }
.seb-amber { color: #b45309; } .seb-dot.seb-amber { background: #d97706; }
.seb-foot { width: 100%; padding: 11px; background: #f8fafc; border: 0; border-top: 1px solid #eef1f7; color: #2563eb; font-weight: 600; font-size: 12.5px; cursor: pointer; }
.seb-foot:hover { background: #eff6ff; }
`;
