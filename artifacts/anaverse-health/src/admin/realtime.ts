// Real-time sinxronizatsiya — WebSocket (/api/ws) orqali.
// Backend har bir mutatsiyadan keyin "changed" signal yuboradi; bu modul barcha
// ro'yxatdan o'tgan store yangilovchиларини (debounce bilan) qayta ishga tushiradi.
// Natijada barcha rollarда ko'rsatkichlar deyarli darhol (real-time) yangilanadi.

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
const RECONNECT_MAX = 30000;

function connect() {
  if (typeof window === 'undefined') return;
  try {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${window.location.host}/api/ws`);
    ws.onopen = () => { reconnectDelay = 1000; };
    ws.onmessage = () => triggerRefresh();
    ws.onclose = scheduleReconnect;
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
  // Boshqa tabда tizimга kirilса, ulanish allaqachon ishlaydi.
}
