import mongoose from "mongoose";
import { escapeRegex } from "../utils/constraints.js";

/**
 * One profile per user with role = 'worker'. This is the record the
 * Intelligent Worker Recommendation Engine will eventually turn into
 * sentence embeddings (skills + bio + service_type) for matching.
 */
const workerProfileSchema = new mongoose.Schema(
  {
    user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    service_type: {
      type: String,
      required: true,
      enum: ["maid", "cook", "babysitter", "caregiver", "driver"],
    },
    skills: { type: [String], default: [] },
    bio: { type: String, default: null },
    experience_years: { type: Number, required: true, default: 0, min: 0, max: 80 },
    hourly_rate: { type: Number, default: null, min: 0 },
    city: { type: String, default: null },
    area: { type: String, default: null },
    availability: { type: mongoose.Schema.Types.Mixed, default: {} },
    is_verified: { type: Boolean, required: true, default: false },
    reliability_score: { type: Number, required: true, default: 0 },
    avg_rating: { type: Number, required: true, default: 0 },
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

workerProfileSchema.virtual("id").get(function () {
  return this._id.toHexString();
});

const WorkerProfile = mongoose.model("WorkerProfile", workerProfileSchema);

const createWorkerProfile = async (userId, profile) => {
  const {
    serviceType,
    skills = [],
    bio,
    experienceYears = 0,
    hourlyRate,
    city,
    area,
    availability = {},
  } = profile;

  const doc = await WorkerProfile.create({
    user_id: userId,
    service_type: serviceType,
    skills,
    bio: bio || null,
    experience_years: experienceYears,
    hourly_rate: hourlyRate || null,
    city: city || null,
    area: area || null,
    availability,
  });
  return doc.toObject();
};

const findWorkerProfileByUserId = async (userId) => {
  if (!mongoose.isValidObjectId(userId)) return null;
  const doc = await WorkerProfile.findOne({ user_id: userId });
  return doc ? doc.toObject() : null;
};

// Flattens the populated user_id (full_name/email/phone) onto the profile
// object, mirroring the old `wp.*, u.full_name, u.email, u.phone` SQL join.
const flattenWithUser = (doc) => {
  if (!doc) return null;
  const obj = doc.toObject();
  const populatedUser = doc.user_id && doc.user_id._id ? doc.user_id : null;

  if (populatedUser) {
    obj.user_id = populatedUser._id.toHexString();
    obj.full_name = populatedUser.full_name;
    obj.email = populatedUser.email;
    obj.phone = populatedUser.phone;
  }
  return obj;
};

const findWorkerProfileById = async (id) => {
  if (!mongoose.isValidObjectId(id)) return null;
  const doc = await WorkerProfile.findById(id).populate(
    "user_id",
    "full_name email phone",
  );
  return flattenWithUser(doc);
};

const updateWorkerProfile = async (userId, updates) => {
  const allowed = [
    "service_type",
    "skills",
    "bio",
    "experience_years",
    "hourly_rate",
    "city",
    "area",
    "availability",
  ];
  const setFields = {};
  for (const [key, value] of Object.entries(updates)) {
    if (allowed.includes(key)) setFields[key] = value;
  }

  if (Object.keys(setFields).length === 0) {
    return findWorkerProfileByUserId(userId);
  }

  const doc = await WorkerProfile.findOneAndUpdate(
    { user_id: userId },
    { $set: setFields },
    { new: true, runValidators: true }, // enforce enum/min on updates too
  );
  return doc ? doc.toObject() : null;
};

// Simple filterable search — the precursor to the embeddings-based matcher
const searchWorkerProfiles = async ({
  serviceType,
  city,
  minExperience,
  maxHourlyRate,
} = {}) => {
  const filter = {};

  if (serviceType) filter.service_type = serviceType;
  if (city) filter.city = { $regex: escapeRegex(city.trim()), $options: "i" }; // ILIKE equivalent (input escaped)
  if (Number.isFinite(minExperience)) filter.experience_years = { $gte: minExperience };
  if (Number.isFinite(maxHourlyRate)) filter.hourly_rate = { $lte: maxHourlyRate };

  const docs = await WorkerProfile.find(filter)
    .populate("user_id", "full_name email phone")
    .sort({ reliability_score: -1, avg_rating: -1 });

  return docs.map(flattenWithUser);
};

export {
  WorkerProfile,
  createWorkerProfile,
  findWorkerProfileByUserId,
  findWorkerProfileById,
  updateWorkerProfile,
  searchWorkerProfiles,
};
