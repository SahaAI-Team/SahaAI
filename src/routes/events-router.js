import { Router } from "express";
import { verifyJWT, authorizeRoles } from "../middlewares/auth-middleware.js";
import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { logInteraction } from "../models/interaction-model.js";

const router = Router();

// Only these come from the client; book/complete/cancel/review are logged server-side
// where they actually happen, so they can't be faked from the browser.
const CLIENT_TYPES = ["impression", "click", "like", "dislike"];

// POST /api/v1/events  { events: [{ workerId, type, source, position, requestId }] }  (household)
router.post(
  "/",
  verifyJWT,
  authorizeRoles("household"),
  asyncHandler(async (req, res) => {
    const events = req.body?.events;
    if (!Array.isArray(events) || events.length === 0 || events.length > 50) {
      throw new APIerror(400, "events must be a list of 1 to 50 items");
    }
    let accepted = 0;
    for (const e of events) {
      if (!e || !CLIENT_TYPES.includes(e.type)) continue;
      logInteraction({
        householdId: req.user.id,
        workerId: e.workerId,
        type: e.type,
        source: e.source,
        position: Number(e.position),
        requestId: e.requestId,
      });
      accepted++;
    }
    return res.status(202).json(new APIresponse(202, { accepted }));
  }),
);

export default router;
