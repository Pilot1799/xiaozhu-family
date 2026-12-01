<p align="center"><img src="tv/public/icons/pig-192.png" width="72" height="72" alt="小猪家庭版图标"></p>

<h1 align="center">小猪家庭版</h1>

<p align="center">随时随地听歌、看剧、读小说。</p>
<p align="center"><a href="docs/overview.md">认识小猪</a> · <a href="docs/screenshots/README.md">看真实界面</a> · <a href="docs/how-it-works.md">了解播放原理</a> · <a href="docs/server-install.md">服务器手动安装</a> · <a href="docs/first-run.md">第一次使用</a> · <a href="#快速安装">快速安装</a> · <a href="AGENTS.md">交给 AI 安装</a></p>

把小猪部署在自己的 **Linux 服务器或 NAS** 上，全家就有了一个共同的网址。用 iPhone、iPad、安卓手机和平板，或 Windows、macOS、Linux 电脑上的浏览器登录，就能打开自己的歌单、观影进度和书架。

**出门也能用。** 主机有可从外网访问的公网 IP，可以通过 HTTPS 对外提供服务；主机在内网，也可以用 Cloudflare Tunnel（CF 隧道）把自己的域名接进来。两种方式都支持手机用移动数据访问。[公网 IP 与内网穿透配置](docs/deployment.md#外网访问)

**播放走直连。** 点播放时，小猪负责查来源、解析地址，手机或电脑直接从内容源下载歌曲、影片和视频分片。持续播放的音视频流量不经过你的服务器，也不占用你为小猪配置的 CF 隧道带宽。页面、封面、小说章节和进度同步仍会使用主机流量。[图解播放与内容源](docs/how-it-works.md)

推荐配置为 **x86-64（Intel / AMD）、1 核 CPU、2 GB 内存、20 GB 可用 SSD**。Linux 服务器与飞牛 NAS 使用同一套 Docker Compose。

<a href="docs/screenshots/README.md">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/screenshots/mobile.jpg">
    <img src="docs/screenshots/film.jpg" alt="小猪家庭版实机界面：桌面端的影视首页，窄屏设备显示手机音乐榜单" width="100%">
  </picture>
</a>

## 用起来是什么样

- **听歌**　搜歌或打开榜单，喜欢的曲目可以放进自己的歌单，整单连续播放。[看音乐榜单](docs/screenshots/README.md#音乐榜单)
- **看剧**　电影、电视剧、综艺和短剧共用一个入口。离开后再点续看，可以回到上次看到的位置。[看影视首页](docs/screenshots/README.md#影视首页)
- **读小说**　从内置书源搜书，加入自己的书架。换一台设备登录，接着上次的章节和位置读。[看个人书架](docs/screenshots/README.md#个人书架)

## 快速安装

主机需要 Git、Docker Engine 和 Compose v2。飞牛先在应用中心安装并启动 Docker，在存储池的持久化目录中打开终端；Linux 用户可按发行版安装 Docker。[官方安装文档](https://docs.docker.com/engine/install/)

```sh
git clone https://github.com/Pilot1799/xiaozhu-family.git
cd xiaozhu-family
```

**飞牛或家庭局域网**　将示例地址换成 NAS 的局域网 IPv4，运行下面的命令。完成后，用同一 Wi-Fi 下的电脑或手机打开脚本给出的地址。

```sh
sh install.sh --lan 192.168.1.20
```

**Linux 云服务器**　默认绑定服务器本机。先在服务器运行第一条命令，再在自己电脑上另开终端运行第二条命令。

```sh
sh install.sh
# 在自己的电脑上运行，替换 SSH 登录名和服务器地址
ssh -N -L 8680:127.0.0.1:8680 用户名@服务器地址
```

浏览器打开 [本机首次设置](http://127.0.0.1:8680/start) 创建机主，再进入机主后台添加家人。请在可信网络完成首次设置。需要配置 HTTPS、改端口或用飞牛图形界面导入时，见[部署与维护手册](docs/deployment.md)。

### 第一次使用

1. 新装完成后打开自己实例的 `/start`，在 **首次设置 · 创建机主账号** 填写管理员的用户名、密码，点 **创建并进入**。
2. 进入 **机主后台 → 家人账号**，在 **添加家人账号** 输入另一组用户名、密码并点 **添加**。
3. 普通用户从同一网址登录，选择音乐、影视或阅读。新装即带五平台音乐搜索、三平台音乐解析、13 个影视源和 21 条书源规则。阅读默认启用其中两条，机主可按自己的网络测试和调整。

[从空服务器逐条安装](docs/server-install.md) · [首次登录、普通用户与源码说明](docs/first-run.md)

### 给 AI 的一句话

> 请帮我部署 https://github.com/Pilot1799/xiaozhu-family 。先读 README 和 AGENTS.md，确认主机资源与空闲端口，用适合小内存主机的方式安装。如果已有实例，请保留账号和数据。验收后告诉我从哪台设备打开哪个地址创建机主。

## 推荐配置

| 项目 | 家庭日常使用 | 选配和取舍 |
| --- | --- | --- |
| 处理器 | 1 核 x86-64，Intel 或 AMD，系统里通常显示 `x86_64`，Docker 中称 `linux/amd64` | 搜索多家来源、集中刷新排行榜时会短时占用 CPU。家人经常同时搜索，建议 2 核起。 |
| 内存 | 2 GB，面向主要运行本项目的主机 | 飞牛还运行相册、虚拟机或其他容器时，应为其他服务另留内存，整机建议 4 GB 起。可预留 1–2 GB Swap 缓冲安装峰值，长期频繁交换时优先加内存。 |
| 存储 | 建议预留 20 GB 可用 SSD | 镜像、构建缓存占 Docker 数据盘；SQLite、封面和下载位于项目的 `data/`。若两个目录在不同磁盘，两边都要查看剩余空间。离线下载和备份另算。 |
| 系统 | 64 位飞牛 fnOS，或能够运行 Docker Engine 和 Compose v2 的 64 位 Linux | x86-64 飞牛已经实机验证。ARM64 尚待实机验收。 |
| 网络 | 一个 TCP 入口，默认 8680。家庭使用可完全在局域网内访问 | 首次安装需要出站访问镜像仓库和软件包仓库；使用时主机需要访问元数据源，播放设备需要能访问实际媒体地址。日常直连播放无需服务器转码或独显。 |
| 构建 | 默认使用仓库随附的预编译影视前端，依赖按 Linux 运行环境安装；各服务串行构建 | 修改影视前端后重新编译 Next.js，建议另用 2 核、至少 4 GB，条件允许用 8 GB 的构建机，再将发行包用于小主机。 |

已在 x86-64 飞牛上将 8 个常驻容器合计限制为 1 核、2 GiB，验证了登录、音乐、影视、阅读三个入口、书架隔离与章节读取。此限制覆盖服务运行，宿主系统和首次构建另计。1 核 2 GB 是单家庭的选型建议。实际体验还受曲目或影片的来源、访问网络、其他容器和并发搜索影响。实测环境与覆盖范围见[验证记录](docs/verification.md)。

## 维护与许可

[配置内容源、升级和备份](docs/deployment.md) · [实机验证记录](docs/verification.md) · [全部界面截图](docs/screenshots/README.md)

小猪原创的整合代码、部署脚本和文档采用 **MIT 许可证**。欢迎自用、修改、商用或再分发，也可以把这些代码用在闭源项目中。分发副本或实质性部分时，保留原版权和许可声明即可。[MIT 许可全文](LICENSE)

随包附带的 MoonTVPlus 影视模块及其改编版采用 **CC BY-NC-SA 4.0**。个人可以使用和修改，分享改编版时须署名、标明修改并按相同方式共享。商业使用这个模块（包括随整套应用一起商用）需要另获授权。[影视模块许可](tv/LICENSE) · [其他组件与许可](THIRD_PARTY_NOTICES.md)
