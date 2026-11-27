import mongoose from "mongoose";
import { slotOf } from "../utils/schedule.js";

/**
 * A booking is a household's request to hire a specific worker, either
 * one-time or recurring. Attendance, salary (pay terms below) and payments
 * hang off this record.
 */
const bookingSchema = new mongoose.Schema(
  {
    household_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    worker_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    service_type: {
      type: String,
      required: true,
      enum: ["maid", "cook", "babysitter", "caregiver", "driver"],
    },
    schedule_type: {
      type: String,
      required: true,
      enum: ["one_time", "recurring", "hourly"],
      default: "one_time",
    },
    frequency: {
      type: String,
      enum: ["daily", "weekly", "monthly", null],
      default: null,
    },
    // Daily time slot for every booking: start_time-end_time ("HH:MM", same day).
    // Hourly bookings derive end_time from start_time + hours.
    // (Bookings made before time slots existed have both null.)
    start_time: { type: String, default: null },
    end_time: { type: String, default: null },
    // Hourly bookings: a visit of `hours`, billed at the worker's hourly rate
    // captured when the booking was made.
    hours: { type: Number, default: null, min: 0.5, max: 12 },
    hourly_rate: { type: Number, default: null },
    // Agreed salary terms (see src/utils/salary.js). Older bookings have none: hourly
    // bookings then fall back to hourly_rate, others can get terms set by the household.
    pay_type: { type: String, enum: ["hourly", "per_visit", "monthly", null], default: null },
    pay_rate: { type: Number, default: null, min: 0 },
    paid_leaves: { type: Number, default: 0, min: 0, max: 10 },
    // The worker's own price for this pay type when the request was made. If pay_rate differs,
    // the household negotiated: the worker accepts (booked at pay_rate) or rejects the request.
    listed_pay_rate: { type: Number, default: null },
    // When the booking was completed/cancelled: salary stops accruing after this day
    closed_at: { type: Date, default: null },
    // Booking deposit locked from the household's wallet (BOOKING_DEPOSIT_PERCENT of the first 30 days' salary).
    // held → applied to unpaid salary and/or released back to the wallet when the booking ends.
    deposit: {
      amount: { type: Number, default: 0 }, // rupees locked at booking time
      percent: { type: Number, default: 0 },
      base: { type: Number, default: 0 }, // the first-30-days salary it was computed from
      applied: { type: Number, default: 0 }, // paid to the worker for unpaid salary
      released: { type: Number, default: 0 }, // returned to the household wallet
      status: { type: String, enum: ["none", "held", "settled"], default: "none" },
    },
    start_date: { type: Date, required: true },
    end_date: { type: Date, default: null },
    notes: { type: String, default: null },
    status: {
      type: String,
      required: true,
      enum: ["pending", "accepted", "rejected", "completed", "cancelled"],
      default: "pending",
    },
  },
  {
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    toObject: {
      virtuals: true,
      versionKey: false,
      transform: (_doc, ret) => {
        delete ret._id;
        return ret;
      },
    },
    toJSON: {
      virtuals: true,
      versionKey: false,
      transform: (_doc, ret) => {
        delete ret._id;
        return ret;
      },
    },
  },
);

bookingSchema.virtual("id").get(function () {
  return this._id.toHexString();
});

// Cost of a single hourly visit (null when the booking isn't hourly / has no rate)
bookingSchema.virtual("estimated_cost").get(function () {
  return this.hours && this.hourly_rate != null
    ? Math.round(this.hours * this.hourly_rate * 100) / 100
    : null;
});

// "morning" | "afternoon" | "evening" | "night" — for labels and availability matching
bookingSchema.virtual("time_slot").get(function () {
  return this.start_time ? slotOf(this.start_time) : null;
});

// true when the household offered a different salary than the worker's own price
bookingSchema.virtual("negotiated").get(function () {
  return this.listed_pay_rate != null && this.pay_rate != null && Math.round(this.pay_rate) !== Math.round(this.listed_pay_rate);
});

// Conflict checks look up a worker's live bookings
bookingSchema.index({ worker_id: 1, status: 1 });

const Booking = mongoose.model("Booking", bookingSchema);

const createBooking = async (householdId, booking) => {
  const {
    workerId,
    serviceType,
    scheduleType = "one_time",
    frequency,
    hours,
    startTime,
    endTime,
    hourlyRate,
    startDate,
    endDate,
    notes,
    payTerms,
  } = booking;

  const doc = await Booking.create({
    household_id: householdId,
    worker_id: workerId,
    service_type: serviceType,
    schedule_type: scheduleType,
    frequency: frequency || null,
    hours: hours || null,
    start_time: startTime || null,
    end_time: endTime || null,
    hourly_rate: hourlyRate ?? null,
    pay_type: payTerms?.pay_type ?? null,
    pay_rate: payTerms?.pay_rate ?? null,
    paid_leaves: payTerms?.paid_leaves ?? 0,
    listed_pay_rate: payTerms?.listed_pay_rate ?? null,
    start_date: startDate,
    end_date: endDate || null,
    notes: notes || null,
  });
  return doc.toObject();
};

const findBookingById = async (id) => {
  if (!mongoose.isValidObjectId(id)) return null;
  const doc = await Booking.findById(id);
  return doc ? doc.toObject() : null;
};

const listBookingsForHousehold = async (householdId) => {
  const docs = await Booking.find({ household_id: householdId })
    .populate("worker_id", "full_name")
    .sort({ created_at: -1 });

  // Mirrors the old `b.*, u.full_name AS worker_name` SQL join
  return docs.map((doc) => {
    const obj = doc.toObject();
    obj.worker_name = doc.worker_id?.full_name ?? null;
    obj.worker_id = doc.worker_id?._id
      ? doc.worker_id._id.toHexString()
      : obj.worker_id;
    return obj;
  });
};

const listBookingsForWorker = async (workerId) => {
  const docs = await Booking.find({ worker_id: workerId })
    .populate("household_id", "full_name")
    .sort({ created_at: -1 });

  // Mirrors the old `b.*, u.full_name AS household_name` SQL join
  return docs.map((doc) => {
    const obj = doc.toObject();
    obj.household_name = doc.household_id?.full_name ?? null;
    obj.household_id = doc.household_id?._id
      ? doc.household_id._id.toHexString()
      : obj.household_id;
    return obj;
  });
};

// A worker's bookings that still hold a time slot (used for clash detection / busy times)
const listLiveBookingsForWorker = async (workerId, statuses = ["pending", "accepted"]) => {
  if (!mongoose.isValidObjectId(workerId)) return [];
  const docs = await Booking.find({ worker_id: workerId, status: { $in: statuses } });
  return docs.map((d) => d.toObject());
};

const setPayTerms = async (id, terms) => {
  const doc = await Booking.findByIdAndUpdate(
    id,
    {
      pay_type: terms.pay_type,
      pay_rate: terms.pay_rate,
      paid_leaves: terms.paid_leaves,
      ...(terms.listed_pay_rate !== undefined ? { listed_pay_rate: terms.listed_pay_rate } : {}),
    },
    { returnDocument: "after", runValidators: true },
  );
  return doc ? doc.toObject() : null;
};

const updateBookingStatus = async (id, status) => {
  const closing = ["completed", "cancelled", "rejected"].includes(status);
  const doc = await Booking.findByIdAndUpdate(
    id,
    { status, ...(closing ? { closed_at: new Date() } : {}) },
    { new: true },
  );
  return doc ? doc.toObject() : null;
};

export {
  Booking,
  createBooking,
  findBookingById,
  listBookingsForHousehold,
  listBookingsForWorker,
  listLiveBookingsForWorker,
  updateBookingStatus,
  setPayTerms,
};
