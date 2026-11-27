import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { generateAccessToken, generateRefreshToken } from "../utils/token.js";
import { EMAIL_RE, LANGUAGES, MIN_PASSWORD_LENGTH } from "../utils/constraints.js";
import {
  createUser,
  findUserByEmail,
  findUserById,
  setRefreshToken,
  clearRefreshToken,
  setPreferredLanguage,
} from "../models/user-model.js";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
};

const sanitizeUser = (user) => {
  const { password, refresh_token, ...safeUser } = user;
  return safeUser;
};

// POST /api/v1/auth/register
const registerUser = asyncHandler(async (req, res) => {
  const { fullName, email, phone, password, role, language } = req.body ?? {};

  if (typeof fullName !== "string" || typeof email !== "string" || typeof password !== "string" || !fullName?.trim() || !email?.trim() || !password?.trim()) {
    throw new APIerror(400, "Full name, email and password are required");
  }

  if (!EMAIL_RE.test(email.trim())) {
    throw new APIerror(400, "Please enter a valid email address");
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new APIerror(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  if (language !== undefined && !LANGUAGES.includes(language)) {
    throw new APIerror(400, `language must be one of: ${LANGUAGES.join(", ")}`);
  }

  // Public signup may only create household/worker accounts (never admin)
  if (role && !["household", "worker"].includes(role)) {
    throw new APIerror(400, "role must be either household or worker");
  }

  const existingUser = await findUserByEmail(email.toLowerCase().trim());
  if (existingUser) {
    throw new APIerror(409, "An account with this email already exists");
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const newUser = await createUser({
    fullName: fullName.trim(),
    email: email.toLowerCase().trim(),
    phone,
    password: hashedPassword,
    role,
    language,
  });

  return res
    .status(201)
    .json(new APIresponse(201, newUser, "Account created successfully"));
});

// POST /api/v1/auth/login
const loginUser = asyncHandler(async (req, res) => {
  const { email, password } = req.body ?? {};

  if (typeof email !== "string" || typeof password !== "string" || !email?.trim() || !password?.trim()) {
    throw new APIerror(400, "Email and password are required");
  }

  const user = await findUserByEmail(email.toLowerCase().trim());
  if (!user) {
    throw new APIerror(401, "Invalid email or password");
  }

  const isPasswordValid = await bcrypt.compare(password, user.password);
  if (!isPasswordValid) {
    throw new APIerror(401, "Invalid email or password");
  }

  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  await setRefreshToken(user.id, refreshToken);

  return res
    .status(200)
    .cookie("accessToken", accessToken, cookieOptions)
    .cookie("refreshToken", refreshToken, cookieOptions)
    .json(
      new APIresponse(
        200,
        { user: sanitizeUser(user), accessToken, refreshToken },
        "Logged in successfully",
      ),
    );
});

// POST /api/v1/auth/logout  (protected — requires verifyJWT)
const logoutUser = asyncHandler(async (req, res) => {
  await clearRefreshToken(req.user.id);

  return res
    .status(200)
    .clearCookie("accessToken", cookieOptions)
    .clearCookie("refreshToken", cookieOptions)
    .json(new APIresponse(200, {}, "Logged out successfully"));
});

// POST /api/v1/auth/refresh-token
const refreshAccessToken = asyncHandler(async (req, res) => {
  const incomingRefreshToken =
    req.cookies?.refreshToken || req.body?.refreshToken;

  if (!incomingRefreshToken) {
    throw new APIerror(401, "Refresh token is missing");
  }

  let decoded;
  try {
    decoded = jwt.verify(
      incomingRefreshToken,
      process.env.REFRESH_TOKEN_SECRET,
    );
  } catch (error) {
    throw new APIerror(401, "Refresh token is invalid or expired");
  }

  const user = await findUserById(decoded.id);
  if (!user || user.refresh_token !== incomingRefreshToken) {
    throw new APIerror(401, "Refresh token is invalid or has been used");
  }

  const accessToken = generateAccessToken(user);
  const newRefreshToken = generateRefreshToken(user);
  await setRefreshToken(user.id, newRefreshToken);

  return res
    .status(200)
    .cookie("accessToken", accessToken, cookieOptions)
    .cookie("refreshToken", newRefreshToken, cookieOptions)
    .json(
      new APIresponse(
        200,
        { accessToken, refreshToken: newRefreshToken },
        "Access token refreshed",
      ),
    );
});

// GET /api/v1/auth/me  (protected — requires verifyJWT)
const getCurrentUser = asyncHandler(async (req, res) => {
  return res
    .status(200)
    .json(new APIresponse(200, req.user, "Current user fetched"));
});

// PATCH /api/v1/auth/me/preferences  { language }  (protected)
const updatePreferences = asyncHandler(async (req, res) => {
  const { language } = req.body ?? {};
  if (!LANGUAGES.includes(language)) {
    throw new APIerror(400, `language must be one of: ${LANGUAGES.join(", ")}`);
  }
  const user = await setPreferredLanguage(req.user.id, language);
  return res.status(200).json(new APIresponse(200, user, "Preferences saved"));
});

export {
  updatePreferences,
  registerUser,
  loginUser,
  logoutUser,
  refreshAccessToken,
  getCurrentUser,
};
