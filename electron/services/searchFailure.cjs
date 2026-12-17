// Keep HTTP denials distinct from challenges the reader can actually solve.
// Never forward response bodies, URLs with tokens or low-level errors to the UI.
const { checkRequest } = require('./subscriptionTransport.cjs');

const reasons = {
  verify: '需要访问原站完成验证',
  forbidden: '站点拒绝访问',
  rateLimit: '站点限制了请求频率',
  timeout: '请求超时',
  network: '网络连接失败',
  parse: '返回内容与搜索规则不匹配',
  unavailable: '站点暂时不可用',
};

function searchError(issue) {
  return Object.assign(new Error(reasons[issue]), { issue });
}

function responseIssue(status, text = '', challenge = false) {
  if (status === 429) return 'rateLimit';
  if (challenge) return 'verify';
  // Look at the interstitial itself, never a movie synopsis or book title
  // nested inside a valid JSON result.
  const page = text.trimStart();
  if (page.startsWith('{') && status >= 400) {
    // A few APIs return a JSON error rather than an HTML challenge.
    try {
      const json = JSON.parse(page);
      const message = json?.message ?? json?.msg;
      if (typeof message === 'string') return responseIssue(status, message.slice(0,180));
    } catch { /* Use the HTTP status if the body is malformed. */ }
  } else if (!page.startsWith('{') && !page.startsWith('[')) {
    const heading = page.match(/<(?:title|h1|h2)\b[^>]*>\s*([^<]{1,180})/i)?.[1] ||
      page.match(/<body\b[^>]*>\s*([^<]{1,180})/i)?.[1] ||
      (!page.startsWith('<') ? page.slice(0, 180) : '');
    if (/(?:访问|请求|搜索)(?:过于|太)?频繁|请求频率过高|too many requests|rate limit/i.test(heading)) return 'rateLimit';
    if (/just a moment(?:\.{3}|…)|搜索验证|人机验证|身份验证|安全验证|请输入验证码|verify you are human/i.test(heading) ||
        /cf-browser-verification|window\._cf_chl_opt|id=["']smart-verify-btn["']|action=["'][^"']*\/captcha\/verify/i.test(page)) {
      return 'verify';
    }
    if (/attention required!\s*\|\s*cloudflare|access denied|403 forbidden|系统安全防护|拒绝访问/i.test(heading)) return 'forbidden';
  }
  if ([401, 403, 451].includes(status)) return 'forbidden';
  if ([408, 504, 524].includes(status)) return 'timeout';
  if (status >= 400 && status < 600) return 'unavailable';
  return null;
}

function parseSearchJson(text) {
  const json = JSON.parse(text);
  const code = Number(json?.code ?? json?.status);
  const message = json?.message ?? json?.msg;
  const issue = responseIssue(code, typeof message === 'string' ? message : '');
  if (issue) throw searchError(issue);
  return json;
}

// All three searches use the same cookie partition as the original-site
// window. Node's fetch is for offline tests, never a retry past a site denial.
async function fetchSearch(url, { signal, headers, method = 'GET', charset } = {}) {
  signal.throwIfAborted();
  const target = new URL(url);
  if (!/^https?:$/.test(target.protocol) || target.username || target.password) throw searchError('parse');
  const checking = checkRequest.getStore();
  if (checking) {
    if (method !== 'GET') throw searchError('parse');
    const text = await checking(target.href, headers, signal);
    const issue = responseIssue(200, text);
    if (issue) throw searchError(issue);
    return {ok:true, status:200, text, url:target.href};
  }
  const options = { method, headers, signal, redirect:'follow', cache:'no-store' };
  const session = require('electron').session?.fromPartition('persist:anime-browser');
  try {
    const response = await (session ? session.fetch(url, options) : fetch(url, options));
    const text = charset ? new TextDecoder(charset).decode(await response.arrayBuffer()) : await response.text();
    signal.throwIfAborted();
    const issue = responseIssue(response.status, text, response.headers?.get?.('cf-mitigated') === 'challenge');
    if (issue) throw searchError(issue);
    return { text, url:response.url || url };
  } catch (error) {
    signal.throwIfAborted();
    if (error?.issue) throw error;
    const code = error?.cause?.code || error?.code || error?.message;
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || /time(?:d[ _-]?)?out/i.test(code)) {
      throw searchError('timeout');
    }
    throw searchError('network');
  }
}

function failure(source, error) {
  const issue = error?.issue || (error?.name === 'TimeoutError' ? 'timeout' : 'parse');
  const detail = { issue, error:reasons[issue], blocked:issue === 'verify' };
  if (detail.blocked) {
    try {
      const site = new URL(source.baseURL);
      if (/^https?:$/.test(site.protocol) && !site.username && !site.password) detail.verificationUrl = site.origin + '/';
    } catch { /* A malformed rule has no safe site link. */ }
  }
  return detail;
}

// One budget per source, shared by mirror lookups and parallel catalogue pages.
// A caller cancelling an old query must not count as a source failure.
async function runSourceSearch(source, signal, timeoutMs, execute) {
  const started = Date.now();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(searchError('timeout')), timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  let result;
  try {
    requestSignal.throwIfAborted();
    result = await execute(requestSignal);
    signal?.throwIfAborted();
  } catch (error) {
    signal?.throwIfAborted();
    result = { items:[], ...failure(source, deadline.signal.reason || error) };
  } finally {
    clearTimeout(timer);
  }
  return {
    sourceId:source.id, sourceName:source.title || source.name || source.id,
    blocked:false, error:null, ...result, latencyMs:Date.now() - started,
  };
}

module.exports = { responseIssue, searchError, parseSearchJson, fetchSearch, failure, runSourceSearch };
