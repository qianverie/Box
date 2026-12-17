const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { isIP } = require('node:net');
const { JSDOM } = require('jsdom');

const MAX_BYTES = 512 * 1024;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ruleHash = ({ enabled, priority, ...rule }) => hash(rule);
const novelFields = {
  ruleSearch: ['bookList', 'name', 'bookUrl', 'author', 'coverUrl', 'intro'],
  ruleBookInfo: ['tocUrl'],
  ruleToc: ['chapterList', 'chapterName', 'chapterUrl'],
  ruleContent: ['content'],
};
const comicFields = ['searchList', 'titleSelector', 'urlSelector', 'coverSelector', 'chapterSelector', 'imageSelector'];

function invalid(message) {
  throw Error('规则包无效，' + message);
}

function fields(obj, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !Object.keys(obj).length) invalid('缺少规则字段');
  for (const field of Object.keys(obj)) if (!allowed.includes(field)) invalid('不支持字段 ' + field);
}

function text(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048 || /[\x00-\x1f]/.test(value)) {
    invalid('请填写非空的单行文本，最多 2048 字符');
  }
  return value.trim();
}

function version(value) {
  if (typeof value !== 'string' || !/^\d{1,6}(\.\d{1,6}){0,3}$/.test(value)) invalid('版本号格式错误');
  return value.split('.').map(part => part.padStart(6, '0')).join('').padEnd(24, '0');
}

function https(value, base) {
  let url;
  try { url = new URL(value, base); } catch { invalid('网址格式错误'); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      isIP(host) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || /\.(localhost|local|internal|lan)$/.test(host) ||
      /[\\\s]/.test(value) || (!base && !/^https:\/\/[^/]/i.test(value))) invalid('请使用公开域名的 HTTPS 地址');
  return url;
}

function validateSearch(value, base, novel) {
  const marker = novel ? /\{\{key\}\}|@keyword/gi : /@keyword/g;
  if (value.match(marker)?.length !== 1 || /[{}]/.test(value.replace(marker, ''))) invalid('搜索地址需要一个关键字占位符');
  const checked = https(value.replace(marker, 'KEYWORD'), novel ? base : undefined);
  if (checked.origin !== https(value.replace(marker, 'example'), novel ? base : undefined).origin ||
      (!checked.pathname.includes('KEYWORD') && !checked.search.includes('KEYWORD'))) invalid('关键字必须位于路径或查询参数中');
  return checked.hostname;
}

function validateSelector(doc, value, field, novel) {
  if (/##|@js\b|javascript:|<script|<js>/i.test(value)) invalid('规则包不接受脚本或正则替换');
  const list = ['chapterList', 'bookList'].includes(field);
  const parts = novel && !list ? value.split('@').map(p => p.trim()) : [value];
  if (novel && !list) {
    const last = parts.at(-1);
    if (['chapterUrl', 'tocUrl', 'bookUrl'].includes(field) && last !== 'href') invalid(field + ' 需要 href');
    if (field === 'coverUrl' && last !== 'src') invalid('coverUrl 需要 src');
    if (['text', 'ownText', 'html', 'href', 'src'].includes(last)) parts.pop();
  }
  for (let css of parts) {
    if (novel && /^(class|tag|id)\./i.test(css)) {
      const short = /^(class|tag|id)\.([\w-]+)(?:\.(\d+))?$/.exec(css);
      if (!short || (list && short[3])) invalid(field + ' 快捷选择器格式错误');
      css = ({ class: '.', tag: '', id: '#' })[short[1]] + short[2];
    }
    try { doc.querySelectorAll(css); } catch { invalid(field + ' 选择器格式错误'); }
  }
}

function origin(value) {
  try { return new URL(value).origin; } catch { return ''; }
}

function move(value, from, to) {
  if (!from || !to || from === to || origin(value) !== from) return value;
  // Preserve raw template markers (notably {{key}}) in the path.
  return value.replace(/^https?:\/\/[^/?#]+/i, to);
}

// Keep the original origin on renderer-facing URLs so shelf, history and cache keys
// stay stable. Only transport URLs on this source's own origin are translated.
function readingLink(source, item, field, outgoing = false) {
  if (!item || !source._readingOrigin) return item;
  const saved = source._readingOrigin, live = origin(source.baseURL);
  const value = outgoing ? move(item[field], live, saved) : move(item[field], saved, live);
  return value === item[field] ? item : { ...item, [field]: value };
}

async function readingSearch(sources, promise) {
  const groups = await promise;
  for (const group of groups) {
    const src = sources.find(s => s.id === group.sourceId);
    if (src?._readingOrigin) group.items = group.items.map(item => readingLink(src, item, 'detailUrl', true));
  }
  return groups;
}

// Stream one group at a time through the same canonical URL mapping used by
// shelf migration and the non-streaming search API.
function readingSearchPlan(sources, keyword, streamProxy, searchAll) {
  return sources.filter(s => s.enabled !== false && s.category !== 'nsfw').map(source => ({
    sourceId: source.id,
    sourceName: source.name || source.id,
    async run(signal) {
      const [group] = await readingSearch([source], searchAll([source], keyword, { streamProxy, signal }));
      return group;
    },
  }));
}

async function readingDetails(source, promise) {
  const detail = await promise;
  if (source._readingOrigin) detail.chapters = detail.chapters.map(ch => readingLink(source, ch, 'url', true));
  return detail;
}

function update(source, kind, entry, doc) {
  const novel = kind === 'legado';
  const allowed = novel ? ['searchUrl', ...Object.keys(novelFields)]
    : kind === 'custom' ? ['searchURL', 'referer', ...comicFields] : [];
  fields(entry, ['id', 'version', 'baseURL', ...allowed]);
  if (!Object.keys(entry).some(k => k !== 'id' && k !== 'version')) invalid('每个来源至少需要一项变更');
  const next = { ...source, _readingVersion: entry.version };
  const values = novel ? (next.legado = { ...source.legado }) : next;
  const diff = [], hosts = new Set();
  function change(target, key, value, label = key) {
    if (target[key] === value) return;
    diff.push({ field: label, before: String(target[key] || ''), after: value });
    target[key] = value;
  }
  if (entry.baseURL !== undefined) {
    const previous = origin(source.baseURL);
    const url = https(text(entry.baseURL));
    if (!/^https?:\/\//.test(previous) || url.origin + '/' !== url.href) invalid('baseURL 只允许换域名，不能改路径');
    if (previous !== url.origin) {
      if (source._readingOrigin === url.origin) delete next._readingOrigin;
      else next._readingOrigin = source._readingOrigin || previous;
      hosts.add(url.hostname);
      change(next, 'baseURL', move(source.baseURL, previous, url.origin));
      if (novel) values.bookSourceUrl = next.baseURL;
      for (const key of novel ? ['searchUrl'] : ['searchURL', 'referer']) {
        if (values[key] && entry[key] === undefined) change(values, key, move(values[key], previous, url.origin));
      }
    }
  }
  for (const key of allowed) {
    if (!Object.hasOwn(entry, key)) continue;
    if (novel && Object.hasOwn(novelFields, key)) {
      fields(entry[key], novelFields[key]);
      const group = values[key] = { ...values[key] };
      for (const [field, raw] of Object.entries(entry[key])) {
        const value = text(raw);
        validateSelector(doc, value, field, true);
        change(group, field, value, key + '.' + field);
      }
    } else {
      const value = text(entry[key]);
      if (key === 'searchURL' || key === 'searchUrl') hosts.add(validateSearch(value, next.baseURL, novel));
      else if (key === 'referer') hosts.add(https(value).hostname);
      else validateSelector(doc, value, key, false);
      change(values, key, value);
    }
  }
  return { next, diff, hosts: [...hosts] };
}

function registerReadingRules(handle, { store, dialog, getWindow }, domain, defaults, visible, validateMoves) {
  const sourceKey = domain + 'Sources', backupKey = domain + 'RuleBackup';
  const builtin = new Map(defaults.map(s => [s.id, s.mode]));
  const kind = s => {
    if (!s?.id || s.category === 'nsfw') return null;
    if (builtin.has(s.id)) return domain === 'novel' && ['biqugetv', 'linovelib'].includes(s.id) &&
      builtin.get(s.id) === s.mode ? 'domain' : null;
    if (domain === 'comic') return s.mode === 'custom' ? 'custom' : null;
    return s.mode === 'legado' && s.legado ? 'legado' : null;
  };
  const current = () => {
    const list = store.getJsonList(sourceKey, []);
    return list.concat(defaults.filter(d => !list.some(s => s.id === d.id)));
  };
  let pending;
  function rollbackPlan(list) {
    const backup = store._readJson(store.files[backupKey], null);
    if (!backup) return null;
    const blocked = { protected: true };
    if (!Array.isArray(backup.items) || !backup.items.length || backup.token !== hash(backup.items)) return blocked;
    const staged = new Map();
    for (const item of backup.items) {
      if (!kind(item?.before) || staged.has(item.before.id)) return blocked;
      const matches = list.filter(s => s.id === item.before.id);
      if (matches.length !== 1 || ruleHash(matches[0]) !== item.after) return blocked;
      const { id, enabled, priority } = matches[0];
      staged.set(id, { ...item.before, enabled, priority });
    }
    // An unchanged source can still conflict with a newly imported site at the old address.
    try { validateMoves?.(list, staged); } catch { return blocked; }
    return { token: backup.token, staged };
  }
  function status() {
    const list = current();
    if (pending && pending.snapshot !== hash(list)) pending = null;
    const rollback = rollbackPlan(list);
    return {
      eligible: list.filter(kind).map(s => ({ id: s.id, name: s.name, version: s._readingVersion || '0' })),
      rollbackToken: rollback?.token || null,
      rollbackNames: rollback?.staged ? [...rollback.staged.values()].map(s => s.name) : [],
      protected: !!rollback?.protected,
      ...pending?.preview,
    };
  }
  handle(domain + ':rulesStatus', status);
  handle(domain + ':rulesOpen', async (_, sender) => {
    const result = await dialog.showOpenDialog(getWindow(sender), {
      title: domain === 'novel' ? '预览小说规则包' : '预览漫画规则包',
      filters: [{ name: 'Interlude 本地规则', extensions: ['json'] }], properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    pending = null;
    const file = result.filePaths[0];
    if ((await fs.stat(file)).size > MAX_BYTES) invalid('大小超过 512 KB');
    const raw = await fs.readFile(file);
    if (raw.length > MAX_BYTES) invalid('大小超过 512 KB');
    let pack;
    try { pack = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')); } catch { invalid('无法解析 JSON'); }
    fields(pack, ['domain', 'schema', 'sources']);
    if (pack.domain !== domain || pack.schema !== 1 || !Array.isArray(pack.sources) ||
        !pack.sources.length || pack.sources.length > 100) invalid('请使用对应类型的第 1 版规则，最多 100 项');
    const list = current(), seen = new Set(), staged = new Map(), changes = [], skipped = [];
    const doc = JSDOM.fragment('');
    for (const entry of pack.sources) {
      const id = text(entry?.id);
      if (seen.has(id)) invalid('重复的来源 ID ' + id);
      seen.add(id);
      const matches = list.filter(s => s.id === id);
      if (matches.length !== 1 || !kind(matches[0])) invalid('来源不存在、重复或不支持更新 ' + id);
      const source = matches[0], from = source._readingVersion || '0';
      const { next, diff, hosts } = update(source, kind(source), entry, doc);
      if (version(entry.version) <= version(from) || !diff.length) {
        skipped.push(source.name);
        continue;
      }
      staged.set(id, next);
      changes.push({ id, name: source.name, from, to: entry.version, diff, hosts });
    }
    validateMoves?.(list, staged);
    pending = { snapshot: hash(list), staged, preview: { changes, skipped, token: randomUUID() } };
    return status();
  });
  handle(domain + ':rulesApply', token => {
    const list = current();
    if (!pending?.staged.size || token !== pending.preview.token || pending.snapshot !== hash(list)) {
      throw Error('来源或预览已变化，请重新选择规则包');
    }
    const items = [];
    const merged = list.map(source => {
      const next = pending.staged.get(source.id);
      if (!next) return source;
      items.push({ before: source, after: ruleHash(next) });
      return next;
    });
    store.commitFiles({ [backupKey]: { items, token: hash(items) }, [sourceKey]: merged });
    pending = null;
    return visible();
  });
  handle(domain + ':rulesRollback', token => {
    const list = current();
    const rollback = rollbackPlan(list);
    if (!token || token !== rollback?.token) throw Error('备份或来源已变化，已保留本地修改');
    const restored = list.map(s => rollback.staged.get(s.id) || s);
    store.commitFiles({ [sourceKey]: restored, [backupKey]: null });
    pending = null;
    return visible();
  });
}

module.exports = { registerReadingRules, readingSearch, readingSearchPlan, readingDetails, readingLink, ruleHash };
