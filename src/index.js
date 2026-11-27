import "dotenv/config"; // must be first: other imports (db connection) read env vars at module load time
import app from "./app.js";
import { connectDB } from "./db/db-connect.js";
import { startDailySalaryJob } from "./jobs/daily-salary.js";
import { startChangeStreams } from "./utils/live.js";
import { razorpayEnabled, razorpayTestMode, webhookConfigured } from "./utils/razorpay.js";

const port = process.env.PORT || 3000;

const startServer = async () => {
  try {
    await connectDB();
    // Mongoose creates collections/indexes from the schemas on demand —
    // no manual "CREATE TABLE" step needed like the old Postgres setup.

    app.listen(port, () => {
      console.log(`✅ Server is running on port ${port}`);
      console.log(
        razorpayEnabled()
          ? `💳 Razorpay ${razorpayTestMode() ? "TEST" : "LIVE"} mode${webhookConfigured() ? " (webhook on)" : " (no webhook secret: checkout verification only)"}`
          : "💳 Razorpay not configured (RAZORPAY_KEY_ID/SECRET): online payments off, cash payments still work",
      );
    });
    startDailySalaryJob(); // salary roll-over at midnight (APP_TIMEZONE)
    void startChangeStreams(); // cross-replica live updates (LIVE_CHANGE_STREAMS=true)
  } catch (error) {
    console.error("❌ Failed to start server:", error.message);
    process.exit(1);
  }
};

startServer();
