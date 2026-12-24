# syntax=docker/dockerfile:1
# Multi-stage build for linux/amd64 and linux/arm64 (Raspberry Pi). Targets: `api`, `web`.

ARG NODE_IMAGE=node:26-trixie-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
# Corepack is not shipped with Node >= 25, so pnpm is installed explicitly (ADR-005).
RUN npm install -g pnpm@12.16.1 && pnpm --version
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/study/package.json packages/study/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
ARG VITE_APP_NAME="German Vocabulary Studio"
ENV VITE_APP_NAME=${VITE_APP_NAME}
RUN pnpm -r build
# Self-contained production bundle of the API with only prod dependencies.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @gvs/api deploy --prod --legacy /out/api \
 && cp -r apps/api/drizzle /out/api/drizzle

FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production PORT=3000 RUN_MIGRATIONS=true
WORKDIR /app
# ffmpeg converts Ogg/WebM pronunciation audio to MP3 (iPadOS Safari compatibility). bzip2 unpacks Tatoeba files.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg bzip2 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /out/api ./
RUN mkdir -p /app/data/media && chown -R node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]

FROM caddy:2.11-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
