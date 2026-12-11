# CONCEPT: [System Design] Immutable Static Frontend Bundle with Runtime Reverse Proxy
# Compiling the React + TypeScript bundle in Node and serving static assets via unprivileged
# Nginx keeps the final image tiny and secure, while a startup script wires /api/ proxying
# only when BACKEND_ORIGIN is provided (Docker Compose) or serves static SPA only (Cloud Run).

FROM node:24-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

COPY . .
RUN npm run build


FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

COPY --from=builder /app/dist /usr/share/nginx/html
COPY --chmod=755 docker/25-render-nginx-config.sh /docker-entrypoint.d/25-render-nginx-config.sh

ENV PORT=8080 \
    BACKEND_ORIGIN="" \
    CSP_CONNECT_ORIGIN=""

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-8080}/health" || exit 1
