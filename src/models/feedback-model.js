import mongoose from "mongoose";
import { WorkerProfile } from "./worker-profile-model.js";

/**
 * Reviews feed the star-rating side of the Reliability Score.
 * Complaints carry nullable category/sentiment/priority fields —
 * placeholders the DistilBERT/spaCy analyzer will populate once wired in.
 */
const reviewSchema = new mongoose.Schema(
  {
    booking_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      required: true,
      unique: true,
    },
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
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: null },
  },
  {
    timestamps: { createdAt: "created_at", updatedAt: false },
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
reviewSchema.virtual("id").get(function () {
  return this._id.toHexString();
});
const Review = mongoose.model("Review", reviewSchema);

const complaintSchema = new mongoose.Schema(
  {
    booking_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      default: null,
    },
    raised_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    worker_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    description: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: ["open", "reviewing", "resolved"],
      default: "open",
    },
    category: { type: String, default: null },
    sentiment: { type: String, default: null },
    priority: { type: String, default: null }, // urgent | high | medium | low (set by the AI service)
    // Filled in by the AI service's trust & safety analysis
    severity: { type: Number, default: null, min: 0, max: 1 },
    escalated: { type: Boolean, default: false },
    analysis_summary: { type: String, default: null },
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
complaintSchema.virtual("id").get(function () {
  return this._id.toHexString();
});
const Complaint = mongoose.model("Complaint", complaintSchema);

const createReview = async ({ bookingId, householdId, workerId, rating, comment }) => {
  const doc = await Review.create({
    booking_id: bookingId,
    household_id: householdId,
    worker_id: workerId,
    rating,
    comment: comment || null,
  });
  return doc.toObject();
};

const findReviewByBookingId = async (bookingId) => {
  if (!mongoose.isValidObjectId(bookingId)) return null;
  const doc = await Review.findOne({ booking_id: bookingId });
  return doc ? doc.toObject() : null;
};

const listReviewsForWorker = async (workerId) => {
  const docs = await Review.find({ worker_id: workerId }).sort({
    created_at: -1,
  });
  return docs.map((doc) => doc.toObject());
};

// Recomputes and stores the worker's average rating after a new review
const recalculateWorkerAvgRating = async (workerId) => {
  const [result] = await Review.aggregate([
    { $match: { worker_id: new mongoose.Types.ObjectId(workerId) } },
    { $group: { _id: "$worker_id", avg: { $avg: "$rating" } } },
  ]);
  const avgRating = result ? Math.round(result.avg * 100) / 100 : 0;

  await WorkerProfile.findOneAndUpdate(
    { user_id: workerId },
    { avg_rating: avgRating },
  );
};

const createComplaint = async ({ bookingId, raisedBy, workerId, description }) => {
  const doc = await Complaint.create({
    booking_id: bookingId || null,
    raised_by: raisedBy,
    worker_id: workerId,
    description,
  });
  return doc.toObject();
};

const findComplaintById = async (id) => {
  if (!mongoose.isValidObjectId(id)) return null;
  const doc = await Complaint.findById(id);
  return doc ? doc.toObject() : null;
};

const listComplaintsForWorker = async (workerId) => {
  const docs = await Complaint.find({ worker_id: workerId }).sort({
    created_at: -1,
  });
  return docs.map((doc) => doc.toObject());
};

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

// Admin queue: open/reviewing first, then urgent -> low, then newest. Unanalysed ones sit after "high".
const listComplaintsQueue = async ({ status } = {}) => {
  const filter = status ? { status } : {};
  const docs = await Complaint.find(filter)
    .populate("worker_id", "full_name")
    .sort({ created_at: -1 })
    .limit(500);
  const rank = (c) => PRIORITY_RANK[c.priority] ?? 1.5;
  return docs
    .map((doc) => {
      const obj = doc.toObject();
      obj.worker_name = doc.worker_id?.full_name ?? null;
      obj.worker_id = doc.worker_id?._id ? doc.worker_id._id.toHexString() : obj.worker_id;
      return obj;
    })
    .sort(
      (a, b) =>
        (a.status === "resolved") - (b.status === "resolved") ||
        rank(a) - rank(b) ||
        new Date(b.created_at) - new Date(a.created_at),
    );
};

const listComplaintsRaisedBy = async (userId) => {
  const docs = await Complaint.find({ raised_by: userId }).sort({
    created_at: -1,
  });
  return docs.map((doc) => doc.toObject());
};

// Placeholder for the future NLP step — sets category/sentiment/priority once analyzed
const annotateComplaint = async (id, { category, sentiment, priority }) => {
  const doc = await Complaint.findByIdAndUpdate(
    id,
    {
      category: category || null,
      sentiment: sentiment || null,
      priority: priority || null,
    },
    { new: true },
  );
  return doc ? doc.toObject() : null;
};

const updateComplaintStatus = async (id, status) => {
  const doc = await Complaint.findByIdAndUpdate(
    id,
    { status },
    { new: true },
  );
  return doc ? doc.toObject() : null;
};

export {
  Review,
  Complaint,
  createReview,
  findReviewByBookingId,
  listReviewsForWorker,
  recalculateWorkerAvgRating,
  createComplaint,
  findComplaintById,
  listComplaintsForWorker,
  listComplaintsRaisedBy,
  listComplaintsQueue,
  annotateComplaint,
  updateComplaintStatus,
};
