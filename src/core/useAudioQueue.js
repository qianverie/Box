import { useCallback, useEffect, useRef, useState } from 'react';
import { restoreSession, insertNext, stepIndex, createPlayHistory, sameSongOrder } from '../modules/music/playbackMemory.mjs';
import { resolveLatest } from './resolveLatest.mjs';

// The queue outlives individual module views, including the music stage.
export function useAudioQueue(showProgress, enabled, owner) {
  const request = useRef(0);
  const position = useRef(0);
  const [initial] = useState(() => owner && enabled ? restoreSession() : null);
  const [{songs:audioQueue,index:audioIndex}, setQueue] = useState(() =>
    ({songs:initial?.songs || [],index:initial?.index || 0}));
  const [resolvedTrack, setResolvedTrack] = useState(() =>
    initial ? {awaitingPlay:true,resumeAt:initial.seconds} : null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioPauseSignal] = useState(() => new EventTarget());
  const [history] = useState(createPlayHistory);
  const starting = useRef(null);

  const active = useRef(enabled);
  useEffect(() => {
    active.current = enabled;
    if (enabled) return;
    request.current++;
    starting.current = null;
    history.clear();
    setQueue({songs:[],index:0});
    setResolvedTrack(null);
    setAudioCurrentTime(0);
    position.current = 0;
    if (owner) window.animeBox.audio.syncState({ hasTrack:false, playing:false, title:'', artist:'' });
  }, [enabled, owner, history]);

  const pauseGlobalAudio = useCallback(() => {
    // Cancel both a pending lookup and a resolved stream still waiting for metadata.
    // Pause synchronously, before a late loadedmetadata callback can call play().
    if (starting.current) {
      request.current++;
      setResolvedTrack({awaitingPlay:true, resumeAt:starting.current.resumeAt});
      starting.current = null;
    }
    audioPauseSignal.dispatchEvent(new Event('pause'));
  }, [audioPauseSignal]);

  const confirmPlayback = useCallback(track => {
    if (starting.current?.track !== track) return;
    starting.current = null;
    history.record(track);
  }, [history]);

  const playMusicTrack = useCallback(async (track, listQueue = null, idx = 0, resumeAt = 0) => {
    if (!active.current || !track) return;
    const queue = listQueue?.length ? listQueue : [track];
    if (!sameSongOrder(audioQueue,queue)) history.clear();
    const songs = queue[idx]?.queuedNext ? queue.map((s,i) => i===idx ? {...s,queuedNext:false} : s) : queue;
    starting.current = {resumeAt, track:songs[idx]};
    setQueue({songs,index:idx});
    setResolvedTrack(null);
    position.current = 0;
    setAudioCurrentTime(0);
    await resolveLatest(request, () => window.animeBox.music.resolveTrack(track),
      result => {
        if (!result.ok) starting.current = null;
        setResolvedTrack({...result, resumeAt});
      });
  }, [audioQueue,history]);

  const failPlayback = (url,seconds) => {
    if (resolvedTrack?.playUrl !== url) return;
    if (starting.current && starting.current.track !== audioQueue[audioIndex]) return;
    starting.current = null;
    setResolvedTrack(current => current?.playUrl === url ? {
      ok:false, reason:'网易云音频加载失败，按播放重试', resumeAt:seconds || current.resumeAt || 0,
    } : current);
  };

  const resumeTrack = () => {
    if (resolvedTrack?.awaitingPlay || resolvedTrack?.ok === false) {
      playMusicTrack(audioQueue[audioIndex], audioQueue, audioIndex, resolvedTrack.resumeAt);
    }
  };

  // A new account must obtain fresh playback permission even for the same song.
  const invalidateAudio = () => {
    request.current++;
    history.clear();
    const audio = document.querySelector('[data-queue-player]');
    const resumeAt = starting.current?.resumeAt ?? (audio?.currentTime || resolvedTrack?.resumeAt || 0);
    starting.current = null;
    audioPauseSignal.dispatchEvent(new Event('pause'));
    setResolvedTrack(audioQueue.length ? {awaitingPlay:true,resumeAt} : null);
  };

  const enqueueNext = useCallback(track => {
    if (!active.current || !track?.id || !track.title) return;
    if (!audioQueue.length) setResolvedTrack({awaitingPlay:true, resumeAt:0});
    setQueue(previous => insertNext(previous,track));
  }, [audioQueue.length]);

  const stepAudioQueue = useCallback(
    (delta, loopMode = 'list') => {
      if (!audioQueue.length) return;
      const back = delta === -1 && loopMode === 'shuffle' ? history.previous(audioQueue,audioIndex) : null;
      const nextIdx = back ?? stepIndex(audioQueue,audioIndex,delta,loopMode);
      playMusicTrack(audioQueue[nextIdx], audioQueue, nextIdx);
    },
    [audioQueue, audioIndex, playMusicTrack, history]
  );

  // Keep the latest position without rerendering unrelated pages on every audio tick.
  useEffect(() => { if (showProgress) setAudioCurrentTime(position.current); }, [showProgress]);
  const onProgressTick = useCallback(time => {
    position.current = time;
    if (showProgress) setAudioCurrentTime(time);
  }, [showProgress]);

  return {
    audioQueue, audioIndex, resolvedTrack, audioPauseSignal,
    audioCurrentTime, confirmPlayback,
    playMusicTrack, pauseGlobalAudio, stepAudioQueue, onProgressTick, enqueueNext, resumeTrack, invalidateAudio, failPlayback,
  };
}
