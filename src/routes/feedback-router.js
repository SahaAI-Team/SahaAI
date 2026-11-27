import { Router } from "express";
import {
  getComplaintsQueue,
  submitReview,
  getWorkerReviews,
  fileComplaint,
  listMyComplaints,
  getComplaintsAgainstWorker,
  setComplaintStatus,
} from "../controllers/feedback-controller.js";
import { verifyJWT, authorizeRoles } from "../middlewares/auth-middleware.js";

const router = Router();

// Reviews
router.route("/reviews").post(verifyJWT, authorizeRoles("household"), submitReview);
router.route("/reviews/worker/:workerId").get(getWorkerReviews);

// Complaints
router
  .route("/complaints")
  .get(verifyJWT, authorizeRoles("admin"), getComplaintsQueue)
  .post(verifyJWT, authorizeRoles("household"), fileComplaint);
router.route("/complaints/my").get(verifyJWT, listMyComplaints);
router
  .route("/complaints/worker/:workerId")
  .get(verifyJWT, getComplaintsAgainstWorker);
router
  .route("/complaints/:id/status")
  .patch(verifyJWT, authorizeRoles("admin"), setComplaintStatus);

export default router;
