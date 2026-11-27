import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { analyzeText } from "../utils/ai-client.js";
import { findBookingById } from "../models/booking-model.js";
import { findUserById } from "../models/user-model.js";
import { isObjectId } from "../utils/constraints.js";
import { logInteraction } from "../models/interaction-model.js";
import {
  createReview,
  findReviewByBookingId,
  listReviewsForWorker,
  recalculateWorkerAvgRating,
  createComplaint,
  findComplaintById,
  listComplaintsForWorker,
  listComplaintsRaisedBy,
  listComplaintsQueue,
  updateComplaintStatus,
} from "../models/feedback-model.js";

// ---------- Reviews ----------

// POST /api/v1/reviews  (household only, one review per completed booking)
const submitReview = asyncHandler(async (req, res) => {
  const { bookingId, comment } = req.body ?? {};
  const rating = Number(req.body?.rating);

  if (!bookingId || req.body?.rating === undefined) {
    throw new APIerror(400, "bookingId and rating are required");
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new APIerror(400, "rating must be a whole number from 1 to 5");
  }
  if (comment !== undefined && comment !== null && (typeof comment !== "string" || comment.length > 2000)) {
    throw new APIerror(400, "comment must be text of at most 2000 characters");
  }

  const booking = await findBookingById(bookingId);
  if (!booking) {
    throw new APIerror(404, "Booking not found");
  }
  if (String(booking.household_id) !== req.user.id) {
    throw new APIerror(403, "You can only review your own bookings");
  }
  if (booking.status !== "completed") {
    throw new APIerror(400, "You can only review a completed booking");
  }

  const existing = await findReviewByBookingId(bookingId);
  if (existing) {
    throw new APIerror(409, "This booking has already been reviewed");
  }

  const review = await createReview({
    bookingId,
    householdId: req.user.id,
    workerId: booking.worker_id,
    rating,
    comment,
  });

  await recalculateWorkerAvgRating(booking.worker_id);
  logInteraction({ householdId: req.user.id, workerId: String(booking.worker_id), type: "review", value: rating });

  // Async NLP (sentiment / category / severity) -> feeds the reliability score
  analyzeText({
    source: "review",
    sourceId: review.id,
    workerId: booking.worker_id,
    text: comment,
    rating,
  });

  return res.status(201).json(new APIresponse(201, review, "Review submitted"));
});

// GET /api/v1/reviews/worker/:workerId  (public)
const getWorkerReviews = asyncHandler(async (req, res) => {
  if (!isObjectId(req.params.workerId)) throw new APIerror(400, "Invalid worker id");
  const reviews = await listReviewsForWorker(req.params.workerId);
  return res.status(200).json(new APIresponse(200, reviews));
});

// ---------- Complaints ----------

// POST /api/v1/complaints  (household only)
const fileComplaint = asyncHandler(async (req, res) => {
  const { bookingId, workerId, description } = req.body ?? {};

  if (!workerId || typeof description !== "string" || !description.trim()) {
    throw new APIerror(400, "workerId and description are required");
  }
  if (!isObjectId(workerId)) {
    throw new APIerror(400, "Invalid workerId");
  }
  if (description.length > 4000) {
    throw new APIerror(400, "description must be at most 4000 characters");
  }
  const worker = await findUserById(workerId);
  if (!worker || worker.role !== "worker") {
    throw new APIerror(404, "Worker not found");
  }

  if (bookingId) {
    const booking = await findBookingById(bookingId);
    if (!booking || String(booking.household_id) !== req.user.id) {
      throw new APIerror(400, "bookingId does not belong to you");
    }
    if (String(booking.worker_id) !== workerId) {
      throw new APIerror(400, "That booking is with a different worker");
    }
  }

  // category/sentiment/priority are left null here — the NLP Complaint
  // Analyzer module fills these in via annotateComplaint() once it's wired in
  const complaint = await createComplaint({
    bookingId,
    raisedBy: req.user.id,
    workerId,
    description: description.trim(),
  });

  analyzeText({
    source: "complaint",
    sourceId: complaint.id,
    workerId,
    text: description,
  });

  return res
    .status(201)
    .json(new APIresponse(201, complaint, "Complaint filed"));
});

// GET /api/v1/complaints/my  (whoever raised them)
const listMyComplaints = asyncHandler(async (req, res) => {
  const complaints = await listComplaintsRaisedBy(req.user.id);
  return res.status(200).json(new APIresponse(200, complaints));
});

// GET /api/v1/complaints/worker/:workerId  (worker viewing complaints against them, or admin)
const getComplaintsAgainstWorker = asyncHandler(async (req, res) => {
  const { workerId } = req.params;
  // Only the worker themself or an admin may see complaints against a worker
  // (households see the ones they raised via /complaints/my).
  if (req.user.role === "household") {
    throw new APIerror(403, "Households can view their own complaints under /complaints/my");
  }
  if (req.user.role === "worker" && req.user.id !== workerId) {
    throw new APIerror(403, "You can only view complaints filed against you");
  }
  if (!isObjectId(workerId)) throw new APIerror(400, "Invalid worker id");
  const complaints = await listComplaintsForWorker(workerId);
  return res.status(200).json(new APIresponse(200, complaints));
});

// GET /api/v1/complaints?status=  (admin) — the priority queue, urgent (safety/theft) first
const getComplaintsQueue = asyncHandler(async (req, res) => {
  const { status } = req.query;
  if (status !== undefined && !["open", "reviewing", "resolved"].includes(status)) {
    throw new APIerror(400, "status must be open, reviewing or resolved");
  }
  return res.status(200).json(new APIresponse(200, await listComplaintsQueue({ status })));
});

// PATCH /api/v1/complaints/:id/status  (admin only)
const setComplaintStatus = asyncHandler(async (req, res) => {
  const { status } = req.body ?? {};
  const valid = ["open", "reviewing", "resolved"];
  if (!valid.includes(status)) {
    throw new APIerror(400, `status must be one of: ${valid.join(", ")}`);
  }

  const complaint = await findComplaintById(req.params.id);
  if (!complaint) {
    throw new APIerror(404, "Complaint not found");
  }

  const updated = await updateComplaintStatus(req.params.id, status);
  return res
    .status(200)
    .json(new APIresponse(200, updated, `Complaint marked as ${status}`));
});

export {
  getComplaintsQueue,
  submitReview,
  getWorkerReviews,
  fileComplaint,
  listMyComplaints,
  getComplaintsAgainstWorker,
  setComplaintStatus,
};
