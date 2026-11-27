import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { findBookingById } from "../models/booking-model.js";
import { refreshSalary } from "../services/salary-service.js";
import { isRealDate, monthOf, todayIn } from "../utils/dates.js";
import {
  findAttendance,
  listAttendanceForBooking,
  upsertAttendance,
  listPendingRequestsForHousehold,
} from "../models/attendance-model.js";

const MONTH_RE = /^\d{4}-\d{2}$/;

// "Today" in APP_TIMEZONE (default Asia/Kolkata), the same day the salary engine uses
const todayString = () => todayIn();

// Loads the booking and makes sure the caller is a party to it
const loadBookingFor = async (req, { as } = {}) => {
  const booking = await findBookingById(req.params.id);
  if (!booking) throw new APIerror(404, "Booking not found");

  const isHousehold = String(booking.household_id) === req.user.id;
  const isWorker = String(booking.worker_id) === req.user.id;
  if (!isHousehold && !isWorker) {
    throw new APIerror(403, "You do not have access to this booking");
  }
  if (as === "household" && !isHousehold) {
    throw new APIerror(403, "Only the booking owner can do this");
  }
  if (as === "worker" && !isWorker) {
    throw new APIerror(403, "Only the assigned worker can do this");
  }
  return booking;
};

// Attendance only makes sense for a confirmed booking, on a day that has
// already started and falls inside the booking's date range.
const assertTrackable = (booking, date) => {
  if (!["accepted", "completed"].includes(booking.status)) {
    throw new APIerror(400, "Attendance is only available for accepted or completed bookings");
  }
  if (!isRealDate(date)) {
    throw new APIerror(400, "date must be a valid YYYY-MM-DD date");
  }
  if (date > todayString()) {
    throw new APIerror(400, "You can't record attendance for a future date");
  }
  const start = new Date(booking.start_date).toISOString().slice(0, 10);
  if (date < start) {
    throw new APIerror(400, "That date is before the booking starts");
  }
  if (booking.end_date) {
    const end = new Date(booking.end_date).toISOString().slice(0, 10);
    if (date > end) throw new APIerror(400, "That date is after the booking ends");
  }
};

const summarize = (booking, records) => {
  const present = records.filter((r) => r.status === "present");
  const hours = present.reduce((sum, r) => sum + (r.hours ?? booking.hours ?? 0), 0);
  return {
    present_days: present.length,
    absent_days: records.filter((r) => r.status === "absent").length,
    pending_requests: records.filter((r) => r.request_status === "requested").length,
    total_hours: booking.hours ? hours : null,
    amount_due:
      booking.hours && booking.hourly_rate != null
        ? Math.round(hours * booking.hourly_rate * 100) / 100
        : null,
  };
};

// GET /api/v1/bookings/:id/attendance?month=YYYY-MM   (either party)
const getAttendance = asyncHandler(async (req, res) => {
  const booking = await loadBookingFor(req);
  const { month } = req.query;
  if (month && !MONTH_RE.test(month)) {
    throw new APIerror(400, "month must be in YYYY-MM format");
  }
  const records = await listAttendanceForBooking(booking.id, month);
  return res.status(200).json(
    new APIresponse(200, {
      records,
      summary: summarize(booking, records),
      today: todayString(),
    }),
  );
});

// PUT /api/v1/bookings/:id/attendance   (owner only)  { date, status, hours?, note? }
const markAttendance = asyncHandler(async (req, res) => {
  const booking = await loadBookingFor(req, { as: "household" });
  const { date, status, hours, note } = req.body ?? {};

  if (!["present", "absent"].includes(status)) {
    throw new APIerror(400, "status must be present or absent");
  }
  assertTrackable(booking, date);

  if (
    hours !== undefined &&
    hours !== null &&
    (Number.isNaN(Number(hours)) || hours < 0 || hours > 24)
  ) {
    throw new APIerror(400, "hours must be a number between 0 and 24");
  }

  const existing = await findAttendance(booking.id, date);
  // If the worker had asked for this day, marking it answers that request
  const answersRequest = existing?.request_status === "requested";

  const record = await upsertAttendance(booking, date, {
    status,
    hours: status === "present" ? (hours ?? booking.hours ?? null) : null,
    owner_note: note?.trim() || null,
    ...(answersRequest
      ? {
          request_status: status === "present" ? "approved" : "rejected",
          resolved_at: new Date(),
        }
      : {}),
  });

  await refreshSalary(booking, monthOf(date), "attendance"); // live salary update for both parties
  return res.status(200).json(new APIresponse(200, record, `Marked ${status} for ${date}`));
});

// POST /api/v1/bookings/:id/attendance/request   (worker only)  { date, note }
// For when the owner wasn't around to mark the day.
const requestAttendance = asyncHandler(async (req, res) => {
  const booking = await loadBookingFor(req, { as: "worker" });
  const { date, note } = req.body ?? {};

  if (!note?.trim()) {
    throw new APIerror(400, 'Add a note explaining why (e.g. "Owner not present")');
  }
  assertTrackable(booking, date);

  const existing = await findAttendance(booking.id, date);
  if (existing?.status === "present") {
    throw new APIerror(409, "This day is already marked present");
  }
  if (existing?.request_status === "requested") {
    throw new APIerror(409, "You've already requested attendance for this day");
  }

  const record = await upsertAttendance(booking, date, {
    worker_note: note.trim(),
    request_status: "requested",
    requested_at: new Date(),
    resolved_at: null,
    ...(existing ? {} : { status: "unmarked" }),
  });

  await refreshSalary(booking, monthOf(date), "attendance");
  return res
    .status(201)
    .json(new APIresponse(201, record, "Attendance requested — waiting for the owner to confirm"));
});

// PATCH /api/v1/bookings/:id/attendance/:date/request   (owner only)  { decision, hours?, note? }
const respondToRequest = asyncHandler(async (req, res) => {
  const booking = await loadBookingFor(req, { as: "household" });
  const { date } = req.params;
  const { decision, hours, note } = req.body ?? {};

  if (!["approve", "reject"].includes(decision)) {
    throw new APIerror(400, "decision must be approve or reject");
  }
  const existing = await findAttendance(booking.id, date);
  if (!existing || existing.request_status !== "requested") {
    throw new APIerror(404, "There is no open attendance request for that date");
  }

  const approved = decision === "approve";
  const record = await upsertAttendance(booking, date, {
    status: approved ? "present" : "absent",
    hours: approved ? (hours ?? booking.hours ?? null) : null,
    owner_note: note?.trim() || null,
    request_status: approved ? "approved" : "rejected",
    resolved_at: new Date(),
  });

  await refreshSalary(booking, monthOf(date), "attendance");
  return res
    .status(200)
    .json(new APIresponse(200, record, approved ? "Attendance approved" : "Request rejected"));
});

// GET /api/v1/bookings/attendance/requests   (household) — everything awaiting their answer
const listPendingRequests = asyncHandler(async (req, res) => {
  const requests = await listPendingRequestsForHousehold(req.user.id);
  return res.status(200).json(new APIresponse(200, requests));
});

export {
  getAttendance,
  markAttendance,
  requestAttendance,
  respondToRequest,
  listPendingRequests,
};
