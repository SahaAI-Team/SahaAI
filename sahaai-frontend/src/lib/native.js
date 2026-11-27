import { isNativeApp } from "./pwa";

/**
 * Android-app behaviour (no-ops on the web):
 *  - hardware back button goes back in the app, and exits from the home screen
 *  - status bar matches the app's colour
 */
export async function setupNativeShell(navigate) {
  if (!isNativeApp()) return () => {};
  const { App } = await import("@capacitor/app");
  const handle = await App.addListener("backButton", ({ canGoBack }) => {
    if (canGoBack && window.location.pathname !== "/app" && window.location.pathname !== "/login") navigate(-1);
    else App.exitApp();
  });
  try {
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    await StatusBar.setStyle({ style: Style.Dark }); // light text on the dark theme
    await StatusBar.setBackgroundColor({ color: "#111110" });
  } catch {
    // status-bar plugin optional
  }
  return () => handle.remove();
}
