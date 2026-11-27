import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";

const generateAccessToken = (user) => {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    process.env.ACCESS_TOKEN_SECRET,
    { expiresIn: process.env.ACCESS_TOKEN_EXPIRY || "1d" },
  );
};

const generateRefreshToken = (user) => {
  // jwtid makes every refresh token unique, so rotation always invalidates the previous one
  // (two tokens signed in the same second would otherwise be byte-identical).
  return jwt.sign({ id: user.id }, process.env.REFRESH_TOKEN_SECRET, {
    expiresIn: process.env.REFRESH_TOKEN_EXPIRY || "10d",
    jwtid: randomUUID(),
  });
};

export { generateAccessToken, generateRefreshToken };
