import mongoose from "mongoose";

export interface WorkerProfileDoc {
  user_id: mongoose.Types.ObjectId;
  service_type?: string;
  skills?: string[];
  bio?: string;
  experience_years?: number;
  hourly_rate?: number;
  city?: string;
  area?: string;
  availability?: unknown;
  is_verified?: boolean;
  reliability_score?: number;
  avg_rating?: number;
  embedding?: number[];
  embedding_model?: string;
  embedding_updated_at?: Date;
}
export interface KnowledgeDoc {
  key?: string; // built-in docs: stable id shared by all translations
  lang?: string; // "en" | "hi" | "mr"
  title: string;
  content: string;
  tags?: string[];
  embedding?: number[];
  embedding_model?: string;
}
export interface ReviewAnalysisDoc {
  source_id: string;
  source: "review" | "complaint";
  worker_id: mongoose.Types.ObjectId;
  sentiment: "positive" | "neutral" | "negative";
  category: string;
  severity: number;
  summary: string;
  // trust & safety
  method?: string; // "ml-embed" | "ml-char" | "llm" | "ml+llm"
  confidence?: number;
  escalate?: boolean;
  guard?: string | null;
  ml?: unknown; // the ML verdict, kept even when the LLM decided (for comparison / audits)
  fraud_score?: number | null;
  suspected_fake?: boolean;
  fraud_reasons?: string[];
}

/**
 * Shares collections with the main API (same MongoDB). WorkerProfile mirrors only the
 * fields this service reads, plus `embedding`, which this service owns.
 */
const workerProfileSchema = new mongoose.Schema<WorkerProfileDoc>(
  {
    user_id: { type: mongoose.Schema.Types.ObjectId, required: true },
    service_type: String,
    skills: [String],
    bio: String,
    experience_years: Number,
    hourly_rate: Number,
    city: String,
    area: String,
    availability: mongoose.Schema.Types.Mixed,
    is_verified: Boolean,
    reliability_score: Number,
    avg_rating: Number,
    embedding: { type: [Number], default: undefined, select: false },
    embedding_model: String, // which model produced `embedding` (re-embedded when it changes)
    embedding_updated_at: Date,
  },
  { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } },
);
export const WorkerProfileModel = mongoose.model("WorkerProfile", workerProfileSchema);

/** FAQ / policy / help content for knowledge queries. Owned by this service. */
const knowledgeDocSchema = new mongoose.Schema<KnowledgeDoc>(
  {
    key: String,
    lang: { type: String, default: "en" },
    title: { type: String, required: true },
    content: { type: String, required: true },
    tags: [String],
    embedding: { type: [Number], default: undefined, select: false },
    embedding_model: String,
  },
  { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } },
);
// One copy per (key, language); hand-added docs without a key are not constrained.
// Unique also keeps several AI-service replicas from seeding duplicates at the same time.
knowledgeDocSchema.index({ key: 1, lang: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });
export const KnowledgeDocModel = mongoose.model("KnowledgeDocument", knowledgeDocSchema);

/** NLP output per review/complaint. Owned by this service; never mutates the review itself. */
const reviewAnalysisSchema = new mongoose.Schema<ReviewAnalysisDoc>(
  {
    source_id: { type: String, required: true },
    source: { type: String, enum: ["review", "complaint"], required: true },
    worker_id: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    sentiment: { type: String, enum: ["positive", "neutral", "negative"], required: true },
    category: { type: String, required: true },
    severity: { type: Number, min: 0, max: 1, required: true },
    summary: { type: String, required: true },
    method: String,
    confidence: Number,
    escalate: { type: Boolean, default: false },
    guard: { type: String, default: null },
    ml: mongoose.Schema.Types.Mixed,
    fraud_score: { type: Number, default: null },
    suspected_fake: { type: Boolean, default: false, index: true },
    fraud_reasons: [String],
  },
  { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } },
);
reviewAnalysisSchema.index({ source: 1, source_id: 1 }, { unique: true });
export const ReviewAnalysisModel = mongoose.model("ReviewAnalysis", reviewAnalysisSchema);

/*
 * Read-mostly mirrors of collections owned by the main API (same MongoDB). Only the fields
 * this service reads are declared; `strict: false` keeps the main API's other fields intact.
 */
const opts = { strict: false, timestamps: false } as const;

export const ReviewModel = mongoose.model(
  "Review",
  new mongoose.Schema(
    {
      booking_id: mongoose.Schema.Types.ObjectId,
      household_id: mongoose.Schema.Types.ObjectId,
      worker_id: mongoose.Schema.Types.ObjectId,
      rating: Number,
      comment: String,
      created_at: Date,
    },
    opts,
  ),
);

export const BookingModel = mongoose.model(
  "Booking",
  new mongoose.Schema(
    {
      household_id: mongoose.Schema.Types.ObjectId,
      worker_id: mongoose.Schema.Types.ObjectId,
      service_type: String,
      status: String,
      hourly_rate: Number,
      created_at: Date,
    },
    opts,
  ),
);

export const UserModel = mongoose.model(
  "User",
  new mongoose.Schema({ full_name: String, role: String, created_at: Date }, opts),
);

/** The AI service fills in the ML analysis on complaints (category / severity / priority). */
export const ComplaintModel = mongoose.model(
  "Complaint",
  new mongoose.Schema(
    {
      worker_id: mongoose.Schema.Types.ObjectId,
      category: String,
      sentiment: String,
      priority: String,
      severity: Number,
      escalated: Boolean,
      analysis_summary: String,
    },
    opts,
  ),
);

/** Implicit feedback logged by the main API (see src/models/interaction-model.js there). */
export const InteractionModel = mongoose.model(
  "Interaction",
  new mongoose.Schema(
    {
      household_id: mongoose.Schema.Types.ObjectId,
      worker_id: mongoose.Schema.Types.ObjectId,
      type: String,
      source: String,
      position: Number,
      value: Number,
      request_id: String,
      created_at: Date,
    },
    opts,
  ),
);
