# Interlude 第三方软件与素材声明

第三方代码、图标和规则各自沿用上游许可。下文列出来源和随附原文的位置。Interlude 自身的许可见源码根目录的 `LICENSE`，或 Windows 发行包根目录的 `Interlude-LICENSE.txt`。

## 在发行包中查找许可

| 位置 | 内容 |
| --- | --- |
| `LICENSE`、`LICENSES.chromium.html` | Electron 运行时及其随附组件的原始声明 |
| `licenses/manifest.json` | 本次打包的组件、版本、声明来源、包内路径和 SHA-256 |
| `licenses/npm/` | 随应用分发的主进程依赖及其间接依赖的声明 |
| `licenses/` | 前端依赖、内嵌代码、图标、规则和其他补充声明 |

源码中的 `third-party/` 保存依赖包未完整附带的许可和部分上游原文。下表所列的同名文件在发行包中位于 `licenses/`。其余原文随锁定版本的依赖提供。

## 改编代码、规则和图标

搜索使用 [opencc-js](https://github.com/nk2028/opencc-js) 提供的繁简字典 TSCharacters。Windows 包附有 `licenses/opencc-js.txt` 和 `licenses/opencc-data.md`，字典数据按 Apache-2.0 授权。

| 来源 | 在 Interlude 中的用途 | 许可原文 |
| --- | --- | --- |
| Nemu Orchestrator，Copyright (c) 2026 YueQ-v and Nemu Orchestrator contributors | 模块注册、阅读排版与章节缓存、歌词解析、音乐队列和播放恢复 | `Nemu-Orchestrator-MIT.txt` |
| [Predidit / KazumiRules](https://github.com/Predidit/KazumiRules/blob/0d87fe212f69106d53a987dec6d94a7844eb0aed/LICENSE)，Copyright (c) 2024 Predidit | 适配的影视规则及规则导入 | `KazumiRules-MIT.txt` |
| [Lucide](https://github.com/lucide-icons/lucide) 与 [Feather](https://github.com/feathericons/feather/blob/a299aad93bffe2b85ad49d49aa04aff735d52a65/LICENSE) | 界面图标和 `src/modules/music/flow/icons.js` 所用图形 | `lucide-react.txt`、`Feather-MIT.txt` |

Nemu 的参考版本是上游存档提交 `e18197fa75547178e9919e33075b7e1354d9bc8d`。随附文本取自该版本 `Nemu-Orchestrator/LICENSE` 的 MIT 许可段。对应实现如下。

| 上游文件（相对于 Nemu-Orchestrator） | 本项目文件 |
| --- | --- |
| `terminal/Nemu.Terminal/wwwroot/js/module-registry.js` | `src/core/registry.mjs` |
| `modules/read/web/js/read-page.js` | `src/modules/novel/readingLayout.mjs`、`electron/services/novelCache.cjs` |
| `modules/music/web/js/music-page.js` | `src/modules/music/lyrics.mjs`、`src/modules/music/playbackMemory.mjs` |

桌面和托盘图标由 `scripts/brand-icons.cjs` 根据导航标志生成。播放器的两张纹理由 `scripts/music-textures.cjs` 生成。外部站点、用户另行导入的规则和运行时获取的媒体内容由各自权利人管理。

## 渲染器与视频播放

React、React DOM、Scheduler、Tailwind CSS 和 Vite 注入的加载辅助代码使用其各自的 MIT 许可。对应文件为 `react.txt`、`react-dom.txt`、`scheduler.txt`、`tailwindcss.txt` 和 `vite.txt`。

[hls.js 1.7.5](https://github.com/video-dev/hls.js/tree/v1.7.5) 的上游声明见 `hls.js.txt`，其中包括 Dailymotion 和 Brightcove 的署名。[Apache License 2.0 全文](https://www.apache.org/licenses/LICENSE-2.0.txt) 见 `Apache-2.0.txt`。发行包还保留以下源文件的原始声明。

| hls.js 源文件 | 上游来源 | 许可或署名文件 |
| --- | --- | --- |
| `src/utils/cea-608-parser.ts` | DASH Industry Forum，dash.js 字幕解析器 | `hls.js-cea-608-parser.txt` |
| `src/utils/vttcue.ts` | vtt.js Contributors | `hls.js-vttcue.txt` |
| `src/utils/utf8-utils.ts` | Masanao Izumo，utf.js | `hls.js-utf8-utils.txt` |
| `src/utils/attr-list.ts` | [Gil Pedersen，M3U8Parse](https://github.com/kanongil/m3u8parse.js/blob/2fdb40c3c9060427ca4b0e22cc960c7390d643f3/README.md#license) | `m3u8parse-BSD-2-Clause.md` |

下列组件已包含在 hls.js 的 ESM 文件中。组件名取自 `dist/hls.mjs.map`，版本取自 hls.js 发布包的 `package.json`。各项许可均取自对应版本 npm 原包中的 `LICENSE`。

| 组件 | 随附原文 |
| --- | --- |
| [eventemitter3 5.0.4](https://www.npmjs.com/package/eventemitter3/v/5.0.4) | `eventemitter3-5.0.4.txt` |
| [url-toolkit 2.2.5](https://www.npmjs.com/package/url-toolkit/v/2.2.5) | `url-toolkit-2.2.5.txt` |
| [@svta/cml-cmcd 2.4.0](https://www.npmjs.com/package/@svta/cml-cmcd/v/2.4.0) | `svta-cml-cmcd-2.4.0.txt` |
| [@svta/cml-id3 1.0.6](https://www.npmjs.com/package/@svta/cml-id3/v/1.0.6)、[@svta/cml-structured-field-values 1.1.3](https://www.npmjs.com/package/@svta/cml-structured-field-values/v/1.1.3) | 两份原文完全相同，共用 `svta-cml-id3-and-structured.txt` |

## 主进程依赖与复核

[saxes 6.0.0](https://github.com/lddubeau/saxes/blob/v6.0.0/LICENSE) 的 npm 包缺少单独的许可文件，已从同版本上游补入 `saxes-6.0.0.txt`，其中保留 sax 和其他贡献者的原始声明。[@tokenizer/token 0.3.0](https://www.npmjs.com/package/@tokenizer/token/v/0.3.0) 的 MIT 原文取自该包 `README.md` 的 Licence 一节。

安装锁定依赖后，`scripts/third-party-notices.cjs` 在本地核对 `package-lock.json`、已安装的生产依赖、上游声明和内嵌组件，生成发行清单。此步骤不联网。更新依赖时，请同步核对上游许可与版本，并运行 `node --test tests/third-party-notices.test.cjs`。
