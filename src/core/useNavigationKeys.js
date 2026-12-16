import { useEffect } from 'react';

const editing = el => el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT|WEBVIEW|IFRAME)$/.test(el?.tagName);
const blocked = () => document.fullscreenElement || editing(document.activeElement) ||
  document.querySelector('dialog[open], .anim-modal, [role="dialog"]') ||
  [...document.querySelectorAll('[popover]')].some(el => el.getClientRects().length);

// Handle shell shortcuts after the focused player/drawer has had a chance to
// consume them. Leave the guest page's input and browser navigation alone.
export function useNavigationKeys({ domain, detail, subPage, overview, mini, leave, closeOverview, player }) {
  useEffect(() => {
    function onKey(event) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey ||
          event.metaKey || event.shiftKey || editing(event.target) || blocked()) return;
      const back = (event.type === 'mouseup' && event.button === 3) || event.key === 'BrowserBack' ||
        (event.altKey && event.key === 'ArrowLeft') || (!event.altKey && event.key === 'Escape');
      if (back && (overview || (detail?.item && ['video','novel','comic'].includes(domain)))) {
        queueMicrotask(() => {
          if (event.defaultPrevented || blocked()) return;
          if (overview) closeOverview();
          else leave();
        });
        return;
      }
      if (event.code === 'Space' && !event.altKey && !mini && domain === 'music' &&
          subPage !== 'flow' && !detail && player.audioQueue.length &&
          !event.target?.closest?.('button,a,[role=button],[role=slider]')) {
        event.preventDefault();
        player.transport?.dispatch('toggle');
      }
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onKey);
    };
  }, [domain, detail, subPage, overview, mini, leave, closeOverview, player]);
}
