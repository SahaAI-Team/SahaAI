import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { findUserById } from "../models/user-model.js";
import { findWorkerProfileByUserId } from "../models/worker-profile-model.js";
import { Review } from "../models/feedback-model.js";
import {
  createBooking,
  findBookingById,
  listBookingsForHousehold,
  listBookingsForWorker,
  listLiveBookingsForWorker,
  updateBookingStatus,
} from "../models/booking-model.js";
import { logInteraction } from "../models/interaction-model.js";
import {
  endTimeFor,
  findConflict,
  fitsAvailability,
  occursOn,
  TIME_RE,
  validateWindow,
} from "../utils/schedule.js";
import { listedRateFor, resolvePayTerms, suggestPayTerms, validatePayTerms } from "../utils/salary.js";
import { Booking } from "../models/booking-model.js";
import { ensureWallet, holdDeposit, quoteDeposit, settleDeposit, toRupees, InsufficientFunds } from "../services/wallet-service.js";

import {
  SCHEDULE_TYPES as VALID_SCHEDULE_TYPES,
  FREQUENCIES as VALID_FREQUENCIES,
  SERVICE_TYPES as VALID_SERVICE_TYPES,
  isValidDate,
} from "../utils/constraints.js";

/**
 * Allowed status changes: current status -> { role: [next statuses] }.
 * Mirrors the buttons the frontend shows on the booking page.
 */
const TRANSITIONS = {
  pending: { worker: ["accepted", "rejected"], household: ["cancelled"] },
  accepted: { worker: ["completed"], household: ["cancelled"] },
  rejected: {},
  completed: {},
  cancelled: {},
};

// POST /api/v1/bookings  (household only)
const createBookingRequest = asyncHandler(async (req, res) => {
  const {
    workerId,
    serviceType,
    scheduleType,
    frequency,
    hours,
    startTime,
    endTime: requestedEndTime,
    startDate,
    endDate,
    notes,
    payType,
    payRate,
    paidLeaves,
  } = req.body ?? {};

  if (!workerId || !serviceType || !startDate) {
    throw new APIerror(400, "workerId, serviceType and startDate are required");
  }
  if (!isValidDate(startDate)) {
    throw new APIerror(400, "startDate must be a valid date (YYYY-MM-DD)");
  }
  if (endDate && !isValidDate(endDate)) {
    throw new APIerror(400, "endDate must be a valid date (YYYY-MM-DD)");
  }
  if (endDate && new Date(endDate) < new Date(startDate)) {
    throw new APIerror(400, "endDate can't be before startDate");
  }
  if (notes !== undefined && notes !== null && (typeof notes !== "string" || notes.length > 1000)) {
    throw new APIerror(400, "notes must be text of at most 1000 characters");
  }
  if (!VALID_SERVICE_TYPES.includes(serviceType)) {
    throw new APIerror(
      400,
      `serviceType must be one of: ${VALID_SERVICE_TYPES.join(", ")}`,
    );
  }
  if (scheduleType && !VALID_SCHEDULE_TYPES.includes(scheduleType)) {
    throw new APIerror(400, `scheduleType must be one of: ${VALID_SCHEDULE_TYPES.join(", ")}`);
  }
  if (frequency && !VALID_FREQUENCIES.includes(frequency)) {
    throw new APIerror(400, `frequency must be one of: ${VALID_FREQUENCIES.join(", ")}`);
  }
  if (scheduleType === "recurring" && !frequency) {
    throw new APIerror(400, "frequency is required for a recurring booking");
  }
  // Every booking has a time slot. Hourly: startTime + hours. Others: startTime + endTime.
  let endTime = requestedEndTime;
  if (scheduleType === "hourly") {
    const h = Number(hours);
    if (!hours || Number.isNaN(h) || h < 0.5 || h > 12) {
      throw new APIerror(400, "hours must be between 0.5 and 12 for an hourly booking");
    }
    if (!TIME_RE.test(startTime || "")) {
      throw new APIerror(400, "startTime (HH:MM) is required for an hourly booking");
    }
    endTime = endTimeFor(startTime, h);
    if (!endTime) throw new APIerror(400, "An hourly visit has to finish before midnight");
  } else {
    if (!startTime || !endTime) {
      throw new APIerror(400, "startTime and endTime (HH:MM) are required: pick a time slot");
    }
    const windowError = validateWindow(startTime, endTime);
    if (windowError) throw new APIerror(400, windowError);
  }

  const worker = await findUserById(workerId);
  if (!worker || worker.role !== "worker") {
    throw new APIerror(404, "Selected worker does not exist");
  }

  // Snapshot the worker's current rate so the price can't change under an existing booking
  const isHourly = scheduleType === "hourly";
  const profile = isHourly ? await findWorkerProfileByUserId(workerId) : null;
  if (isHourly && profile?.hourly_rate == null) {
    throw new APIerror(
      400,
      "This worker hasn't set an hourly rate yet, so hourly booking isn't available",
    );
  }

  // Time-slot checks: the worker's stated availability, then clashes with their confirmed bookings
  const candidate = {
    schedule_type: scheduleType || "one_time",
    frequency: frequency || null,
    start_date: startDate,
    end_date: endDate || null,
    start_time: startTime,
    end_time: endTime,
    hours: isHourly ? Number(hours) : null,
  };
  const workerProfile = profile ?? (await findWorkerProfileByUserId(workerId));
  if (!fitsAvailability(workerProfile?.availability, candidate)) {
    throw new APIerror(
      400,
      "That time is outside the worker's availability. Check the days and time slots on their profile.",
    );
  }
  // Salary: the worker's own price (from their profile rate) unless the household negotiates.
  // A different amount is an offer: the worker accepts it (booked at that amount) or rejects it.
  const schedule = {
    scheduleType: scheduleType || "one_time",
    frequency,
    hours: isHourly ? Number(hours) : null,
    startTime,
    endTime,
    hourlyRate: workerProfile?.hourly_rate,
  };
  let payTerms = null;
  if (payType !== undefined && payType !== null && payType !== "") {
    const listed = listedRateFor(schedule, payType);
    const offered = payRate === undefined || payRate === null || payRate === "" ? listed : payRate;
    if (offered == null) {
      throw new APIerror(400, "This worker hasn't set a price yet: enter the amount you'd like to offer");
    }
    const { terms, error } = validatePayTerms(
      { payType, payRate: offered, paidLeaves },
      { scheduleType: scheduleType || "one_time", frequency },
    );
    if (error) throw new APIerror(400, error);
    payTerms = { ...terms, listed_pay_rate: listed };
  } else {
    const suggested = suggestPayTerms({
      scheduleType: scheduleType || "one_time",
      frequency,
      hours: isHourly ? Number(hours) : null,
      startTime,
      endTime,
      hourlyRate: workerProfile?.hourly_rate,
    });
    if (suggested) {
      payTerms = { pay_type: suggested.pay_type, pay_rate: suggested.pay_rate, paid_leaves: 0, listed_pay_rate: suggested.pay_rate };
    }
  }

  const clash = (await listLiveBookingsForWorker(workerId, ["accepted"]))
    .map((b) => ({ b, c: findConflict(candidate, b) }))
    .find((x) => x.c);
  if (clash) {
    throw new APIerror(
      409,
      `The worker is already booked ${clash.b.start_time}-${clash.b.end_time} on ${clash.c.date}. Please choose another time slot.`,
    );
  }

  // Booking deposit: a share of the first month's salary, locked from the household's wallet
  const quote = quoteDeposit(candidate, payTerms ? resolvePayTerms({ ...candidate, ...payTerms }) : null);
  if (quote.amount > 0) {
    const wallet = await ensureWallet(req.user.id);
    const available = toRupees(wallet.balance_paise);
    if (available < quote.amount) {
      throw new InsufficientFunds(
        `A deposit of ₹${quote.amount} (${quote.percent}% of the first month's salary) is needed to book. Your wallet has ₹${available}.`,
        { code: "DEPOSIT_REQUIRED", required: quote.amount, available, shortfall: Math.ceil(quote.amount - available) },
      );
    }
  }

  const booking = await createBooking(req.user.id, {
    workerId,
    serviceType,
    scheduleType,
    frequency,
    hours: isHourly ? Number(hours) : undefined,
    startTime,
    endTime,
    hourlyRate: profile?.hourly_rate,
    startDate,
    endDate,
    notes,
    payTerms,
  });

  try {
    await holdDeposit(booking, quote);
  } catch (err) {
    await Booking.deleteOne({ _id: booking.id }); // no deposit, no booking
    throw err;
  }

  logInteraction({ householdId: req.user.id, workerId, type: "book", source: req.body?.source });

  return res
    .status(201)
    .json(new APIresponse(201, await findBookingById(booking.id), "Booking request sent"));
});

// Flags which bookings already have a review, so the UI knows when to ask for one
const withReviewedFlag = async (bookings) => {
  const reviewed = new Set(
    (
      await Review.find({ booking_id: { $in: bookings.map((b) => b.id) } }).select("booking_id")
    ).map((r) => String(r.booking_id)),
  );
  return bookings.map((b) => ({ ...b, reviewed: reviewed.has(String(b.id)) }));
};

// The list endpoints join in the other party's name; single-booking responses need it too
const withNames = async (booking) => {
  if (!booking) return booking;
  const [worker, household] = await Promise.all([
    findUserById(String(booking.worker_id)),
    findUserById(String(booking.household_id)),
  ]);
  return {
    ...booking,
    worker_name: worker?.full_name ?? null,
    household_name: household?.full_name ?? null,
  };
};

// GET /api/v1/bookings/my  (household or worker — returns their side of the list)
const listMyBookings = asyncHandler(async (req, res) => {
  const bookings =
    req.user.role === "worker"
      ? await listBookingsForWorker(req.user.id)
      : await listBookingsForHousehold(req.user.id);

  return res.status(200).json(new APIresponse(200, await withReviewedFlag(bookings)));
});

// GET /api/v1/bookings/:id  (either party on the booking)
const getBooking = asyncHandler(async (req, res) => {
  const booking = await findBookingById(req.params.id);
  if (!booking) {
    throw new APIerror(404, "Booking not found");
  }
  if (
    String(booking.household_id) !== req.user.id &&
    String(booking.worker_id) !== req.user.id
  ) {
    throw new APIerror(403, "You do not have access to this booking");
  }
  const [withFlag] = await withReviewedFlag([await withNames(booking)]);
  return res.status(200).json(new APIresponse(200, withFlag));
});

// PATCH /api/v1/bookings/:id/status  (worker: accepted/rejected/completed; household: cancelled)
const updateBookingStatusHandler = asyncHandler(async (req, res) => {
  const { status } = req.body ?? {};
  const booking = await findBookingById(req.params.id);
  if (!booking) {
    throw new APIerror(404, "Booking not found");
  }

  const isWorker = String(booking.worker_id) === req.user.id;
  const isHousehold = String(booking.household_id) === req.user.id;
  if (!isWorker && !isHousehold) {
    throw new APIerror(403, "You do not have access to this booking");
  }

  const role = isWorker ? "worker" : "household";
  const allowed = TRANSITIONS[booking.status]?.[role] ?? [];
  if (!allowed.includes(status)) {
    throw new APIerror(
      400,
      allowed.length
        ? `A ${booking.status} booking can only be changed to: ${allowed.join(", ")} (by the ${role})`
        : `This booking is ${booking.status} and can't be changed any more`,
    );
  }

  // Accepting locks the slot: refuse if it now clashes with another confirmed booking
  if (status === "accepted") {
    const clash = (await listLiveBookingsForWorker(String(booking.worker_id), ["accepted"]))
      .filter((b) => String(b.id) !== String(booking.id))
      .map((b) => ({ b, c: findConflict(booking, b) }))
      .find((x) => x.c);
    if (clash) {
      throw new APIerror(
        409,
        `This clashes with another booking you accepted (${clash.b.start_time}-${clash.b.end_time} on ${clash.c.date}). Decline it or ask the household to change the time.`,
      );
    }
  }

  let updated = await updateBookingStatus(req.params.id, status);
  // Booking over: unpaid salary is paid from the deposit (only if the worker could have worked),
  // and whatever is left goes back to the household's wallet.
  if (["rejected", "cancelled", "completed"].includes(status)) {
    await settleDeposit(updated.id, { applyUnpaid: booking.status === "accepted" });
    updated = await findBookingById(updated.id);
  }
  if (["accepted", "completed", "cancelled", "rejected"].includes(status)) {
    logInteraction({
      householdId: String(booking.household_id),
      workerId: String(booking.worker_id),
      type: status === "accepted" ? "booking_accepted" : status === "completed" ? "complete" : status === "cancelled" ? "cancel" : "rejected",
    });
  }
  const [withFlag] = await withReviewedFlag([await withNames(updated)]);
  return res
    .status(200)
    .json(new APIresponse(200, withFlag, `Booking marked as ${status}`));
});

// GET /api/v1/bookings/worker/:workerId/busy?date=YYYY-MM-DD
// The worker's taken time slots on a day (no household details), so the booking form can grey them out.
const getWorkerBusySlots = asyncHandler(async (req, res) => {
  const { workerId } = req.params;
  const date = typeof req.query.date === "string" ? req.query.date : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValidDate(date)) {
    throw new APIerror(400, "date must be YYYY-MM-DD");
  }
  const live = await listLiveBookingsForWorker(workerId);
  const busy = live
    .filter((b) => b.start_time && b.end_time && occursOn(b, date))
    .map((b) => ({ start_time: b.start_time, end_time: b.end_time, confirmed: b.status === "accepted" }))
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  return res.status(200).json(new APIresponse(200, { date, busy }));
});

export {
  getWorkerBusySlots,
  createBookingRequest,
  listMyBookings,
  getBooking,
  updateBookingStatusHandler,
};
