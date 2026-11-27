import { Router } from "express";
import {
  createMyWorkerProfile,
  updateMyWorkerProfile,
  getMyWorkerProfile,
  getWorkerProfile,
  listWorkers,
} from "../controllers/worker-profile-controller.js";
import { verifyJWT, authorizeRoles } from "../middlewares/auth-middleware.js";

const router = Router();

// Public — browse/search workers
router.route("/").get(listWorkers);

// Worker-only — manage own profile (must come before the dynamic /:id route)
router
  .route("/profile")
  .post(verifyJWT, authorizeRoles("worker"), createMyWorkerProfile)
  .patch(verifyJWT, authorizeRoles("worker"), updateMyWorkerProfile);

router
  .route("/me/profile")
  .get(verifyJWT, authorizeRoles("worker"), getMyWorkerProfile);

router.route("/:id").get(getWorkerProfile);

export default router;
