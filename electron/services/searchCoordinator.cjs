// Searches belong to a renderer and a module. Health is shared across windows,
// in memory only. No keyword, page contents or account data enter the history.
const domains = new Set(['video', 'comic', 'novel']);
const transient = new Set(['timeout', 'network', 'rateLimit', 'unavailable', 'parse', 'forbidden']);
const maximumAge = 10 * 60_000;

function failure(source, issue, error) {
  return {sourceId:source.sourceId, sourceName:source.sourceName, items:[], blocked:false, issue, error};
}

class SearchCoordinator {
  constructor(modules, {now = Date.now, timeout = 12500, parallel = 20, maintenance} = {}) {
    this.modules = modules;
    this.maintenance = maintenance;
    this.now = now;
    this.timeout = timeout;
    this.parallel = parallel;
    this.plans = new Map();
    this.health = new Map();
    this.active = new Set();
  }

  register(id, plan) {
    if (!domains.has(id) || this.plans.has(id) || typeof plan !== 'function') throw Error('搜索来源注册失败');
    this.plans.set(id, plan);
  }

  // Let visible results finish streaming when maintenance commits mid-search.
  // An old plan must not penalize a freshly installed rule with its failures.
  changed(id) {
    for (const job of this.active) if (job.id === id) job.retired = true;
    this.health.get(id)?.clear();
  }

  reset(id) {
    for (const job of this.active) if (!id || job.id === id) job.controller.abort();
    if (id) this.health.delete(id);
    else this.health.clear();
  }

  cancel(sender, token) {
    for (const job of this.active) {
      if (job.sender === sender && job.token === token) job.controller.abort();
    }
  }

  async single(job, source, manual) {
    const {id, controller} = job;
    const parent = controller.signal;
    const health = this.health.get(id);
    const previous = health.get(source.sourceId);
    if (!manual && this.maintenance?.paused(id,source.sourceId)) {
      return failure(source, 'cooldown', '来源暂缓请求');
    }
    if (!manual && previous?.retryAt > this.now()) {
      return {...failure(source, 'cooldown', '来源暂缓请求'), retryAt:previous.retryAt};
    }
    // A provider may ignore AbortSignal. Always settle the IPC even in that case.
    const task = new AbortController();
    const stop = () => task.abort();
    parent.addEventListener('abort', stop, {once:true});
    const timer = setTimeout(stop, this.timeout);
    const interrupted = new Promise(resolve => {
      task.signal.addEventListener('abort', () => resolve(failure(source, 'timeout', '请求超时')), {once:true});
    });
    let group;
    try {
      const result = await Promise.race([source.run(task.signal), interrupted]);
      if (!Array.isArray(result?.items)) throw Error('无效搜索结果');
      group = {...result, sourceId:source.sourceId, sourceName:source.sourceName};
    } catch (err) {
      group = err?.name === 'AbortError' ? failure(source, 'timeout', '请求超时')
        : failure(source, 'unavailable', '来源暂不可用');
    } finally {
      clearTimeout(timer);
      parent.removeEventListener('abort', stop);
    }
    if (parent.aborted) return;
    if (job.retired) return group;
    this.maintenance?.record(id,group);
    const current = health.get(source.sourceId);
    const now = this.now();
    // Pause automatic requests after two consecutive failures, then try again
    // on the next eligible search. Explicit retries never wait for the timer.
    if (transient.has(group.issue) && !group.partial && !group.items.length) {
      const count = (current && now - current.at < maximumAge ? current.count : 0) + 1;
      const delay = count < 2 ? 0 : Math.min(300000, 30000 * 2 ** Math.min(4, count-2));
      health.set(source.sourceId, {count, at:now, retryAt:now+delay});
    } else {
      health.delete(source.sourceId);
    }
    return group;
  }

  async run(sender, {id, keyword, scope, sourceId, token} = {}) {
    if (!this.plans.has(id) || (this.modules && !this.modules.enabled(id))) throw Error('该模块已停用或不支持搜索');
    if (!sender || sender.isDestroyed() || typeof token !== 'string' || !token || token.length > 100 ||
        typeof keyword !== 'string' || !keyword.trim() || keyword.length > 1000) throw Error('搜索请求无效');
    if (id === 'video' && !['all','anime','movie',undefined].includes(scope)) throw Error('搜索范围无效');
    const plan = this.plans.get(id)({keyword:keyword.trim(), scope:scope || 'all'});
    const manual = sourceId != null;
    const list = manual ? plan.filter(s=>s.sourceId === sourceId) : plan;
    if (manual && list.length !== 1) throw Error('该来源已停用或移除');
    for (const last of this.active) {
      if (last.sender === sender && last.id === id) last.controller.abort();
    }
    if (!this.health.has(id)) this.health.set(id, new Map());
    const health = this.health.get(id);
    for (const [key, state] of health) if (this.now() - state.at >= maximumAge) health.delete(key);
    const controller = new AbortController();
    const job = {sender, id, token, controller};
    const stop = () => controller.abort();
    const navigate = (event, url, samePage, mainFrame) => {
      if ((event.isMainFrame ?? mainFrame) && !(event.isSameDocument ?? samePage)) stop();
    };
    this.active.add(job);
    sender.once('destroyed', stop);
    sender.once('render-process-gone', stop);
    sender.on('did-start-navigation', navigate);
    const results = [];
    let cursor = 0;
    const worker = async () => {
      while (!controller.signal.aborted && cursor < list.length) {
        const position = cursor++;
        const group = await this.single(job, list[position], manual);
        if (controller.signal.aborted || sender.isDestroyed()) return;
        results[position] = group;
        sender.send('search:result', {token, total:list.length, group});
      }
    };
    try {
      await Promise.all(Array.from({length:Math.min(list.length, this.parallel)}, worker));
      return controller.signal.aborted ? [] : results;
    } finally {
      this.active.delete(job);
      controller.abort();
      sender.removeListener('destroyed', stop);
      sender.removeListener('render-process-gone', stop);
      sender.removeListener('did-start-navigation', navigate);
    }
  }
}

module.exports = { SearchCoordinator };
