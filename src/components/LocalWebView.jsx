import React, { useEffect, useRef, useState } from 'react';

export default function LocalWebView({ manifest }) {
  const ref = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const view = ref.current;
    const fail = e => { if (e.isMainFrame && e.errorCode !== -3) setFailed(true); };
    const ready = () => setFailed(false);
    view.addEventListener('did-fail-load', fail);
    view.addEventListener('did-finish-load', ready);
    return () => {
      view.removeEventListener('did-fail-load', fail);
      view.removeEventListener('did-finish-load', ready);
    };
  }, []);
  return <div className="relative">
    {failed && <div className="absolute inset-0 z-10 bg-zinc-950 p-8 text-center">
      页面无法加载　<button className="underline" onClick={() => ref.current?.reload()}>重试</button>
    </div>}
    <webview ref={ref} partition={'persist:interlude-' + manifest.id}
      src={manifest.url} style={{width:'100%',height:'calc(100vh - var(--module-bar, 100px))'}} />
  </div>;
}
