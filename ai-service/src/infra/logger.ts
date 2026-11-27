import { maskPii } from "../chat/guardrails/pii.js";

export interface Logger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
  error(msg: string, meta?: unknown): void;
}

const emit = (level: string, msg: string, meta?: unknown) => {
  const line = maskPii(JSON.stringify({ level, msg, ...(meta ? { meta } : {}) }));
  (level === "error" ? console.error : console.log)(line);
};

/** All log lines pass through PII masking. */
export const logger: Logger = {
  info: (m, x) => emit("info", m, x),
  warn: (m, x) => emit("warn", m, x),
  error: (m, x) => emit("error", m, x),
};
export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
