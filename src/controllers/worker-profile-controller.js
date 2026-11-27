import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { reindexWorker } from "../utils/ai-client.js";
import { SERVICE_TYPES as VALID_SERVICE_TYPES } from "../utils/constraints.js";
import { normalizeAvailability } from "../utils/schedule.js";

const checkedAvailability = (raw) => {
  try {
    return normalizeAvailability(raw);
  } catch (err) {
    throw new APIerror(400, err.message);
  }
};
import {
  createWorkerProfile,
  findWorkerProfileByUserId,
  findWorkerProfileById,
  updateWorkerProfile,
  searchWorkerProfiles,
} from "../models/worker-profile-model.js";

const toNumberOrNull = (v, field) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new APIerror(400, `${field} must be a non-negative number`);
  return n;
};

const normalizeSkills = (skills) => {
  if (skills === undefined) return undefined;
  const list = Array.isArray(skills) ? skills : String(skills).split(",");
  return list.map((s) => String(s).trim()).filter(Boolean).slice(0, 30);
};

// POST /api/v1/workers/profile  (worker only)
const createMyWorkerProfile = asyncHandler(async (req, res) => {
  const { serviceType, skills, bio, experienceYears, hourlyRate, city, area, availability } =
    req.body ?? {};

  if (!serviceType || !VALID_SERVICE_TYPES.includes(serviceType)) {
    throw new APIerror(
      400,
      `serviceType must be one of: ${VALID_SERVICE_TYPES.join(", ")}`,
    );
  }

  const existing = await findWorkerProfileByUserId(req.user.id);
  if (existing) {
    throw new APIerror(409, "Worker profile already exists — use update instead");
  }

  const profile = await createWorkerProfile(req.user.id, {
    serviceType,
    skills: normalizeSkills(skills),
    bio,
    experienceYears: toNumberOrNull(experienceYears, "experienceYears") ?? 0,
    hourlyRate: toNumberOrNull(hourlyRate, "hourlyRate"),
    city,
    area,
    availability: checkedAvailability(availability) ?? {},
  });

  reindexWorker(req.user.id);

  return res
    .status(201)
    .json(new APIresponse(201, profile, "Worker profile created"));
});

// PATCH /api/v1/workers/profile  (worker only)
const updateMyWorkerProfile = asyncHandler(async (req, res) => {
  const existing = await findWorkerProfileByUserId(req.user.id);
  if (!existing) {
    throw new APIerror(404, "Worker profile not found — create one first");
  }

  const updates = { ...req.body };
  if (updates.serviceType !== undefined && !VALID_SERVICE_TYPES.includes(updates.serviceType)) {
    throw new APIerror(400, `serviceType must be one of: ${VALID_SERVICE_TYPES.join(", ")}`);
  }
  if (updates.skills !== undefined) updates.skills = normalizeSkills(updates.skills);
  if (updates.availability !== undefined) updates.availability = checkedAvailability(updates.availability);
  if (updates.serviceType) {
    updates.service_type = updates.serviceType;
    delete updates.serviceType;
  }
  if (updates.experienceYears !== undefined) {
    updates.experience_years = toNumberOrNull(updates.experienceYears, "experienceYears") ?? 0;
    delete updates.experienceYears;
  }
  if (updates.hourlyRate !== undefined) {
    updates.hourly_rate = toNumberOrNull(updates.hourlyRate, "hourlyRate");
    delete updates.hourlyRate;
  }

  const updated = await updateWorkerProfile(req.user.id, updates);
  reindexWorker(req.user.id);
  return res
    .status(200)
    .json(new APIresponse(200, updated, "Worker profile updated"));
});

// GET /api/v1/workers/me  (worker only)
const getMyWorkerProfile = asyncHandler(async (req, res) => {
  const profile = await findWorkerProfileByUserId(req.user.id);
  if (!profile) {
    throw new APIerror(404, "Worker profile not found");
  }
  return res.status(200).json(new APIresponse(200, profile));
});

// GET /api/v1/workers/:id  (public)
const getWorkerProfile = asyncHandler(async (req, res) => {
  const profile = await findWorkerProfileById(req.params.id);
  if (!profile) {
    throw new APIerror(404, "Worker not found");
  }
  return res.status(200).json(new APIresponse(200, profile));
});

// GET /api/v1/workers?serviceType=&city=&minExperience=&maxHourlyRate=  (public)
const listWorkers = asyncHandler(async (req, res) => {
  const { serviceType, city, minExperience, maxHourlyRate } = req.query;
  if (serviceType && !VALID_SERVICE_TYPES.includes(serviceType)) {
    throw new APIerror(400, `serviceType must be one of: ${VALID_SERVICE_TYPES.join(", ")}`);
  }

  const workers = await searchWorkerProfiles({
    serviceType,
    city: typeof city === "string" ? city : undefined,
    minExperience: minExperience ? Number(minExperience) : undefined,
    maxHourlyRate: maxHourlyRate ? Number(maxHourlyRate) : undefined,
  });

  return res
    .status(200)
    .json(new APIresponse(200, workers, `${workers.length} worker(s) found`));
});

export {
  createMyWorkerProfile,
  updateMyWorkerProfile,
  getMyWorkerProfile,
  getWorkerProfile,
  listWorkers,
};
