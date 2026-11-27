import { api } from "./api";

/**
 * Razorpay Standard Checkout.
 *  1. our API creates the order for the amount due (the amount is decided server-side)
 *  2. checkout.js collects the payment (UPI, card, netbanking, wallet)
 *  3. our API verifies Razorpay's signature and marks it paid
 * In test mode no real money moves: https://razorpay.com/docs/payments/payments/test-card-upi-details/
 */
const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";
let loading = null;

export function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = CHECKOUT_SRC;
    s.async = true;
    s.onload = () => (window.Razorpay ? resolve() : reject(new Error("Razorpay checkout didn't load")));
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error("Couldn't load Razorpay checkout. Check your internet connection and try again."));
    };
    document.body.appendChild(s);
  });
  return loading;
}

/**
 * Opens checkout for a booking's salary. Resolves with the confirmed payment;
 * rejects with { dismissed: true } if the user closes it.
 */
export function payWithRazorpay({ bookingId, month, amount, labels = {} }) {
  return openCheckout({ endpoint: "/payments/order", body: { bookingId, month, amount }, labels });
}

/** Adds money to the household's SahaAI wallet through Razorpay. */
export function topUpWallet({ amount, labels = {} }) {
  return openCheckout({ endpoint: "/payments/topup/order", body: { amount }, labels });
}

async function openCheckout({ endpoint, body, labels }) {
  const { data } = await api.post(endpoint, body);
  const { checkout, payment_id: paymentId } = data.data;
  await loadCheckout();

  return new Promise((resolve, reject) => {
    let settled = false;
    const rzp = new window.Razorpay({
      ...checkout,
      theme: { color: "#ffb020" },
      handler: async (response) => {
        settled = true;
        try {
          const res = await api.post("/payments/verify", response);
          resolve(res.data.data);
        } catch (error) {
          reject(error);
        }
      },
      modal: {
        confirm_close: true,
        ondismiss: () => {
          if (settled) return;
          api.post(`/payments/${paymentId}/failed`, { reason: labels.closed || "Checkout closed" }).catch(() => {});
          reject(Object.assign(new Error("dismissed"), { dismissed: true }));
        },
      },
    });
    // Razorpay keeps the window open so the user can retry; just record the failed attempt
    rzp.on("payment.failed", (resp) => {
      api.post(`/payments/${paymentId}/failed`, { reason: resp?.error?.description }).catch(() => {});
    });
    rzp.open();
  });
}
