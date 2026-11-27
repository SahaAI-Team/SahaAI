# Load balancer + static frontend in one image:
#   1) build the React app, 2) serve it from nginx, which also balances /api across replicas.
FROM node:22-alpine AS web
WORKDIR /web
COPY sahaai-frontend/package*.json ./
RUN npm install --no-audit --no-fund
COPY sahaai-frontend ./
# same-origin API: the browser talks to nginx, nginx talks to the API replicas
ARG VITE_API_URL=/api/v1
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/nginx/nginx.conf /etc/nginx/nginx.conf
COPY deploy/nginx/proxy_common.conf /etc/nginx/proxy_common.conf
COPY --from=web /web/dist /usr/share/nginx/html
EXPOSE 80
