#
# 书海 ShuHai —— 全网小说搜索与阅读服务
# 零运行时依赖：镜像里只有 Node 标准库 + 本项目源码，没有 node_modules。

FROM node:24-bookworm-slim

# su-exec: 入口脚本把 root 降权到 PUID:PGID 后启动服务
RUN apt-get update && apt-get install -y --no-install-recommends tini gosu \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production \
    SHUHAI_HOST=0.0.0.0 \
    SHUHAI_PORT=8080 \
    SHUHAI_DB=/data/shuhai.db \
    TZ=Asia/Shanghai

COPY reader-engine/package.json ./
COPY reader-engine/src ./src
COPY reader-engine/sources ./sources
COPY reader-engine/web ./web
COPY reader-engine/docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY reader-engine/docker/verify-runtime.mjs /usr/local/bin/verify-runtime.mjs

RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/verify-runtime.mjs \
 && mkdir -p /data \
 && chmod -R a+rX /app

# 构建期能力自检：缺 GBK 解码或 node:sqlite 就让构建失败。
RUN node /usr/local/bin/verify-runtime.mjs

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.SHUHAI_PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "src/server.mjs"]
