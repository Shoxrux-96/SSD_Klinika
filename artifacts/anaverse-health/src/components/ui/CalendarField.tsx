import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalIcon, ChevronLeft, ChevronRight } from 'lucide-react';

type Mode = 'date' | 'month';

const UZ_MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
const UZ_MON_SHORT = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
const DOW = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];

const pad = (n: number) => String(n).padStart(2, '0');
function todayYMD() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function todayYM() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }

function fmtDisplay(value: string, mode: Mode): string {
  if (!value) return '';
  if (mode === 'month') {
    const [y, m] = value.split('-').map(Number);
    if (!y || !m) return value;
    return `${UZ_MONTHS[m - 1]} ${y}`;
  }
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return value;
  return `${pad(d)}.${pad(m)}.${y}`;
}

/**
 * Sahifa ichida ochiladigan, ekran chetiga tiqilib qolmaydigan kalendar.
 * Brauzerning type=date / type=month inputlari o'rnida ishlatiladi.
 * value: 'YYYY-MM-DD' (date) yoki 'YYYY-MM' (month). onChange — shu satrni qaytaradi.
 */
export function CalendarField({
  value, onChange, mode = 'date', className, placeholder, min, max, disabled, style,
}: {
  value: string;
  onChange: (v: string) => void;
  mode?: Mode;
  className?: string;
  placeholder?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // Ko'rilayotgan oy/yil
  const initYM = (mode === 'month' ? value : value.slice(0, 7)) || (mode === 'month' ? todayYM() : todayYMD().slice(0, 7));
  const [viewY, setViewY] = useState(() => Number(initYM.split('-')[0]) || new Date().getFullYear());
  const [viewM, setViewM] = useState(() => Number(initYM.split('-')[1]) || new Date().getMonth() + 1); // 1-12

  // Ochilganda tanlangan qiymatga sinxronlash
  useEffect(() => {
    if (!open) return;
    const base = (mode === 'month' ? value : value.slice(0, 7));
    if (base) {
      const [y, m] = base.split('-').map(Number);
      if (y) setViewY(y);
      if (m) setViewM(m);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pozitsiyani hisoblash + ekran ichiga clamp qilish
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const place = () => {
      const t = triggerRef.current?.getBoundingClientRect();
      if (!t) return;
      const pop = popRef.current;
      const w = pop?.offsetWidth ?? 280;
      const h = pop?.offsetHeight ?? 300;
      const M = 8; // ekran chetidan bo'shliq
      let left = t.left;
      let top = t.bottom + 6;
      if (left + w > window.innerWidth - M) left = window.innerWidth - M - w;
      if (left < M) left = M;
      if (top + h > window.innerHeight - M) {
        const above = t.top - 6 - h;
        top = above >= M ? above : Math.max(M, window.innerHeight - M - h);
      }
      if (top < M) top = M;
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, viewY, viewM]);

  // Tashqariga bosish / Escape — yopish
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (triggerRef.current?.contains(e.target as Node)) return;
      if (popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const inRange = (ymd: string) => (!min || ymd >= min) && (!max || ymd <= max);

  function shiftMonth(delta: number) {
    const d = new Date(viewY, viewM - 1 + delta, 1);
    setViewY(d.getFullYear());
    setViewM(d.getMonth() + 1);
  }

  const yearFrom = min ? Number(min.slice(0, 4)) : 1920;
  const yearTo = max ? Number(max.slice(0, 4)) : (new Date().getFullYear() + 10);
  const yearList: number[] = [];
  for (let y = yearTo; y >= yearFrom; y--) yearList.push(y);
  if (!yearList.includes(viewY)) yearList.push(viewY);

  const popover = open && pos && (
    <div ref={popRef} className="calf-pop" style={{ top: pos.top, left: pos.left }} role="dialog">
      <div className="calf-head">
        {mode === 'month' ? (
          <>
            <button type="button" className="calf-nav" onClick={() => setViewY((y) => y - 1)} aria-label="Oldingi yil"><ChevronLeft size={16} /></button>
            <select className="calf-sel" value={viewY} onChange={(e) => setViewY(Number(e.target.value))} aria-label="Yil">
              {yearList.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button type="button" className="calf-nav" onClick={() => setViewY((y) => y + 1)} aria-label="Keyingi yil"><ChevronRight size={16} /></button>
          </>
        ) : (
          <>
            <button type="button" className="calf-nav" onClick={() => shiftMonth(-1)} aria-label="Oldingi oy"><ChevronLeft size={16} /></button>
            <div className="calf-title-sel">
              <select className="calf-sel" value={viewM} onChange={(e) => setViewM(Number(e.target.value))} aria-label="Oy">
                {UZ_MONTHS.map((mn, i) => <option key={mn} value={i + 1}>{mn}</option>)}
              </select>
              <select className="calf-sel" value={viewY} onChange={(e) => setViewY(Number(e.target.value))} aria-label="Yil">
                {yearList.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <button type="button" className="calf-nav" onClick={() => shiftMonth(1)} aria-label="Keyingi oy"><ChevronRight size={16} /></button>
          </>
        )}
      </div>

      {mode === 'month' ? (
        <div className="calf-months">
          {UZ_MON_SHORT.map((mn, i) => {
            const v = `${viewY}-${pad(i + 1)}`;
            const sel = value === v;
            const disabledM = (!!min && v < min.slice(0, 7)) || (!!max && v > max.slice(0, 7));
            return (
              <button key={mn} type="button" disabled={disabledM}
                className={`calf-mcell ${sel ? 'is-sel' : ''} ${v === todayYM() ? 'is-today' : ''}`}
                onClick={() => { onChange(v); setOpen(false); }}>{mn}</button>
            );
          })}
        </div>
      ) : (
        <div className="calf-grid">
          {DOW.map((w) => <div key={w} className="calf-dow">{w}</div>)}
          {(() => {
            const lead = (new Date(viewY, viewM - 1, 1).getDay() + 6) % 7;
            const last = new Date(viewY, viewM, 0).getDate();
            const cells: React.ReactNode[] = [];
            for (let i = 0; i < lead; i++) cells.push(<span key={`b${i}`} className="calf-cell is-blank" />);
            for (let d = 1; d <= last; d++) {
              const v = `${viewY}-${pad(viewM)}-${pad(d)}`;
              const sel = value === v;
              const dis = !inRange(v);
              cells.push(
                <button key={v} type="button" disabled={dis}
                  className={`calf-cell ${sel ? 'is-sel' : ''} ${v === todayYMD() ? 'is-today' : ''}`}
                  onClick={() => { onChange(v); setOpen(false); }}>{d}</button>,
              );
            }
            return cells;
          })()}
        </div>
      )}

      <div className="calf-foot">
        <button type="button" className="calf-today" onClick={() => {
          const v = mode === 'month' ? todayYM() : todayYMD();
          onChange(v); setOpen(false);
        }}>Bugun</button>
        {value && (
          <button type="button" className="calf-clear" onClick={() => { onChange(''); setOpen(false); }}>Tozalash</button>
        )}
      </div>
    </div>
  );

  useEffect(() => { ensureCalfStyles(); }, []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className={`${className ?? ''} calf-trigger`}
        style={style}
        onClick={() => !disabled && setOpen((o) => !o)}
      >
        <span className={value ? '' : 'calf-ph'}>{value ? fmtDisplay(value, mode) : (placeholder ?? (mode === 'month' ? 'Oy tanlang' : 'Sana tanlang'))}</span>
        <CalIcon size={15} className="calf-ic" />
      </button>
      {open && createPortal(popover, document.body)}
    </>
  );
}

let stylesInjected = false;
function ensureCalfStyles() {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const el = document.createElement('style');
  el.setAttribute('data-calf', '');
  el.textContent = `
.calf-trigger {
  display: inline-flex; align-items: center; justify-content: space-between; gap: 8px;
  cursor: pointer; text-align: left; font: inherit; color: #0f172a; background: #fff;
}
.calf-trigger:disabled { cursor: not-allowed; opacity: .6; }
.calf-ph { color: #94a3b8; }
.calf-ic { color: #64748b; flex: none; }
.calf-pop {
  position: fixed; z-index: 4000; width: 280px;
  background: #fff; border: 1px solid #e2e8f0; border-radius: 14px;
  box-shadow: 0 20px 50px -12px rgba(15,23,42,.28); padding: 12px;
  animation: calfPop .12s ease-out;
}
@keyframes calfPop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
.calf-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.calf-title { font-size: 14px; font-weight: 700; color: #0f172a; }
.calf-title-sel { display: inline-flex; gap: 6px; align-items: center; }
.calf-sel {
  font: inherit; font-size: 13px; font-weight: 700; color: #0f172a;
  background: #fff; border: 1px solid #e2e8f0; border-radius: 8px;
  padding: 4px 6px; cursor: pointer; outline: none;
  appearance: none; -webkit-appearance: none;
}
.calf-sel:hover { border-color: #c7d2fe; background: #f8fafc; }
.calf-sel:focus { border-color: #4f46e5; box-shadow: 0 0 0 2px rgba(79,70,229,.12); }
.calf-nav {
  width: 30px; height: 30px; border: 1px solid #e2e8f0; background: #fff; border-radius: 8px;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: #334155;
}
.calf-nav:hover { background: #f8fafc; border-color: #cbd5e1; }
.calf-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.calf-dow { text-align: center; font-size: 10.5px; font-weight: 700; color: #94a3b8; padding-bottom: 4px; }
.calf-cell {
  height: 34px; border: none; background: transparent; border-radius: 8px; cursor: pointer;
  font-size: 13px; font-weight: 600; color: #334155;
  display: inline-flex; align-items: center; justify-content: center;
}
.calf-cell.is-blank { background: transparent; cursor: default; }
.calf-cell:not(.is-blank):not(:disabled):hover { background: #eef2ff; color: #4f46e5; }
.calf-cell.is-today { outline: 1.5px solid #c7d2fe; }
.calf-cell.is-sel { background: #4f46e5; color: #fff; }
.calf-cell:disabled { color: #cbd5e1; cursor: not-allowed; }
.calf-months { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.calf-mcell {
  height: 42px; border: 1px solid #eef2f7; background: #fff; border-radius: 10px; cursor: pointer;
  font-size: 13px; font-weight: 600; color: #334155;
}
.calf-mcell:not(:disabled):hover { background: #eef2ff; color: #4f46e5; border-color: #c7d2fe; }
.calf-mcell.is-today { outline: 1.5px solid #c7d2fe; }
.calf-mcell.is-sel { background: #4f46e5; color: #fff; border-color: #4f46e5; }
.calf-mcell:disabled { color: #cbd5e1; cursor: not-allowed; }
.calf-foot { display: flex; gap: 8px; margin-top: 10px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
.calf-today, .calf-clear {
  flex: 1; height: 32px; border: 1px solid #e2e8f0; background: #fff; border-radius: 8px; cursor: pointer;
  font-size: 12.5px; font-weight: 600;
}
.calf-today { color: #4f46e5; }
.calf-today:hover { background: #eef2ff; border-color: #c7d2fe; }
.calf-clear { color: #64748b; }
.calf-clear:hover { background: #f8fafc; }
`;
  document.head.appendChild(el);
}
