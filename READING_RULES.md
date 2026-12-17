# 在本机维护小说和漫画规则

## 预览、应用与回退

1. 首次安装含这些改动的版本后，从托盘完全退出再启动。打开「设置 → 内容 → 本地规则」里的「小说书源」或「漫画漫源」。
2. 展开「可更新的来源」，核对 ID 和当前版本。先用原有的 Legado 导入或「新增自定义图源」添加站点，再把列表里的真实 ID 填入规则文件。
3. 选择「本地规则包」，打开可信的 UTF-8 JSON 文件。逐项核对来源、版本、域名和字段差异，确认后点「备份并应用」。预览只在本机解析文件，不访问网站，也不会自动下载规则。
4. 重新搜索或打开作品，核对目录、正文或图片。预览成功仅表示格式通过检查。站点能否访问、所选元素是否正确，需要用实际作品确认。
5. 需要撤销时，在同一来源页选择「回退上次更新」，核对来源后点「确认回退」。小说和漫画各保留最近一次应用前的规则备份。应用和回退都保留本机 ID、开关和排序。

预览后若来源列表已变化，重新选取文件再核对。应用后若修改或移除了涉及的来源，或回退要恢复的地址已被另一个 Legado 书源占用，程序会暂停回退，避免覆盖后来的改动。单独调整开关、排序或新增地址无冲突的来源仍可回退。

## 可更新的范围

| 来源 | 可维护内容 |
| --- | --- |
| 已导入的 Legado 小说书源 | 同路径换域名、搜索地址、搜索结果、目录、正文提取规则 |
| 笔趣阁精选 `biqugetv`、哔哩轻小说 `linovelib` | 仅支持同路径换域名，保留原来的请求、编码和解析方式 |
| 已添加的自定义漫画源 | 同路径换域名、搜索地址、图片请求来源页、搜索结果、章节和图片选择器 |
| 全本小说网、XManhua、漫画人、DM5、拷贝漫画 | 部分地址或接口协议写在客户端中，需随程序更新。规则包无法修改这些来源或发现页 |

每个文件只能包含一种类型。使用数字 `schema: 1` 和对应的 `domain`，每条填写原 ID、字符串版本号及需要调整的字段。版本号由 1 至 4 段数字组成，每段最多 6 位，按数字比较，`1.10` 高于 `1.9`。初始版本为 `0`，相同或更低的版本和无实质改动的条目会跳过。文件上限 512 KB，最多 100 条，ID 不可重复。任何不支持的条目都会让整包预览失败。

## 小说示例

以下地址仅供演示。把 `替换为本机书源ID` 改为列表里的 Legado ID，核对选择器后再使用。只换内置域名时，仅保留第二条并换成实际可用的同站地址。

```json
{
  "schema": 1,
  "domain": "novel",
  "sources": [
    {
      "id": "替换为本机书源ID",
      "version": "1.1",
      "baseURL": "https://books.example",
      "searchUrl": "/search?q={{key}}",
      "ruleSearch": {
        "bookList": ".book",
        "name": "a.title@text",
        "bookUrl": "a.title@href",
        "author": ".author@text",
        "coverUrl": "img@src",
        "intro": ".summary@text"
      },
      "ruleBookInfo": { "tocUrl": "a.catalog@href" },
      "ruleToc": {
        "chapterList": ".chapters a",
        "chapterName": "text",
        "chapterUrl": "href"
      },
      "ruleContent": { "content": "#content@html" }
    },
    {
      "id": "biqugetv",
      "version": "1",
      "baseURL": "https://books.example"
    }
  ]
}
```

小说搜索字段写作 `searchUrl`，可使用相对路径或完整 HTTPS 地址，关键字用一个 `{{key}}` 或 `@keyword` 占位。列表字段使用 CSS 选择器，其他字段可按 `@` 串联。终端字段支持 `text`、`ownText`、`html`、`href`、`src`。链接取 `href`，封面取 `src`。目录直接在详情页时可省略 `ruleBookInfo`。未提供的字段保留当前值。

## 漫画示例

```json
{
  "schema": 1,
  "domain": "comic",
  "sources": [
    {
      "id": "替换为本机自定义漫画源ID",
      "version": "2",
      "baseURL": "https://comics.example",
      "searchURL": "https://comics.example/find?q=@keyword",
      "referer": "https://comics.example/",
      "searchList": "article.book",
      "titleSelector": ".title",
      "urlSelector": "a.title",
      "coverSelector": "img",
      "chapterSelector": ".chapters a",
      "imageSelector": "#pages img"
    }
  ]
}
```

漫画搜索字段写作 `searchURL`，需要完整 HTTPS 地址和一个 `@keyword`。标题、链接、封面选择器相对于每条搜索结果执行。章节选择器要选中链接元素，图片选择器要选中图片元素。`referer` 指获取漫画章节页面时使用的来源页。

## 换域名和兼容性

- `baseURL` 只填写新的 HTTPS 站点根地址。使用公开域名，不写凭据、端口、路径或查询参数。客户端保留原来的路径，并同步替换同域的绝对搜索地址和漫画来源页。其他域名上的搜索接口如有变动，需要单独填写。
- 书架、历史和缓存继续使用原站点的作品标识，请求发送到新域名。换域名后再次导入 Legado 时使用当前地址。与现有书源地址冲突的更改会被拒绝。
- 应用或回退规则包、重新导入同地址的 Legado 书源并更改规则后，小说会在打开目录和正文时尝试重新获取内容。网络不可用时仍会使用本机已有副本，恢复后再次打开会重新获取。若作品路径、章节编号或协议也变了，请在书架中使用「换源」核对进度。
- 规则包只接受上述声明式字段，不接受脚本、正则替换、自定义请求头或执行命令。已有 Legado 导入入口继续使用原来的格式。

在开发目录执行 `node --test tests/reading-rules.test.cjs tests/reading-integrity.test.cjs tests/novel-cache.test.cjs tests/ipc.test.cjs` 可离线验证。
