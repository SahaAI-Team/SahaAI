import jwt from "jsonwebtoken";
import { APIerror } from "../utils/api-error.js";
import { asyncHandler } from "../utils/async-handler.js";
import { findUserById } from "../models/user-model.js";

const verifyJWT = asyncHandler(async (req, res, next) => {
  const token =
    req.cookies?.accessToken ||
    req.header("Authorization")?.replace("Bearer ", "");

  if (!token) {
    throw new APIerror(401, "Unauthorized request");
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);
  } catch (error) {
    throw new APIerror(401, "Invalid or expired access token");
  }

  const user = await findUserById(decoded.id);
  if (!user) {
    throw new APIerror(401, "User no longer exists");
  }

  delete user.password;
  delete user.refresh_token;
  req.user = user;
  next();
});

// Restrict a route to one or more roles, e.g. authorizeRoles("admin")
const authorizeRoles = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new APIerror(403, "You do not have permission for this action");
    }
    next();
  };
};

export { verifyJWT, authorizeRoles };
