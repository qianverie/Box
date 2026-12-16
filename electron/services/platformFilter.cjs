const { recordBlocked } = require('./adBlocker.cjs');
const { defaultPlatforms, withSiteDefaults } = require('./platformSites.cjs');

// Ad delivery only. No generic /ad/ or /popup/ paths, shared CDNs or analytics.
const adHosts = [
  'doubleclick.net', 'googlesyndication.com', 'pos.baidu.com', 'cpro.baidu.com',
  'eclick.baidu.com', 'tanx.com', 'popads.net', 'popcash.net', 'exoclick.com',
  'juicyads.com', 'propellerads.com', 'adsterra.com', 'clickadu.com', 'hilltopads.net',
];
// Only unsolicited new windows. Normal shops and in-page product links are not filtered.
const affiliateHosts = [
  's.click.taobao.com', 'click.tmall.com', 'union-click.jd.com', 'click.union.jd.com',
  'p.pinduoduo.com', 'googleadservices.com',
];
const assets = new Set(['image', 'script', 'subFrame']);
const matches = (host, domain) => host === domain || host.endsWith('.' + domain);
function parseUrl(value) {
  try { return new URL(value); } catch { return null; }
}

function validDomains(values) {
  return (values || []).filter(s => typeof s === 'string').map(s => s.trim().toLowerCase())
    .filter(s => s.length <= 253 && /^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(s));
}

function createPlatformFilter(session, store, report = recordBlocked) {
  const guests = new Map();
  let modes, custom, patternKey;

  function match(guest, target, popup) {
    const mode = guest?.mode;
    if (!mode || mode === 'off' || !['http:', 'https:'].includes(target.protocol)) return false;
    const host = target.hostname.replace(/\.$/, '');
    const explicit = custom.find(domain => matches(host, domain));
    const ad = explicit || adHosts.find(domain => matches(host, domain)) ||
      (popup && mode === 'smart' && affiliateHosts.find(domain => matches(host, domain)));
    if (!ad || guest.page.isDestroyed()) return false;
    const origin = parseUrl(guest.page.getURL());
    if (!origin || matches(origin.hostname, ad) || host === origin.hostname) return false;
    // A trusted click on a real link can open an affiliate URL. A general click
    // anywhere on the page is not permission for an unrelated advertising popup.
    if (popup && !explicit && guest.link === host && Date.now() < guest.expires) {
      guest.link = '';
      return false;
    }
    // Omit query strings, referral codes and paths from the shared diagnostics.
    report(popup ? 'popup' : 'network', target.origin, explicit ? '自定义屏蔽域名' : '分栏广告域名');
    return true;
  }

  function beforeRequest(details, respond) {
    const guest = guests.get(details.webContentsId);
    if (!guest || details.method !== 'GET' || !assets.has(details.resourceType)) return respond({});
    const target = parseUrl(details.url);
    const decide = () => respond({ cancel: !!target && match(guest, target, false) });
    if (guest.site || !store.networkSettings.adBlockEnabled) return decide();
    // Chromium can speculatively request the first ad script before the
    // isolated preload starts. Only matching ad hosts wait. Fail open on timeout.
    const finish = () => {
      clearTimeout(timer);
      guest.pending.delete(finish);
      decide();
    };
    const timer = setTimeout(finish, 250);
    guest.pending.add(finish);
  }

  function update(guest, initial = false) {
    const mode = store.networkSettings.adBlockEnabled ? modes.get(guest.site) || 'off' : 'off';
    if (!initial && guest.mode === mode) return;
    guest.mode = mode;
    guest.link = '';
    if (!guest.page.isDestroyed()) guest.page.send('platforms:filter', mode);
  }

  function refresh() {
    custom = validDomains(store.networkSettings.customBlockDomains);
    // Keep uninteresting traffic (including the video stream) out of the JS handler.
    const urls = [...new Set([...adHosts, ...custom])].map(domain => '*://*.' + domain + '/*');
    const key = urls.join(',');
    if (key !== patternKey) {
      session.webRequest.onBeforeRequest({ urls }, beforeRequest);
      patternKey = key;
    }
    modes = new Map();
    try {
      for (const site of store.getJsonList('platforms', defaultPlatforms())) {
        if (typeof site?.id !== 'string') continue;
        modes.set('s-' + encodeURIComponent(site.id.toWellFormed()), withSiteDefaults(site).filter);
      }
    } catch {
      // A damaged favorites file must not prevent the other modules from starting.
      console.warn('无法读取分栏站点，已暂停分栏过滤');
    }
    for (const guest of guests.values()) update(guest);
  }

  function attach(page) {
    const guest = { page, mode: 'off', pending: new Set() };
    const id = page.id;
    guests.set(id, guest);
    page.ipc.on('platforms:filter-init', (event, site) => {
      if (event.senderFrame !== page.mainFrame || typeof site !== 'string') return;
      guest.site = site;
      update(guest, true);
      for (const finish of guest.pending) finish();
    });
    page.ipc.on('platforms:link', (event, host) => {
      if (event.senderFrame !== page.mainFrame || typeof host !== 'string') return;
      guest.link = host;
      guest.expires = Date.now() + 1200;
    });
    page.once('destroyed', () => {
      guests.delete(id);
      for (const finish of guest.pending) finish();
    });
    return target => match(guest, target, true);
  }

  refresh();
  return { refresh, attach };
}

module.exports = { createPlatformFilter };
