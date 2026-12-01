# 部署与维护

从一台空 Linux 服务器开始，可按[服务器手动安装](server-install.md)逐条操作。安装成功后见[首次创建管理员和普通用户](first-run.md)。

## 1. 选机器、磁盘和端口

**推荐 1 核 x86-64 + 2 GB 内存**，项目和 Docker 镜像合计建议预留 20 GB 可用空间。选 Linux 64 位，`uname -m` 应显示 `x86_64`。以下命令可在飞牛 SSH 或 Linux 终端检查。

```sh
uname -m
nproc
free -h
df -h .
docker info --format '{{.DockerRootDir}}'
docker compose version
ss -lnt
```

再用 `df -h` 查看 Docker 数据目录所在磁盘。1 核 2 GB 的主机使用默认发行包；安装脚本逐个构建服务。运行中浏览器直接获取媒体，主机处理账户、搜索、取链及缓存。并发搜索多或同时启用相册、下载器等服务时，2 核 4 GB 会留出更多余量。若主机已启用 Swap，可用 `swapon --show` 查看。建议给小内存设备预留 1–2 GB，是否启用由机主决定。

## 2. 飞牛安装

1. 在飞牛应用中心安装并启动 Docker。通过 SSH 登录 NAS，在存储池的持久化目录中工作，避免装在临时目录或系统盘上。当前账号需要能操作 Docker。
2. 执行 `git clone https://github.com/Pilot1799/xiaozhu-family.git`，然后 `cd xiaozhu-family`。飞牛未安装 Git 时，也可在 GitHub 点击 **Code → Download ZIP**，完整解压到存储池，用终端进入包含 `install.sh` 的那一层。
3. 在飞牛控制面板的网络设置中找到连接家庭路由器的 IPv4。假设地址是 `192.168.1.20`，执行 `sh install.sh --lan 192.168.1.20`。端口已占用时可用 `sh install.sh --lan 192.168.1.20 --port 8860`。
4. 等脚本输出“入口已通过检查”。手机连家中 Wi-Fi，在浏览器打开 `http://192.168.1.20:8680/start`；自定义端口时换成实际端口。创建机主并在机主后台添加家人。
5. 熟悉飞牛 Docker 项目界面的用户也可运行 `sh setup.sh` 生成密钥，在 `.env` 设置 `PIG_BIND` 为 NAS 的私网地址，再用同一项目目录、同一 `.env` 导入 `compose.yaml`。命令行安装提供串行构建与就绪检查。

## 3. 云服务器和 HTTPS

在准备好 Docker 的服务器上克隆项目并运行 `sh install.sh`。默认绑定回环地址。比如 SSH 用户为 `alice`，在自己电脑的终端运行下面的命令，保持终端打开，在浏览器访问 `http://127.0.0.1:8680/start`。把示例地址换成实际服务器。

```sh
ssh -N -L 8680:127.0.0.1:8680 alice@your-server.example
```

已有域名和同机 Caddy 时，让域名解析到服务器。完成首次机主设置后，将下例加入已有 Caddy 配置，用实际域名替换示例，然后验证并重载。外网入口使用 80/443；应用内部服务留在 Compose 专用网络。

```caddyfile
media.example.org {
    reverse_proxy 127.0.0.1:8680
}
```

将 `.env` 的 `PIG_BIND` 保持为 `127.0.0.1`，`PIG_COOKIE_SECURE` 改为 `1`，`PIG_OWNED_HOSTS` 填自己的域名。执行 `docker compose up -d`，用 HTTPS 域名重新登录。普通局域网 HTTP 保持 `PIG_COOKIE_SECURE=0`。HTTPS 反代应转发原始 Host。若反代也在容器内，127.0.0.1 指向反代容器自身，应让反代接入能访问网关的容器网络并调整上游。移动浏览器提供安装选项时可添加到桌面；HTTPS 域名更适合长期使用。

### 外网访问

先在可信局域网或 SSH 隧道里创建机主，再发布公共入口。Linux 服务器、家里的小主机和飞牛 NAS 都可按实际网络选择以下一种方式。

**方式一 · 有可达的公网 IP。** 用域名的 A 记录指向公网 IPv4，或用 AAAA 指向客户端可达的公网 IPv6。在同机按上面的 Caddy 示例提供 HTTPS。云服务器在安全组及主机防火墙放行反代使用的 TCP 80/443；家用公网 IPv4 通常还要在路由器把相应端口转发给反代主机。默认安装的应用继续监听本机 8680。若用 `--lan` 安装，则把反代上游改为安装时选定的私网地址和端口。公网地址可能变化的家庭宽带，可用动态 DNS 更新域名记录。

**方式二 · 用 Cloudflare Tunnel 做内网穿透。** 适合没有公网 IP、在运营商 NAT 后面，或无法设置路由器端口转发的主机。长期使用时准备一个已接入 Cloudflare 的域名。

1. 在 Cloudflare 控制台创建 Tunnel，按控制台给出的命令在部署主机上安装并运行 `cloudflared`。连接器主动向 Cloudflare 建立出站连接，等待状态显示 Healthy。
2. 添加公开应用路由（Published application），主机名可用 `media.example.org`。连接器直接运行在宿主系统且小猪是默认安装时，上游选 HTTP，地址填 `127.0.0.1:8680`；若用 `--lan` 安装，就填安装时选择的私网地址和端口。若连接器运行在容器内，将它接入小猪的 Compose 网络，上游可填 `http://gateway:80`。
3. 在小猪的 `.env` 将 `PIG_OWNED_HOSTS` 设为自己的公开域名，HTTPS 入口使用 `PIG_COOKIE_SECURE=1`。执行 `docker compose up -d` 应用配置，之后用这个 HTTPS 域名登录。
4. 手机关闭 Wi-Fi，用移动网络打开公开域名，登录并播放一首歌或一集影片。网页能打开代表入口可达，实际开播还取决于手机到内容源的网络。安装步骤与控制台选项见 [Cloudflare 官方 Tunnel 指南](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)。

公网 IP 和 Tunnel 解决的是“在外面怎样打开小猪”。两者都沿用客户端直连来源的播放设计。[查看内容源与流量示意](how-it-works.md)

## 4. 首次启用内容源

| 模块 | 操作 |
| --- | --- |
| 音乐 | 机主后台可按平台分别测试搜索与取链。默认启用五平台搜索，内置网易云、酷我及 QQ 的 LX 解析线路，并保留公开外链。在 `data/music-scripts/` 放入自己信任的 LX 脚本，每个 `.js` 一个文件，然后执行 `docker compose restart music-native`。脚本在服务端执行，请先核对来源和代码。 |
| 影视 | 默认启用已有的 13 个来源，可单独开关。更新任务每 6 小时核对订阅，只更新现有来源；榜单与封面约每小时整理，短剧约每两小时刷新。新装时请等待首轮任务。此次更新同步了 6 个预置 API 地址。已有实例升级时，只替换仍启用且保留旧默认地址的对应项，机主自行修改、停用或删除的源保留原设置。 |
| 阅读 | 新装预置 21 条 Legado 规则，启用独步小说网和阅友小说。机主可在“内容源”逐条测试、启停、删除，或从 JSON 和订阅地址导入。[完整预置规则](../reader-engine/sources/legado.json) |

媒体请求从播放设备直接访问来源。能搜索出结果，表示元数据可用；具体曲目和分集能否播放，还取决于取链、上游状态和播放设备的网络。

## 5. 验收和故障排查

```sh
docker compose ps -a
docker compose logs --tail=60 gateway accounts tv music music-native reader reader-engine jobs
docker stats --no-stream
docker system df
```

| 现象 | 检查方法 |
| --- | --- |
| `init-data` 显示 Exited (0) | 这是一次性的目录初始化。检查其余 8 个服务正在运行、`tv` 显示 healthy。 |
| 手机进不去，服务器本机能打开 | 对照 `docker compose port gateway 80`、`.env` 的监听地址、手机 Wi-Fi 和主机防火墙。云服务器默认通过 SSH 或 HTTPS 访问。 |
| 安装阶段卡住或退出 137 | 看 `free -h`、Swap、Docker 数据分区剩余空间和刚失败服务的日志。默认 `release` 目标省去 Next.js 编译。修正原因后可重跑安装命令。 |
| 首页有内容但某一集播不了 | 从同一设备试另一部作品，机主后台检查来源。使用代理时先关闭代理重试。音乐请分别查看搜索与取链的结果。 |
| 新装的阅读搜索没有内容 | 在机主后台确认书源已启用，并对该源点击“测试”。若影片封面和榜单尚未齐全，可查看 `jobs` 最新一轮日志。 |
| 重启后登录或记录异常 | 核对使用的 Compose 项目目录，确认 `.env` 和 `data/` 均为原实例。网页登录使用同一域名和协议。 |

## 6. 更新、备份与恢复

`.env` 保存实例密钥，`data/` 保存账号、SQLite 数据、书架、歌单和配置。下载文件也可能在其中。把备份放在私人目录，限制读取权限。以下命令在项目目录执行；预先检查备份目标磁盘空间。

```sh
umask 077
git rev-parse HEAD
docker compose stop
tar -czf "../xiaozhu-backup-$(date +%Y%m%d-%H%M%S).tar.gz" .env data
docker compose start
```

记下当前 Git 提交号，确认备份成功再更新。更新命令为 `git pull --ff-only`、`sh install.sh`。原来设置的端口、账号和数据会继续使用。升级失败时，回到旧提交的独立目录并恢复该版本的备份，停止新实例后从旧目录执行安装，避免两个实例同时写同一份 SQLite。

迁移到新设备时，在同版本的干净项目目录解开备份，保留文件所有者和权限；确认 `PIG_BIND` 与新设备一致再启动。普通更新期间保留数据目录。容器标准输出日志按 8 MB × 2 轮转，仍应留意 Docker 镜像缓存和下载所占空间。

## 7. 从源码构建影视组件

默认安装使用 `tv/release/web.tar.gz`。仅修改影视源码后，需要用有更多内存的主机执行以下命令切换为源码构建。其他容器照常部署。

```sh
TV_BUILD_TARGET=source docker compose build tv
docker compose up -d --no-build tv
```

要为低内存主机更新发行包，使用 Node 24、pnpm 10.14、Python 3，在 `tv/` 运行下列命令；打包器只收集运行所需文件。随后安装机使用默认 `release` 路径。

```sh
export NEXT_PUBLIC_PIG_SSO_ENABLED=1 NEXT_PUBLIC_STORAGE_TYPE=d1 DOCKER_ENV=true
export NEXT_PUBLIC_SITE_NAME=小猪家庭版 NEXT_TELEMETRY_DISABLED=1
pnpm install --frozen-lockfile
pnpm run build
python3 scripts/package-family-web.py
```
