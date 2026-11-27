import mongoose from "mongoose";

/**
 * Users collection backing the SahaAI auth module.
 * role distinguishes the three account types the platform serves:
 *  - "household"  : families / students / professionals hiring workers
 *  - "worker"     : maids, cooks, babysitters, caregivers, drivers
 *  - "admin"      : platform / society administrators
 *
 * Field names are kept snake_case (full_name, refresh_token, is_verified, ...)
 * to match the shape the rest of the app (controllers, token utils) already
 * expects from the old Postgres rows.
 */
const userSchema = new mongoose.Schema(
  {
    full_name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: { type: String, default: null },
    password: { type: String, required: true },
    role: {
      type: String,
      required: true,
      enum: ["household", "worker", "admin"],
      default: "household",
    },
    // UI + assistant language: en (English), hi (Hindi), mr (Marathi)
    preferred_language: { type: String, enum: ["en", "hi", "mr"], default: "en" },
    refresh_token: { type: String, default: null },
    is_verified: { type: Boolean, required: true, default: false },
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

// Mirrors the old UUID `id` column so the rest of the app (which reads
// user.id / req.user.id everywhere) doesn't need to change.
userSchema.virtual("id").get(function () {
  return this._id.toHexString();
});

const User = mongoose.model("User", userSchema);

const findUserByEmail = async (email) => {
  const user = await User.findOne({ email });
  return user ? user.toObject() : null;
};

const findUserById = async (id) => {
  if (!mongoose.isValidObjectId(id)) return null;
  const user = await User.findById(id);
  return user ? user.toObject() : null;
};

const createUser = async ({ fullName, email, phone, password, role, language }) => {
  const user = await User.create({
    full_name: fullName,
    email,
    phone: phone || null,
    password,
    role: role || "household",
    preferred_language: language || "en",
  });

  // Mirrors the old `RETURNING id, full_name, email, phone, role, is_verified, created_at`
  const { password: _password, refresh_token: _refreshToken, ...safeUser } =
    user.toObject();
  return safeUser;
};

const setPreferredLanguage = async (userId, language) => {
  const user = await User.findByIdAndUpdate(userId, { preferred_language: language }, { new: true, runValidators: true });
  if (!user) return null;
  const { password: _p, refresh_token: _r, ...safeUser } = user.toObject();
  return safeUser;
};

const setRefreshToken = async (userId, refreshToken) => {
  await User.findByIdAndUpdate(userId, { refresh_token: refreshToken });
};

const clearRefreshToken = async (userId) => {
  await User.findByIdAndUpdate(userId, { refresh_token: null });
};

export {
  User,
  findUserByEmail,
  findUserById,
  createUser,
  setPreferredLanguage,
  setRefreshToken,
  clearRefreshToken,
};
