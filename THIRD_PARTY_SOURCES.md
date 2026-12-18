# 第三方内容来源

Interlude 会直接访问内容站点。首次安装时，下表中的搜索来源已启用。关闭「接入验证通过的新内容源」只阻止维护任务增加来源，已有来源仍可收到搜索词。可在「设置 → 内容 → 本地规则」检查影视、漫画和小说的开关，或在「模块管理」停用整个模块。

## 内置清单

按规则 ID 计数。同一条规则可访问多个主机，多个来源也可能共用站点。清单只反映仓库中的默认配置，未验证各站点当前能否使用。

<!-- source-inventory:start -->
| 类别 | 默认启用 / 内置 | 规则 ID |
| --- | ---: | --- |
| 动漫 | 9 / 9 | `giriGiriLove`、`huazidm`、`bangumi_nl`、`moonci`、`LMM`、`dalvdm`、`7sefun`、`DM84`、`xzh` |
| 电影与剧集 | 10 / 10 | `ikunzy`、`guangsuzy`、`dyttzy`、`lzzy`、`ffzy`、`jszy`、`bfzy`、`ryzy`、`360zy`、`zuidazy` |
| 漫画 | 4 / 4 | `xmanhua`、`manhuaren`、`dm5`、`copymanga` |
| 小说 | 3 / 3 | `quanben`、`biqugetv`、`linovelib` |
| 音乐 | 1 / 1 | `netease-web` |
| 搜索来源合计 | **27 / 27** | 不含本地文件、网页入口和订阅索引 |

分栏预置 2 个网页入口（`bilibili`、`douyin`）。清单中有明文 HTTP 地址的规则为 `dyttzy`、`ryzy`。

定期检查与修复默认开启。接入新来源默认关闭。独立影视规则包的自动检查默认关闭。
<!-- source-inventory:sha256 e231113d2bbbd90c566639e0ff7b92bca43df6960a7f5074c06c713f1fdc2ad7 -->
<!-- source-inventory:end -->

使用明文 HTTP 的请求可能暴露搜索词、作品编号和返回内容。可在影视片源中停用这些规则。搜索开关不控制所有访问，发现页、旧收藏和已打开的网页可能继续向关联站点请求数据。

## 访问场景与发送内容

站点和资源服务器会看到连接 IP 及请求头，部分请求还会携带来源页。搜索、换源和自动优选可能将同一个作品名发给多个站点。封面、图片、音视频分片和页面资源也可能由其他域名提供。

| 入口 | 接入方式和请求数据 |
| --- | --- |
| [影视规则](electron/rules/video.json) | 动漫有 3 条规则用 API 搜索和读取目录，3 条用 API 搜索、用 XPath 读取目录，另 3 条两步都用 XPath。电影与剧集使用 MacCMS JSON 接口。发送关键词、分类、年份、页码及作品或剧集标识。[播放和缓存](electron/services/sniffer.cjs)可请求原站页面、媒体地址及分片。部分请求与原站窗口共用浏览会话。 |
| [发现与片库](electron/services/discoverFeeds.cjs) | 从已启用的指定影视规则取列表。[新番日历](electron/services/bangumi.cjs)另向 `api.bgm.tv` 请求放送表，可能加载封面。日历与名为 `bangumi_nl` 的搜索规则分属不同入口。 |
| [漫画](electron/services/comicEngine.cjs) | 请求搜索词、作品页、章节及页码。XManhua、漫画人和 DM5 解析网页及图片列表，部分 DM5 章节转向漫画人。拷贝漫画会查询备用主机，发送地区、时间戳、签名及生成的设备标识。发现页单独读取 XManhua 和 DM5。 |
| [小说](electron/services/novelEngine.cjs) | 全本小说网、笔趣阁精选和哔哩轻小说使用站点专用解析。发送搜索词、作品标识、目录与章节地址。预取和导出也会请求章节。发现页单独访问全本小说网。可手动导入部分 Legado 格式书源。 |
| [听书](electron/services/ttsEngine.cjs) | 首次使用先选择方式，可在「阅读设置」更改。Windows 本机合成通过标准输入读取正文，合成不联网。在线听书会把朗读正文按段发往微软 `speech.platform.bing.com`，同时发送音色、语速和临时标识。在线失败会尝试本机语音，本机模式失败不会切换到在线。 |
| [网易云音乐](electron/services/musicEngine.cjs) | 使用 `music.163.com` 的网页接口，向该站及 `*.music.126.net` 请求媒体。可发送搜索词、歌曲/歌手/专辑/歌单 ID 和音质。登录后相关请求还会使用账号标识与登录凭据。[媒体请求](electron/services/neteaseMedia.cjs)不转发账号 Cookie，播放受服务端权限限制。 |
| [音乐后台任务](electron/ipc/musicActivity.cjs) | 登录后可定期读取关注歌手、收藏歌单及新作。自选原声追踪词用于搜索。主动编辑云歌单、收藏或启用红心同步会向账号写入变更。本机听歌统计和本地文件播放在设备上处理，网易云听歌排行另向服务端读取。 |
| [分栏网页](electron/services/platformSites.cjs) | 哔哩哔哩、抖音和用户添加的网站以网页加载。访问地址、页面输入和相应站点 Cookie 可发送给站点，页面也可加载第三方资源。分栏使用持久浏览会话。另行安装的 [HTTPS 网页模块](electron/services/modulePreferences.cjs)默认停用，启用后按模块使用独立会话。 |

## 订阅与规则更新

- 内置 1 个动漫规则订阅，读取 [KazumiRules](https://github.com/Predidit/KazumiRules) 的 `main` 索引和所需规则。默认没有自定义订阅，用户可添加最多 6 份。更新现有规则时仍会访问索引或已订阅地址，规则更新可能变更请求域名。
- [内容维护](electron/services/sourceMaintenance.cjs)用预设或订阅提供的测试词核验搜索和目录。只有在「设置 → 内容」主动开启接入后，验证通过的新来源才会加入搜索。旧版缺少独立开启标记，升级后需重新开启。定时、撤销和订阅格式见[维护说明](SOURCE_SUBSCRIPTIONS.md)。
- [独立影视规则更新](electron/services/ruleUpdates.cjs)读取 `qianverie/Box` 的 `main` 分支，使用 GitHub Raw 和 GitHub API，预览后由用户应用。分支维护者应核对更新地址。手动导入、单条安装与自动接入使用不同入口，见[影视规则](VIDEO_RULES.md)和[阅读规则](READING_RULES.md)。

## 授权与待核实项

- KazumiRules 上游标注 MIT，版权归属为 Copyright (c) 2024 Predidit。分发对应副本或实质部分时应保留版权和许可声明。[上游许可](https://github.com/Predidit/KazumiRules/blob/main/LICENSE) · [随附文本](third-party/KazumiRules-MIT.txt)。Windows 包中请查看 `licenses/KazumiRules-MIT.txt`。
- 仍需逐项核实内置影视、漫画和小说规则的原始版本、作者、改动及再分发条件。同名或兼容格式不足以确定出处。不能仅凭[第三方软件许可](THIRD_PARTY_NOTICES.md)推定作品、图片、音频、商标或站点服务已获授权。
- 仍需核实站点对自动查询、页面解析、缓存和导出的限制，以及漫画客户端标识与签名、网易云网页接口、微软在线朗读和嵌入网页的接入条件。本项目未据此声明获得平台合作或内容授权。Bangumi 请求根据[官方建议](https://github.com/bangumi/api/blob/master/docs-raw/user%20agent.md)标明维护者、项目、版本和仓库地址，分支发行者应改为自己的标识。

## 维护核对

依赖就绪后可在仓库根目录离线运行 `node scripts/source-inventory.cjs --check`。用 `--json` 查看清单声明的主机、模式、版本与开关。脚本不读取个人配置，也不枚举运行时重定向、动态主机或网页子资源。

新增或变更来源时，先记录原始出处、版本、许可依据和待核实事项，检查明文请求、跨域、凭据和默认开关，再执行 `node scripts/source-inventory.cjs --write` 更新表格。手工复核上方场景说明，运行 `node --test tests/source-inventory.test.cjs` 检查一致性。
