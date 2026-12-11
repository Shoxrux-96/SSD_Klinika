import { useMemo, useState } from 'react';
import {
  Banknote, CalendarCheck, CalendarDays, CalendarX, CheckCircle2, Clock, Percent, Wallet,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { useEmployees } from '../admin/store';
import { usePayroll } from '../admin/pages/AdminPayroll';
import {
  useAttendance, salaryInRange, dailyRateFor, workingDaysInMonth, INCOME_TAX,
  type AttendanceStatus,
} from '../admin/attendanceStore';
import { CalendarField } from '../components/ui/CalendarField';

const pad = (n: number) => String(n).padStart(2, '0');
function som(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0)) + " so'm";
}
function somShort(n: number): string {
  return new Intl.NumberFormat('uz-UZ').format(Math.round(n || 0));
}
function todayYM(): string { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function todayY(): string { return String(new Date().getFullYear()); }
function todayYMD(): string { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

const WEEKDAYS = ['Dush', 'Sesh', 'Chor', 'Pay', 'Jum', 'Shan', 'Yak']; // dushanbadan boshlab
const STATUS: Record<AttendanceStatus, { label: string; short: string; cls: string }> = {
  keldi: { label: 'Keldi', short: 'Keldi', cls: 'me2-pill-ok' },
  kech: { label: 'Kech keldi', short: 'Kech', cls: 'me2-pill-warn' },
  kelmagan: { label: 'Kelmagan', short: 'Kelmagan', cls: 'me2-pill-bad' },
};

// Registrator (va boshqa xizmat xodimlari) uchun "Mening daromadim" —
// faqat davomat asosidagi oylik maosh ko'rsatiladi (xizmat ulushi yo'q).
export function ReceptionMyEarnings() {
  const { user } = useAuth();
  const employees = useEmployees();
  const payroll = usePayroll();
  const records = useAttendance(); // davomat yozuvlari (serverdan, saqlangan)

  const [view, setView] = useState<'daily' | 'monthly' | 'yearly'>('monthly');
  const [day, setDay] = useState(todayYMD());
  const [ym, setYm] = useState(todayYM());
  const [year, setYear] = useState(todayY());
  const monthly = view === 'monthly';
  const daily = view === 'daily';

  const me = useMemo(
    () => employees.find((e) => e.id === user?.id || (user?.fullName && e.fullName === user.fullName)),
    [employees, user],
  );
  const base = me ? (payroll[me.id]?.baseSalary ?? 0) : 0;

  const { from, to, label } = useMemo(() => {
    if (daily) return { from: day, to: day, label: day };
    if (monthly) {
      const [y, m] = ym.split('-').map(Number);
      const last = new Date(y, m, 0).getDate();
      return { from: `${ym}-01`, to: `${ym}-${pad(last)}`, label: ym };
    }
    return { from: `${year}-01-01`, to: `${year}-12-31`, label: year };
  }, [daily, day, monthly, ym, year]);

  // Davomat asosidagi maosh (brutto, soliq, netto, ishlangan kunlar)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const s = useMemo(
    () => (me ? salaryInRange(me.id, base, from, to) : { gross: 0, tax: 0, net: 0, worked: 0, present: 0, late: 0, absent: 0 }),
    [me, base, from, to, records],
  );
  const rate = useMemo(
    () => (monthly ? dailyRateFor(base, ym) : daily ? dailyRateFor(base, day.slice(0, 7)) : 0),
    [base, ym, monthly, daily, day],
  );
  const notMarked = useMemo(() => {
    if (!monthly) return 0;
    return Math.max(0, workingDaysInMonth(ym) - (s.present + s.late + s.absent));
  }, [monthly, ym, s]);

  // Oylik ko'rinish — kun-kun davomat jadvali
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dayRows = useMemo(() => {
    if (!monthly || !me) return [];
    const [y, m] = ym.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const byDate = new Map(
      records.filter((r) => r.employeeId === me.id && r.date.startsWith(ym)).map((r) => [r.date, r.status]),
    );
    const out: { date: string; d: number; dow: number; sunday: boolean; status?: AttendanceStatus; earned: number }[] = [];
    for (let d = 1; d <= last; d++) {
      const date = `${ym}-${pad(d)}`;
      const dow = new Date(y, m - 1, d).getDay();
      const status = byDate.get(date) as AttendanceStatus | undefined;
      const worked = status === 'keldi' || status === 'kech';
      out.push({ date, d, dow, sunday: dow === 0, status, earned: worked ? rate : 0 });
    }
    return out;
  }, [monthly, me, ym, records, rate]);

  // Kalendar katakchalari — boshidagi bo'sh kunlar (dushanbadan boshlab) + oy kunlari
  const calCells = useMemo(() => {
    if (!dayRows.length) return [] as (typeof dayRows[number] | null)[];
    const lead = (dayRows[0].dow + 6) % 7; // yakshanba=0 → dushanba=0 ga siljitish
    const cells: (typeof dayRows[number] | null)[] = [];
    for (let i = 0; i < lead; i++) cells.push(null);
    for (const r of dayRows) cells.push(r);
    return cells;
  }, [dayRows]);
  const todayStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }, []);

  // Yillik ko'rinish — oy-oy jadval
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const monthRows = useMemo(() => {
    if (monthly || !me) return [];
    const out: { mym: string; m: number; gross: number; tax: number; net: number; worked: number; absent: number }[] = [];
    for (let m = 1; m <= 12; m++) {
      const mym = `${year}-${pad(m)}`;
      const last = new Date(Number(year), m, 0).getDate();
      const ms = salaryInRange(me.id, base, `${mym}-01`, `${mym}-${pad(last)}`);
      out.push({ mym, m, gross: ms.gross, tax: ms.tax, net: ms.net, worked: ms.worked, absent: ms.absent });
    }
    return out;
  }, [monthly, me, year, base, records]);

  if (!me) {
    return (
      <div className="admin-page">
        <div className="admin-card" style={{ padding: 22 }}>Hodim ma'lumotlari topilmadi.</div>
      </div>
    );
  }

  const monthNames = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <h1>Mening daromadim</h1>
          <p>Davomatga qarab hisoblangan oylik maoshingiz. Ishga chiqqan har bir kun uchun kunlik maosh yoziladi.</p>
        </div>
        <div className="me2-filter">
          <div className="me2-tabs">
            <button type="button" className={daily ? 'active' : ''} onClick={() => setView('daily')}>Kunlik</button>
            <button type="button" className={monthly ? 'active' : ''} onClick={() => setView('monthly')}>Oylik</button>
            <button type="button" className={view === 'yearly' ? 'active' : ''} onClick={() => setView('yearly')}>Yillik</button>
          </div>
          {daily ? (
            <CalendarField className="admin-input me2-date" value={day} onChange={(v) => v && setDay(v)} />
          ) : monthly ? (
            <CalendarField className="admin-input me2-date" mode="month" value={ym} onChange={(v) => v && setYm(v)} />
          ) : (
            <input className="admin-input me2-date" type="number" min={2000} max={2100} value={year} onChange={(e) => e.target.value && setYear(e.target.value)} />
          )}
        </div>
      </div>

      {base === 0 && (
        <div className="appt-no-services">
          Oylik maoshingiz hali belgilanmagan. Administrator <strong>«Davomat va oylik»</strong> bo‘limida sizning oylik maoshingizni kiritishi kerak.
        </div>
      )}

      {/* Maosh xulosasi */}
      <div className="admin-stat-grid">
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Wallet size={18} /></div>
          <div className="admin-stat-copy">
            <small>Belgilangan oylik (brutto)</small>
            <strong>{som(daily ? rate : monthly ? base : base * 12)}</strong>
            <span className="admin-stat-trend">{label} · {daily ? '1 kun' : monthly ? `${workingDaysInMonth(ym)} ish kuni` : '12 oy'}</span>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Banknote size={18} /></div>
          <div className="admin-stat-copy">
            <small>Qo‘lga tegadi (netto)</small>
            <strong style={{ color: '#16a34a' }}>{som(s.net)}</strong>
            <span className="admin-stat-trend trend-up"><CheckCircle2 size={13} /> {s.worked} kun ishlangan</span>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><Percent size={18} /></div>
          <div className="admin-stat-copy">
            <small>Daromad solig‘i ({Math.round(INCOME_TAX * 100)}%)</small>
            <strong style={{ color: '#dc2626' }}>− {som(s.tax)}</strong>
            <span className="admin-stat-trend">bu davr uchun ushlangan</span>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><CalendarCheck size={18} /></div>
          <div className="admin-stat-copy">
            <small>Kunlik stavka (netto)</small>
            <strong>{som(monthly || daily ? rate : (s.worked ? s.net / s.worked : 0))}</strong>
            <span className="admin-stat-trend">{monthly || daily ? 'har ishlangan kun uchun' : 'o‘rtacha / kun'}</span>
          </div>
        </div>
      </div>

      {/* Davomat xulosasi */}
      <div className="admin-stat-grid">
        <div className="admin-stat-card me2-ok">
          <div className="admin-stat-icon"><CheckCircle2 size={18} /></div>
          <div className="admin-stat-copy"><small>Keldi</small><strong>{s.present}</strong><span className="admin-stat-trend">kun</span></div>
        </div>
        <div className="admin-stat-card me2-warn">
          <div className="admin-stat-icon"><Clock size={18} /></div>
          <div className="admin-stat-copy"><small>Kech keldi</small><strong>{s.late}</strong><span className="admin-stat-trend">kun (ish kuni sifatida)</span></div>
        </div>
        <div className="admin-stat-card me2-bad">
          <div className="admin-stat-icon"><CalendarX size={18} /></div>
          <div className="admin-stat-copy"><small>Kelmagan</small><strong>{s.absent}</strong><span className="admin-stat-trend">kun (to‘lanmaydi)</span></div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon"><CalendarDays size={18} /></div>
          <div className="admin-stat-copy">
            <small>{monthly ? 'Belgilanmagan' : 'Ishlangan kunlar'}</small>
            <strong>{monthly ? notMarked : s.worked}</strong>
            <span className="admin-stat-trend">{monthly ? 'ish kuni' : 'jami'}</span>
          </div>
        </div>
      </div>

      {/* Jadval */}
      {monthly ? (
        <section className="admin-card">
          <div className="admin-card-head">
            <div><h2><CalendarDays size={16} /> Kunlik davomat — {label}</h2><small>Har bir ishga chiqqan kun uchun kunlik maosh (netto)</small></div>
            <div className="me2-cal-total">Jami (netto): <strong>{som(s.net)}</strong></div>
          </div>
          <div className="me2-cal">
            {WEEKDAYS.map((w, i) => (
              <div key={w} className={`me2-cal-dow${i === 6 ? ' sun' : ''}`}>{w}</div>
            ))}
            {calCells.map((r, i) => {
              if (!r) return <div key={`e${i}`} className="me2-cal-cell empty" />;
              const cls = r.status ? r.status : (r.sunday ? 'sunday' : '');
              const isToday = r.date === todayStr;
              return (
                <div key={r.date} className={`me2-cal-cell ${cls}${isToday ? ' today' : ''}`}>
                  <div className="me2-cal-head">
                    <span className="me2-cal-day">{r.d}</span>
                    {r.status && <span className="me2-cal-tag">{STATUS[r.status].short}</span>}
                  </div>
                  {r.earned > 0 ? (
                    <span className="me2-cal-amt">{somShort(r.earned)}<small>so‘m</small></span>
                  ) : (
                    <span className="me2-cal-sub">{r.sunday ? 'dam olish' : (r.status === 'kelmagan' ? 'to‘lanmadi' : '—')}</span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="me2-cal-legend">
            <span><i style={{ background: '#cdecda' }} /> Keldi</span>
            <span><i style={{ background: '#f3e3bf' }} /> Kech keldi</span>
            <span><i style={{ background: '#f4d6cb' }} /> Kelmagan (to‘lanmaydi)</span>
            <span><i style={{ background: '#fafbfe' }} /> Dam olish / belgilanmagan</span>
          </div>
        </section>
      ) : (
        <section className="admin-card">
          <div className="admin-card-head">
            <div><h2><CalendarDays size={16} /> Oylik maosh — {label}</h2><small>Har oy davomat asosida</small></div>
          </div>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Oy</th>
                  <th style={{ textAlign: 'center' }}>Ishlangan</th>
                  <th style={{ textAlign: 'center' }}>Kelmagan</th>
                  <th style={{ textAlign: 'right' }}>Brutto</th>
                  <th style={{ textAlign: 'right' }}>Soliq</th>
                  <th style={{ textAlign: 'right' }}>Netto</th>
                </tr>
              </thead>
              <tbody>
                {monthRows.map((r) => (
                  <tr key={r.mym}>
                    <td><strong>{monthNames[r.m - 1]}</strong></td>
                    <td style={{ textAlign: 'center' }}>{r.worked}</td>
                    <td style={{ textAlign: 'center', color: r.absent ? '#dc2626' : undefined }}>{r.absent || '—'}</td>
                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{som(r.gross)}</td>
                    <td style={{ textAlign: 'right', color: '#dc2626', fontVariantNumeric: 'tabular-nums' }}>{som(r.tax)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600, color: '#16a34a', fontVariantNumeric: 'tabular-nums' }}>{som(r.net)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5} style={{ fontWeight: 700 }}>Yillik jami (netto)</td>
                  <td style={{ textAlign: 'right', fontWeight: 700, color: '#16a34a', fontVariantNumeric: 'tabular-nums' }}>{som(s.net)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
