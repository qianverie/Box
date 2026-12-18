const { createHash } = require('node:crypto');
const { isIP } = require('node:net');
const { isDeepStrictEqual } = require('node:util');
const { JSDOM } = require('jsdom');
const { DEFAULT_SOURCES } = require('./defaultSources.cjs');

const catalog = new Map(DEFAULT_SOURCES.map(s => [s.id, s]));
const endpoint = 'https://raw.githubusercontent.com/qianverie/Box/main/electron/rules/video.json';
const api = 'https://api.github.com/repos/qianverie/Box/contents/electron/rules/video.json?ref=main';
const MAX_BYTES = 512 * 1024;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function invalid(message) {
  throw new Error('规则包无效，' + message);
}

function version(value) {
  if (typeof value !== 'string' || !/^\d{1,6}(\.\d{1,6}){0,3}$/.test(value)) invalid('版本号格式错误');
  return value.split('.').map(Number);
}

function newer(next, prev) {
  const a = version(next);
  const b = version(prev);
  for (let i = 0; i < 4; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff > 0;
  }
  return false;
}

function checkUrl(value, original) {
  if (typeof value !== 'string' || !/^https?:\/\//.test(value)) invalid('缺少有效网址');
  const url = new URL(value);
  if (url.protocol !== 'https:' && value !== original) invalid('新地址必须使用 HTTPS');
  const host = url.hostname;
  if (url.username || url.password || url.port || isIP(host) ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || /\.(localhost|local|internal|lan)$/.test(host)) {
    invalid('地址必须使用公开域名');
  }
}

function validateFields(obj, allowed, required = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) invalid('字段类型错误');
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) invalid('不支持的字段 ' + key);
    if (typeof obj[key] === 'string' && obj[key].length > 2048) invalid('字段过长');
  }
  for (const key of required) {
    if (typeof obj[key] !== 'string' || !obj[key].trim()) invalid('缺少 ' + key);
  }
}

function checkRequest(req, original = {}) {
  validateFields(req, ['method','url','headers','query'], ['url']);
  checkUrl(req.url, original.url);
  if (req.method !== undefined && req.method !== 'GET') invalid('仅允许 GET 请求');
  if (!isDeepStrictEqual(req.headers, original.headers)) invalid('不允许更换自定义请求头');
  if (req.query !== undefined) {
    validateFields(req.query, Object.keys(req.query));
    for (const [k,v] of Object.entries(req.query)) {
      if (!/^[\w.-]{1,80}$/.test(k) || typeof v !== 'string') invalid('请求参数错误');
    }
  }
}

const fields = [...new Set(DEFAULT_SOURCES.flatMap(s => Object.keys(s)))];
function validatePack(pack) {
  if (pack?.schema !== 1 || !Array.isArray(pack.sources) || !pack.sources.length || pack.sources.length > 100) {
    invalid('请使用第 1 版影视规则格式');
  }
  const ids = new Set();
  const dom = new JSDOM('');
  try {
    for (const s of pack.sources) {
      validateFields(s, fields, ['id','title','name','category','baseURL','version']);
      if (ids.has(s.id)) invalid('片源 ID 重复');
      ids.add(s.id);
      const original = catalog.get(s.id);
      if (!original) continue; // Older clients ignore providers they do not ship.
      version(s.version);
      if (s.searchURL) checkUrl(s.searchURL, original.searchURL);
      if (s.category !== original.category || s.name !== original.name || s.userAgent !== original.userAgent) {
        invalid('片源身份或请求标识变更');
      }
      for (const key of ['baseURL','referer','releasePage']) {
        if (s[key]) checkUrl(s[key], original[key]);
      }
      for (const key of Object.keys(s)) {
        if (!['searchApiConfig','chapterApiConfig','enabled','priority','muliSources','useWebview','useNativePlayer','adBlocker'].includes(key)
            && typeof s[key] !== 'string') invalid('文本字段错误 ' + key);
      }
      for (const key of ['muliSources','useWebview','useNativePlayer','adBlocker']) {
        if (s[key] !== original[key]) invalid('不允许修改播放器选项');
      }
      for (const kind of ['search','chapter']) {
        const mode = s[kind + 'Mode'];
        const cfg = s[kind + 'ApiConfig'];
        if (mode === 'xpath') {
          if (cfg) invalid('XPath 规则不能包含接口配置');
          const selectors = kind === 'search' ? ['searchList','searchName','searchResult'] : ['chapterRoads','chapterResult'];
          if (kind === 'search' && !s.searchURL) invalid('缺少搜索地址');
          for (const key of selectors) {
            if (!s[key]) invalid('缺少 ' + key);
            try { dom.window.document.createExpression(s[key]); } catch { invalid('XPath 表达式错误 ' + key); }
          }
        } else if (mode === 'api') {
          const prev = original[kind + 'ApiConfig'];
          if (kind === 'search') {
            validateFields(cfg, ['request','listPath','namePath','sourcePath','coverPath','blurbPath','typePath','remarksPath','sourceTemplate'],
              ['listPath','namePath','sourcePath']);
            if (cfg.sourceTemplate) checkUrl(cfg.sourceTemplate, prev?.sourceTemplate);
          } else {
            if (!['nested','delimited'].includes(cfg?.format)) invalid('未知的剧集格式');
            validateFields(cfg, ['request','format','roadNamesPath','roadEpisodesPath','roadSeparator','episodeSeparator','fieldSeparator',
              'episodePage','roadsPath','roadNamePath','episodesPath','episodeNamePath','episodeUrlPath'],
              cfg.format === 'nested' ? ['episodesPath'] : ['roadEpisodesPath']);
            if (cfg.episodePage) checkRequest(cfg.episodePage, prev?.episodePage);
            if (cfg.format === 'nested' && !cfg.episodeUrlPath && !cfg.episodePage) invalid('缺少剧集链接配置');
          }
          for (const [key,value] of Object.entries(cfg)) {
            if (!['request','episodePage'].includes(key) && typeof value !== 'string') invalid('解析配置格式错误');
            if (key.endsWith('Path') && value && !/^\$(?:\.[\w-]+|\[(?:\*|\d+)\])*$/.test(value)) invalid('JSON 路径格式错误');
          }
          checkRequest(cfg.request, prev?.request);
        } else invalid('未知解析模式');
      }
    }
  } finally { dom.window.close(); }
  if (![...ids].some(id => catalog.has(id))) invalid('没有本机支持的片源');
  return pack.sources.filter(s => catalog.has(s.id));
}

function parsePack(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_BYTES) invalid('大小超过 512 KB');
  let pack;
  try { pack = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { invalid('无法解析 JSON'); }
  return validatePack(pack);
}

async function downloadPack(fetchImpl = fetch) {
  for (const url of [endpoint, api]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetchImpl(url, {
        signal: controller.signal, redirect: 'error', credentials: 'omit',
        headers: { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'Interlude-rules/1' },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      let size = 0;
      const chunks = [];
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > MAX_BYTES) invalid('大小超过 512 KB');
        chunks.push(chunk);
      }
      return parsePack(Buffer.concat(chunks).toString('utf8'));
    } catch (err) {
      if (url === api) {
        if (err.message.startsWith('规则包无效')) throw err;
        throw new Error(err.message === 'HTTP 404' ? '仓库尚未发布影视规则，已保留本地配置' : '无法获取规则，请检查网络或选择本地规则包');
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}

// Ignore preferences and migration data when checking whether a rule was edited locally.
function content({ enabled, priority, _ruleHash, _previousDetailUrls, ...rule }) {
  return rule;
}

function withPreferences(rule, current) {
  return { ...rule, enabled: current.enabled, priority: current.priority };
}

function upgrade(current, rule) {
  const previous = [...(current._previousDetailUrls || [])];
  const old = { origin: new URL(current.baseURL).origin, template: current.searchApiConfig?.sourceTemplate || '' };
  if (old.origin !== new URL(rule.baseURL).origin || old.template !== (rule.searchApiConfig?.sourceTemplate || '')) {
    previous.push(old);
  }
  return { ...withPreferences(rule, current), _ruleHash: digest(content(rule)), _previousDetailUrls: previous.slice(-16) };
}

function domains(s) {
  return new Set([s.baseURL, s.referer, s.releasePage, s.searchURL, s.searchApiConfig?.request?.url,
    s.chapterApiConfig?.request?.url, s.searchApiConfig?.sourceTemplate, s.chapterApiConfig?.episodePage?.url]
    .filter(Boolean).map(url => new URL(url).hostname));
}

function planChanges(current, rules) {
  const changes = [], skipped = [];
  for (const next of rules) {
    const prev = current.find(s => s.id === next.id);
    if (!prev) continue;
    if (prev._originalBaseOrigin || (prev._ruleHash ? prev._ruleHash !== digest(content(prev))
      : !isDeepStrictEqual(content(prev), content(catalog.get(prev.id))))) {
      skipped.push(prev.title || prev.id);
      continue;
    }
    if (!newer(next.version, prev.version)) continue;
    changes.push({ id: next.id, title: next.title, from: prev.version, to: next.version,
      oldUrl: prev.baseURL, newUrl: next.baseURL, hosts: [...domains(next)].filter(h => !domains(prev).has(h)) });
  }
  return { changes, skipped };
}

class RuleUpdates {
  constructor(store) {
    this.store = store;
    this.pending = null;
  }

  status() {
    const backup = this.store.getRuleBackup();
    const current = this.store.getSources();
    const canRollback = Boolean(backup?.items?.length && backup.items.every(entry => {
      const active = current.find(s => s.id === entry.before.id);
      return active && digest(content(active)) === entry.after;
    }));
    if (this.pending && digest([current, this.pending.rules]) !== this.pending.preview.token) this.pending = null;
    return { canRollback, changes: [], skipped: [], ...this.pending?.preview };
  }

  async checkDue() {
    const preview = this.pending?.preview;
    if (!this.store.getSettings().checkVideoRules || this.checking ||
        (preview?.origin === '本地文件' && preview.changes.length) ||
        Date.now() - this.store.getRuleCheckTime() < 86400000) return this.status();
    return this.check();
  }

  async check(text) {
    if (this.checking) throw new Error('正在检查规则，请稍后重试');
    this.checking = true;
    try {
      return await this.preview(text);
    } finally { this.checking = false; }
  }

  async preview(text) {
    this.pending = null;
    const rules = text === undefined ? await downloadPack() : parsePack(text);
    if (text === undefined) this.store.setRuleCheckTime(Date.now());
    const current = this.store.getSources();
    const preview = { ...planChanges(current, rules), token: digest([current, rules]), checkedAt: Date.now(),
      origin: text === undefined ? 'GitHub' : '本地文件' };
    this.pending = { rules, preview };
    return this.status();
  }

  apply(token) {
    const current = this.store.getSources();
    const { rules, preview } = this.pending || {};
    if (!preview?.changes.length || !token || token !== preview.token || token !== digest([current, rules])) {
      throw new Error('片源列表已变化，请重新检查');
    }
    const items = [];
    const merged = current.map(s => {
      if (!preview.changes.some(c => c.id === s.id)) return s;
      const next = upgrade(s, rules.find(r => r.id === s.id));
      items.push({ before: s, after: digest(content(next)) });
      return next;
    });
    this.store.commitFiles({ ruleBackup:{items, updatedAt:Date.now()}, sources:merged });
    const result = this.store.getSources();
    this.pending = null;
    return result;
  }

  rollback() {
    if (!this.status().canRollback) throw new Error('没有可回退的版本，或规则已被修改');
    const { items } = this.store.getRuleBackup();
    const result = this.store.saveSources(this.store.getSources().map(s => {
      const entry = items.find(i => i.before.id === s.id);
      return entry ? withPreferences(entry.before, s) : s;
    }));
    this.pending = null;
    return result;
  }
}

module.exports = { newer, upgrade, planChanges, RuleUpdates, parsePack, downloadPack, validatePack };
