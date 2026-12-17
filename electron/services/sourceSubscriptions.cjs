const { createHash } = require('node:crypto');
const { JSDOM } = require('jsdom');
const { downloadPublicText, publicUrl, checkPublicHosts } = require('./publicDownload.cjs');

const MAX_BYTES = 512 * 1024;
const KAZUMI = 'https://raw.githubusercontent.com/Predidit/KazumiRules/main/';
const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);

function invalid(reason) {
  throw Error('订阅规则无效，' + reason);
}

function fields(item, allowed) {
  if (!item || typeof item !== 'object' || Array.isArray(item) ||
      Object.getPrototypeOf(item) !== Object.prototype || Object.keys(item).some(k => !allowed.includes(k))) {
    invalid('存在不支持的字段');
  }
}

function text(value, limit = 512) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit ||
      /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|##|@js\b|<(?:script|js)\b|(?:javascript|data|file|vbscript)\s*:/i.test(value)) {
    invalid('仅接受非空的单行文本和声明式规则');
  }
  return value.trim();
}

function version(value) {
  if (typeof value !== 'string' || !/^\d{1,6}(?:\.\d{1,6}){0,3}$/.test(value)) invalid('需要数字版本号');
  return value;
}

function json(input) {
  if (typeof input !== 'string') return input;
  if (Buffer.byteLength(input) > MAX_BYTES) invalid('文件超过 512 KiB');
  try { return JSON.parse(input.replace(/^\uFEFF/, '')); }
  catch { invalid('文件不是合法的 JSON'); }
}

function validateSubscriptionUrl(value) {
  const url = publicUrl(value);
  for (const key of url.searchParams.keys()) {
    if (/token|secret|password|authorization|credential|api[-_]?key|^auth$|signature/i.test(key)) {
      invalid('订阅地址不能携带登录凭据');
    }
  }
  return url.href;
}

function baseAddress(raw) {
  const url = publicUrl(text(raw, 2048));
  if (url.search) invalid('站点地址不能带查询参数');
  return url;
}

function sameSite(value, base) {
  const url = publicUrl(text(value, 2048), base);
  if (url.origin !== base.origin) invalid('搜索和引用地址必须与该站点同源');
  return url.href;
}

function searchAddress(value, base, novel = false) {
  let template = text(value, 2048);
  if (novel) template = template.replace(/\{\{key\}\}|@keyword/gi, '@keyword');
  if (template.match(/@keyword/g)?.length !== 1 || /[@{}]/.test(template.replace('@keyword', ''))) {
    invalid('需要且仅需一个搜索关键字');
  }
  const url = sameSite(template, base);
  if (!url.includes('@keyword')) invalid('搜索关键字位置错误');
  return url;
}

function selector(doc, raw, field, novel = false) {
  const value = text(raw, 256);
  const list = ['bookList','chapterList'].includes(field);
  const parts = novel && !list ? value.split('@').map(p => p.trim()) : [value];
  if (novel && !list) {
    const suffix = parts.at(-1);
    if (field.endsWith('Url') && suffix !== (field === 'coverUrl' ? 'src' : 'href')) invalid('缺少 URL 属性选择器');
    if (['href','src','text','ownText','html'].includes(suffix)) parts.pop();
  }
  if (parts.length > 5) invalid('选择器层数过多');
  for (let css of parts) {
    if (novel && /^(class|id|tag)\./i.test(css)) {
      const short = /^(class|id|tag)\.([\w-]+)(?:\.(\d+))?$/.exec(css);
      if (!short || (list && short[3])) invalid('快捷选择器格式错误');
      css = ({class:'.', id:'#', tag:''})[short[1]] + short[2];
    }
    if (!css || /[\\@{}<]|:has\s*\(/i.test(css)) invalid('不支持该选择器');
    try { doc.querySelectorAll(css); } catch { invalid('CSS 选择器格式错误'); }
  }
  return value;
}

const common = ['version','testKeyword'];
function customVideo(row, name) {
  fields(row, [...common, 'name', 'api']);
  const api = baseAddress(row.api);
  if (!/\/api\.php\/provide\/vod\/?$/i.test(api.pathname)) invalid('需要 MacCMS JSON 接口地址');
  const request = query => ({method:'GET', url:api.href, query:{ac:'detail', ...query}});
  return {
    type:'movie', category:'movie', title:name, tag:'MacCMS', baseURL:api.origin,
    releasePage:api.origin, referer:api.origin + '/', searchMode:'api', chapterMode:'api',
    useWebview:true, useNativePlayer:true, adBlocker:true, muliSources:true,
    searchApiConfig:{
      request:request({wd:'@keyword'}), listPath:'$.list[*]', namePath:'$.vod_name',
      sourcePath:'$.vod_id', coverPath:'$.vod_pic', typePath:'$.type_name',
      remarksPath:'$.vod_remarks', blurbPath:'$.vod_blurb',
    },
    chapterApiConfig:{
      request:request({ids:'@source'}), format:'delimited', roadNamesPath:'$.list[0].vod_play_from',
      roadEpisodesPath:'$.list[0].vod_play_url', roadSeparator:'$$$', episodeSeparator:'#', fieldSeparator:'$',
    },
  };
}

function customComic(row, doc) {
  const selectors = ['searchList','titleSelector','urlSelector','coverSelector','chapterSelector','imageSelector'];
  fields(row, [...common, 'name','baseURL','searchURL','referer', ...selectors]);
  const base = baseAddress(row.baseURL);
  const result = {
    mode:'custom', category:'comic', baseURL:base.href, searchURL:searchAddress(row.searchURL, base),
    referer:row.referer === undefined ? base.origin + '/' : sameSite(row.referer, base),
  };
  const defaults = {titleSelector:'a', urlSelector:'a', coverSelector:'img'};
  for (const key of selectors) {
    result[key] = selector(doc, row[key] === undefined ? defaults[key] : row[key], key);
  }
  return result;
}

function customNovel(row, doc, name) {
  const groups = {
    ruleSearch:['bookList','name','bookUrl','author','coverUrl','intro'], ruleBookInfo:['tocUrl'],
    ruleToc:['chapterList','chapterName','chapterUrl'], ruleContent:['content'],
  };
  fields(row, [...common, 'bookSourceName','bookSourceUrl','searchUrl', ...Object.keys(groups)]);
  const base = baseAddress(row.bookSourceUrl);
  const legado = {
    bookSourceName:name, bookSourceUrl:base.href, searchUrl:searchAddress(row.searchUrl, base, true),
  };
  for (const [group, keys] of Object.entries(groups)) {
    if (group === 'ruleBookInfo' && row[group] === undefined) continue;
    fields(row[group], keys);
    legado[group] = {};
    for (const key of keys) {
      if (['author','coverUrl','intro'].includes(key) && row[group][key] === undefined) continue;
      legado[group][key] = selector(doc, row[group][key], key, true);
    }
  }
  return {mode:'legado', category:'novel', tag:'Legado 书源', baseURL:base.href, legado};
}

// IDs are stable across host and selector changes. A publisher never chooses
// a local ID or controls enablement, priority, migration or backup metadata.
function parseSubscription(input, {namespace = ''} = {}) {
  const pack = json(input);
  const result = {video:[], comic:[], novel:[]};
  const domains = Object.keys(result);
  fields(pack, ['schema', ...domains]);
  if (pack.schema !== 1 || domains.some(key => key in pack && !Array.isArray(pack[key]))) invalid('需要第 1 版订阅格式');
  const size = domains.reduce((n, key) => n + (pack[key]?.length || 0), 0);
  if (!size || size > 32) invalid('每份订阅需要 1 到 32 个来源');
  const dom = new JSDOM('');
  try {
    const doc = dom.window.document;
    for (const domain of domains) {
      const names = new Set();
      for (const row of pack[domain] || []) {
        const name = text(domain === 'novel' ? row?.bookSourceName : row?.name, 80).normalize('NFC');
        if (names.has(name)) invalid('同一模块来源重名');
        names.add(name);
        const rule = domain === 'video' ? customVideo(row, name)
          : domain === 'comic' ? customComic(row, doc) : customNovel(row, doc, name);
        result[domain].push({
          id:'sub-' + domain + '-' + digest([namespace, domain, name]), name,
          version:version(row.version), enabled:true, priority:50, ...rule,
          ...(row.testKeyword === undefined ? {} : {testKeyword:text(row.testKeyword, 64)}),
        });
      }
    }
  } finally { dom.window.close(); }
  return result;
}

async function fetchSubscription(raw, options = {}) {
  const url = validateSubscriptionUrl(raw);
  const data = await downloadPublicText(url, {...options, maxBytes:MAX_BYTES});
  const result = parseSubscription(data, {namespace:options.namespace || url});
  const hosts = new Set(Object.values(result).flat().map(rule => new URL(rule.baseURL).hostname));
  await checkPublicHosts(hosts, options);
  return result;
}

function kazumiName(value) {
  if (typeof value !== 'string' || !/^[\w-]{1,64}$/.test(value) || value === 'index') invalid('规则名称无效');
  return value;
}

async function fetchKazumiIndex(options = {}) {
  const rows = json(await downloadPublicText(KAZUMI + 'index.json', {...options, maxBytes:MAX_BYTES}));
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) invalid('索引长度无效');
  const seen = new Set();
  return rows.map(row => {
    const name = kazumiName(row?.name);
    if (seen.has(name)) invalid('索引中存在重复来源');
    seen.add(name);
    return {
      name, version:version(row.version), useNativePlayer:row.useNativePlayer !== false,
      antiCrawlerEnabled:row.antiCrawlerEnabled === true,
      lastUpdate:Number.isSafeInteger(row.lastUpdate) ? row.lastUpdate : 0,
    };
  });
}

function template(value, markers) {
  const raw = text(value, 2048);
  const rest = raw.replace(/@([a-zA-Z]\w*)/g, (_, key) => {
    if (!markers.includes(key)) invalid('请求占位符不受支持');
    return '';
  });
  if (/[@{}]/.test(rest)) invalid('请求参数无效');
  return raw;
}

function apiRequest(req, required, hosts) {
  fields(req, ['url','method','query']);
  if (req.method !== undefined && req.method !== 'GET') invalid('仅支持 GET 请求');
  const markers = required ? [required] : ['source','episodeUrl','roadIndex','roadNumber','episodeNumber'];
  const url = publicUrl(template(req.url, markers));
  hosts.add(url.hostname);
  const query = {};
  if (req.query !== undefined) {
    if (!req.query || Object.getPrototypeOf(req.query) !== Object.prototype ||
        Object.keys(req.query).length > 24) invalid('接口查询参数无效');
    for (const [key, value] of Object.entries(req.query)) {
      if (!/^[\w.-]{1,80}$/.test(key) || Object.hasOwn(Object.prototype, key) ||
          /token|password|secret|authorization|credential|signature/i.test(key)) invalid('接口查询参数无效');
      query[key] = template(value, markers);
    }
  }
  if (required && ![url.href, ...Object.values(query)].some(v => v.includes('@' + required))) {
    invalid('接口缺少必要的占位符');
  }
  return {method:'GET', url:url.href, query};
}

function apiPaths(input, required, optional) {
  const paths = {};
  for (const key of [...required, ...optional]) {
    if (!required.includes(key) && !input[key]) continue;
    const path = text(input[key], 180);
    if (!/^\$(?:\.[\w-]+|\[(?:\*|\d+)\]){1,16}$/.test(path) ||
        /\.(?:__proto__|prototype|constructor)\b/.test(path)) invalid('JSON 路径格式错误');
    paths[key] = path;
  }
  return paths;
}

function searchApi(config, chapterMode, hosts) {
  const required = ['listPath','namePath','sourcePath'];
  const optional = ['coverPath','typePath','blurbPath','remarksPath'];
  fields(config, ['request','sourceTemplate', ...required, ...optional]);
  const result = {request:apiRequest(config.request, 'keyword', hosts), ...apiPaths(config, required, optional)};
  if (config.sourceTemplate || chapterMode === 'xpath') {
    const url = publicUrl(template(config.sourceTemplate, ['source']));
    if (!url.href.includes('@source')) invalid('缺少详情页模板');
    hosts.add(url.hostname);
    result.sourceTemplate = url.href;
  }
  return result;
}

function chapterApi(config, hosts) {
  fields(config, ['request','format','roadNamesPath','roadEpisodesPath',
    'roadSeparator','episodeSeparator','fieldSeparator','episodePage']);
  if (config.format !== 'delimited') invalid('暂不支持该剧集接口');
  const result = {
    request:apiRequest(config.request, 'source', hosts), format:'delimited',
    ...apiPaths(config, ['roadEpisodesPath'], ['roadNamesPath']),
  };
  for (const key of ['roadSeparator','episodeSeparator','fieldSeparator']) {
    if (config[key] !== undefined) result[key] = text(config[key], 8);
  }
  if (config.episodePage) result.episodePage = apiRequest(config.episodePage, null, hosts);
  return result;
}

const searchSelectors = ['searchList','searchName','searchResult'];
const chapterSelectors = ['chapterRoads','chapterResult'];

function kazumiRule(input, name, hosts) {
  fields(input, ['api','name','type','version','baseURL','referer','userAgent','searchURL',
    'muliSources','useWebview','useNativePlayer','adBlocker','usePost','useLegacyParser','antiCrawlerConfig',
    'searchMode','chapterMode','searchApiConfig','chapterApiConfig', ...searchSelectors, ...chapterSelectors]);
  if (input.name !== name || input.type !== 'anime' || input.userAgent || input.usePost || input.useLegacyParser ||
      input.useNativePlayer === false) invalid('不支持此规则的名称、类型或请求模式');
  if (input.antiCrawlerConfig !== undefined) {
    const extra = input.antiCrawlerConfig;
    fields(extra, ['enabled','captchaType','captchaImage','captchaInput','captchaButton',
      'captchaDetectType','captchaDetectValue','captchaScript']);
    if (extra.enabled !== false || Object.entries(extra).some(([key, value]) =>
      ['captchaType','captchaDetectType'].includes(key) ? !Number.isInteger(value) : !!value)) {
      invalid('不支持验证脚本');
    }
  }
  const base = baseAddress(input.baseURL);
  hosts.add(base.hostname);
  const {searchMode = 'xpath', chapterMode = 'xpath'} = input;
  if (![searchMode, chapterMode].every(mode => ['xpath','api'].includes(mode))) invalid('解析模式无效');
  const rule = {
    id:'kazumi-' + digest([name]), name, title:name, version:version(input.version),
    tag:'Kazumi 社区规则', type:'anime', category:'anime', baseURL:base.href, releasePage:base.href,
    referer:input.referer ? sameSite(input.referer, base) : base.origin + '/',
    enabled:true, priority:50, useNativePlayer:true, useWebview:true, adBlocker:true,
    muliSources:input.muliSources !== false, searchMode, chapterMode,
  };
  const xpath = [];
  if (searchMode === 'api') {
    if (input.searchURL || searchSelectors.some(key => input[key])) invalid('搜索模式冲突');
    rule.searchApiConfig = searchApi(input.searchApiConfig, chapterMode, hosts);
  } else {
    if (input.searchApiConfig) invalid('搜索模式冲突');
    rule.searchURL = searchAddress(input.searchURL, base);
    xpath.push(...searchSelectors);
  }
  if (chapterMode === 'api') {
    if (chapterSelectors.some(key => input[key])) invalid('详情模式冲突');
    rule.chapterApiConfig = chapterApi(input.chapterApiConfig, hosts);
  } else {
    if (input.chapterApiConfig) invalid('详情模式冲突');
    xpath.push(...chapterSelectors);
  }
  if (xpath.length) {
    const dom = new JSDOM('');
    try {
      for (const key of xpath) {
        rule[key] = text(input[key]);
        try { dom.window.document.createExpression(rule[key]); }
        catch { invalid('XPath 格式错误'); }
      }
    } finally { dom.window.close(); }
  }
  return rule;
}

async function fetchKazumiRule(name, options = {}) {
  const url = KAZUMI + kazumiName(name) + '.json';
  const input = json(await downloadPublicText(url, {...options, maxBytes:MAX_BYTES}));
  const hosts = new Set();
  const rule = kazumiRule(input, name, hosts);
  await checkPublicHosts(hosts, options);
  return rule;
}

module.exports = {
  validateSubscriptionUrl, parseSubscription, fetchSubscription, fetchKazumiIndex,
  fetchKazumiRule, downloadPublicText,
};
