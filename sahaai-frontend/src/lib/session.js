/** When this app session started (the app was opened or the page reloaded). */
export const APP_STARTED_AT = Date.now();

/**
 * Failed / abandoned online payments are only shown in the session they happened in,
 * so an old "Checkout closed" doesn't keep cluttering the screen every time the app opens.
 */
export const isStaleFailedPayment = (p) =>
  (p.status === "failed" || p.status === "created") &&
  new Date(p.updated_at || p.created_at).getTime() < APP_STARTED_AT;
