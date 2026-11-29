# 音乐网页网关：零第三方运行时依赖（node:sqlite 内置），源码打进镜像。
FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY music/ ./music/
COPY shared/ ./shared/

WORKDIR /app/music
EXPOSE 18790

RUN useradd --system --uid 1001 --create-home --home-dir /app runner \
  && mkdir -p /data && chown runner:runner /data
USER runner

CMD ["node", "server.mjs"]
