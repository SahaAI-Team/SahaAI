import mongoose from "mongoose";

/**
 * Implicit feedback for the learned recommendation feed.
 *  impression : a worker card was shown to a household (feed / search / chat)
 *  click      : the household opened the worker's profile
 *  book       : sent a booking request          (logged by the booking controller)
 *  booking_accepted / complete / cancel / rejected : what happened next
 *  review     : left a rating (value = stars)
 *  like / dislike : swiped a feed card right (interested) / left (not interested)
 * The AI service reads this collection to build features and training data.
 */
export const INTERACTION_TYPES = [
  "impression",
  "click",
  "book",
  "booking_accepted",
  "complete",
  "cancel",
  "rejected",
  "review",
  "like",
  "dislike",
];
export const INTERACTION_SOURCES = ["feed", "search", "chat", "profile", "other"];

const interactionSchema = new mongoose.Schema(
  {
    household_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    worker_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: INTERACTION_TYPES, required: true },
    source: { type: String, enum: INTERACTION_SOURCES, default: "other" },
    position: { type: Number, default: null }, // rank in the list it was shown in
    value: { type: Number, default: null }, // e.g. review stars
    request_id: { type: String, default: null }, // groups one feed response's impressions
  },
  { timestamps: { createdAt: "created_at", updatedAt: false } },
);
interactionSchema.index({ household_id: 1, created_at: -1 });
interactionSchema.index({ worker_id: 1, type: 1, created_at: -1 });
// Raw impressions are only needed for training; keep them for 180 days.
interactionSchema.index(
  { created_at: 1 },
  { expireAfterSeconds: 180 * 86_400, partialFilterExpression: { type: "impression" } },
);

export const Interaction = mongoose.model("Interaction", interactionSchema);

/** Fire-and-forget: logging must never break or slow down the request that triggered it. */
export const logInteraction = ({ householdId, workerId, type, source, position, value, requestId }) => {
  if (!mongoose.isValidObjectId(householdId) || !mongoose.isValidObjectId(workerId)) return;
  if (!INTERACTION_TYPES.includes(type)) return;
  Interaction.create({
    household_id: householdId,
    worker_id: workerId,
    type,
    source: INTERACTION_SOURCES.includes(source) ? source : "other",
    position: Number.isFinite(position) ? position : null,
    value: Number.isFinite(value) ? value : null,
    request_id: typeof requestId === "string" ? requestId.slice(0, 64) : null,
  }).catch((err) => console.warn(`⚠️  could not log interaction: ${err.message}`));
};
