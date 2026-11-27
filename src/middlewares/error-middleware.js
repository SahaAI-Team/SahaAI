import { APIerror } from "../utils/api-error.js";

// Turns database / parser errors into the right 4xx instead of a generic 500.
const normalize = (err) => {
  if (err instanceof APIerror) return err;

  // Mongoose: a value couldn't be cast (bad ObjectId, invalid date, non-number, ...)
  if (err?.name === "CastError") {
    return new APIerror(400, `Invalid value for ${err.path}`, [], err.stack);
  }
  // Mongoose: schema validation (enum, min/max, required, ...)
  if (err?.name === "ValidationError") {
    const errors = Object.values(err.errors || {}).map((e) => ({ field: e.path, message: e.message }));
    const first = errors[0];
    return new APIerror(
      400,
      first ? `Invalid ${first.field}: ${first.message}` : "Validation failed",
      errors,
      err.stack,
    );
  }
  // MongoDB duplicate key (unique index)
  if (err?.code === 11000) {
    const field = Object.keys(err.keyValue || err.keyPattern || {})[0];
    return new APIerror(409, field ? `A record with this ${field} already exists` : "Duplicate record", [], err.stack);
  }
  // express.json(): malformed JSON / body too large
  if (err?.type === "entity.parse.failed") return new APIerror(400, "Request body is not valid JSON", [], err.stack);
  if (err?.type === "entity.too.large") return new APIerror(413, "Request body is too large", [], err.stack);

  const statusCode = err?.statusCode || err?.status || 500;
  return new APIerror(statusCode, err?.message || "Something went wrong", err?.errors || [], err?.stack);
};

// Keep as last app.use() so it catches everything asyncHandler forwards via next(err)
// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  const error = normalize(err);
  if (error.statusCode >= 500) console.error("❌", req.method, req.originalUrl, err);

  const response = {
    success: false,
    message: error.statusCode >= 500 && process.env.NODE_ENV === "production" ? "Something went wrong" : error.message,
    errors: error.errors,
    data: error.data,
    ...(process.env.NODE_ENV === "development" ? { stack: error.stack } : {}),
  };

  return res.status(error.statusCode).json(response);
};

export { errorHandler };
