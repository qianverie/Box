# Interlude

<img src="build/icon.png" width="92" height="92" alt="Interlude 标志" align="right">

Interlude 是一款面向 Windows 的个人桌面娱乐应用。打开一首歌，切到小说里继续读，或者在分栏里打开常用网站。几个模块共用一套导航、播放控制和本机记录。

目前提供 Windows x64 候选版，适合愿意备份数据、试用并反馈问题的用户。项目没有自建登录服务，书架、进度和本地歌单保存在这台电脑上。

## 可以做什么

| 模块 | 常用功能 |
| --- | --- |
| 影视 | 搜索、追番、切换来源、续播、缓存 |
| 漫画 | 书架、章节阅读、阅读进度与离线缓存 |
| 小说 | 书架、目录、阅读设置、Windows 本机或在线听书 |
| 音乐 | 本地曲库、网易云音乐网页接入、歌手与专辑、播放队列、歌词、听歌统计和新作追踪 |
| 分栏 | 网站收藏、多标签页、主题跟随和不活跃页面回收 |

歌曲能否播放、可用音质和试听时长由服务提供方及账号权限决定。双向红心同步默认关闭，预览变更并确认后才会写入网易云账号。

## 开始使用

如果你拿到的是 Windows 发布 ZIP，请先核对随包提供的 SHA-256 校验文件，再完整解压到独立目录并打开 `Interlude.exe`。保留同目录的运行文件。候选包尚未签名。

首次运行前建议阅读[隐私说明](PRIVACY.md)和[第三方来源清单](THIRD_PARTY_SOURCES.md)。当前版本保留内置的站点规则。搜索可能把关键词发给多个已启用的站点，部分站点仍使用 HTTP。可以在「设置 → 内容」管理来源。自动接入新来源默认关闭，已有规则仍会定期检查。

升级前请从托盘完全退出旧版并备份数据。原追番盒用户沿用原目录。登录凭据加密后，旧版本可能需要重新登录。详见[版本说明](RELEASE_NOTES.md)。

## 从源码运行

建议使用 Windows x64、Node.js 24 和 npm 10。最低 Node.js 版本为 22.12。请在项目根目录执行以下命令。

```powershell
npm ci
npm start
```

首次运行需要联网下载锁定的依赖和 Electron 运行时。开发时可以用 `npm run dev` 启动 Vite 和 Electron。开发程序默认可能使用已安装版本的用户目录。要用空白配置试运行，先退出正在使用的版本，执行以下命令。

```powershell
npm run build
$profile = Join-Path $env:TEMP ("interlude-dev-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $profile | Out-Null
& .\node_modules\.bin\electron.cmd . "--user-data-dir=$profile"
```

## 测试与打包

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行自动化测试 |
| `npm run test:credentials` | 在临时目录验证 Windows 凭据迁移、跨进程读取和清除 |
| `npm run verify` | 核对来源清单，执行自动化测试、前端构建、音频与桌面回归 |
| `npm run package:win -- --stress` | 生成并解压 Windows ZIP，验证程序资源，执行 20 个模拟网页标签和 100 次模块切换测试 |

产物写入 `release/build-*/`。测试使用临时配置和离线样本，不能证明第三方网站始终可用。未对 macOS 或 Linux 发行包进行验证。

## 维护与反馈

- [维护手册](MAINTENANCE.md)包括本地数据、备份、回退和打包步骤。
- [影视规则](VIDEO_RULES.md)、[阅读规则](READING_RULES.md)和[来源订阅](SOURCE_SUBSCRIPTIONS.md)说明如何管理规则。
- 反馈问题时请附版本、系统、操作步骤和期望结果。请先移除截图和日志里的账号、Cookie、个人路径和私人内容。安全问题请参阅[安全说明](SECURITY.md)。

## 授权

项目自有代码按 [MIT 许可证](LICENSE)开放。第三方软件、图标、规则的出处与许可见[第三方声明](THIRD_PARTY_NOTICES.md)。该许可不涵盖外部作品、商标和平台服务。使用、缓存或导出内容前，请确认自己拥有相应权限。
