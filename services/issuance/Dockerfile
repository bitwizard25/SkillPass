# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY services/issuance/package.json services/issuance/
RUN pnpm install --frozen-lockfile --filter @skillpass/issuance...

FROM deps AS build
COPY packages/contracts packages/contracts
COPY services/issuance services/issuance
RUN pnpm --filter @skillpass/contracts build \
  && pnpm --filter @skillpass/issuance build

FROM node:22-bookworm-slim AS runtime
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate \
  && apt-get update && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
ENV CERT_STORAGE_DIR=/storage/certs
COPY --from=build /app /app
WORKDIR /app/services/issuance
RUN mkdir -p /storage/certs
EXPOSE 4002
HEALTHCHECK --interval=10s --timeout=5s --retries=12 --start-period=40s \
  CMD curl -fsS http://127.0.0.1:4002/health || exit 1
CMD ["sh", "-c", "mkdir -p \"${CERT_STORAGE_DIR:-/storage/certs}\" && node dist/migrate.js && exec node dist/index.js"]
