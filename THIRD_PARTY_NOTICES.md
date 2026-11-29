# 组件、作者与许可

家庭版的整合代码与文档采用仓库根目录的 CC BY-NC-SA 4.0。第三方组件沿用其原有许可，随代码保留的其他署名、字体说明及依赖包许可同样适用。

| 范围 | 来源与变更 | 许可 |
| --- | --- | --- |
| `tv/` | MoonTVPlus，源自 MoonTechLab/LunaTV。家庭版增加统一账号、三个模块的导航、选线和续看、低内存发行包，移除了邮件功能。 | [随附原文](tv/LICENSE) · [上游说明和作者](tv/README.md) |
| `music-native/` | XCQ 开发的 LX Server。家庭版连接本地账号、外链解析与可信脚本目录。 | [XCQ0607/lxserver](https://github.com/XCQ0607/lxserver) · [Apache-2.0](music-native/public/music/LICENSE) |
| `reader-engine/` | 书海 ShuHai，提供兼容 Legado 的书源解析；家庭版通过内部接口连接阅读页面。 | [项目说明](reader-engine/README.md) · [MIT 许可声明](reader-engine/package.json) |
| `reader/public/fonts/` | Noto Sans、Noto Serif、霞鹜文楷。 | [字体和 OFL 许可](reader/public/fonts/) |
| 部署与运行依赖 | Docker 镜像、Node.js、Next.js、Nginx 及锁文件列出的其他库各自保留原许可。 | 详见各组件及依赖包的许可文件。 |

`reader-engine/sources/legado.json` 的规则来自 [XIU2/Yuedu](https://github.com/XIU2/Yuedu)，按 [GPL-3.0](reader-engine/sources/LICENSE) 单独提供。本发行版选取原实例的 21 条规则，保留启停设置及阅友小说详情解析调整，移除了上游一条停用规则随附的示例登录资料。

仓库许可覆盖相应软件与文档。作品、封面和第三方内容源由各自权利人管理。
