const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

const builtins = ['video', 'comic', 'novel', 'music', 'platforms'];

function webManifest(raw) {
  if (typeof raw?.id !== 'string' || typeof raw.version !== 'string' || raw.schema !== 'interlude.web/v1' || !/^local-[a-z0-9][a-z0-9-]{0,39}$/.test(raw.id) ||
      typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 24 ||
      !/^\d+\.\d+\.\d+$/.test(raw.version) || typeof raw.url !== 'string' ||
      Object.keys(raw).some(k => !['schema','id','name','version','url'].includes(k))) {
    throw new Error('请选择兼容的网页模块清单，仅支持 interlude.web/v1');
  }
  const url = new URL(raw.url);
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('只支持不含账号密码的 HTTPS 地址');
  return { schema: raw.schema, id: raw.id, name: raw.name.trim(), version: raw.version, url: url.href };
}

function normalize(prefs, local) {
  const ids = [...builtins, ...local.map(m => m.id)];
  const selected = a => [...new Set(Array.isArray(a) ? a.filter(id => ids.includes(id)) : [])];
  const order = [...new Set([...selected(prefs?.order), ...ids])];
  const disabled = selected(prefs?.disabled);
  const hidden = selected(prefs?.hidden);
  const preferred = order.includes(prefs?.preferred) && !disabled.includes(prefs.preferred) ? prefs.preferred : '';
  const landing = Object.fromEntries(builtins.flatMap(id => {
    const page = prefs?.landing?.[id];
    return typeof page === 'string' && /^[a-z-]{1,32}$/.test(page) ? [[id, page]] : [];
  }));
  return { order, disabled, hidden, preferred, landing };
}

// Host-owned, local only. Private URLs and module choices stay out of normal library exports.
class ModulePreferences {
  constructor(store) {
    this.store = store;
    this.file = path.join(store.dataDir, 'module-prefs.json');
    this.state = { local: [], prefs: normalize({}, []) };
    if (!fs.existsSync(this.file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.local) || !data.prefs ||
          !['order','hidden','disabled'].every(key => Array.isArray(data.prefs[key]))) throw Error();
      const local = data.local.map(webManifest);
      if (new Set(local.map(m => m.id)).size !== local.length) throw Error();
      this.state = { local, prefs: normalize(data.prefs, local) };
    } catch {
      this.state.warning = '模块配置无法读取，已临时使用默认值。下次保存会备份原文件。';
    }
  }

  enabled(id) { return !this.state.prefs.disabled.includes(id); }

  save(prefs, local = this.state.local) {
    const state = { local, prefs: normalize(prefs, local) };
    if (this.state.warning) fs.copyFileSync(this.file, this.file + '.' + randomUUID() + '.bak');
    this.store._writeJson(this.file, {version:1, ...state});
    this.state = state;
    return state;
  }

  update(command) {
    if (command?.action === 'reset') return this.save({ disabled: this.state.local.map(m => m.id) });
    const { id, action, value } = command || {};
    const prefs = structuredClone(this.state.prefs);
    const i = prefs.order.indexOf(id);
    if (i < 0) throw new Error('找不到模块');
    if (action === 'move') {
      const j = i + value;
      if (![1,-1].includes(value) || !prefs.order[j]) throw new Error('无法移动到该位置');
      [prefs.order[i], prefs.order[j]] = [prefs.order[j], prefs.order[i]];
    } else if (action === 'disabled' || action === 'hidden') {
      if (typeof value !== 'boolean') throw new Error('状态无效');
      prefs[action] = value ? [...prefs[action], id] : prefs[action].filter(k => k !== id);
    } else if (action === 'preferred') {
      prefs.preferred = value ? id : '';
    } else if (action === 'landing') {
      prefs.landing[id] = value;
    } else if (action === 'remove' && this.state.local.some(m => m.id === id)) {
      return this.save(prefs, this.state.local.filter(m => m.id !== id));
    } else throw new Error('无效的模块操作');
    return this.save(prefs);
  }

  install(raw) {
    const item = webManifest(raw);
    if (this.state.prefs.order.includes(item.id)) throw new Error('模块标识已存在');
    const { prefs, local } = this.state;
    return this.save({...prefs, disabled:[...prefs.disabled,item.id]}, [...local,item]);
  }
}

module.exports = { ModulePreferences, builtins, webManifest };
