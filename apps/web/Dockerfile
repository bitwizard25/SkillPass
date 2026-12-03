# syntax=docker/dockerfile:1
FROM node:26-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY tsconfig.base.json ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @skillpass/web...

FROM deps AS build
ARG VITE_WORKFLOW_URL=http://localhost:4001
ARG VITE_ISSUANCE_URL=http://localhost:4002
ARG VITE_VERIFICATION_URL=http://localhost:4003
ENV VITE_WORKFLOW_URL=$VITE_WORKFLOW_URL \
    VITE_ISSUANCE_URL=$VITE_ISSUANCE_URL \
    VITE_VERIFICATION_URL=$VITE_VERIFICATION_URL
COPY apps/web apps/web
RUN pnpm --filter @skillpass/web build

FROM nginx:1.27-alpine AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --retries=6 --start-period=5s \
  CMD wget -qO- http://127.0.0.1:3000/ || exit 1
CMD ["nginx", "-g", "daemon off;"]
