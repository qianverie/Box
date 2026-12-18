import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ChevronUp,
  ListMusic,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Disc3,
} from 'lucide-react';
import { parseLrc, lyricIndex } from './lyrics.mjs';
import { artwork } from './flow/library.mjs';
import { coverThumbnail } from './discovery.mjs';
import { createMeter } from './flow/meter';
import './compact.css';

function clock(seconds) {
  const whole = Math.max(0, Math.floor(seconds) || 0);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

function Key({ icon: Icon, label, onClick, primary, pressed }) {
  return (
    <button
      type="button"
      className={primary ? 'record-key primary' : 'record-key'}
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
    >
      <Icon size={primary ? 18 : 16} strokeWidth={1.8} fill={primary ? 'currentColor' : 'none'} />
    </button>
  );
}

// Spectrum frames bypass React. The existing analyser wakes this canvas only while audio flows.
function Bands({ transport, fraction }) {
  const canvas = useRef(null),
    progress = useRef(fraction);
  progress.current = fraction;
  useEffect(() => {
    let last = 0,
      frame = 0;
    const meter = createMeter(
      canvas.current,
      transport,
      matchMedia('(prefers-reduced-motion: reduce)'),
      () => {
        if (frame) return;
        frame = requestAnimationFrame((t) => {
          frame = 0;
          meter.draw(
            t,
            Math.min(80, t - last),
            document.documentElement.dataset.theme === 'light',
            progress.current,
          );
          last = t;
        });
      },
    );
    return () => {
      cancelAnimationFrame(frame);
      meter.destroy();
    };
  }, [transport]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

function Sleeve({ url }) {
  const thumb = coverThumbnail(url, 320);
  const [failed, setFailed] = useState('');
  const src = failed === url ? '' : failed === thumb ? url : thumb;
  return (
    <span className="record-sleeve">
      {src ? (
        <img decoding="async" src={src} alt="" draggable="false" onError={() => setFailed(src)} />
      ) : (
        <Disc3 />
      )}
    </span>
  );
}

// Keep the pointer authoritative until release, even if an older IPC update arrives.
// Scrubbing only previews. Volume changes remain audible throughout the gesture.
function useFader(transport, action, max) {
  const [preview, setPreview] = useState(null);
  const pointer = useRef(null);
  const commit = (n) => transport.dispatch(action, n);
  const at = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const step = action === 'volume' ? 100 : 10;
    return (
      Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * max * step) / step
    );
  };
  const cancel = () => {
    pointer.current = null;
    setPreview(null);
  };
  function move(e) {
    if (pointer.current !== e.pointerId) return;
    const n = at(e);
    setPreview(n);
    if (action === 'volume' && n !== preview) commit(n);
  }
  return [
    preview,
    {
      onPointerDown(e) {
        if (e.button !== 0 || !e.isPrimary || e.currentTarget.disabled) return;
        e.preventDefault();
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      },
      onPointerMove: move,
      onChange(e) {
        if (pointer.current == null) commit(e.target.valueAsNumber);
      },
      onPointerUp(e) {
        if (pointer.current === e.pointerId) {
          commit(at(e));
          cancel();
        }
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
    },
  ];
}

function Volume({ transport, muted, volume }) {
  const [preview, events] = useFader(transport, 'volume', 1);
  const shown = preview ?? (muted ? 0 : volume);
  return (
    <div className="record-gain">
      <Key
        label={muted ? '取消静音' : '静音'}
        icon={muted ? VolumeX : Volume2}
        onClick={() => transport.dispatch('mute')}
      />
      <input
        type="range"
        aria-label="音量"
        title={'音量 ' + Math.round(shown * 100) + '%'}
        style={{ '--gain': shown * 100 + '%' }}
        value={shown}
        min={0}
        max={1}
        step={0.01}
        {...events}
      />
    </div>
  );
}

function Timeline({ transport, time, duration, disabled, mini }) {
  const [preview, events] = useFader(transport, 'seek', duration);
  const shown = preview ?? time;
  const fraction = duration > 0 ? Math.min(1, Math.max(0, shown / duration)) : 0;
  const position = clock(shown) + ' / ' + clock(duration);
  return (
    <div className="record-line" style={{ '--played': fraction * 100 + '%' }}>
      {mini && <Bands transport={transport} fraction={fraction} />}
      <div className="record-rule">
        <i />
      </div>
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={0.1}
        value={shown}
        disabled={disabled || !duration}
        title={position}
        aria-label="播放进度"
        aria-valuetext={position}
        {...events}
      />
      {preview !== null && <output>{clock(preview)}</output>}
    </div>
  );
}

export default function CompactPlayer({
  transport,
  track,
  resolved,
  variant,
  onOpen,
  onQueue,
  open,
  onExpand,
  drag,
}) {
  const snapshot = useSyncExternalStore(transport.subscribe, transport.snapshot);
  const current = snapshot?.id === track?.id ? snapshot : null;
  const {
    time = resolved?.resumeAt || 0,
    playing = false,
    duration = 0,
    volume = 1,
    muted = false,
  } = current || {};
  const docked = variant === 'dock',
    mini = variant === 'mini',
    floating = variant === 'float';
  const lines = useMemo(
    () => docked ? [] : parseLrc(resolved?.lyric, resolved?.tlyric),
    [docked, resolved?.lyric, resolved?.tlyric],
  );
  const line = lines[lyricIndex(lines, time, current?.lyricOffset)];
  if (!track)
    return mini ? (
      <div className="record-empty">
        <button onClick={onExpand}>
          <Disc3 size={26} />
          展开选歌
        </button>
      </div>
    ) : null;
  const url = artwork(resolved?.cover) || artwork(track.cover) || artwork(track.rawCover);
  const error = resolved?.ok === false ? resolved.reason || '播放失败，点击重试' : '';
  const active = error || line?.text;
  const total = duration || track.durationSec || 0;
  const caption = active || track.artist;
  const Title = onOpen ? 'button' : 'div';
  const action = (name) => () => transport.dispatch(name);
  return (
    <section
      className={'record-player record-' + variant}
      aria-label={mini ? '精简播放器' : floating ? '悬浮播放器' : '播放控制'}
      {...drag}
    >
      {floating && <i className="record-grip" title="拖动" aria-hidden="true" />}
      <Title
        className="record-identity"
        onClick={onOpen}
        aria-label={onOpen ? '打开音乐播放器' : undefined}
        title={[track.title, track.artist].filter(Boolean).join(' · ')}
      >
        <Sleeve key={url} url={url} />
        <span className="record-info">
          <strong key={track.id}>{track.title}</strong>
          {!docked && <span className="record-artist" key={'by:' + (mini ? track.id : caption)}>
            {mini ? track.artist : caption}
          </span>}
          {mini && active && (
            <span className="record-words" key={active} title={active}>
              <span>{active}</span>
              {!error && line?.translation && <span>{line.translation}</span>}
            </span>
          )}
        </span>
      </Title>
      <Timeline
        key={track.id}
        transport={transport}
        time={time}
        duration={total}
        disabled={!duration || !resolved?.playUrl}
        mini={mini}
      />
      {mini && (
        <div className="record-clock">
          <time>{clock(time)}</time>
          <i />
          <time>{clock(total)}</time>
        </div>
      )}
      <div className="record-transport">
        <Key label="上一首" icon={SkipBack} onClick={action('prev')} />
        <Key
          label={playing ? '暂停' : '播放'}
          primary
          icon={playing ? Pause : Play}
          onClick={action('toggle')}
        />
        <Key label="下一首" icon={SkipForward} onClick={action('next')} />
      </div>
      {mini && <Volume transport={transport} muted={muted} volume={volume} />}
      {onQueue && <Key label="播放队列" icon={ListMusic} onClick={onQueue} pressed={open} />}
      {floating && onExpand && <Key label="展开完整控制栏" icon={ChevronUp} onClick={onExpand} />}
    </section>
  );
}
