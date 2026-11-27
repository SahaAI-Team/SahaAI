/**
 * Installable web app (PWA): registers the service worker in production web builds.
 * Skipped inside the Android app (Capacitor already ships the files on the device)
 * and in development (so Vite's hot reload isn't cached).
 */
export const isNativeApp = () => Boolean(window.Capacitor?.isNativePlatform?.());

export function registerServiceWorker() {
  if (!import.meta.env.PROD || isNativeApp() || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // no offline support, the app still works online
    });
  });
}
