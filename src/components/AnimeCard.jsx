import React, { useState, useEffect } from 'react';
import { Play, Star } from 'lucide-react';

const GRADIENTS = [
  'from-indigo-900/60 via-zinc-900 to-zinc-950',
  'from-rose-900/50 via-zinc-900 to-zinc-950',
  'from-sky-900/50 via-zinc-900 to-zinc-950',
  'from-amber-900/45 via-zinc-900 to-zinc-950',
];

export default function AnimeCard({
  viewKey,
  title,
  subtitle,
  cover,
  badge,
  score,
  progressText,
  progressPercent,
  variant = 'portrait', // 'portrait' | 'wide'
  onClick,
  actionSlot,
}) {
  const [imgSrc, setImgSrc] = useState(cover || '');
  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [proxyTried, setProxyTried] = useState(false);
  const grad = GRADIENTS[(title || '').length % GRADIENTS.length];
  const isWide = variant === 'wide';

  useEffect(() => {
    setImgSrc(cover || '');
    setImgError(false);
    setImgLoaded(false);
    setProxyTried(false);
  }, [cover]);

  const handleImgError = async () => {
    if (
      !proxyTried &&
      imgSrc &&
      /^https?:\/\//i.test(imgSrc) &&
      !imgSrc.startsWith('http://127.0.0.1') &&
      window.animeBox?.proxy?.imageUrl
    ) {
      setProxyTried(true);
      try {
        const proxied = await window.animeBox.proxy.imageUrl(imgSrc);
        if (proxied && proxied !== imgSrc) {
          setImgSrc(proxied);
          return;
        }
      } catch {
        // fall through to monogram placeholder
      }
    }
    setImgError(true);
  };

  return (
    <div
      data-poster={variant}
      data-view-item={viewKey ?? JSON.stringify([title, typeof badge === 'string' ? badge : ''])}
      tabIndex={onClick ? 0 : undefined}
      role={onClick ? 'button' : undefined}
      onKeyDown={e => {
        if (e.target !== e.currentTarget || !onClick || !['Enter',' '].includes(e.key)) return;
        e.preventDefault();
        if (!e.repeat) e.currentTarget.click();
      }}
      onClick={onClick}
      className="group cursor-pointer space-y-2 select-none"
    >
      <div
        className={`relative w-full ${
          isWide ? 'aspect-video' : 'aspect-[2/3]'
        } rounded-2xl overflow-hidden bg-zinc-900 border border-white/[0.08] group-hover:border-white/30 card-elevate shadow-md`}
      >
        <div className="w-full h-full card-sheen relative">
          <div
            className={`w-full h-full bg-gradient-to-br ${grad} flex flex-col items-center justify-center p-4 text-center group-hover:scale-[1.04] transition-transform duration-300 ease-out`}
          >
            <span className="text-3xl font-black text-white/20 mb-2">
              {(title || '影').slice(0, 1)}
            </span>
            <span className="text-xs text-white/60 line-clamp-2">{title}</span>
          </div>
          {imgSrc && !imgError && (
            <img
              src={imgSrc}
              alt={title}
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={() => setImgLoaded(true)}
              onError={handleImgError}
              className={`absolute inset-0 w-full h-full object-cover group-hover:scale-[1.05] transition-all duration-200 ease-out ${
                imgLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          <div
            className={`absolute inset-0 ${
              isWide
                ? 'bg-gradient-to-t from-black/90 via-black/30 to-black/15'
                : 'bg-gradient-to-t from-black/85 via-transparent to-black/20'
            }`}
          />

          {badge && (
            <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-lg bg-black/55 backdrop-blur-md border border-white/[0.08] text-[10px] font-medium text-zinc-200 max-w-[78%] truncate">
              {badge}
            </span>
          )}

          {score ? (
            <span className="absolute top-2.5 right-2.5 flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-amber-400/20 backdrop-blur-md border border-amber-300/30 text-[10px] font-semibold text-amber-200">
              <Star className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
              {score}
            </span>
          ) : null}

          {actionSlot && (
            <div
              className="absolute top-2.5 right-2.5 z-10"
              onClick={(e) => e.stopPropagation()}
            >
              {actionSlot}
            </div>
          )}

          {!isWide && (
            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
              <div className="w-10 h-10 rounded-full bg-white/95 text-black flex items-center justify-center shadow-xl scale-75 group-hover:scale-100 transition-transform duration-300 ease-out">
                <Play className="w-4 h-4 fill-black ml-0.5" />
              </div>
            </div>
          )}

          {isWide && (
            <div className="absolute bottom-3 left-3.5 right-3.5 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-white truncate group-hover:translate-x-0.5 transition-transform duration-300">
                  {title}
                </h3>
                {subtitle && (
                  <p className="text-xs text-white/70 truncate mt-0.5">{subtitle}</p>
                )}
              </div>
              <span className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shadow-lg shrink-0 group-hover:scale-105 transition-transform duration-300">
                <Play className="w-4 h-4 fill-black ml-0.5" />
              </span>
            </div>
          )}

          {!isWide && progressText && (
            <div className="absolute bottom-2.5 left-2.5 right-2.5">
              <div className="text-[11px] text-zinc-100 font-medium truncate mb-1">
                {progressText}
              </div>
              {typeof progressPercent === 'number' && (
                <div className="h-1 w-full rounded-full bg-white/20 overflow-hidden">
                  <div
                    className="h-full bg-white rounded-full"
                    style={{ width: `${Math.min(100, Math.max(4, progressPercent))}%` }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!isWide && (
        <div className="px-0.5 space-y-0.5">
          <h3 className="text-xs font-semibold text-zinc-100 group-hover:text-white truncate transition-colors">
            {title}
          </h3>
          {subtitle && <p className="text-[11px] text-zinc-500 truncate">{subtitle}</p>}
        </div>
      )}
    </div>
  );
}
