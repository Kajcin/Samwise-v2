# The API for production (deploy/compose.yml). Build from the repository root:
#   docker build -f docker/api.Dockerfile .
# The server applies pending migrations when it starts, then listens on port 3000.

FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /repo
# Dependencies first, so they're cached until a package.json or the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @samwise/api...
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @samwise/api build
# Only the API's production dependencies (the shared package is bundled into dist/).
RUN pnpm --filter @samwise/api deploy --prod --legacy /out

FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 PHOTO_DIR=/data/photos
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/migrations ./migrations
# The photo volume takes this folder's owner on first use, so the server can write to it.
RUN mkdir -p /data/photos && chown node:node /data/photos
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["sh", "-c", "node dist/migrate.mjs && exec node dist/server.mjs"]
