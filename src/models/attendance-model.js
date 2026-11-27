import mongoose from "mongoose";

/**
 * One row per booking per calendar day. Only the household (owner) decides
 * whether the worker was present. If the owner wasn't there to mark it, the
 * worker can attach a note and *request* attendance for that day, which the
 * owner then approves (-> present) or rejects (-> absent).
 *
 * `date` is a plain "YYYY-MM-DD" string so it never shifts with timezones.
 */
const attendanceSchema = new mongoose.Schema(
  {
    booking_id: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true },
    household_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    worker_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: {
      type: String,
      required: true,
      enum: ["present", "absent", "unmarked"],
      default: "unmarked",
    },
    hours: { type: Number, default: null, min: 0, max: 24 },
    owner_note: { type: String, default: null, maxlength: 500 },
    worker_note: { type: String, default: null, maxlength: 500 },
    request_status: {
      type: String,
      required: true,
      enum: ["none", "requested", "approved", "rejected"],
      default: "none",
    },
    requested_at: { type: Date, default: null },
    resolved_at: { type: Date, default: null },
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
attendanceSchema.index({ booking_id: 1, date: 1 }, { unique: true });
attendanceSchema.index({ household_id: 1, request_status: 1 });
attendanceSchema.virtual("id").get(function () {
  return this._id.toHexString();
});

const Attendance = mongoose.model("Attendance", attendanceSchema);

const findAttendance = async (bookingId, date) => {
  const doc = await Attendance.findOne({ booking_id: bookingId, date });
  return doc ? doc.toObject() : null;
};

// month = "YYYY-MM"; omit for the whole booking
const listAttendanceForBooking = async (bookingId, month) => {
  const filter = { booking_id: bookingId };
  if (month) filter.date = { $regex: `^${month}-` };
  const docs = await Attendance.find(filter).sort({ date: 1 });
  return docs.map((d) => d.toObject());
};

const upsertAttendance = async (booking, date, fields) => {
  const doc = await Attendance.findOneAndUpdate(
    { booking_id: booking.id, date },
    {
      $set: fields,
      $setOnInsert: {
        household_id: booking.household_id,
        worker_id: booking.worker_id,
      },
    },
    { new: true, upsert: true, runValidators: true },
  );
  return doc.toObject();
};

// Open worker requests waiting on this household, newest first
const listPendingRequestsForHousehold = async (householdId) => {
  const docs = await Attendance.find({
    household_id: householdId,
    request_status: "requested",
  })
    .populate("worker_id", "full_name")
    .sort({ requested_at: -1 });

  return docs.map((doc) => {
    const obj = doc.toObject();
    obj.worker_name = doc.worker_id?.full_name ?? null;
    obj.worker_id = doc.worker_id?._id
      ? doc.worker_id._id.toHexString()
      : obj.worker_id;
    return obj;
  });
};

export {
  Attendance,
  findAttendance,
  listAttendanceForBooking,
  upsertAttendance,
  listPendingRequestsForHousehold,
};
