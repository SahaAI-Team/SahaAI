import { Router } from "express";
import {
  getWallet,
  getDepositQuote,
  savePayoutMethod,
  updateSettings,
  withdraw,
  getPlatform,
} from "../controllers/wallet-controller.js";
import { verifyJWT, authorizeRoles } from "../middlewares/auth-middleware.js";

const router = Router();
router.use(verifyJWT);

router.get("/", authorizeRoles("household", "worker"), getWallet);
router.post("/deposit-quote", authorizeRoles("household"), getDepositQuote);
router.put("/payout-method", authorizeRoles("worker"), savePayoutMethod);
router.patch("/settings", authorizeRoles("worker"), updateSettings);
router.post("/withdraw", authorizeRoles("worker"), withdraw);
router.get("/platform", authorizeRoles("admin"), getPlatform);

export default router;
