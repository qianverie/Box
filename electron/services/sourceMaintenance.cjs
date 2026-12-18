const { createHash } = require('node:crypto');
const { newer, upgrade, planChanges } = require('./ruleUpdates.cjs');
const { ruleHash } = require('./readingRules.cjs');
const { probeCandidate } = require('./catalogueProbe.cjs');
const { DEFAULT_SOURCES } = require('./defaultSources.cjs');
const { readData } = require('./dataFiles.cjs');

const DAY = 86400000;
const keys = {video:'sources', comic:'comicSources', novel:'novelSources'};
const domains = Object.keys(keys);
const builtin = 'kazumi';
const stableKey = (domain, id) => domain + '/' + id;
const versionOf = s => s?.version || s?._readingVersion || '0';
const origin = value => {try { return new URL(value).origin; } catch { return ''; }};
const preserve = (source,current) => ({...source, enabled:current.enabled, priority:current.priority});
const restore = (domain,previous,live) => domain==='video' ? upgrade(live,previous) : preserve(previous,live);
const supported = (domain,s) => domain === 'video' || s.mode === (domain === 'comic' ? 'custom' : 'legado');
const defaults = domain => domain === 'comic' ? require('./comicEngine.cjs').DEFAULT_COMIC_SOURCES
  : domain === 'novel' ? require('./novelEngine.cjs').DEFAULT_NOVEL_SOURCES : [];

function list(store,domain) {
  if (domain === 'video') return store.getSources();
  const stored = store.getJsonList(keys[domain],[]);
  return [...stored, ...defaults(domain).filter(s=>!stored.some(t=>t.id===s.id))];
}

function maintenancePreferences(saved) {
  // Old clients also wrote discover:true during routine maintenance. That
  // value alone cannot distinguish consent from the former default.
  const discover = saved?.discover === true && saved.discoverOptIn === true;
  return {automatic:saved?.automatic !== false,discover,discoverOptIn:discover};
}

function initial(store) {
  const saved = readData(store.files.sourceMaintenance,'sourceMaintenance',null);
  return {
    ...maintenancePreferences(saved),
    feeds:Array.isArray(saved?.feeds) ? saved.feeds.slice(0,6) : [],
    managed:saved?.managed || {}, issues:saved?.issues || {},
    checked:saved?.checked || 0, discovered:saved?.discovered || 0,
    offset:saved?.offset || 0, last:saved?.last || null, undo:saved?.undo || [],
  };
}

function canUse(current, incoming, domain, owner, managed) {
  if (!current) return !managed;
  if (managed?.detached && owner===managed.owner && ruleHash(current)===managed.hash) {
    return !newer(versionOf(current),versionOf(incoming));
  }
  if (current.enabled === false || current.category === 'nsfw' || current._originalBaseOrigin) return false;
  if (!newer(versionOf(incoming),versionOf(current))) return false;
  if (managed) return owner === managed.owner && managed.hash === ruleHash(current) &&
    (!managed.rejected || newer(versionOf(incoming),managed.rejected));
  // Only untouched bundled rules may be adopted from the built-in index.
  return owner === builtin && domain === 'video' && DEFAULT_SOURCES.some(s=>s.id===current.id) &&
    planChanges([current],[{...incoming,id:current.id}]).changes.length === 1;
}

function prepare(domain,old,raw) {
  const {testKeyword,...source} = raw;
  const next = {...source, enabled:true, _subscribed:true};
  if (domain !== 'video') next._readingVersion = versionOf(next);
  if (!old) return next;
  next.id = old.id;
  if (domain === 'video') {
    next.title = old.title || next.title;
    return upgrade(old,next);
  }
  const original = old._readingOrigin || origin(old.baseURL);
  if (original !== origin(next.baseURL)) next._readingOrigin = original;
  return preserve(next,old);
}

function keyword(domain,source) {
  return source.testKeyword || (domain === 'novel' ? '斗破苍穹' : source.category === 'movie' ? '西游记' : '海贼王');
}

// Profiles are local. Only a fixed community index and explicitly configured
// feeds are queried. The service never searches for websites using user input.
class SourceMaintenance {
  constructor(store,{modules,notify=()=>{},now=Date.now,subscriptions,probe=probeCandidate, idle=()=>true}={}) {
    this.store = store;
    this.modules = modules;
    this.notify = notify;
    this.now = now;
    this.probe = probe;
    this.idle = idle;
    this.subscriptions = subscriptions || require('./sourceSubscriptions.cjs');
    this.state = initial(store);
  }

  active(domain) { return !this.modules || this.modules.enabled(domain); }

  status() {
    const s = this.state;
    return {
      automatic:s.automatic, discover:s.discover, running:!!this.job,
      last:s.last, checked:s.checked, canUndo:!!s.undo.length,
      feeds:s.feeds.map(({id,label})=>({id,label})),
      totals:domains.filter(d=>this.active(d)).map(domain=>({
        domain, count:list(this.store,domain).filter(x=>x.enabled!==false && x.category!=='nsfw' &&
          !(x.category==='movie' && this.store.getSettings().enableMovieSources===false)).length,
      })),
    };
  }

  save(next,files={}) {
    if (Object.keys(files).length) this.store.commitFiles({...files,sourceMaintenance:next});
    else this.store._writeJson(this.store.files.sourceMaintenance,next);
    this.state = next;
    this.dirty = false;
  }
  command(options={}) {
    const {type,value} = options;
    const next = {...this.state};
    if ((type==='automatic'||type==='discover') && typeof value==='boolean') {
      next[type] = value;
      if (value) next.checked = 0;
      if (type==='discover') {
        next.discoverOptIn = value;
        if (value) next.discovered = 0;
      }
    } else if (type==='add') {
      const url = this.subscriptions.validateSubscriptionUrl(value);
      const label = String(options.label || '').trim();
      if (!label || label.length>32 || /[\u0000-\u001f]/.test(label)) throw Error('请填写订阅名称');
      if (next.feeds.length>=6) throw Error('最多添加 6 个订阅');
      if (next.feeds.some(f=>f.url===url || f.label===label)) throw Error('订阅已存在');
      const id = createHash('sha256').update(url).digest('hex').slice(0,24);
      next.feeds = [...next.feeds,{id,label,url}];
      next.checked = next.discovered = 0;
    } else if (type==='remove' && next.feeds.some(f=>f.id===value)) {
      this.cancel();
      next.feeds = next.feeds.filter(f=>f.id!==value);
      next.undo = next.undo.filter(item=>item.owner!==value);
      next.managed = {...next.managed};
      next.issues = {...next.issues};
      const files = {}, changed = [];
      for (const domain of domains) {
        const rows = list(this.store,domain);
        for (const row of rows) {
          const key = stableKey(domain,row.id), entry = next.managed[key];
          if (entry?.owner!==value) continue;
          delete next.issues[key];
          if (entry.hash!==ruleHash(row) || row.enabled===false) {
            delete next.managed[key];
            continue;
          }
          row.enabled = false;
          next.managed[key] = {...entry,previous:null,detached:true};
          if (!files[keys[domain]]) changed.push(domain);
          files[keys[domain]] = rows;
        }
      }
      this.save(next,files);
      this.notify(changed,true);
      return this.status();
    } else throw Error('无效的维护选项');
    this.cancel();
    this.save(next);
    return this.status();
  }

  start() {
    if (this.timer) return;
    const tick = () => {
      if (this.state.automatic && !this.job && this.idle() &&
          (!this.state.checked || this.now() - this.state.checked >= DAY || this.needsRecovery())) {
        void this.run(false).catch(()=>{});
      }
    };
    this.first = setTimeout(tick,90000);
    this.timer = setInterval(tick,30*60000);
    this.first.unref?.();
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
    clearTimeout(this.first);
    this.timer = null;
    this.cancel();
    clearTimeout(this.flush);
    if (this.dirty) { try { this.save(this.state); } catch { /* transient health must not block quit */ } }
  }
  cancel() { this.job?.abort(); }

  // Only consecutive full errors count. A legitimate empty search is healthy.
  // No account, URL, query, title or search history enters this counter.
  record(domain,group) {
    if (!this.state.automatic || !this.state.managed[stableKey(domain,group?.sourceId)] || !group?.sourceId || group.issue === 'cooldown') return;
    const key = stableKey(domain,group.sourceId);
    const previous = this.state.issues[key];
    if (!group.issue || group.items?.length || group.partial) {
      if (!previous) return;
      delete this.state.issues[key];
    } else {
      const now = this.now();
      if (!previous && Object.keys(this.state.issues).length >= 150) return;
      const count = previous && now-previous.at < 3*DAY ? Math.min(5,previous.count+1) : 1;
      this.state.issues[key] = {count,at:now, retry:previous?.retry || now+3*DAY};
    }
    if (!this.dirty) {
      this.dirty = true;
      this.flush = setTimeout(()=>{if (this.dirty) {try { this.save(this.state); } catch { this.dirty=false; }}},3000);
      this.flush.unref?.();
    }
  }
  needsRecovery() {
    return Object.entries(this.state.issues).some(([key,it])=>{
      if (it.count<2 || it.retry>this.now() || !this.state.managed[key]) return false;
      const [domain,id] = key.split('/');
      return this.active(domain) && list(this.store,domain).some(s=>s.id===id && s.enabled!==false &&
        !(s.category==='movie' && this.store.getSettings().enableMovieSources===false));
    });
  }

  // Never suspend the last enabled source for its category.
  paused(domain,id) {
    if (!this.state.automatic) return false;
    const key = stableKey(domain,id), failure = this.state.issues[key];
    if (!this.state.managed[key] || !failure || failure.count<3 || failure.retry<=this.now()) return false;
    const sources = list(this.store,domain), current=sources.find(s=>s.id===id);
    return !!current && sources.some(s=>s.id!==id && s.category===current.category && s.enabled!==false &&
      !this.state.issues[stableKey(domain,s.id)]);
  }

  async run(manual=true) {
    if (this.job || (!manual && !this.state.automatic)) return this.status();
    const controller = this.job = new AbortController();
    const timeout = setTimeout(()=>controller.abort(), 180000);
    const activity = !manual && setInterval(()=>{ if (!this.idle()) controller.abort(); },1000);
    try {
      await this.check(manual,controller.signal);
    } catch(error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      clearTimeout(timeout);
      if (activity) clearInterval(activity);
      this.job = null;
      this.notify([]);
    }
    return this.status();
  }

  async check(manual,signal) {
    const now = this.now();
    const due = manual || !this.state.checked || now-this.state.checked >= DAY;
    const discover = this.state.discover && (manual || !this.state.discovered || now-this.state.discovered >= 7*DAY);
    const summary = {added:0, updated:0, skipped:0, recovered:0, failed:0, deferred:0};
    const active = domains.filter(d=>this.active(d));
    const snapshot = Object.fromEntries(active.map(d=>[d,list(this.store,d)]));
    const files = {}, undo = [], changed = new Set();
    const managed = {...this.state.managed};
    const issues = new Map();
    const probes = [];
    const seen = new Set();
    const apply = (domain, before, after, entry) => {
      const key = stableKey(domain,after.id);
      const rows = files[keys[domain]] ||= [...snapshot[domain]];
      if (before) rows[rows.findIndex(s=>s.id===before.id)] = after;
      else rows.push(after);
      managed[key] = {...entry, hash:ruleHash(after)};
      issues.set(key,null);
      changed.add(domain);
    };
    for (const [key, issue] of Object.entries(this.state.issues)) {
      const entry = managed[key];
      if (!entry || entry.detached || issue.count < 2 || (!manual && issue.retry > now)) continue;
      const [domain,id] = key.split('/');
      const live = snapshot[domain]?.find(s=>s.id===id);
      if (live?.category==='movie' && this.store.getSettings().enableMovieSources===false) continue;
      if (!live || live.enabled===false || !supported(domain,live) || ruleHash(live)!==entry.hash) continue;
      probes.push(async()=>{
        if (issues.has(key) || this.state.issues[key]!==issue) return;
        if (await this.probe(domain,live,entry.keyword,signal)) {
          issues.set(key,null);
          summary.recovered++;
        } else if (entry.previous && await this.probe(domain,entry.previous,entry.keyword,signal)) {
          apply(domain,live,restore(domain,entry.previous,live), {...entry, previous:null, rejected:versionOf(live)});
          summary.recovered++;
        } else issues.set(key,{...issue,retry:now+3*DAY});
      });
    }

    const schedule = (domain,owner,metadata,read) => {
      const rows = snapshot[domain];
      if (!rows || (metadata.category==='movie' && this.store.getSettings().enableMovieSources===false)) return;
      const current = rows.find(s=>owner===builtin ? s.name===metadata.name && (s.category||'anime')==='anime' : s.id===metadata.id);
      const key = stableKey(domain,current?.id || metadata.id || metadata.name);
      // A cancelled feed leaves disabled rows behind for shelf links.
      // Subscribing again must not silently re-enable them with discovery off.
      if (!discover && (!current || (current.enabled === false && managed[key]?.detached))) return;
      if (seen.has(key)) return;
      try { if (!canUse(current,metadata,domain,owner,managed[key])) return; }
      catch { summary.skipped++; return; }
      seen.add(key);
      const verify = async () => {
        const raw = await read();
        if (raw.version!==metadata.version || raw.name!==metadata.name) throw Error('规则版本发生变化');
        if (!current && managed[stableKey(domain,raw.id)]) return; // Explicitly removed by the user.
        const source = prepare(domain,current,raw);
        const reactivated = !!managed[key]?.detached;
        if (reactivated) source.enabled = true;
        const matches = files[keys[domain]] || rows;
        const base = origin(source.baseURL);
        if (!base || matches.some(s=>s!==current && (s.id===source.id || s._readingOrigin===base ||
            origin(s.baseURL)===base || origin(s.searchApiConfig?.request?.url)===base))) {
          summary.skipped++;
          return;
        }
        const test = keyword(domain,raw);
        if (!await this.probe(domain,source,test,signal)) {summary.skipped++;return;}
        signal.throwIfAborted();
        const previous = reactivated ? null : current || null;
        undo.push({domain,id:source.id,previous,after:ruleHash(source),owner});
        apply(domain,current,source,{owner, keyword:test, previous});
        if (current) summary.updated++;
        else summary.added++;
      };
      // Existing works outrank new entries, even for a large directory.
      if (current) probes.unshift(verify);
      else probes.push(verify);
    };
    const options = {signal};
    if (due && snapshot.video) {
      try {
        const index = await this.subscriptions.fetchKazumiIndex(options);
        for (const meta of index) {
          if (meta.antiCrawlerEnabled || meta.useNativePlayer===false) continue;
          schedule('video',builtin,meta,()=>this.subscriptions.fetchKazumiRule(meta.name,options));
        }
      } catch {summary.failed++;}
    }
    if (due && active.length) for (const feed of this.state.feeds) {
      signal.throwIfAborted();
      try {
        const pack = await this.subscriptions.fetchSubscription(feed.url,{...options,namespace:feed.id});
        for (const domain of active) for (const source of pack[domain] || []) {
          schedule(domain,feed.id,source,()=>source);
        }
      } catch {summary.failed++;}
    }
    // Bound the number of cold workers, check serially and rotate the untested
    // tail on later runs. No full-library scans during a request.
    const budget = 10;
    const start = probes.length ? (this.state.offset || 0)%probes.length : 0;
    for (let i=0; i<Math.min(budget,probes.length); i++) {
      signal.throwIfAborted();
      if (!manual && !this.idle()) return;
      try { await probes[(start+i)%probes.length](); }
      catch {summary.skipped++;}
    }
    signal.throwIfAborted();
    if (!manual && !this.idle()) return;
    summary.deferred = Math.max(0,probes.length-budget);
    const next = {...this.state, managed, issues:{...this.state.issues}, last:summary,
      offset:summary.deferred ? start+budget : 0};
    for (const [key,value] of issues) {
      if (value) next.issues[key]=value;
      else delete next.issues[key];
    }
    if (due) next.checked = now;
    if (discover && due && !summary.failed && !summary.deferred) next.discovered = now;
    if (undo.length) next.undo = undo;
    else if (changed.size) next.undo = next.undo.filter(item=>!issues.has(stableKey(item.domain,item.id)));
    for (const domain of changed) {
      if (!this.active(domain) || JSON.stringify(list(this.store,domain))!==JSON.stringify(snapshot[domain])) {
        throw Error('本机配置已改变，请重新检查');
      }
    }
    this.save(next,files);
    this.notify([...changed]);
  }

  undo() {
    this.cancel();
    if (!this.state.undo.length) throw Error('没有可撤销的变更');
    const files = {}, changed = new Set();
    const next = {...this.state, managed:{...this.state.managed}, issues:{...this.state.issues}, undo:[], last:null};
    for (const {domain,id,previous,after} of this.state.undo) {
      const rows = files[keys[domain]] ||= list(this.store,domain);
      const index = rows.findIndex(s=>s.id===id);
      const current = rows[index];
      if (!current || ruleHash(current)!==after) throw Error('已保留手动修改，无法撤销这批变更');
      const key = stableKey(domain,id);
      // Keep newly added IDs readable for any shelf entries created since the
      // update. Disable those rows for subsequent searches.
      const restored = previous ? restore(domain,previous,current) : {...current,enabled:false};
      rows[index]=restored;
      next.managed[key] = {...next.managed[key],previous:null,hash:ruleHash(restored),rejected:versionOf(current)};
      delete next.issues[key];
      changed.add(domain);
    }
    this.save(next,files);
    this.notify([...changed]);
    return this.status();
  }
}

module.exports = {SourceMaintenance, maintenancePreferences};
