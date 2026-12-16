import { useCallback, useEffect, useRef, useState } from 'react';
import { restoreSession, insertNext, stepIndex } from '../modules/music/playbackMemory.mjs';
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
  const [audioPauseSignal, setAudioPauseSignal] = useState(0);

  const active = useRef(enabled);
  useEffect(() => {
    active.current = enabled;
    if (enabled) return;
    request.current++;
    setQueue({songs:[],index:0});
    setResolvedTrack(null);
    setAudioCurrentTime(0);
    position.current = 0;
    if (owner) window.animeBox.audio.syncState({ hasTrack:false, playing:false, title:'', artist:'' });
  }, [enabled, owner]);

  const pauseGlobalAudio = useCallback(() => {
    setAudioPauseSignal(Date.now());
  }, []);

  const playMusicTrack = useCallback(async (track, listQueue = null, idx = 0, resumeAt = 0) => {
    if (!active.current || !track) return;
    const queue = listQueue?.length ? listQueue : [track];
    const songs = queue[idx]?.queuedNext ? queue.map((s,i) => i===idx ? {...s,queuedNext:false} : s) : queue;
    setQueue({songs,index:idx});
    setResolvedTrack(null);
    position.current = 0;
    setAudioCurrentTime(0);
    await resolveLatest(request, () => window.animeBox.music.resolveTrack(track),
      result => setResolvedTrack({...result, resumeAt}));
  }, []);

  const failPlayback = (url,seconds) => {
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
    const audio = document.querySelector('[data-queue-player]');
    const resumeAt = audio?.currentTime || resolvedTrack?.resumeAt || 0;
    audio?.pause();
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
      const nextIdx = stepIndex(audioQueue,audioIndex,delta,loopMode);
      playMusicTrack(audioQueue[nextIdx], audioQueue, nextIdx);
    },
    [audioQueue, audioIndex, playMusicTrack]
  );

  // Keep the latest position without rerendering unrelated pages on every audio tick.
  useEffect(() => { if (showProgress) setAudioCurrentTime(position.current); }, [showProgress]);
  const onProgressTick = useCallback(time => {
    position.current = time;
    if (showProgress) setAudioCurrentTime(time);
  }, [showProgress]);

  return {
    audioQueue, audioIndex, resolvedTrack, audioPauseSignal,
    audioCurrentTime,
    playMusicTrack, pauseGlobalAudio, stepAudioQueue, onProgressTick, enqueueNext, resumeTrack, invalidateAudio, failPlayback,
  };
}
