# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY services/notification/package.json services/notification/
RUN pnpm install --frozen-lockfile --filter @skillpass/notification...

FROM deps AS build
COPY packages/contracts packages/contracts
COPY services/notification services/notification
RUN pnpm --filter @skillpass/contracts build \
  && pnpm --filter @skillpass/notification build

FROM node:22-bookworm-slim AS runtime
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate \
  && apt-get update && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/services/notification
EXPOSE 4004
HEALTHCHECK --interval=10s --timeout=5s --retries=12 --start-period=40s \
  CMD curl -fsS http://127.0.0.1:4004/health || exit 1
CMD ["sh", "-c", "node dist/migrate.js && exec node dist/index.js"]
