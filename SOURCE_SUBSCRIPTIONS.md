# 内容维护与自定义来源订阅

在「设置 → 内容」可手动检查或关闭自动维护。三个数字为各模块已启用的来源数量，包含可能暂时不可用的来源。日常搜索和阅读界面不展示站点列表。维护人员仍可从「本地规则」核对单项配置。

默认开启定期维护和新来源接入。客户端运行 90 秒后首次检查是否到期，随后每半小时检查一次。一般每 24 小时检查更新，每 7 天发现新来源。遇到搜索或播放时自动维护会延后。手动点击「立即检查」可以提前检查。关闭新来源接入后只维护已有规则。每轮最多验证 10 条，超过时后续分批处理。

维护任务只使用预置测试词或订阅中指定的公开作品名称，检查匹配标题及剧集或章节目录，不播放媒体。失败保留原配置。新增来源会参与之后的正常搜索，并收到搜索词。订阅前请核实维护方。自定义订阅在本机保存，随客户端数据备份导出的已接入规则不包含订阅地址和维护历史。

连续失败的托管规则会暂缓搜索，约三天后复查。新版本失效且旧版本复测通过时自动退回。也可以撤销最近一批更新，新增来源会停用以保留书架关联。停止订阅时停用该订阅下由程序管理的条目，保留手动改写的条目。

## 订阅格式

在「设置 → 内容 → 管理订阅」填写自定义名称和规则地址，选择「信任并订阅」，然后点「立即检查」。

将 UTF-8 JSON 文件放在可信的公开 HTTPS 地址，添加该文件的直链。每份订阅支持 1 到 32 个来源，大小上限 512 KiB。按需填写 video、comic、novel 数组，省略未使用的模块。下方域名仅作示例，请用实际地址和选择器替换。

```json
{
  "schema": 1,
  "video": [{
    "name": "示例影视",
    "version": "1.0",
    "api": "https://video.example.com/api.php/provide/vod"
  }],
  "comic": [{
    "name": "示例漫画",
    "version": "1.0",
    "baseURL": "https://comic.example.com/",
    "searchURL": "/search?q=@keyword",
    "searchList": "article",
    "titleSelector": "a.title",
    "urlSelector": "a.title",
    "coverSelector": "img",
    "chapterSelector": ".chapters a",
    "imageSelector": "#reader img"
  }],
  "novel": [{
    "bookSourceName": "示例小说",
    "bookSourceUrl": "https://books.example.com/",
    "version": "1.0",
    "testKeyword": "斗破苍穹",
    "searchUrl": "/search?q={{key}}",
    "ruleSearch": {
      "bookList": "article",
      "name": "a.title@text",
      "bookUrl": "a.title@href",
      "coverUrl": "img@src"
    },
    "ruleToc": {
      "chapterList": ".chapters a",
      "chapterName": "text",
      "chapterUrl": "href"
    },
    "ruleContent": { "content": "#content@html" }
  }]
}
```

同一订阅的同一模块内名称须唯一。换域名或修改选择器时，保留名称，递增版本号。版本号用字符串表示，允许一到四段数字。每条规则可选填 testKeyword，建议使用该站能搜到且有目录的公开作品名，勿填写私人信息。

影视支持标准 MacCMS JSON 接口。漫画使用 CSS 选择器，标题、链接、封面默认分别取 a、a、img。小说支持 Legado 纯选择器子集，目录独立时可补充 ruleBookInfo.tocUrl，例如 `a.toc@href`。漫画和小说的搜索地址须与站点同源，且仅含一个关键字占位符。

下载不跟随重定向，不发送登录凭据。请勿使用私网地址、IP 直链或自定义端口。文件中的脚本、请求头、正则替换和不受支持的字段会导致整份订阅被拒绝。候选来源需通过搜索和目录检查，实际播放或阅读仍取决于站点可用性。

内置动漫订阅单独读取 [KazumiRules 的 main 索引](https://raw.githubusercontent.com/Predidit/KazumiRules/main/index.json)，按需下载单条规则，支持 XPath 和部分 GET 接口。需要验证脚本或 POST 的规则会跳过。
