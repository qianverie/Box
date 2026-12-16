// Sandboxed platform session preload. Only the host supplies the filter mode.
if (process.isMainFrame && /^https?:$/.test(location.protocol)) {
  const { ipcRenderer, webFrame } = require('electron');

  // Restrict :has() to explicitly marked ad placements. Do not touch site
  // controls, product listings, players, sign-in forms or ordinary dialogs.
  const protectedContent = `:not(:has(
    video, audio, form, input, textarea, iframe, dialog, [role="dialog"], [role="alertdialog"],
    .login-qr, .login-qrcode, .qr-login, [data-qr-purpose="login"],
    img[alt="登录二维码"], img[alt="扫码登录"], canvas
  ))`;
  const placements = `
    ins.adsbygoogle, div[id^="div-gpt-ad-"],
    iframe[id^="google_ads_iframe_"],
    iframe[src^="https://googleads.g.doubleclick.net/pagead/ads"],
    iframe[src^="https://tpc.googlesyndication.com/safeframe/"],
    iframe[src^="https://pos.baidu.com/"] {
      display: none !important;
    }
    :is(div, aside, section, article, li):is(
      .product-ad, .product-ad-card, .goods-ad, .goods-ad-card, .shopping-ad, .shopping-ad-card,
      [data-ad-type="product"], [data-ad-type="goods"], [data-ad-type="shopping"],
      .ad-popup, .popup-ad, .ad-modal, .advertisement-popup,
      .promo-popup, .promotion-popup, .app-promotion-popup
    )${protectedContent} {
      display: none !important;
    }
  `;

  // The ordinary Hongguo navigation also has a pc-guide-desc-* download
  // link. Require a dedicated guide overlay as well as the link.
  const guide = /(^|\.)hongguoduanju\.com$/i.test(location.hostname) ? `
    div:is(
      [class^="pc-guide-popup-"], [class*=" pc-guide-popup-"],
      [class^="pc-guide-modal-"], [class*=" pc-guide-modal-"],
      [class^="pc-guide-mask-"], [class*=" pc-guide-mask-"]
    ):has(a[class^="pc-guide-desc-"], a[class*=" pc-guide-desc-"])${protectedContent} {
      display: none !important;
    }
  ` : '';

  // A trusted activation gives the host a chance to distinguish an intended
  // external link from a scripted popup. Do not cancel or rewrite navigation.
  function onLink(event) {
    if (!event.isTrusted || event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
    const link = event.composedPath().find(node => node instanceof HTMLAnchorElement && node.hasAttribute('href'));
    if (link && /^https?:$/.test(link.protocol) && link.hostname && link.hostname !== location.hostname) {
      ipcRenderer.send('platforms:link', link.hostname);
    }
  }

  let mode = 'off';
  let stylesheet;
  ipcRenderer.on('platforms:filter', (_event, next) => {
    if (!site || !['off', 'basic', 'smart'].includes(next) || mode === next) return;
    if (next === 'off') {
      window.removeEventListener('click', onLink, true);
      window.removeEventListener('auxclick', onLink, true);
    } else if (mode === 'off') {
      window.addEventListener('click', onLink, { capture: true, passive: true });
      window.addEventListener('auxclick', onLink, { capture: true, passive: true });
    }
    if (next === 'smart') {
      // Electron 33's removeInsertedCSS only retracts author styles reliably.
      stylesheet = webFrame.insertCSS(placements + guide, { cssOrigin: 'author' });
    } else if (stylesheet !== undefined) {
      webFrame.removeInsertedCSS(stylesheet);
      stylesheet = undefined;
    }
    mode = next;
  });
  const prefix = '--interlude-site=';
  const site = process.argv?.find(arg => arg.startsWith(prefix))?.slice(prefix.length);
  if (site) ipcRenderer.send('platforms:filter-init', site);
}
