FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install --global --no-audit --no-fund pnpm@10.14.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM dependencies AS production-deps
COPY runtime/ ./
# The family SQLite adapter uses node:sqlite. Optional native modules use the target architecture.
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM dependencies AS compiler
ENV NEXT_PUBLIC_PIG_SSO_ENABLED=1 NEXT_PUBLIC_STORAGE_TYPE=d1 DOCKER_ENV=true
ENV NEXT_PUBLIC_SITE_NAME=小猪家庭版
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN pnpm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 DOCKER_ENV=true NEXT_TELEMETRY_DISABLED=1
ENV NEXT_PUBLIC_STORAGE_TYPE=d1 NEXT_PUBLIC_PIG_SSO_ENABLED=1 SQLITE_DB_PATH=/data/tv.sqlite
ENV HOME_CACHE_FILE=/data/catalog/home-cache.json OFFLINE_DOWNLOAD_DIR=/data/downloads
WORKDIR /app
RUN groupadd --gid 1001 family && useradd --uid 1001 --gid 1001 --no-create-home family
COPY --from=production-deps /app/node_modules ./node_modules
COPY package.json server.js start.js ./
COPY scripts/ ./scripts/
COPY migrations/ ./migrations/
COPY src/lib/tv-remote-hub.js ./src/lib/tv-remote-hub.js
USER family
EXPOSE 3000
CMD ["node","server.js"]

FROM runtime AS source
COPY --from=compiler --chown=family:family /app/.next/server ./.next/server
COPY --from=compiler --chown=family:family /app/.next/static ./.next/static
COPY --from=compiler --chown=family:family /app/.next/*.json /app/.next/BUILD_ID ./.next/
COPY --from=compiler --chown=family:family /app/public ./public

FROM runtime AS release
ADD --chown=family:family release/web.tar.gz /app/
