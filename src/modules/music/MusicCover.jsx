import React, {useState} from 'react';
import {Disc3} from 'lucide-react';
import {coverThumbnail} from './discovery.mjs';

export default function MusicCover({src, alt='', className='', size=320, loading='lazy'}) {
  const [failed,setFailed] = useState('');
  const small = coverThumbnail(src,size);
  if (!src || failed === src) {
    if (className.includes('blur-')) return null;
    return <span role="img" aria-label={alt || '暂无封面'} data-cover-placeholder
      className={className + ' inline-flex items-center justify-center bg-white/[0.06] text-zinc-500'}>
      <Disc3 className="w-1/2 h-1/2 max-w-12 max-h-12" />
    </span>;
  }
  const current = failed === small ? src : small;
  return <img key={current} src={current} alt={alt} className={className} loading={loading}
    decoding="async" onError={() => setFailed(current)} />;
}
