// Real-time sinxronizatsiya — WebSocket (/api/ws) orqali.
// Backend har bir mutatsiyadan keyin "changed" signal yuboradi; bu modul barcha
// ro'yxatdan o'tgan store yangilovchиларини (debounce bilan) qayta ishga tushiradi.
// Natijada barcha rollarда ko'rsatkichlar deyarli darhol (real-time) yangilanadi.

import { useSyncExternalStore } from 'react';

type Refetcher = () => void | Promise<void>;
const refetchers = new Set<Refetcher>();

// Har bir store o'z "qayta yuklash" funksiyasini shu yerda ro'yxatdan o'tkazadi.
export function registerRefetcher(fn: Refetcher): () => void {
  refetchers.add(fn);
  return () => { refetchers.delete(fn); };
}

function hasToken(): boolean {
  try { return !!window.localStorage?.getItem('ssd:auth:token'); } catch { return false; }
}

let debounceId: number | undefined;
function runAll() {
  if (typeof window === 'undefined' || !hasToken()) return;
  refetchers.forEach((fn) => { try { void Promise.resolve(fn()); } catch { /* ignore */ } });
  // Sahifa ichidagi mahalliy yuklovchилар (masalan Moliya tranzaksiyalari, Kassa to'lovlari) uchun.
  window.dispatchEvent(new CustomEvent('ssd:data-changed'));
}

// Ko'p mutatsiya ketma-ket kelganda bitta yangilashга jamlaymiz (sezgir, lekin shovqinsiz).
export function triggerRefresh() {
  if (typeof window === 'undefined') return;
  window.clearTimeout(debounceId);
  debounceId = window.setTimeout(runAll, 150);
}

let ws: WebSocket | null = null;
let reconnectId: number | undefined;
let started = false;
// Eksponensial backoff: 1s -> 2s -> 4s -> 8s -> ... -> maks 30s.
// Ulanish muvaffaqiyatli bo'lganda 1s ga qaytadi.
let reconnectDelay = 1000;
let hadClose = false;
const RECONNECT_MAX = 30000;

function connect() {
  if (typeof window === 'undefined') return;
  try {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${window.location.host}/api/ws`);
    ws.onopen = () => {
      reconnectDelay = 1000;
      // Aloqa uzilib qayta tiklangan bo'lsa — o'tkazib yuborilgan o'zgarishlar uchun hammasini yangilaymiz.
      if (hadClose) { hadClose = false; triggerRefresh(); }
    };
    ws.onmessage = () => triggerRefresh();
    ws.onclose = () => { hadClose = true; scheduleReconnect(); };
    ws.onerror = () => { try { ws?.close(); } catch { /* ignore */ } };
  } catch {
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (typeof window === 'undefined') return;
  window.clearTimeout(reconnectId);
  const jitter = Math.floor(Math.random() * 500);
  reconnectId = window.setTimeout(connect, reconnectDelay + jitter);
  reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX);
}

// Ilova yuklanganda bir marta chaqiriladi.
export function initRealtime() {
  if (started || typeof window === 'undefined') return;
  started = true;
  connect();
  startClock();
  // Boshqa tabда tizimга kirilса, ulanish allaqachon ishlaydi.
}

// ── Kun almashishi va zaxira yangilash ─────────────────────────────────────
// Sahifa tunda ochiq qolsa ham "bugun/shu oy" ko'rsatkichlari, diagramma va hisobotlar
// yangi kunga o'tadi. Shuningdek WebSocket uzilgan bo'lsa, har 60 soniyada yangilanadi.
const dayKeyNow = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
let dayKey = typeof window === 'undefined' ? '' : dayKeyNow();
const dayListeners = new Set<() => void>();
/** Sana o'zgarganda qayta chizish uchun: memo bog'liqligiga qo'shiladi. */
export function useDayKey(): string {
  return useSyncExternalStore((l) => { dayListeners.add(l); return () => { dayListeners.delete(l); }; }, () => dayKey, () => dayKey);
}
let clockStarted = false;
function startClock() {
  if (clockStarted || typeof window === 'undefined') return;
  clockStarted = true;
  const check = () => {
    const k = dayKeyNow();
    if (k !== dayKey) { dayKey = k; dayListeners.forEach((l) => l()); triggerRefresh(); }
  };
  window.setInterval(() => {
    check();
    if (!ws || ws.readyState !== WebSocket.OPEN) triggerRefresh(); // zaxira (WS yo'q bo'lsa)
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { check(); triggerRefresh(); }
  });
}
