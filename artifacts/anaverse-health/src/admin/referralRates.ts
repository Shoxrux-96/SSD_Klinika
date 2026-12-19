// ===========================================================================
// YO'NALTIRISH ULUSHI — XODIM BO'YICHA SOZLAMA (faqat admin o'zgartiradi)
// ===========================================================================
// Har bir xodim uchun ikki tur yo'naltirish alohida sozlanadi:
//   lab  — laboratoriyaga yo'naltirish: 'percent' (kassa to'lovining %) yoki 'fixed' (so'm)
//   stat — statsionarga yo'naltirish:   'percent' (statsionar jami summasining %) yoki 'fixed' (so'm)
// Sozlanmagan xodim: lab → "Oylik baza"dagi qat'iy bonus (standart 50 000), stat → 50 000.
// Server: /settings/referral-rates = { [xodimId]: { lab?: Rate, stat?: Rate } } (PUT faqat admin).
// ===========================================================================
import { kvSet } from '../lib/dbKv';

export type RateMode = 'percent' | 'fixed';
export type Rate = { mode: RateMode; value: number };
export type RefKind = 'lab' | 'stat';
export type RatesMap = Record<string, Partial<Record<RefKind, Rate>>>;

export const REFERRAL_RATES_KEY = 'referral-rates';
export const DEFAULT_STAT_REFERRER = 50000;

let rates: RatesMap = {};

const clean = (r: any): Rate | undefined => {
  if (!r || (r.mode !== 'percent' && r.mode !== 'fixed')) return undefined;
  const v = Number(r.value);
  if (!Number.isFinite(v) || v < 0) return undefined;
  return { mode: r.mode, value: r.mode === 'percent' ? Math.min(100, v) : Math.round(v) };
};

export const getRatesMap = () => rates;
export function getRate(empId: string | null | undefined, kind: RefKind): Rate | undefined {
  return empId ? clean(rates[empId]?.[kind]) : undefined;
}
export function setRatesLocal(m: RatesMap) { rates = m && typeof m === 'object' ? { ...m } : {}; }

/** Xodimning bitta turdagi sozlamasini saqlaydi (rate=undefined — sozlamani olib tashlaydi). Faqat admin chaqiradi. */
export async function saveRate(empId: string, kind: RefKind, rate: Rate | undefined) {
  const next: RatesMap = { ...rates, [empId]: { ...(rates[empId] ?? {}) } };
  if (rate) next[empId][kind] = rate; else delete next[empId][kind];
  if (!next[empId].lab && !next[empId].stat) delete next[empId];
  if (JSON.stringify(next) === JSON.stringify(rates)) return;
  rates = next;
  await kvSet(REFERRAL_RATES_KEY, next);
  window.dispatchEvent(new Event('ssd:data-changed')); // barcha hisoblar qayta chizilsin
}

/** Statsionarga yo'naltirgan xodimga to'lanadigan summa (so'm) — statsionar jami summasidan. */
export function statReferrerAmount(empId: string | null | undefined, statTotal: number): number {
  const r = getRate(empId, 'stat');
  if (!r) return DEFAULT_STAT_REFERRER;
  return r.mode === 'percent' ? Math.round((Math.max(0, statTotal) * r.value) / 100) : r.value;
}

async function pull() {
  try {
    const res = await fetch(`/api/settings/${REFERRAL_RATES_KEY}`);
    if (!res.ok) return;
    const row = await res.json();
    if (row?.value && typeof row.value === 'object') setRatesLocal(row.value);
  } catch { /* tarmoq xatosi — avvalgi qiymat qoladi */ }
}
if (typeof window !== 'undefined') {
  void pull();
  window.addEventListener('ssd:data-changed', () => { void pull(); });
}
