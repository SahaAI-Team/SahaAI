import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { HttpError } from "../errors.js";
import { ROLES, type Role } from "../chat/guardrails/permissions.js";

export interface AuthUser {
  id: string;
  role: Role;
  token: string; // forwarded to the gateway so downstream APIs enforce their own authz too
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const claimsSchema = z.object({ id: z.string().min(1), role: z.enum(ROLES as [Role, ...Role[]]) });

/** Verifies the same access token the main API issues (payload: { id, email, role }). */
export const authenticate =
  (secret: string) => (req: Request, _res: Response, next: NextFunction) => {
    const header = req.header("Authorization");
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token) return next(new HttpError(401, "Unauthorized", "unauthorized"));
    try {
      const claims = claimsSchema.parse(jwt.verify(token, secret, { algorithms: ["HS256"] }));
      req.user = { id: claims.id, role: claims.role, token };
      next();
    } catch {
      next(new HttpError(401, "Invalid or expired token", "unauthorized"));
    }
  };

/** Service-to-service auth for /internal/* and /ai/nlp/analyze. */
export const requireInternalToken =
  (expected: string) => (req: Request, _res: Response, next: NextFunction) => {
    const got = Buffer.from(req.header("x-internal-token") ?? "");
    const want = Buffer.from(expected);
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      return next(new HttpError(401, "Unauthorized", "unauthorized"));
    }
    next();
  };
