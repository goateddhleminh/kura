# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.18.0 --activate
WORKDIR /app

# Stage 1: Full workspace build (core + server + prisma client)
FROM base AS builder
RUN apk add --no-cache python3 make g++ openssl

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY packages/core/package.json ./packages/core/package.json
COPY apps/server/package.json ./apps/server/package.json

RUN pnpm install --frozen-lockfile --filter @vaultkey/core... --filter @vaultkey/server...

COPY packages/core ./packages/core
COPY apps/server ./apps/server

RUN pnpm --filter @vaultkey/core build \
  && pnpm --filter @vaultkey/server build

# Stage 2: Production dependencies only
FROM base AS prod-deps
RUN apk add --no-cache python3 make g++ openssl

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json ./packages/core/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/server/prisma ./apps/server/prisma

RUN pnpm install --frozen-lockfile --prod --filter @vaultkey/core... --filter @vaultkey/server...
RUN npm install -g prisma@6.6.0 \
  && prisma generate --schema=apps/server/prisma/schema.prisma \
  && npm cache clean --force

# Stage 3: Minimal non-root runtime
FROM node:22-alpine AS runner
RUN apk add --no-cache openssl \
  && npm install -g prisma@6.6.0 \
  && npm cache clean --force

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0

COPY --from=prod-deps /app/package.json ./package.json
COPY --from=prod-deps /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/packages/core/package.json ./packages/core/package.json
COPY --from=prod-deps /app/packages/core/node_modules ./packages/core/node_modules
COPY --from=prod-deps /app/apps/server/package.json ./apps/server/package.json
COPY --from=prod-deps /app/apps/server/node_modules ./apps/server/node_modules

COPY --from=builder /app/packages/core/dist ./packages/core/dist
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/server/prisma ./apps/server/prisma

RUN chown -R node:node /app
USER node

EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "-c", "prisma migrate deploy --schema=apps/server/prisma/schema.prisma && node apps/server/dist/index.js"]
