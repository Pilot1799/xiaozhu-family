# 统一账号服务：零 npm 依赖（node:sqlite 内置），源码打进镜像。
FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# accounts 运行时仅依赖自身与 shared/database.mjs（SQLite 分支），无第三方依赖。
COPY accounts/ ./accounts/
COPY shared/ ./shared/

WORKDIR /app/accounts
EXPOSE 8787

# 以 root 构建、非 root 运行；数据目录由 compose 绑定挂载 /data。
RUN useradd --system --uid 1001 --create-home --home-dir /app runner \
  && mkdir -p /data && chown runner:runner /data
USER runner

CMD ["node", "server.mjs"]
