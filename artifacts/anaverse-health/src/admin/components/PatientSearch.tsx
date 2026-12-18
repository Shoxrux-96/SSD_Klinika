import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { usePatients, type Patient } from '../store';
import { useAuth } from '../../auth/AuthContext';

// Har bir rol o'z hududida bemor sahifasini ochadi. Bemor ruxsati yo'q rollar (texnik, hodim) — yo'q.
const ROLE_AREA: Record<string, string> = {
  admin: '/admin',
  texnik: '/admin',
  shifokor: '/clinic',
  laborant: '/clinic',
  hamshira: '/clinic',
  registrator: '/reception',
  kassir: '/cashier',
};

// Topbar bemor qidiruvi: ism, telefon yoki JSHSHIR bo'yicha. Tanlansa bemor sahifasiga o'tadi.
export function PatientSearch() {
  const patients = usePatients();
  const navigate = useNavigate();
  const { user } = useAuth();
  const area = ROLE_AREA[user?.role ?? ''];
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [] as Patient[];
    return patients
      .filter((p) => !p.archived && (
        p.fullName.toLowerCase().includes(needle) ||
        (p.phone ?? '').toLowerCase().includes(needle) ||
        (p.jshshir ?? '').includes(needle)
      ))
      .slice(0, 8);
  }, [patients, q]);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  function select(p: Patient) {
    navigate(`${area ?? '/admin'}/patients/${p.id}`);
    setQ('');
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && results[active]) { e.preventDefault(); select(results[active]); }
    else if (e.key === 'Escape') { setOpen(false); }
  }

  // Bu rolda bemorlar sahifasi yo'q (texnik, hodim) — qidiruv ko'rsatilmaydi.
  if (!area) return null;

  return (
    <div className="admin-search pt-search" ref={boxRef}>
      <Search size={16} />
      <input
        type="text"
        placeholder="Bemor qidirish — ism, telefon yoki JSHSHIR..."
        aria-label="Bemor qidirish"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {open && q.trim() && (
        <div className="pt-search-drop" role="listbox">
          {results.length === 0 ? (
            <div className="pt-search-empty">Bemor topilmadi</div>
          ) : results.map((p, i) => (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected={i === active}
              className={'pt-search-item' + (i === active ? ' is-active' : '')}
              onMouseDown={(e) => { e.preventDefault(); select(p); }}
              onMouseEnter={() => setActive(i)}
            >
              <strong>{p.fullName}</strong>
              <small>{p.phone || '—'}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
