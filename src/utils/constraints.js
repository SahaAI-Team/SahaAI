import mongoose from "mongoose";

// Single source of truth for values the API accepts (mirrors the Mongoose enums).
export const SERVICE_TYPES = ["maid", "cook", "babysitter", "caregiver", "driver"];
export const SCHEDULE_TYPES = ["one_time", "recurring", "hourly"];
export const FREQUENCIES = ["daily", "weekly", "monthly"];
export const LANGUAGES = ["en", "hi", "mr"];
export const COMPLAINT_STATUSES = ["open", "reviewing", "resolved"];

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MIN_PASSWORD_LENGTH = 6;

export const isObjectId = (v) => typeof v === "string" && mongoose.isValidObjectId(v) && /^[0-9a-f]{24}$/i.test(v);

// Escape user input before putting it into a RegExp (search filters)
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const isValidDate = (v) => v !== undefined && v !== null && v !== "" && !Number.isNaN(new Date(v).getTime());
