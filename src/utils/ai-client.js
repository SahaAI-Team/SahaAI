/**
 * Thin client for the SahaAI AI service (RAG, chatbot, NLP).
 * Everything here is best-effort: if the AI service is down the main app keeps
 * working, so callers must never await these on a request's critical path.
 */
const baseUrl = () => process.env.AI_SERVICE_URL || "http://localhost:4100";
const internalHeaders = () => ({
  "Content-Type": "application/json",
  "x-internal-token": process.env.INTERNAL_SERVICE_TOKEN || "",
});

const post = (path, body) =>
  fetch(new URL(path, baseUrl()), {
    method: "POST",
    headers: internalHeaders(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  }).catch((err) => {
    console.warn(`⚠️  AI service call ${path} failed: ${err.message}`);
  });

// Sentiment/category/severity analysis of a review or complaint (runs async in the AI service)
// Reviews are always sent (even without a comment) so the fake-review check sees every rating.
const analyzeText = ({ source, sourceId, workerId, text, rating }) => {
  if (!text?.trim() && source !== "review") return;
  void post("/ai/nlp/analyze", {
    source,
    sourceId: String(sourceId),
    workerId: String(workerId),
    text: (text ?? "").trim().slice(0, 4000),
    ...(rating ? { rating: Math.round(Number(rating)) } : {}),
  });
};

// Re-embeds a worker profile so it's immediately searchable by the RAG
const reindexWorker = (userId) => {
  void post("/internal/rag/reindex-worker", { userId: String(userId) });
};

const aiServiceUrl = baseUrl;

export { analyzeText, reindexWorker, aiServiceUrl };
