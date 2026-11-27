import { useCallback, useEffect, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import ReviewModal, { REVIEW_SUBMITTED_EVENT } from "./ReviewModal";

const DISMISSED_KEY = "sahaai_review_dismissed";
const POLL_MS = 30_000;

const readDismissed = () => {
  try {
    return JSON.parse(sessionStorage.getItem(DISMISSED_KEY) || "[]");
  } catch {
    return [];
  }
};

/**
 * Pops up a review dialog for a household as soon as one of their bookings is
 * completed and still un-reviewed. "Maybe later" hides it for the rest of the
 * session; the "Leave a review" button on the booking stays available.
 */
export default function ReviewPrompt() {
  const { user } = useAuth();
  const [pending, setPending] = useState(null);

  const check = useCallback(async () => {
    try {
      const { data } = await api.get("/bookings/my");
      const dismissed = readDismissed();
      const next = data.data.find((b) => b.status === "completed" && !b.reviewed && !dismissed.includes(b.id));
      setPending(next || null);
    } catch {
      // a failed poll shouldn't disturb the user
    }
  }, []);

  const isHousehold = user?.role === "household";

  useEffect(() => {
    if (!isHousehold) return undefined;
    check();
    const timer = setInterval(check, POLL_MS);
    window.addEventListener(REVIEW_SUBMITTED_EVENT, check);
    return () => {
      clearInterval(timer);
      window.removeEventListener(REVIEW_SUBMITTED_EVENT, check);
    };
  }, [isHousehold, check]);

  const dismiss = () => {
    try {
      sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...readDismissed(), pending.id]));
    } catch {
      // storage unavailable — the prompt may reappear on next poll, which is acceptable
    }
    setPending(null);
    check(); // surface the next un-reviewed booking, if any
  };

  return (
    <AnimatePresence>
      {pending && (
        <ReviewModal
          key={pending.id}
          bookingId={pending.id}
          workerName={pending.worker_name}
          serviceType={pending.service_type}
          onClose={dismiss}
          onSubmitted={() => setPending(null)}
        />
      )}
    </AnimatePresence>
  );
}
