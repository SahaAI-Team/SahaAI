import { Router } from "express";
import {
  createBookingRequest,
  listMyBookings,
  getBooking,
  updateBookingStatusHandler,
  getWorkerBusySlots,
} from "../controllers/booking-controller.js";
import {
  getAttendance,
  markAttendance,
  requestAttendance,
  respondToRequest,
  listPendingRequests,
} from "../controllers/attendance-controller.js";
import { getBookingSalary, updatePayTerms } from "../controllers/salary-controller.js";
import { verifyJWT, authorizeRoles } from "../middlewares/auth-middleware.js";

const router = Router();

router.use(verifyJWT); // every booking route requires a logged-in user

router.route("/").post(authorizeRoles("household"), createBookingRequest);
router.route("/my").get(listMyBookings);
router.route("/worker/:workerId/busy").get(getWorkerBusySlots); // must stay before /:id

// Attendance — only the owner (household) marks it; the worker can request a day
router
  .route("/attendance/requests")
  .get(authorizeRoles("household"), listPendingRequests); // must stay before /:id
router
  .route("/:id/attendance")
  .get(getAttendance)
  .put(authorizeRoles("household"), markAttendance);
router
  .route("/:id/attendance/request")
  .post(authorizeRoles("worker"), requestAttendance);
router
  .route("/:id/attendance/:date/request")
  .patch(authorizeRoles("household"), respondToRequest);

// Salary: live calculation from attendance + agreed pay terms
router.route("/:id/salary").get(getBookingSalary);
router.route("/:id/pay-terms").patch(authorizeRoles("household"), updatePayTerms);

router.route("/:id").get(getBooking);
router.route("/:id/status").patch(updateBookingStatusHandler);

export default router;
