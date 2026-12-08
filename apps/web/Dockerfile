# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.18.0 --activate
WORKDIR /app

# Stage 1: Build @vaultkey/core, @vaultkey/ui, and @vaultkey/web
FROM base AS builder

ARG VITE_API_BASE_URL="/api/v1"
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/core/package.json ./packages/core/package.json
COPY packages/ui/package.json ./packages/ui/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN pnpm install --frozen-lockfile --filter @vaultkey/core... --filter @vaultkey/ui... --filter @vaultkey/web...

COPY packages/core ./packages/core
COPY packages/ui ./packages/ui
COPY apps/web ./apps/web

RUN pnpm --filter @vaultkey/core build \
  && pnpm --filter @vaultkey/ui build \
  && pnpm --filter @vaultkey/web build

# Stage 2: Serve static SPA + /api reverse proxy with nginx
FROM nginx:1.27-alpine AS runner

RUN rm -f /etc/nginx/conf.d/default.conf
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:80/ || exit 1
