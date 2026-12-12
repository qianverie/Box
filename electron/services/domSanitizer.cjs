const { isAdUrl, recordBlocked } = require('./adBlocker.cjs');

const COSMETIC_AD_CSS = `
  /* Common anime site banners, floaters, couplets, and pause-ad overlays */
  #HMRichBox, #HMimagerichbox, #HMRichA, #ad_box, #ad-box, #adv_box,
  #float_ad, #couplet_ad, #bottom_ad, #top_ad, #left_ad, #right_ad,
  #pause_ad, #pause-ad, #player_ad, #video_ad,
  .ad-box, .ads-box, .ad-wrap, .ad-banner, .ad-float, .float-ad, .couplet-ad,
  .pause-ad, .pause_ad, .ad-pause, .video-ad, .player-ad, .MacPlayer-ad,
  .dplayer-ad, .dplayer-ad-detail, .art-ad, .xgplayer-ad, .ckplayer-ad,
  .plyr-ad, .vjs-ad-playing .vjs-ad-overlay,
  [id^="hm_cpm"], [id^="cs_CF"], [id*="pause_ad"], [id*="pause-ad"],
  [class*="pause-ad"], [class*="pause_ad"], [class*="float-ad"], [class*="couplet-ad"],
  ins.adsbygoogle, a[href*=".apk" i], a[href*="down.apk" i], a[href*="/apk/" i] {
    display: none !important;
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
    width: 0 !important;
    height: 0 !important;
  }
`;

const SANITIZE_DOM_SCRIPT = `(() => {
  if (window.__mianAdSanitizerInstalled) return;
  window.__mianAdSanitizerInstalled = true;

  // 1. Neuter JS window.open popups and deceptive alerts
  try {
    Object.defineProperty(window, 'open', {
      configurable: true,
      writable: true,
      value: function() { return null; }
    });
  } catch {}
  try {
    window.alert = function() {};
  } catch {}

  const AD_TEXT_RE = /(关闭广告|跳过广告|下载\\s*app|官方\\s*app|点击下载|立即下载|扫码下载|美女直播|澳门|葡京|威尼斯人|棋牌|彩票)/i;
  const VERIFY_PROTECT_RE = /(captcha|verify|turnstile|cf-|身份验证|搜索验证)/i;

  function isProtectedNode(el) {
    if (!el || el === document.body || el === document.documentElement) return true;
    if (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') return true;
    if (el.querySelector && el.querySelector('video, iframe[src*="player"], iframe[src*="play"], form[action*="verify"], input[id*="captcha"], input[id*="gate"]')) {
      return true;
    }
    const idCls = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).toLowerCase();
    if (VERIFY_PROTECT_RE.test(idCls)) return true;
    return false;
  }

  function nukeSuspiciousOverlays() {
    let removed = 0;
    const candidates = document.querySelectorAll('div, section, aside, a, span');
    for (const el of candidates) {
      if (!el.isConnected || isProtectedNode(el)) continue;

      const style = window.getComputedStyle(el);
      if (!style) continue;

      const pos = style.position;
      const z = parseInt(style.zIndex, 10) || 0;
      const rect = el.getBoundingClientRect();

      // Remove fixed/absolute high-z-index ad popups, pause overlays, or transparent clickjack shields
      if ((pos === 'fixed' || pos === 'absolute') && z >= 99) {
        const text = (el.innerText || '').trim();
        const hasApkOrExtLink = Boolean(el.querySelector('a[href*=".apk" i], a[target="_blank"]'));
        const hasImgBanner = Boolean(el.querySelector('img')) && (rect.width > 120 || rect.height > 60);
        const isTransparentShield =
          (style.backgroundColor === 'rgba(0, 0, 0, 0)' || style.backgroundColor === 'transparent' || parseFloat(style.opacity) < 0.08) &&
          rect.width > 200 && rect.height > 120 &&
          (el.tagName === 'A' || hasApkOrExtLink || style.cursor === 'pointer');

        const idCls = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).toLowerCase();
        const looksLikePauseOrFloatAd = /(pause|popup|float|couplet|adv|adbox|ad-wrap|richbox|modal-ad|mask-ad)/.test(idCls);

        if (
          isTransparentShield ||
          looksLikePauseOrFloatAd ||
          (AD_TEXT_RE.test(text) && text.length < 180) ||
          (pos === 'fixed' && (hasApkOrExtLink || hasImgBanner) && !el.querySelector('nav, header, input, video'))
        ) {
          el.style.setProperty('display', 'none', 'important');
          el.style.setProperty('pointer-events', 'none', 'important');
          removed += 1;
        }
      }
    }
    return removed;
  }

  // Watch video pause events specifically to clear pause-ad popups instantly
  function hookVideoPauseGuards() {
    document.querySelectorAll('video').forEach((v) => {
      if (v.__mianPauseGuarded) return;
      v.__mianPauseGuarded = true;
      v.addEventListener('pause', () => {
        setTimeout(nukeSuspiciousOverlays, 30);
        setTimeout(nukeSuspiciousOverlays, 180);
        setTimeout(nukeSuspiciousOverlays, 450);
      }, true);
    });
  }

  // Neutralize clickjacking blank-target links wrapping players
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (!a) return;
    const href = (a.getAttribute('href') || '').toLowerCase();
    if (href.includes('.apk') || (a.target === '_blank' && a.closest('.MacPlayer, .player, #player, .dplayer, .xgplayer, .artplayer-app'))) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  const observer = new MutationObserver(() => {
    nukeSuspiciousOverlays();
    hookVideoPauseGuards();
  });

  const start = () => {
    nukeSuspiciousOverlays();
    hookVideoPauseGuards();
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();`;

const hookedContents = new WeakSet();

function attachWebContentsSanitizer(webContents, isEnabledFn, label = 'webview') {
  if (!webContents || hookedContents.has(webContents)) return;
  hookedContents.add(webContents);

  // Hard block all popup windows
  webContents.setWindowOpenHandler(({ url }) => {
    if (isEnabledFn && !isEnabledFn()) {
      return { action: 'allow' };
    }
    recordBlocked('popup', url || 'about:blank', `${label} 拦截弹窗跳转`);
    return { action: 'deny' };
  });

  // Prevent forced top-level redirects to known ad/APK URLs
  webContents.on('will-navigate', (event, targetUrl) => {
    if (isEnabledFn && !isEnabledFn()) return;
    if (isAdUrl(targetUrl)) {
      event.preventDefault();
      recordBlocked('redirect', targetUrl, `${label} 拦截广告跳转`);
    }
  });

  const inject = async () => {
    if (webContents.isDestroyed()) return;
    if (isEnabledFn && !isEnabledFn()) return;
    try {
      await webContents.insertCSS(COSMETIC_AD_CSS);
      await webContents.executeJavaScript(SANITIZE_DOM_SCRIPT, true);
    } catch {
      // ignore injection errors on transient frames
    }
  };

  webContents.on('dom-ready', inject);
  webContents.on('did-finish-load', inject);
  webContents.on('did-frame-finish-load', (_, isMainFrame) => {
    if (!isMainFrame) inject();
  });
}

module.exports = {
  COSMETIC_AD_CSS,
  SANITIZE_DOM_SCRIPT,
  attachWebContentsSanitizer,
};
