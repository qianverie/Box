import React, { useState } from 'react';

// A new request cannot overwrite the cover of the next selection.
export default function Jacket({ item, priority = false }) {
  return <Artwork key={item.cover || ''} url={item.cover} name={item.title} priority={priority}/>;
}

function Artwork({ url, name, priority }) {
  const [src, setSrc] = useState(url);
  const [size, setSize] = useState(null);
  async function failed() {
    if (src === url && /^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1')) {
      try {
        const retry = await window.animeBox.proxy.imageUrl(url);
        if (retry && retry !== src) { setSrc(retry); return; }
      } catch { /* Keep the title on the blank jacket. */ }
    }
    setSrc('');
  }
  return <span className="il-jacket" aria-hidden="true" style={size}>
    {!size && <b>{Array.from(name || '')[0]}</b>}
    {src && <img key={src} src={src} referrerPolicy="no-referrer" decoding="async" alt=""
      fetchpriority={priority ? 'high' : 'auto'}
      onLoad={({currentTarget:img}) => setSize({
        '--ratio': img.naturalWidth / Math.max(img.naturalHeight,1),
        '--natural-width': img.naturalWidth + 'px',
        '--natural-height': img.naturalHeight + 'px',
      })}
      onError={failed} style={{opacity:size ? 1 : 0}}/>}
  </span>;
}
