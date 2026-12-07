import { lazy, type ComponentType } from 'react';

// Stale chunk muammosini hal qiladi: yangi deploydan keyin eski HTML
// cached bo'lsa, chunk hash o'zgargan — import 404 beradi. Shu holatda
// bir martagina sahifani qayta yuklaymiz (localStorage flag bilan loopdan
// saqlanamiz). Boshqa xato bo'lsa — qayta tashlaymiz.
const RELOAD_KEY = 'ssd:chunk-reload-ts';

function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  const msg = (err as any)?.message ?? String(err);
  return /Failed to fetch dynamically imported module|Loading chunk .* failed|error loading dynamically imported module|Importing a module script failed/i.test(msg);
}

export function lazyRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): ReturnType<typeof lazy<T>> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (err) {
      if (isChunkLoadError(err) && typeof window !== 'undefined') {
        const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
        const now = Date.now();
        // Faqat bitta marta (so'nggi 30 sekund ichida qayta yukladik bo'lsa — takrorlanmaymiz)
        if (now - last > 30_000) {
          window.sessionStorage.setItem(RELOAD_KEY, String(now));
          window.location.reload();
          // reload tugagunicha "pending" promise qaytaramiz
          return new Promise<{ default: T }>(() => {});
        }
      }
      throw err;
    }
  });
}
