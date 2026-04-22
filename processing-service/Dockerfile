# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Copy workspace-level package files (needed for the monorepo shared package)
COPY package.json package-lock.json tsconfig.json ./

# Copy shared package
COPY shared/ ./shared/

# Copy processing service source
COPY processing-service/package.json ./processing-service/
COPY processing-service/tsconfig.json ./processing-service/
COPY processing-service/src/ ./processing-service/src/

# Install all dependencies (including dev deps needed for build)
RUN npm install --workspace=shared --workspace=processing-service

# Build shared package first, then processing service
RUN npm run build --workspace=shared
RUN npm run build --workspace=processing-service

# ── Stage 2: Production image ─────────────────────────────────────────────────
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Copy workspace manifests
COPY package.json package-lock.json ./

# Copy built shared package
COPY --from=builder /app/shared/dist/ ./shared/dist/
COPY shared/package.json ./shared/

# Copy built processing service
COPY --from=builder /app/processing-service/dist/ ./processing-service/dist/
COPY processing-service/package.json ./processing-service/

# Install production dependencies only
RUN npm install --omit=dev --workspace=shared --workspace=processing-service

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser

EXPOSE 3001

CMD ["node", "processing-service/dist/server.js"]
