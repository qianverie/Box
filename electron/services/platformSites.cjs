const defaultFilter = 'smart';
const filters = ['off', 'basic', 'smart'];

function withSiteDefaults(item) {
  return { kind:'custom', theme:'auto', ...item,
    filter: filters.includes(item.filter) ? item.filter : defaultFilter };
}

function defaultPlatforms() {
  return [
    { id:'bilibili', name:'哔哩哔哩', url:'https://www.bilibili.com/', kind:'video', builtin:true },
    { id:'douyin', name:'抖音', url:'https://www.douyin.com/', kind:'short', builtin:true },
  ].map(withSiteDefaults);
}

function validatePlatforms(list) {
  if (!Array.isArray(list)) throw Error('站点收藏应为列表');
  const ids = new Set(), urls = new Set();
  return Array.from(list, (item, index) => {
    const label = '第 ' + (index + 1) + ' 个站点';
    const { id, name, url, kind = 'custom', builtin, theme = 'auto', filter = defaultFilter } = item || {};
    if (typeof id !== 'string' || !id.trim() || Object.hasOwn(Object.prototype, id.trim()) ||
        typeof name !== 'string' || !name.trim() || typeof kind !== 'string' || !kind.trim() ||
        (builtin !== undefined && typeof builtin !== 'boolean')) {
      throw Error(label + '的名称、标识或类型无效');
    }
    if (!['auto', 'dark', 'light', 'original'].includes(theme)) throw Error(label + '的主题无效');
    if (!filters.includes(filter)) throw Error(label + '的广告过滤选项无效');
    const address = typeof url === 'string' ? url.trim() : '';
    let parsed;
    try { parsed = new URL(address); } catch { /* report the row without exposing the URL */ }
    if (!parsed || !/^https?:\/\/[^/\\]/i.test(address) || /[\\\u0000-\u001f]/.test(address) ||
        parsed.username || parsed.password) {
      throw Error(label + '需要不含账号密码的 HTTP 或 HTTPS 地址');
    }
    if (ids.has(id.trim())) throw Error(label + '的标识重复');
    if (urls.has(parsed.href)) throw Error(label + '的网址重复');
    ids.add(id.trim());
    urls.add(parsed.href);
    // Compare canonical addresses, but preserve the user's path, query and fragment.
    return { id:id.trim(), name:name.trim(), url:address, kind:kind.trim(), theme, filter,
      ...(builtin === undefined ? {} : {builtin}) };
  });
}

module.exports = { defaultPlatforms, withSiteDefaults, validatePlatforms };
