# 定时任务 runner：影视源订阅刷新 / 短剧快照 / 榜单与海报预热。
# 单进程循环按原 timer 节奏执行，路径写 /data、以服务名寻址 tv。
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app


# 榜单缩略图用 Pillow；其余任务仅标准库。逐依赖静态下载，避免 apt 走代理卡死。
RUN pip install --no-cache-dir Pillow==11.3.0
COPY jobs/ ./jobs/

# 内置调度循环：不用宿主机 systemd（NAS 上也没有 user timer）。
RUN useradd --system --uid 1001 --create-home --home-dir /app runner \
  && mkdir -p /data && chown runner:runner /data

USER runner
CMD ["python3", "/app/jobs/runner.py"]
