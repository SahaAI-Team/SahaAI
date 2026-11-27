import { Router } from "express";
import { getSalarySummary } from "../controllers/salary-controller.js";
import { verifyJWT, authorizeRoles } from "../middlewares/auth-middleware.js";
import { liveStream } from "../utils/live.js";

// Mounted at /api/v1 next to other routers, so auth is applied per route (a router-level
// verifyJWT here would also catch every other /api/v1/* request that reaches this router).
const router = Router();

// Earnings (worker) / dues (household) across bookings for a month
router.get("/salary/summary", verifyJWT, authorizeRoles("household", "worker"), getSalarySummary);
// Server-Sent Events: pushes "salary changed" for the caller's bookings (attendance, payments, midnight)
router.get("/live", verifyJWT, liveStream);

export default router;
