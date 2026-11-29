#!/usr/bin/env python3
"""小猪家庭版 · jobs 调度循环

单进程替代 systemd unit/timer：按原节奏循环执行三组任务。
路径与寻址统一走环境变量（compose 与 dev-run.sh 一致）：
  MEDIA_STATE  短剧快照与榜单/海报缓存根目录（默认 /data/catalog）
  TV_SQLITE    tv 的 admin_config SQLite（默认 /data/tv.sqlite）
  TV_ORIGIN    tv 服务地址（默认 http://tv:3000）
"""
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATE = Path(os.environ.get('MEDIA_STATE', '/data/catalog'))
TV_SQLITE = Path(os.environ.get('TV_SQLITE', '/data/tv.sqlite'))
TV_ORIGIN = os.environ.get('TV_ORIGIN', 'http://tv:3000')

# 原 timer 节奏：影视源刷新每天 00:15/06:15/12:15/18:15；短剧每 2h；榜单/海报每 1h。
FILM_EVERY = 6 * 3600
SHORT_EVERY = 2 * 3600
CATALOG_EVERY = 3600

FILM_ANCHOR = 15 * 60  # 每天锚点在整点后 15 分钟


def run(script, *args, timeout=600):
    cmd = [sys.executable, str(ROOT / script), *args]
    env = dict(os.environ)
    env['MEDIA_STATE'] = str(STATE)
    env['FILM_SOURCES_STATE'] = str(STATE / 'film-sources')
    env['TV_SQLITE'] = str(TV_SQLITE)
    env['TV_ORIGIN'] = TV_ORIGIN
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)
        out = (result.stdout if result.returncode == 0 else result.stderr or result.stdout).strip()
        if result.returncode != 0:
            print(f'[{script}] exit={result.returncode} {out[:500]}', flush=True)
            return False
        print(f'[{script}] ok {out[:500]}', flush=True)
        return True
    except subprocess.TimeoutExpired:
        print(f'[{script}] timeout after {timeout}s', flush=True)
        return False
    except OSError as exc:
        print(f'[{script}] failed to start: {exc}', flush=True)
        return False


def main():
    print(f'[runner] state={STATE} sqlite={TV_SQLITE} tv={TV_ORIGIN}', flush=True)
    next_film = next_short = next_catalog = time.time()

    while True:
        now = time.time()
        if now >= next_film:
            ok = run('film_source_refresh.py', '--apply')
            next_film = time.time() + (FILM_EVERY if ok else 300)
        if now >= next_short:
            ok = run('short_drama_refresh.py')
            next_short = time.time() + (SHORT_EVERY if ok else 300)
        if now >= next_catalog:
            ok = run('catalog_refresh.py')
            next_catalog = time.time() + (CATALOG_EVERY if ok else 300)
        # 每 30 秒一醒，足够守时，也便于被 docker stop 快速终止。
        time.sleep(30)


if __name__ == '__main__':
    main()
