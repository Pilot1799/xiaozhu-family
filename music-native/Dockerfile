FROM node:24-bookworm-slim
ENV NODE_ENV=production DATA_PATH=/data CONFIG_PATH=/data/config.js LOG_PATH=/data/logs
WORKDIR /server
COPY music-native/package.json music-native/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && node -e "require('music-tag-native');require('sharp')" \
 && npm cache clean --force
COPY music-native/index.js ./
COPY music-native/bundled/ ./bundled/
COPY music-native/server/ ./server/
COPY music-native/public/ ./public/
COPY music-native/config.example.js ./config.js
RUN groupadd -g 1001 family && useradd -u 1001 -g family -M runner \
 && mkdir -p /data /server/cache /server/music /server/logs && chown -R runner:family /data /server/cache /server/music /server/logs
USER runner
EXPOSE 9527
CMD ["node","index.js"]
