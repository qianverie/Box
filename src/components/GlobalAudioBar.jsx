import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  ChevronUp,
  Disc3,
  ListMusic,
  X,
} from 'lucide-react';

export function parseLrc(raw = '') {
  const lines = [];
  for (const row of String(raw || '').split(/\r?\n/)) {
    const matches = [...row.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (!matches.length) continue;
    const text = row.replace(/\[[^\]]+\]/g, '').trim();
    if (!text) continue;
    for (const m of matches) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const msRaw = m[3] || '0';
      const ms = msRaw.length === 3 ? Number(msRaw) / 1000 : Number(msRaw) / 100;
      lines.push({ time: min * 60 + sec + ms, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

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
  onSelectIndex,
  onPrev,
  onNext,
  onOpenFullMusic,
  externalPauseSignal,
  onProgressTick,
}) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [loopMode, setLoopMode] = useState('list'); // list | one | shuffle
  const [collapsed, setCollapsed] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [sleepMin, setSleepMin] = useState(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);

  const track = queue[currentIndex] || null;
  const playUrl = resolvedTrack?.playUrl || '';

  const lyrics = useMemo(() => parseLrc(resolvedTrack?.lyric || ''), [resolvedTrack?.lyric]);
  const activeLyricText = useMemo(() => {
    if (!lyrics.length) return '';
    let cur = '';
    for (const line of lyrics) {
      if (currentTime >= line.time - 0.15) cur = line.text;
      else break;
    }
    return cur;
  }, [lyrics, currentTime]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !playUrl) return;
    audio.src = playUrl;
    audio.volume = muted ? 0 : volume;
    audio
      .play()
      .then(() => setPlaying(true))
      .catch(() => setPlaying(false));
  }, [playUrl]);

  useEffect(() => {
    if (!externalPauseSignal) return;
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
      setPlaying(false);
    }
  }, [externalPauseSignal]);

  useEffect(() => {
    window.animeBox?.audio?.syncState({
      hasTrack: Boolean(track),
      playing,
      title: track?.title || '',
      artist: track?.artist || '',
    });
  }, [track?.id, track?.title, track?.artist, playing]);

  useEffect(() => {
    const unsubAction = window.animeBox?.appEvents?.onAudioAction((action) => {
      if (action === 'toggle') {
        const audio = audioRef.current;
        if (!audio) return;
        if (audio.paused) audio.play().catch(() => {});
        else audio.pause();
      } else if (action === 'prev') {
        onPrev?.(loopMode);
      } else if (action === 'next') {
        onNext?.(loopMode);
      }
    });
    const unsubBoss = window.animeBox?.appEvents?.onBossHide(() => {
      const audio = audioRef.current;
      if (audio) audio.pause();
      setPlaying(false);
    });
    return () => {
      unsubAction?.();
      unsubBoss?.();
    };
  }, [loopMode, onPrev, onNext]);

  // Sleep timer countdown
  useEffect(() => {
    if (!sleepMin) {
      setSleepRemainingSec(0);
      return undefined;
    }
    setSleepRemainingSec(sleepMin * 60);
    const t = setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          clearInterval(t);
          setSleepMin(0);
          const audio = audioRef.current;
          if (audio) audio.pause();
          setPlaying(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [sleepMin]);

  if (!track) return null;

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  };

  const cycleLoop = () => {
    setLoopMode((m) => (m === 'list' ? 'one' : m === 'one' ? 'shuffle' : 'list'));
  };

  const cycleSleep = () => {
    setSleepMin((m) => (m === 0 ? 15 : m === 15 ? 30 : m === 30 ? 60 : 0));
  };

  const coverSrc = resolvedTrack?.cover || track.cover || '';

  return (
    <>
      <audio
        ref={audioRef}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={() => {
          const t = audioRef.current?.currentTime || 0;
          const d = audioRef.current?.duration || 0;
          setCurrentTime(t);
          setDuration(d);
          onProgressTick?.(t, d);
        }}
        onEnded={() => {
          if (loopMode === 'one' && audioRef.current) {
            audioRef.current.currentTime = 0;
            audioRef.current.play().catch(() => {});
          } else {
            onNext?.(loopMode);
          }
        }}
      />

      {collapsed ? (
        <div className="fixed bottom-4 right-5 z-40 flex items-center gap-2 px-3 py-2 rounded-full bg-[#111218]/92 backdrop-blur-2xl border border-white/[0.12] shadow-2xl">
          <button
            onClick={() => setCollapsed(false)}
            className="flex items-center gap-2 cursor-pointer"
            title="展开播放器"
          >
            <Disc3 className={`w-4 h-4 text-zinc-200 ${playing ? 'animate-spin' : ''}`} />
            <span className="text-xs text-white max-w-[120px] truncate">{track.title}</span>
          </button>
          <button
            onClick={togglePlay}
            className="w-7 h-7 rounded-full bg-white text-black flex items-center justify-center cursor-pointer"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-black ml-0.5" />}
          </button>
          <button
            onClick={() => setCollapsed(false)}
            className="text-zinc-400 hover:text-white cursor-pointer"
          >
            <ChevronUp className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="shrink-0 relative z-40 h-16 bg-[#0b0c12]/92 backdrop-blur-2xl border-t border-white/[0.08] px-5 flex items-center justify-between gap-4">
          {/* Queue Drawer */}
          {queueOpen && (
            <div className="absolute bottom-16 right-5 w-80 max-h-80 rounded-2xl bg-[#111218] border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col">
              <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between">
                <span className="text-xs font-semibold text-white">播放队列 ({queue.length})</span>
                <button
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
          )}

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
                <Disc3 className={`w-5 h-5 text-zinc-400 ${playing ? 'animate-spin' : ''}`} />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate group-hover:underline">
                {track.title}
              </div>
              <div className="text-[11px] text-zinc-400 truncate">
                {activeLyricText || track.artist}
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
              <button onClick={() => onPrev?.(loopMode)} className="text-zinc-300 hover:text-white cursor-pointer">
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                onClick={togglePlay}
                className="w-8 h-8 rounded-full bg-white hover:bg-zinc-200 text-black flex items-center justify-center cursor-pointer transition-colors"
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-black ml-0.5" />}
              </button>
              <button onClick={() => onNext?.(loopMode)} className="text-zinc-300 hover:text-white cursor-pointer">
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
                min={0}
                max={duration || 1}
                step={0.5}
                value={currentTime}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (audioRef.current) audioRef.current.currentTime = val;
                  setCurrentTime(val);
                }}
                className="flex-1 accent-white h-1 cursor-pointer"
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
                className="w-16 accent-white h-1 cursor-pointer"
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
