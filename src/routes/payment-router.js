import { Router } from "express";
import {
  getPaymentConfig,
  createPaymentOrder,
  createTopupOrder,
  payFromWalletHandler,
  verifyPayment,
  markPaymentFailed,
  recordCashPayment,
  listBookingPayments,
  listMyPayments,
} from "../controllers/payment-controller.js";
import { verifyJWT, authorizeRoles } from "../middlewares/auth-middleware.js";

// NOTE: POST /api/v1/payments/webhook is mounted in app.js *before* express.json(),
// because Razorpay's signature is computed over the raw request body.
const router = Router();
router.use(verifyJWT);

router.get("/config", getPaymentConfig);
router.get("/my", listMyPayments);
router.get("/booking/:bookingId", listBookingPayments);
router.post("/order", authorizeRoles("household"), createPaymentOrder);
router.post("/verify", authorizeRoles("household"), verifyPayment);
router.post("/topup/order", authorizeRoles("household"), createTopupOrder);
router.post("/wallet", authorizeRoles("household"), payFromWalletHandler);
router.post("/cash", authorizeRoles("household"), recordCashPayment);
router.post("/:id/failed", authorizeRoles("household"), markPaymentFailed);

export default router;
