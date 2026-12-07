# Laststream auto-hébergé : interface web (apps/web) servie par le serveur Node (services/core), données en SQLite.
#   docker compose up -d     puis ouvrir http://localhost:7000
# Image construite depuis la racine du dépôt. Voir docs/auto-hebergement.md.

# 1. Interface web (Vite) ----------------------------------------------------------------------------------------------
FROM node:22-slim AS web
COPY --from=oven/bun:1-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src
COPY package.json bun.lock ./
COPY packages/protocol packages/protocol
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile --ignore-scripts
COPY apps/web apps/web
RUN cd apps/web && bun run build:ci

# 2. Serveur (bundle mono-fichier esbuild) -----------------------------------------------------------------------------
FROM node:22-slim AS core
COPY --from=oven/bun:1-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src
COPY package.json bun.lock ./
COPY packages/protocol packages/protocol
COPY services/core/package.json services/core/
RUN bun install --frozen-lockfile --ignore-scripts
COPY services/core services/core
RUN cd services/core && bun run bundle

# 3. Image finale : Node seul, sans node_modules -----------------------------------------------------------------------
FROM node:22-slim
ENV NODE_ENV=production \
    PORT=7000 \
    LASTADDON_DATA_DIR=/data \
    LASTADDON_ENV_FILE=/data/.env \
    LASTADDON_UI_DIR=/app/ui
WORKDIR /app
COPY --from=core /src/services/core/dist-bundle/lastaddon.cjs /app/lastaddon.cjs
COPY --from=web /src/apps/web/dist /app/ui
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 7000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "/app/lastaddon.cjs"]
