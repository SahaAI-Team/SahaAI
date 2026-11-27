import { randomBytes } from "node:crypto";

/**
 * Wraps untrusted content (retrieved documents, tool results, review text) so the model
 * treats it as data. The boundary carries a per-request random nonce, so text inside the
 * data cannot forge a closing delimiter; delimiter-like sequences are also stripped.
 */
export interface DataBoundary {
  nonce: string;
  wrap(label: string, content: string): string;
}

export const createBoundary = (nonce = randomBytes(8).toString("hex")): DataBoundary => ({
  nonce,
  wrap(label, content) {
    const safeLabel = label.replace(/[^\w.-]/g, "_");
    const body = content.replaceAll(nonce, "").replace(/<<<|>>>/g, "");
    return `<<<DATA:${safeLabel}:${nonce}>>>\n${body}\n<<<END_DATA:${nonce}>>>`;
  },
});
