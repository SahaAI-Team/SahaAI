# AI service (RAG, chat, NLP, trust & safety, recommendations).
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

FROM node:22-slim
# slim (glibc), not alpine: onnxruntime-node, used by the local embedding model, needs glibc
WORKDIR /app
ENV NODE_ENV=production MODELS_DIR=/app/models
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build /app/dist ./dist
# exported ML models (trust & safety, recommender); retrained files can be mounted over this
COPY models ./models
# the embedding model downloads once into this folder; mount a volume to keep it between restarts
RUN mkdir -p /app/node_modules/@huggingface/transformers/.cache && chown -R node:node /app/node_modules/@huggingface/transformers/.cache
USER node
EXPOSE 4100
HEALTHCHECK --interval=15s --timeout=3s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4100/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
