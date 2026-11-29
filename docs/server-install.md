# 在 Linux 服务器上手动安装

这是一份从空服务器到第一个账号的安装说明。全程可以自己在终端操作。主机运行 Docker Compose，手机、平板、电脑只需要浏览器。以下以 x86-64 Ubuntu 24.04 LTS 为例。建议准备 1 核、2 GB 内存及 20 GB 可用磁盘，以及一个能通过 SSH 登录并使用 sudo 的系统账号。

## 1. 登录并准备 Docker

在自己的电脑打开终端，Windows 也可以用 PowerShell。把示例里的登录名 `alice` 和服务器地址换成自己的。

```sh
ssh alice@your-server.example
```

接下来在**服务器终端**操作。先检查 CPU 架构、内存、磁盘、入口端口。如果已经安装 Docker Engine 和 Compose 插件，可直接进入第 2 步。机器上已有其他业务时，沿用现有 Docker 环境。

```sh
uname -m
free -h
df -h .
ss -lnt
```

全新的 Ubuntu 可以用发行版软件仓库安装所需工具，下面的包名适用于 Ubuntu 24.04 并需要启用 Universe 仓库。也可以按 Docker 官方步骤安装 Engine 和 Compose 插件。Debian 等其他发行版请用对应的官方步骤。[Ubuntu 官方软件包](https://packages.ubuntu.com/noble/docker-compose-v2) · [Docker 各发行版安装指引](https://docs.docker.com/engine/install/)

```sh
sudo apt update
sudo apt install -y git curl docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo docker info --format '{{.DockerRootDir}}'
sudo docker compose version
```

最后两条应显示 Docker 数据目录和 Compose 版本。再用 `df -h` 检查 Docker 数据目录所在分区的可用空间。

## 2. 下载项目

选择重启后会保留的目录。下面将代码下载到当前账号的主目录。

```sh
cd ~
git clone https://github.com/Pilot1799/xiaozhu-family.git
cd xiaozhu-family
```

## 3. 选择一种启动方法

**使用安装器。** 在项目目录运行下面一条命令。脚本生成实例密钥、串行构建容器、启动服务并检查入口。默认端口是 8680，已被占用时可在首次安装使用 `sudo sh install.sh --port 8860`。

```sh
sudo sh install.sh
```

**逐条执行 Compose。** 想自己完成每一步时，可在同一项目目录使用下面的命令。先生成 `.env`，如需更换端口，在启动前修改其中的 `PIG_PORT`。默认 `PIG_BIND=127.0.0.1` 适合通过 SSH 或同机反向代理访问。构建时一次只处理一个服务，适合小内存主机。

```sh
sh setup.sh
sudo docker compose config --quiet
(
  set -e
  for service in accounts music reader jobs music-native reader-engine tv; do
    sudo docker compose build "$service"
  done
  sudo docker compose up -d --no-build
)
```

上一条构建如果报错，先解决错误并重新完成构建，再执行启动命令。已经使用安装器完成部署，可以直接进入下一步。

## 4. 确认服务就绪

```sh
sudo docker compose ps -a
curl -fsS http://127.0.0.1:8680/api/state
```

端口改成了 8860 时，把这里和下面 SSH 命令中的对应端口一起更改。`init-data` 显示 `Exited (0)` 属于正常结果。其余 8 个服务应处于运行状态，影视服务 `tv` 应显示 `healthy`。新安装的账号接口会返回 `"needsSetup":true`。首次构建或启动需要一点时间；有容器持续重启时，可以用 `sudo docker compose logs --tail=60 服务名` 查看原因。

## 5. 从自己的电脑创建第一个账号

保留服务器会话，在**自己的电脑**新开一个终端，执行下面的 SSH 转发命令并保持窗口打开。然后在**这台电脑的浏览器**输入 `http://127.0.0.1:8680/start`。默认安装无需在安全组公开 8680。

```sh
ssh -o ExitOnForwardFailure=yes -N -L 8680:127.0.0.1:8680 alice@your-server.example
```

在「首次设置 · 创建机主账号」设置用户名和密码，点 **创建并进入**。再到 **机主后台 → 家人账号 → 添加家人账号**，输入另一组用户名和密码并点 **添加**。家人以后通过自己的账号使用同一个网址。[第一次使用及界面说明](first-run.md)

## 6. 让手机在外面也能打开

有可达的公网 IP，可将域名指向主机并用 HTTPS 反向代理接入；主机在 NAT 后，可使用 Cloudflare Tunnel 发布 HTTPS 域名。先完成机主设置，再按手册填写自己的域名和 Cookie 配置。用手机移动网络打开域名、登录并点播，这样能同时验证网页入口和设备到片源的连接。[公网与隧道两种配置](deployment.md#外网访问)

项目目录里的 `.env` 保存实例密钥，`data/` 保存账号和个人记录。日常查看状态用 `sudo docker compose ps`，升级前备份这两项。有 Git 的安装在原目录拉取更新后再运行安装器。[备份、升级与恢复](deployment.md#6-更新备份与恢复)
