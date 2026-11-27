# syntax=docker/dockerfile:1
FROM node:24.20.0-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci && node scripts/patch-baileys.mjs
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24.20.0-bookworm-slim AS runtime
ENV NODE_ENV=production WA_DATA_DIR=/data WA_PANEL_HOST=0.0.0.0 WA_PANEL_PORT=8787
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./package.json
COPY --chown=node:node web ./web
USER node
EXPOSE 8787
CMD ["node", "dist/cli.js", "panel"]
