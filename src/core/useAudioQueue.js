import { useCallback, useEffect, useRef, useState } from 'react';
import {
  restoreSession, saveSession, clearSession, fillCredits, requestCovers, applyCovers,
  insertNext, editQueue, stepIndex, createPlayHistory,
  sameSongOrder, recordRecent, clearRecent, restoreAudioPreferences, saveAudioPreferences, updateAudioPreferences,
} from '../modules/music/playbackMemory.mjs';
import { resolveLatest } from './resolveLatest.mjs';

// Tray, popup and UI commands may arrive in the same render. Each command must
// see the result of its predecessor, including cancellation of a pending start.
function useCurrentState(initial) {
  const [value, render] = useState(initial);
  const ref = useRef(value);
  const update = useCallback(next => {
    ref.current = next;
    render(next);
  }, []);
  return [value, update, ref];
}

// The queue outlives individual module views, including the music stage.
export function useAudioQueue(showProgress, enabled, owner, showArtwork = true) {
  const request = useRef(0);
  const position = useRef(0);
  const [initial] = useState(() => owner && enabled ? restoreSession() : null);
  const [{songs:audioQueue,index:audioIndex}, setQueue, queueRef] = useCurrentState(() =>
    ({songs:initial?.songs || [],index:initial?.index || 0}));
  const [resolvedTrack, setResolvedTrack, resolvedRef] = useCurrentState(() =>
    initial ? {awaitingPlay:true,resumeAt:initial.seconds} : null);
  const [audioPreferences, setPreferences, preferences] = useCurrentState(() =>
    ({...restoreAudioPreferences(), recentVersion:0}));
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioPauseSignal] = useState(() => new EventTarget());
  const [history] = useState(createPlayHistory);
  const starting = useRef(null);
  const coverJob = useRef(null);
  useEffect(() => () => { coverJob.current = null; }, []);
  useEffect(() => {
    if (!enabled || !owner || !showArtwork) {
      coverJob.current = null;
      return;
    }
    if (coverJob.current?.songs === audioQueue) return;
    // A partial local result also changes the queue reference. Keep the same
    // job alive through that update, but reject results after any real edit.
    const job = coverJob.current = {songs:audioQueue};
    const apply = covers => {
      const current = queueRef.current;
      if (coverJob.current !== job || current.songs !== job.songs) return;
      const songs = applyCovers(job.songs,covers);
      if (songs === job.songs) return;
      if (starting.current && starting.current.track === job.songs[current.index]) starting.current.track = songs[current.index];
      job.songs = songs;
      setQueue({songs,index:current.index});
    };
    requestCovers(audioQueue, apply)?.then(apply);
  }, [audioQueue,enabled,owner,showArtwork,queueRef,setQueue]);

  const active = useRef(enabled && owner);
  useEffect(() => {
    active.current = enabled && owner;
    if (enabled) return;
    request.current++;
    starting.current = null;
    history.clear();
    setQueue({songs:[],index:0});
    setResolvedTrack(null);
    setAudioCurrentTime(0);
    position.current = 0;
    if (owner) window.animeBox.audio?.syncState({ hasTrack:false, playing:false, title:'', artist:'' });
  }, [enabled, owner, history, setQueue, setResolvedTrack]);

  const currentPlayback = useCallback(() => {
    const stream = resolvedRef.current;
    const audio = document.querySelector('[data-queue-player]');
    if (stream?.playUrl && audio?.getAttribute('src') === stream.playUrl &&
        (!starting.current || audio.readyState || !audio.paused)) {
      return {resumeAt:audio.currentTime, autoPlay:!audio.paused && !audio.ended};
    }
    return {
      resumeAt:starting.current?.resumeAt ?? stream?.resumeAt ?? 0,
      autoPlay:starting.current?.autoPlay ?? false,
    };
  }, [resolvedRef]);

  const cancelStart = useCallback(() => {
    request.current++;
    starting.current = null;
    audioPauseSignal.dispatchEvent(new Event('pause'));
  }, [audioPauseSignal]);

  const pauseGlobalAudio = useCallback(() => {
    // Cancel both a pending lookup and a resolved stream still waiting for metadata.
    // Pause synchronously, before a late loadedmetadata callback can call play().
    if (starting.current) {
      setResolvedTrack({awaitingPlay:true, resumeAt:currentPlayback().resumeAt});
    }
    cancelStart();
  }, [cancelStart, currentPlayback, setResolvedTrack]);

  const refreshRecent = useCallback(() => {
    setPreferences({...preferences.current, recentVersion:preferences.current.recentVersion + 1});
  }, [preferences, setPreferences]);

  const confirmPlayback = useCallback(track => {
    if (starting.current?.track !== track) return;
    const {record} = starting.current;
    starting.current = null;
    if (!record) return;
    history.record(track);
    recordRecent(track);
    refreshRecent();
  }, [history, refreshRecent]);

  const start = useCallback(async ({songs,index}, {resumeAt = 0, autoPlay = true, switching = false} = {}) => {
    if (!active.current || !songs[index]) return;
    const record = !switching || !!starting.current?.record;
    cancelStart();
    if (songs[index].queuedNext) songs = songs.map((s,i) => i === index ? {...s,queuedNext:false} : s);
    const track = songs[index];
    starting.current = {resumeAt, autoPlay, track, record};
    setQueue({songs,index});
    const previous = resolvedRef.current;
    setResolvedTrack(switching ? {
      resumeAt, loading:true, lyric:previous?.lyric, tlyric:previous?.tlyric, cover:previous?.cover,
    } : null);
    position.current = resumeAt;
    setAudioCurrentTime(resumeAt);
    const {quality} = preferences.current;
    await resolveLatest(request, () => window.animeBox.music.resolveTrack(track, quality),
      result => {
        if (!result.ok) starting.current = null;
        else {
          // The user may have moved this row while its stream was resolving.
          const current = queueRef.current;
          const row = current.songs[current.index];
          const enriched = fillCredits(row,result);
          if (enriched !== row && current.songs[current.index] === starting.current?.track) {
            const updated = current.songs.slice();
            updated[current.index] = enriched;
            starting.current.track = enriched;
            setQueue({songs:updated,index:current.index});
          }
        }
        setResolvedTrack({...result, resumeAt, autoPlay, switching});
      });
  }, [cancelStart, preferences, queueRef, resolvedRef, setQueue, setResolvedTrack]);

  const playMusicTrack = useCallback((track, listQueue = null, index = 0, seconds = 0) => {
    if (!active.current || !track) return;
    const songs = Array.isArray(listQueue) && listQueue.length ? listQueue : [track];
    if (!Number.isInteger(index) || !songs[index]) return;
    if (!sameSongOrder(queueRef.current.songs,songs)) history.clear();
    const resumeAt = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    return start({songs,index}, {resumeAt});
  }, [queueRef, start, history]);

  const failPlayback = (url,seconds) => {
    const stream = resolvedRef.current;
    if (stream?.playUrl !== url) return;
    starting.current = null;
    setResolvedTrack({
      ok:false, reason:'网易云音频加载失败，按播放重试', resumeAt:seconds || stream.resumeAt || 0,
    });
  };

  const resumeTrack = () => {
    const stream = resolvedRef.current;
    if (stream?.awaitingPlay || stream?.ok === false) {
      return start(queueRef.current, {resumeAt:stream.resumeAt});
    }
  };

  // A new account must obtain fresh playback permission even for the same song.
  const invalidateAudio = () => {
    history.clear();
    const {resumeAt} = currentPlayback();
    cancelStart();
    setResolvedTrack(queueRef.current.songs.length ? {awaitingPlay:true,resumeAt} : null);
  };

  const applyEdit = useCallback((next, removedCurrent = false) => {
    const previous = queueRef.current;
    if (next.songs === previous.songs) return;
    const {resumeAt, autoPlay} = currentPlayback();
    if (removedCurrent && next.songs.length && autoPlay) {
      void start(next);
      // Commit the removal even if the replacement never obtains a stream.
      saveSession(queueRef.current.songs,next.index,0);
      return;
    }
    setQueue(next);
    if (!next.songs.length || !previous.songs.length || removedCurrent) {
      cancelStart();
      position.current = 0;
      setAudioCurrentTime(0);
      setResolvedTrack(next.songs.length ? {awaitingPlay:true,resumeAt:0} : null);
      if (!next.songs.length) {
        history.clear();
        clearSession();
        return;
      }
      saveSession(next.songs,next.index,0);
    } else {
      saveSession(next.songs,next.index,resumeAt);
    }
  }, [cancelStart, currentPlayback, history, queueRef, setQueue, setResolvedTrack, start]);

  const enqueueNext = useCallback(track => {
    if (!active.current || !track?.id || !track.title) return;
    applyEdit(insertNext(queueRef.current,track));
  }, [applyEdit,queueRef]);

  const handleAudioControl = useCallback((action, value) => {
    if (!active.current) return false;
    if (['queueAppend','queueRemove','queueMove','queueClear'].includes(action)) {
      const queue = queueRef.current;
      applyEdit(editQueue(queue,action,value), action === 'queueRemove' && value === queue.index);
      return true;
    }
    if (action === 'recentClear') {
      clearRecent();
      refreshRecent();
      return true;
    }
    if (!['quality','lyricOffset','eqPreset','eqBand'].includes(action)) return false;
    const next = updateAudioPreferences(preferences.current,action,value);
    if (next !== preferences.current) {
      setPreferences(next);
      saveAudioPreferences(next);
      if (action === 'quality' && (starting.current || resolvedRef.current?.playUrl)) {
        void start(queueRef.current, {...currentPlayback(),switching:true});
      }
    }
    return true;
  }, [applyEdit, currentPlayback, preferences, queueRef, refreshRecent, resolvedRef, setPreferences, start]);

  const stepAudioQueue = useCallback(
    (delta, loopMode = 'list') => {
      const {songs,index} = queueRef.current;
      if (!songs.length) return;
      const back = delta === -1 && loopMode === 'shuffle' ? history.previous(songs,index) : null;
      return start({songs,index:back ?? stepIndex(songs,index,delta,loopMode)});
    },
    [queueRef, start, history]
  );

  // Keep the latest position without rerendering unrelated pages on every audio tick.
  useEffect(() => { if (showProgress) setAudioCurrentTime(position.current); }, [showProgress]);
  const onProgressTick = useCallback(time => {
    position.current = time;
    if (showProgress) setAudioCurrentTime(time);
  }, [showProgress]);

  return {
    audioQueue, audioIndex, resolvedTrack, audioPauseSignal,
    audioCurrentTime, confirmPlayback, audioPreferences, handleAudioControl,
    playMusicTrack, pauseGlobalAudio, stepAudioQueue, onProgressTick, enqueueNext, resumeTrack, invalidateAudio, failPlayback,
  };
}
