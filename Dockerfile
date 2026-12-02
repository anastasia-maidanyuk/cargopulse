# Images of the API server and the web app. Built by docker-compose.yml with targets "server" and "web".

# ---------- API server ----------
FROM node:24-bookworm-slim AS server-build
WORKDIR /app
COPY server/package.json server/package-lock.json ./
# Chromium comes from the OS packages in the runtime image, so Puppeteer doesn't download its own
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim AS server
# Chromium renders PDF documents; Liberation fonts replace Times New Roman and Arial and cover Cyrillic
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation2 fonts-dejavu-core fontconfig ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    STORAGE_DIR=/app/storage \
    PORT=4000
WORKDIR /app
COPY --from=server-build /app/node_modules ./node_modules
COPY --from=server-build /app/dist ./dist
COPY server/package.json ./
COPY server/migrations ./migrations
COPY server/templates ./templates
RUN mkdir -p /app/storage && chown -R node:node /app/storage
USER node
EXPOSE 4000
# Migrations are applied on every start; the admin is created only if SEED_ADMIN_* are set and it doesn't exist yet
CMD ["sh", "-c", "node dist/db/migrate.js && (node dist/db/seed.js || true) && node dist/index.js"]

# ---------- Web app ----------
FROM node:24-bookworm-slim AS web-build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
ARG API_URL=http://server:4000
ENV API_URL=$API_URL \
    NEXT_OUTPUT=standalone \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-bookworm-slim AS web
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=web-build --chown=node:node /app/.next/standalone ./
COPY --from=web-build --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
CMD ["node", "server.js"]

# ---------- API and web app in one container ----------
# For hosts that run a single service per app, such as Render: the web app listens on $PORT and proxies /api/*
# to the API on 127.0.0.1:4000 inside the same container. It is the last stage, so a build without a target uses it.
FROM web-build AS web-build-single
ENV API_URL=http://127.0.0.1:4000
RUN npm run build

FROM server AS app
ENV TZ=Europe/Kyiv
COPY --from=web-build-single --chown=node:node /app/.next/standalone ./web
COPY --from=web-build-single --chown=node:node /app/.next/static ./web/.next/static
COPY --chown=node:node start-single.sh ./start-single.sh
EXPOSE 3000
CMD ["bash", "./start-single.sh"]
