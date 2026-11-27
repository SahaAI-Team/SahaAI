import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import healthcheckRoutes from "./routes/healthcheck-router.js";
import authRoutes from "./routes/auth-router.js";
import workerRoutes from "./routes/worker-router.js";
import bookingRoutes from "./routes/booking-router.js";
import feedbackRoutes from "./routes/feedback-router.js";
import aiRoutes from "./routes/ai-router.js";
import eventsRoutes from "./routes/events-router.js";
import paymentRoutes from "./routes/payment-router.js";
import salaryRoutes from "./routes/salary-router.js";
import walletRoutes from "./routes/wallet-router.js";
import { razorpayWebhook } from "./controllers/payment-controller.js";
import { errorHandler } from "./middlewares/error-middleware.js";

const app = express();
// Behind the nginx load balancer: trust its X-Forwarded-* headers (client IP, https)
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 1));

app.use(
  cors({
    // credentials:true is incompatible with a literal "*" origin, so allow the configured list
    // Android app origins (Capacitor) are allowed too: https://localhost and capacitor://localhost
    // The Android app's own origins are always allowed, even when CORS_ORIGIN lists only web origins.
    origin: [
      ...new Set([
        ...(process.env.CORS_ORIGIN || "http://localhost:5173").split(",").map((o) => o.trim()).filter(Boolean),
        "https://localhost",
        "capacitor://localhost",
      ]),
    ],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type"],
  }),
);

// Razorpay webhook: needs the raw body for signature verification, so it's mounted before express.json()
app.post("/api/v1/payments/webhook", express.raw({ type: "*/*", limit: "1mb" }), razorpayWebhook);

app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: true, limit: "16kb" }));
app.use(cookieParser());

app.get("/", (req, res) => {
  res.send("Welcome");
});

// Routes
app.use("/api/v1/healthcheck", healthcheckRoutes);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/workers", workerRoutes);
app.use("/api/v1/bookings", bookingRoutes);
app.use("/api/v1/ai", aiRoutes);
app.use("/api/v1/events", eventsRoutes);
app.use("/api/v1/payments", paymentRoutes);
app.use("/api/v1/wallet", walletRoutes);
app.use("/api/v1", salaryRoutes); // exposes /salary/summary and /live
app.use("/api/v1", feedbackRoutes); // exposes /reviews/* and /complaints/*

// Unknown routes -> JSON 404 (instead of Express's HTML "Cannot GET")
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}`, errors: [], data: null });
});

// Keep last: catches errors forwarded via next(err) from asyncHandler
app.use(errorHandler);

export default app;
