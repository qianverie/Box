import { restoreControls, saveControls, saveSession, resumeSecond, isLocalTrack } from '../modules/music/playbackMemory.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Repeat,
  Repeat1,
  Shuffle,
  Clock,
  ChevronDown,
  Disc3,
  ListMusic,
  X,
} from 'lucide-react';

import CompactPlayer from '../modules/music/CompactPlayer';
import { parseLrc, lyricIndex } from '../modules/music/lyrics.mjs';
import { createListeningClock } from '../modules/music/listeningClock.mjs';

function formatSec(sec) {
  if (!sec || !Number.isFinite(sec)) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function GlobalAudioBar({
  queue,
  currentIndex,
  resolvedTrack,
  isMusicDomain = true, transport, hideControls = false, audioDock,
  onSelectIndex, onResume, onPlaybackFailure,
  onPrev,
  onNext,
  onOpenFullMusic,
  externalPauseSignal,
  onProgressTick, onPlayingChange,
}) {
  const audioRef = useRef(null);
  const [clock] = useState(() => createListeningClock(data => window.animeBox?.music?.statsRecord?.(data)));
  const assignAudio = React.useCallback(node => {
    const previous = audioRef.current;
    audioRef.current = node;
    if (!previous || previous === node) return;
    clock.hold(previous);
    previous.pause();
    previous.removeAttribute('src');
    previous.load();
    transport?.spectrum.release(previous);
  }, [transport,clock]);
  useEffect(() => {
    const checkpoint = () => clock.checkpoint(audioRef.current);
    const finish = event => {
      const pending = clock.finish(audioRef.current);
      event.detail?.waitUntil?.(pending);
    };
    const off = window.animeBox?.windows?.onEvent?.(({type}) => {
      if (type === 'music-stats-changed') clock.cleared(audioRef.current);
    });
    document.addEventListener('visibilitychange',checkpoint);
    window.addEventListener('pagehide',finish);
    window.addEventListener('beforeunload',finish);
    window.addEventListener('interlude:listen-refresh',checkpoint);
    window.addEventListener('interlude:listen-flush',finish);
    return () => {
      off?.();
      document.removeEventListener('visibilitychange',checkpoint);
      window.removeEventListener('pagehide',finish);
      window.removeEventListener('beforeunload',finish);
      window.removeEventListener('interlude:listen-refresh',checkpoint);
      window.removeEventListener('interlude:listen-flush',finish);
    };
  }, [clock]);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controls] = useState(restoreControls);
  const [volume, setVolume] = useState(controls.volume);
  const [muted, setMuted] = useState(controls.muted);
  const [savedMode, setLoopMode] = useState(controls.mode);
  const radioActive = React.useSyncExternalStore(transport.subscribe, () => !!transport.snapshot()?.radioActive);
  const loopMode = radioActive ? 'list' : savedMode;
  useEffect(() => saveControls(savedMode,volume,muted), [savedMode,volume,muted]);
  const [collapsed, setCollapsed] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [sleepMin, setSleepMin] = useState(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);
  const [floatPos, setFloatPos] = useState(null); // { x, y } when dragged
  const dragRef = useRef(null);

  useEffect(() => onPlayingChange?.(playing), [playing, onPlayingChange]);
  const useFloatingMode = isMusicDomain && collapsed;

  useEffect(() => {
    setQueueOpen(false);
  }, [isMusicDomain, hideControls, audioDock]);

  useEffect(() => {
    if (!queueOpen || !audioDock || hideControls) return;
    const outside = event => { if (!audioDock.contains(event.target)) setQueueOpen(false); };
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setQueueOpen(false);
      audioDock.querySelector('[aria-label="播放队列"]')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [audioDock, queueOpen, hideControls]);

  // The floating player moves independently of playback. Only persist its position on drop.
  const beginDrag = e => {
    if (dragRef.current || !e.isPrimary || e.button !== 0 || e.target.closest('button, input')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // A detached window can take focus before Chromium acknowledges capture.
    const events = new AbortController();
    const options = { signal:events.signal, capture:true };
    window.addEventListener('pointermove', moveDrag, options);
    window.addEventListener('pointerup', endDrag, options);
    window.addEventListener('pointercancel', endDrag, options);
    window.addEventListener('blur', () => endDrag({ pointerId:e.pointerId }), options);
    const node = e.currentTarget.parentElement;
    const { left, top, width, height } = node.getBoundingClientRect();
    dragRef.current = {
      node, events, pointer: e.pointerId, left, top, width, height,
      dx: e.clientX - left, dy: e.clientY - top,
    };
  };
  const moveDrag = e => {
    const drag = dragRef.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    drag.x = Math.max(12, Math.min(window.innerWidth - drag.width - 12, e.clientX - drag.dx));
    drag.y = Math.max(48, Math.min(window.innerHeight - drag.height - 12, e.clientY - drag.dy));
    if (drag.frame != null) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = null;
      drag.node.style.translate = `${drag.x - drag.left}px ${drag.y - drag.top}px`;
    });
  };
  const endDrag = e => {
    const drag = dragRef.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    if (drag.frame != null) cancelAnimationFrame(drag.frame);
    drag.events.abort();
    drag.node.style.translate = '';
    if (drag.x != null) setFloatPos({ x: drag.x, y: drag.y });
    dragRef.current = null;
  };
  useEffect(() => () => {
    const drag = dragRef.current;
    drag?.events.abort();
    if (drag?.frame != null) cancelAnimationFrame(drag.frame);
    dragRef.current = null;
  }, [useFloatingMode, hideControls, !!queue[currentIndex]]);

  const track = queue[currentIndex] || null;
  const isLocal = isLocalTrack(track);
  const playUrl = resolvedTrack?.playUrl || '';
  const routable = !playUrl || transport?.spectrum.canEqualize(playUrl);

  const dormant = resolvedTrack?.awaitingPlay;
  const resumeAt = resolvedTrack?.resumeAt || 0;
  const subtitle = dormant ? (resumeAt ? '继续播放 · ' + formatSec(resumeAt) : '')
    : resolvedTrack?.ok === false ? (resolvedTrack.reason || '播放失败，按播放重试') : '';
  const lastWrite = useRef(0);
  const previous = useRef({queue,resolvedTrack});
  const persist = () => {
    const audio = audioRef.current;
    if (!playUrl || !audio?.readyState || audio.getAttribute('src') !== playUrl) return;
    lastWrite.current = Date.now();
    saveSession(queue,currentIndex,audio.currentTime);
  };

  useEffect(() => {
    if (dormant && (previous.current.queue !== queue || previous.current.resolvedTrack !== resolvedTrack)) {
      saveSession(queue,currentIndex,resumeAt);
    }
    previous.current = {queue,resolvedTrack};
    if (!playUrl) return;
    persist();
    window.addEventListener('pagehide',persist);
    return () => window.removeEventListener('pagehide',persist);
  }, [playUrl,queue,currentIndex,dormant,resumeAt,resolvedTrack]);

  const lyrics = useMemo(() => parseLrc(resolvedTrack?.lyric || ''), [resolvedTrack?.lyric]);
  const lyricOffset = React.useSyncExternalStore(transport.subscribe, () => transport.snapshot()?.lyricOffset || 0);
  const line = lyricIndex(lyrics,playUrl ? currentTime : resumeAt,lyricOffset);
  const activeLyricText = lyrics[line]?.text || '';
  // The controls own the continuous playhead. Other views only need a timestamp when the line changes.
  const notifyLine = useRef(onProgressTick);
  notifyLine.current = onProgressTick;
  useEffect(() => {
    notifyLine.current?.(audioRef.current?.currentTime || 0);
  }, [line, lyrics, lyricOffset]);

  const play = audio => {
    audio.play().catch(error => {
      if (error?.name === 'AbortError' || audio !== audioRef.current ||
          !audio.paused || audio.getAttribute('src') !== playUrl) return;
      setPlaying(false);
      onPlaybackFailure?.(playUrl,audio.currentTime,'blocked');
    });
  };

  React.useLayoutEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      setCurrentTime(0);
      setDuration(0);
      setPlaying(false);
      return;
    }
    if (!playUrl) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setCurrentTime(0);
      setDuration(0);
      setPlaying(false);
      return;
    }
    clock.load(track,resolvedTrack.switching || resumeAt > 0);
    audio.volume = volume;
    audio.muted = muted;
    setDuration(0);
    setCurrentTime(resumeAt);
    const start = () => {
      if (resolvedTrack.autoPlay === false || document.documentElement.hasAttribute('data-boss-hidden')) return;
      play(audio);
    };
    const ready = () => {
      const seek = resolvedTrack.switching && Number.isFinite(audio.duration)
        ? Math.max(0, Math.min(resumeAt, audio.duration - 0.05))
        : resumeSecond(resumeAt, audio.duration);
      if (seek) audio.currentTime = seek;
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      setCurrentTime(seek);
      if (resumeAt) start();
    };
    const pause = () => {
      clock.hold(audio);
      audio.removeEventListener('loadedmetadata', ready);
      audio.pause();
      setPlaying(false);
    };
    externalPauseSignal?.addEventListener('pause', pause);
    audio.addEventListener('loadedmetadata', ready, {once:true});
    audio.src = playUrl;
    if (!resumeAt) start();
    return () => {
      clock.hold(audio);
      externalPauseSignal?.removeEventListener('pause', pause);
      audio.removeEventListener('loadedmetadata', ready);
    };
  }, [resolvedTrack, externalPauseSignal]);

  useEffect(() => {
    window.animeBox?.audio?.syncState({
      hasTrack: Boolean(track),
      playing,
      title: track?.title || '',
      artist: track?.artist || '',
    });
  }, [track?.id, track?.title, track?.artist, playing]);

  const togglePlay = () => {
    if (document.documentElement.hasAttribute('data-boss-hidden')) return;
    const audio = audioRef.current;
    if (resolvedTrack?.loading) return transport?.pauseGlobalAudio?.();
    if (!playUrl) return onResume?.();
    if (!audio) return;
    if (audio.paused) {
      if (transport.snapshot()?.radioWaiting) transport.pauseGlobalAudio?.();
      play(audio);
    } else if (transport.pauseGlobalAudio) transport.pauseGlobalAudio();
    else audio.pause();
  };

  const interrupt = React.useCallback(() => {
    if (transport?.pauseGlobalAudio) transport.pauseGlobalAudio();
    else audioRef.current?.pause();
  }, [transport]);

  useEffect(() => {
    const unsubAction = window.animeBox?.appEvents?.onAudioAction((action) => {
      if (action === 'toggle') {
        togglePlay();
      } else if (action === 'prev') {
        onPrev?.(loopMode);
      } else if (action === 'next') {
        onNext?.(loopMode);
      }
    });
    const unsubBoss = window.animeBox?.appEvents?.onBossHide(interrupt);
    return () => {
      unsubAction?.();
      unsubBoss?.();
    };
  }, [loopMode, onPrev, onNext, playUrl, onResume, interrupt]);

  // Sleep timer countdown
  useEffect(() => {
    if (!sleepMin) {
      setSleepRemainingSec(0);
      return undefined;
    }
    const deadline = Date.now() + sleepMin * 60000;
    setSleepRemainingSec(sleepMin * 60);
    const t = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSleepRemainingSec(remaining);
      if (remaining) return;
      clearInterval(t);
      setSleepMin(0);
      interrupt();
    }, 1000);
    return () => clearInterval(t);
  }, [sleepMin, interrupt]);



  const cycleLoop = () => {
    if (radioActive) {
      transport.dispatch('stopRadio');
      setLoopMode('one');
      return;
    }
    setLoopMode((m) => (m === 'list' ? 'one' : m === 'one' ? 'shuffle' : 'list'));
  };

  const cycleSleep = () => {
    setSleepMin((m) => (m === 0 ? 15 : m === 15 ? 30 : m === 30 ? 60 : 0));
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !playing || !playUrl || muted || !volume) return;
    return transport?.spectrum.attach(audio);
  }, [transport, playing, playUrl, muted, volume > 0]);

  React.useLayoutEffect(() => transport?.bind((action, value) => {
    const audio = audioRef.current;
    switch (action) {
      case 'toggle': togglePlay(); break;
      case 'prev': onPrev?.(loopMode); break;
      case 'next': onNext?.(loopMode); break;
      case 'order': cycleLoop(); break;
      case 'sleep': cycleSleep(); break;
      case 'seek':
        if (audio && playUrl && Number.isFinite(value) && Number.isFinite(audio.duration)) {
          clock.hold(audio);
          audio.currentTime = Math.max(0, Math.min(value,audio.duration));
          setCurrentTime(audio.currentTime);
        }
        break;
      case 'mute':
        if (audio) audio.muted = !muted;
        setMuted(!muted);
        break;
      case 'volume': {
        if (!Number.isFinite(value)) return;
        const v = Math.min(1, Math.max(0, value));
        if (audio) { audio.volume = v; audio.muted = !v; }
        setVolume(v); setMuted(!v);
        break;
      }
    }
  }));
  React.useLayoutEffect(() => {
    transport?.publish({ id:track?.id, isLocal, playing, time:!playUrl ? resumeAt : currentTime,
      duration:playUrl && Number.isFinite(duration) ? duration : 0, volume, muted, loopMode, sleepRemainingSec });
  }, [transport,track?.id,isLocal,playing,currentTime,duration,playUrl,resumeAt,volume,muted,loopMode,sleepRemainingSec]);

  if (!track || (dormant && !isMusicDomain)) return null;

  const coverSrc = resolvedTrack?.cover || track.cover || '';
  const place = floatPos && {
    left:'clamp(12px, ' + floatPos.x + 'px, 100vw - var(--record-width) - 12px)',
    top:'clamp(48px, ' + floatPos.y + 'px, 100vh - 86px)',
  };

  const renderQueuePopover = (alignClass = 'bottom-16 right-5', style) =>
    queueOpen ? (
      <div style={style} className={`anim-popover fixed ${alignClass} z-50 w-80 max-h-80 rounded-2xl bg-[#111218]/95 backdrop-blur-2xl border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col`}>
        <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between">
          <span className="text-xs font-semibold text-white">播放队列 ({queue.length})</span>
          <button
            aria-label="关闭播放队列"
            onClick={() => setQueueOpen(false)}
            className="text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="overflow-y-auto p-2 space-y-1">
          {queue.map((item, idx) => (
            <button
              key={`${item.sourceId}-${item.id}-${idx}`}
              aria-current={idx === currentIndex ? 'true' : undefined}
              onClick={() => onSelectIndex(idx)}
              className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                idx === currentIndex
                  ? 'bg-white/[0.12] text-white font-medium'
                  : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
              }`}
            >
              <span className="truncate">{item.title}</span>
              <span className="text-[10px] text-zinc-500 shrink-0">{item.artist}</span>
            </button>
          ))}
        </div>
      </div>
    ) : null;

  return (
    <>
      <audio data-queue-player key={routable ? 'local' : 'native'} crossOrigin={routable ? 'anonymous' : undefined}
        ref={assignAudio}
        onError={e => {
          const audio = e.currentTarget;
          if (playUrl && audio.error && audio.getAttribute('src') === playUrl) {
            clock.hold(audio);
            setPlaying(false);
            onPlaybackFailure(playUrl, audio.currentTime, audio.error.code === 2 ? 'network' : 'media');
          }
        }}
        onPlay={() => setPlaying(true)}
        onPause={e => { clock.hold(e.currentTarget); setPlaying(false); persist(); }}
        onWaiting={e => clock.hold(e.currentTarget)}
        onStalled={e => clock.checkpoint(e.currentTarget)}
        onVolumeChange={e => clock.checkpoint(e.currentTarget)}
        onRateChange={e => clock.checkpoint(e.currentTarget)}
        onSeeking={() => clock.hold()}
        onSeeked={e => { clock.seeked(e.currentTarget); persist(); }}
        onPlaying={e => {
          const audio = e.currentTarget;
          if (!playUrl || audio.paused || audio.getAttribute('src') !== playUrl) return;
          clock.playing(audio);
          transport?.confirmPlayback?.(track);
          persist();
        }}
        onTimeUpdate={() => {
          clock.tick(audioRef.current);
          const t = audioRef.current?.currentTime || 0;
          const d = audioRef.current?.duration || 0;
          setCurrentTime(t);
          setDuration(d);
          if (Date.now() - lastWrite.current >= 5000) persist();
        }}
        onEnded={() => {
          clock.ended(audioRef.current);
          const next = queue[currentIndex+1];
          if (loopMode === 'one' && !transport.snapshot()?.radioActive && !track.unavailable &&
              !(next?.queuedNext && !next.unavailable) && audioRef.current) {
            audioRef.current.currentTime = 0;
            play(audioRef.current);
          } else {
            onNext?.(loopMode);
          }
        }}
      />

      {hideControls ? null : !isMusicDomain ? audioDock && createPortal(
        <>
          <CompactPlayer variant="dock" transport={transport} track={track} resolved={resolvedTrack}
            onOpen={onOpenFullMusic} onQueue={() => setQueueOpen(q => !q)} open={queueOpen}/>
          {renderQueuePopover('il-audio-queue')}
        </>, audioDock
      ) : useFloatingMode ? (
        <>
          {floatPos ? renderQueuePopover('', {
            left: Math.max(12, Math.min(window.innerWidth - 332, floatPos.x + 52)),
            ...(floatPos.y > window.innerHeight / 2
              ? { bottom: Math.max(94, window.innerHeight - floatPos.y + 8) }
              : { top: floatPos.y + 82 }),
            maxHeight: 'min(20rem, 50vh - 94px)',
          }) : renderQueuePopover('bottom-24 right-5')}
          <div className="anim-float record-window" style={place}>
            <CompactPlayer variant="float" transport={transport} track={track} resolved={resolvedTrack}
              onOpen={onOpenFullMusic} onQueue={() => setQueueOpen(q => !q)} open={queueOpen}
              onExpand={isMusicDomain ? () => setCollapsed(false) : undefined}
              drag={{onPointerDown:beginDrag,onLostPointerCapture:endDrag}}/>
          </div>
        </>
      ) : (
        <div className="shrink-0 relative z-40 h-16 bg-[#0b0c12]/92 backdrop-blur-2xl border-t border-white/[0.08] px-5 flex items-center justify-between gap-4">
          {renderQueuePopover('bottom-16 right-5')}

          {/* Left: Track Info */}
          <button
            onClick={onOpenFullMusic}
            className="flex items-center gap-3 min-w-0 w-60 text-left cursor-pointer group"
            title="打开全屏歌词舞台"
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                alt=""
                className="w-10 h-10 rounded-xl object-cover border border-white/10 shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                <Disc3 className={`w-5 h-5 ${playing ? 'text-emerald-300' : 'text-zinc-400'}`} />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate group-hover:underline">
                {track.title}
              </div>
              <div className="text-[11px] text-zinc-400 truncate">
                <span title={subtitle} role={subtitle ? 'status' : undefined}>{subtitle || activeLyricText || track.artist}</span>
              </div>
            </div>
          </button>

          {/* Center: Controls + Seek */}
          <div className="flex-1 max-w-xl flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-4">
              <button
                onClick={cycleLoop}
                className="text-zinc-400 hover:text-white cursor-pointer"
                title={loopMode === 'list' ? '列表循环' : loopMode === 'one' ? '单曲循环' : '随机播放'}
              >
                {loopMode === 'one' ? (
                  <Repeat1 className="w-3.5 h-3.5 text-white" />
                ) : loopMode === 'shuffle' ? (
                  <Shuffle className="w-3.5 h-3.5 text-white" />
                ) : (
                  <Repeat className="w-3.5 h-3.5" />
                )}
              </button>
              <button title="上一首" onClick={() => onPrev?.(loopMode)} className="text-zinc-300 hover:text-white cursor-pointer">
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                onClick={togglePlay}
                title={playing ? '暂停' : dormant ? '继续播放' : '播放'}
                className="w-8 h-8 rounded-full bg-white hover:bg-zinc-200 text-black flex items-center justify-center cursor-pointer transition-colors"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-black ml-0.5" />}
              </button>
              <button title="下一首" onClick={() => onNext?.(loopMode)} className="text-zinc-300 hover:text-white cursor-pointer">
                <SkipForward className="w-4 h-4" />
              </button>
              <button
                onClick={cycleSleep}
                className={`inline-flex items-center gap-1 text-[11px] cursor-pointer ${
                  sleepMin > 0 ? 'text-emerald-400' : 'text-zinc-400 hover:text-white'
                }`}
                title="点击切换睡眠定时自动关闭"
              >
                <Clock className="w-3.5 h-3.5" />
                {sleepRemainingSec > 0 && (
                  <span className="font-mono">{Math.ceil(sleepRemainingSec / 60)}m</span>
                )}
              </button>
            </div>

            <div className="w-full flex items-center gap-2 text-[10px] text-zinc-500 font-mono">
              <span className="w-9 text-right">{formatSec(currentTime)}</span>
              <input
                type="range"
                aria-label="音乐播放进度"
                aria-valuetext={`${formatSec(currentTime)} / ${formatSec(duration)}`}
                style={{ '--il-position': duration > 0 ? currentTime / duration : 0 }}
                min={0}
                max={duration || 1}
                disabled={!playUrl}
                step={0.5}
                value={currentTime}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (audioRef.current) {
                    clock.hold(audioRef.current);
                    audioRef.current.currentTime = val;
                  }
                  setCurrentTime(val);
                }}
                className="il-slider flex-1"
              />
              <span className="w-9">{formatSec(duration)}</span>
            </div>
          </div>

          {/* Right: Volume + Queue + Collapse */}
          <div className="flex items-center gap-3 w-52 justify-end">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  if (audioRef.current) audioRef.current.muted = next;
                }}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                aria-label="音乐音量"
                aria-valuetext={`${muted ? 0 : Math.round(volume * 100)}%`}
                style={{ '--il-position': muted ? 0 : volume }}
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  setMuted(v === 0);
                  if (audioRef.current) {
                    audioRef.current.volume = v;
                    audioRef.current.muted = v === 0;
                  }
                }}
                className="il-slider w-16"
              />
            </div>

            <button
              onClick={() => setQueueOpen((q) => !q)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              title="播放队列"
            >
              <ListMusic className="w-4 h-4" />
            </button>

            <button
              onClick={() => setCollapsed(true)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              title="收起播放条"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
