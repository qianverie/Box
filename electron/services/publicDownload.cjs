const dns = require('node:dns/promises');
const https = require('node:https');
const { BlockList, isIP } = require('node:net');

// These requests never share the renderer's session, proxy or cookies.
// Reject direct IP literals as well as non-public answers from a valid hostname.
function publicUrl(raw, base) {
  const invalid = () => { throw Error('需要公开域名的 HTTPS 网址'); };
  if (typeof raw !== 'string' || raw.length > 2048 || !raw ||
      /[\s\\#\x00-\x1f\x7f]/.test(raw) || /%(?:00|0a|0d)/i.test(raw)) invalid();
  if (!base || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(raw)) {
    if (!/^https:\/\/[^/?#]+/i.test(raw) || /^https:\/\/[^/?#]*@/i.test(raw)) invalid();
  }
  let url;
  try { url = new URL(raw, base); } catch { invalid(); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      host.length > 253 || isIP(host) || !/\.[a-z]{2,63}$/.test(host) ||
      host.split('.').some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
      /\.(localhost|local|internal|lan|onion|corp|intranet|localdomain|home|arpa)$/.test(host)) invalid();
  return url;
}

const restricted = new BlockList();
for (const subnet of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [ip, bits] = subnet.split('/');
  restricted.addSubnet(ip, Number(bits), isIP(ip) === 4 ? 'ipv4' : 'ipv6');
}

// Some system-wide DNS tunnels assign one virtual address per hostname from
// 198.18.0.0/15. Require two distinct, consistent control mappings from the
// OS resolver. A mixed answer, a literal IP or an injected lookup never qualifies.
const controls = ['raw.githubusercontent.com', 'api.github.com'];
const lookupOptions = {all:true, verbatim:true};
let tunnel;
function virtualAddress(answers) {
  if (answers.length !== 1) return null;
  const row = answers[0];
  return row.family === 4 && isIP(row.address) === 4 && /^198\.1[89]\./.test(row.address) ? row.address : null;
}

async function systemTunnel(host, address) {
  const now = performance.now();
  if (!tunnel || tunnel.lookup !== dns.lookup || now >= tunnel.expires) {
    const mappings = Promise.all(controls.map(name => dns.lookup(name, lookupOptions)))
      .then(groups => groups.map(virtualAddress)).catch(() => []);
    tunnel = {lookup:dns.lookup, expires:now + 120_000, mappings};
  }
  const refs = await tunnel.mappings;
  if (!refs[0] || !refs[1] || refs[0] === refs[1]) return false;
  const index = controls.indexOf(host);
  return index < 0 ? !refs.includes(address) : refs[index] === address;
}

async function resolvePublic(host, {lookup, signal}) {
  signal.throwIfAborted();
  const addresses = await (lookup || dns.lookup)(host, lookupOptions);
  signal.throwIfAborted();
  const virtual = lookup === undefined && virtualAddress(addresses);
  if (virtual && await systemTunnel(host, virtual)) {
    signal.throwIfAborted();
    return addresses;
  }
  if (!addresses.length || addresses.some(({address, family}) => {
    if (!address || isIP(address) !== family) return true;
    if (family === 4) return restricted.check(address);
    // Global unicast only. This also excludes mapped IPv4 and scoped addresses.
    return family !== 6 || !/^[23][0-9a-f]{3}:/i.test(address) || address.includes('%') ||
      restricted.check(address, 'ipv6');
  })) throw Error('目标域名未解析为公网地址');
  return addresses;
}

// Include DNS and a stalled response body in the same deadline. Abort alone
// cannot interrupt an operating system name lookup.
async function bounded({signal, timeoutMs = 9000}, run) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(Error('订阅请求超时')), Math.min(timeoutMs, 12000));
  const stop = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', stop, {once:true});
  const interrupted = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once:true});
  });
  try {
    return await Promise.race([interrupted, run(controller.signal)]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    controller.abort();
  }
}

function checkPublicHosts(hosts, options) {
  return bounded(options, signal => Promise.all([...hosts].map(host =>
    resolvePublic(host, {lookup:options.lookup, signal}))));
}

function requestHeaders(input) {
  const headers = {'accept-encoding':'identity', 'user-agent':'Interlude/1', accept:'*/*'};
  for (const [name, value] of Object.entries(input || {})) {
    const key = name.toLowerCase();
    if (!['referer','accept','user-agent'].includes(key) || typeof value !== 'string' ||
        value.length > 2048 || /[^\x20-\x7e]/.test(value)) throw Error('不支持的订阅请求头');
    headers[key] = key === 'referer' ? publicUrl(value).href : value;
  }
  return headers;
}

function get(url, options) {
  return new Promise((resolve, reject) => https.get(url, options, resolve).on('error', reject));
}

async function downloadPublicText(raw, options = {}) {
  const url = publicUrl(raw);
  const {lookup, request = get, headers, maxBytes = 2 * 1024 * 1024} = options;
  const limit = Math.min(maxBytes, 2 * 1024 * 1024);
  const safeHeaders = requestHeaders(headers);
  return bounded(options, async signal => {
    const records = await resolvePublic(url.hostname, {lookup, signal});
    // Pin the checked answers while preserving hostname verification and TLS SNI.
    const response = await request(url, {
      method:'GET', agent:false, signal, rejectUnauthorized:true, headers:safeHeaders,
      lookup(_host, opts, done) {
        if (opts.all) done(null, records);
        else done(null, records[0].address, records[0].family);
      },
    });
    signal.throwIfAborted();
    const header = key => response.headers?.get?.(key) ?? response.headers?.[key];
    const status = response.statusCode ?? response.status;
    const body = response.body ?? response;
    try {
      if (status !== 200 || response.redirected) throw Error('订阅请求失败或发生重定向');
      if (header('content-encoding') && header('content-encoding') !== 'identity') throw Error('订阅响应编码不支持');
      if (Number(header('content-length')) > limit) throw Error('订阅响应超过大小限制');
      let total = 0;
      const chunks = [];
      for await (const chunk of body) {
        signal.throwIfAborted();
        const bytes = Buffer.from(chunk);
        total += bytes.length;
        if (total > limit) throw Error('订阅响应超过大小限制');
        chunks.push(bytes);
      }
      signal.throwIfAborted();
      return new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks));
    } finally {
      response.destroy?.();
    }
  });
}

module.exports = {downloadPublicText, publicUrl, checkPublicHosts};
