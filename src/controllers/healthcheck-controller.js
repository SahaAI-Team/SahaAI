import { hostname } from "node:os";
import mongoose from "mongoose";
import { APIresponse } from "../utils/api-response.js";

// `instance` shows which replica answered — handy to see the load balancer spreading requests.
const healthcheck = (req, res) => {
  const db = ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] ?? "unknown";
  res.status(db === "connected" ? 200 : 503).json(
    new APIresponse(db === "connected" ? 200 : 503, { message: "Server running", instance: hostname(), database: db, uptime_s: Math.round(process.uptime()) }),
  );
};

export default healthcheck;
