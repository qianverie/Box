import { useCallback, useEffect, useRef, useState } from 'react';
import {
  restoreSession, saveSession, clearSession, fillCredits, requestCovers, applyCovers,
  insertNext, editQueue, stepIndex, createPlayHistory, extendRadio, localCandidate, localTrack, resolveLocalTrack,
  isLocalTrack, queuePlayable, readLocalIndex, refreshLocalRows,
  sameSongOrder, recordRecent, clearRecent, restoreAudioPreferences, saveAudioPreferences, updateAudioPreferences,
} from '../modules/music/playbackMemory.mjs';
import { resolveLatest } from './resolveLatest.mjs';

const radioIdle = {radioActive:false,radioLoading:false,radioWaiting:false,radioError:''};
const missingLocal = {ok:false,reason:'本地歌曲不可用，请重新添加或扫描',resumeAt:0};

// A session object is also the cancellation token for its account checks and
// incoming recommendations. Only the owner can commit a batch or start audio.
function createRadio({queue,play,append,publish,pause,clearHistory}) {
  let session = null;
  const changed = '网易云账号已变更，请重新开启私人漫游';
  const notify = () => publish({
    radioActive:true,radioLoading:!!session.job,radioWaiting:session.waiting,
    radioError:session.trackError || session.feedError || '',
  });
  function stop(radioError = '') {
    session = null;
    publish({...radioIdle,radioError});
  }
  async function verify(owner,job) {
    const status = await window.animeBox.music.neteaseStatus();
    if (session !== owner || owner.job !== job) return false;
    if (status?.stale) throw Error('status');
    if (!status?.loggedIn || String(status.profile?.userId) !== owner.userId) {
      stop(changed);
      if (!owner.opening) pause();
      return false;
    }
    return true;
  }
  async function read(owner, retryTrack = false) {
    if (owner.job) return;
    const job = owner.job = {retryTrack};
    const current = () => session === owner && owner.job === job;
    owner.feedError = '';
    notify();
    try {
      if (!await verify(owner,job) || !current()) return;
      if (retryTrack) {
        owner.job = null;
        owner.failures = 0;
        owner.trackError = '';
        notify();
        play(queue.current,{resumeAt:owner.resumeAt});
        return;
      }
      let next = owner.seed;
      if (!next) {
        const result = await window.animeBox.music.related({kind:'fm'});
        if (!current() || !await verify(owner,job) || !current()) return;
        const previous = owner.opening ? {songs:[],index:0} : queue.current;
        next = extendRadio(previous,result?.tracks,owner.seen);
      }
      owner.job = null;
      if (!next) {
        owner.feedError = '暂时没有新的可播推荐，请稍后重试';
        notify();
        return;
      }
      const first = owner.opening;
      const advance = owner.waiting;
      owner.opening = owner.waiting = false;
      owner.seed = null;
      notify();
      if (first) {
        clearHistory();
        play(next);
      } else if (advance) {
        play({...next,index:next.index + 1});
      } else {
        append(next);
      }
    } catch {
      if (!current()) return;
      owner.job = null;
      owner.feedError = '私人漫游暂时无法连接，请检查网络和登录状态后重试';
      notify();
    }
  }
  function select() {
    if (!session) return;
    if (session.opening) return stop();
    if (session.job?.retryTrack) session.job = null;
    session.waiting = false;
    session.failures = 0;
    session.trackError = '';
    notify();
  }
  function step(delta, skipping = false) {
    if (!session || session.opening) return false;
    if (!skipping) select();
    const {songs,index} = queue.current;
    if (delta < 0 || index + 1 < songs.length) {
      play({songs,index:Math.max(0,index + delta)});
    } else {
      // A user skip and the ended event may coincide with an in-flight read.
      session.waiting = true;
      notify();
      if (!session.feedError) void read(session);
    }
    return true;
  }
  return {
    stop,select,step,
    dispose() { session = null; },
    begin({tracks,userId,index = 0} = {}) {
      if (!['string','number'].includes(typeof userId) || !/^[1-9]\d*$/.test(String(userId)) || !Number.isSafeInteger(Number(userId)) ||
          !Array.isArray(tracks) || !Number.isInteger(index) || index < 0 || index >= Math.max(1,tracks.length)) return;
      const seen = new Set();
      const seed = extendRadio({songs:[],index:0},tracks,seen);
      if (seed) seed.index = Math.max(0,seed.songs.findIndex(song => song.id === String(tracks[index]?.id)));
      pause();
      session = {userId:String(userId),seed,seen,opening:true,job:null,waiting:false,failures:0};
      void read(session);
    },
    paused() {
      if (!session) return;
      if (session.opening) return stop();
      if (session.waiting || session.job?.retryTrack) {
        if (session.job?.retryTrack) session.job = null;
        session.waiting = false;
        notify();
      }
    },
    heard() {
      if (!session || session.opening) return;
      session.failures = 0;
      const {songs,index} = queue.current;
      // Trigger once per confirmed song, never on a batch arrival. A one- or
      // two-song response cannot spin into an unbounded stream of requests.
      if (!session.feedError && songs.length - index <= 2) void read(session);
    },
    failed(code,resumeAt = 0) {
      if (!session || session.opening) return;
      if (code === 'changed') return stop(changed);
      if (code === 'network' || code === 'login' || code === 'blocked') {
        session.trackError = '私人漫游播放中断，请检查网络和登录状态后重试';
      } else if (code === 'interrupted') {
        session.trackError = '音频播放中断，请重试或切换下一首';
      } else if (++session.failures >= 3) {
        session.trackError = '连续多首无法播放，请重试私人漫游';
      } else {
        step(1,true);
        return;
      }
      session.waiting = false;
      session.resumeAt = resumeAt;
      notify();
    },
    retry() {
      if (session && (session.feedError || session.trackError)) void read(session,!!session.trackError);
    },
  };
}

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
    ({...restoreAudioPreferences(), ...radioIdle, recentVersion:0}));
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioPauseSignal] = useState(() => new EventTarget());
  const [history] = useState(createPlayHistory);
  const starting = useRef(null);
  const localRevision = useRef(0);
  const [radio] = useState(() => createRadio({
    queue:queueRef,
    play:(next,options) => start(next,options),
    pause:() => pauseGlobalAudio(),
    clearHistory:history.clear,
    append:next => {
      setQueue(next);
      saveSession(next.songs,next.index,currentPlayback().resumeAt);
    },
    publish:status => {
      if (Object.keys(status).some(key => status[key] !== preferences.current[key])) {
        setPreferences({...preferences.current,...status});
      }
    },
  }));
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
    if (enabled) return () => {
      active.current = false;
      request.current++;
      localRevision.current++;
      starting.current = null;
      radio.dispose();
    };
    radio.stop();
    request.current++;
    starting.current = null;
    history.clear();
    setQueue({songs:[],index:0});
    setResolvedTrack(null);
    setAudioCurrentTime(0);
    position.current = 0;
    if (owner) window.animeBox.audio?.syncState({ hasTrack:false, playing:false, title:'', artist:'' });
  }, [enabled, owner, history, setQueue, setResolvedTrack, radio]);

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
    radio.paused();
    if (starting.current) {
      setResolvedTrack({awaitingPlay:true, resumeAt:currentPlayback().resumeAt});
    }
    cancelStart();
  }, [cancelStart, currentPlayback, setResolvedTrack, radio]);

  const refreshRecent = useCallback(() => {
    setPreferences({...preferences.current, recentVersion:preferences.current.recentVersion + 1});
  }, [preferences, setPreferences]);

  const refreshLocalQueue = useCallback(async (force = true) => {
    if (!active.current) return;
    const ticket = ++localRevision.current;
    if (force) refreshRecent();
    const requested = new Set(queueRef.current.songs.filter(isLocalTrack).map(track => track.id));
    if (!requested.size) return;
    const entries = await readLocalIndex(force);
    if (!entries || ticket !== localRevision.current || !active.current) return;
    const current = queueRef.current;
    const songs = refreshLocalRows(current.songs,entries,requested);
    if (songs === current.songs) return;
    const {index} = current;
    const previous = current.songs[index], row = songs[index];
    const {resumeAt} = currentPlayback();
    // Keep any pending cloud cover read alive, and do not replace a stream
    // that has already started, even if the user removed it from the index.
    if (coverJob.current?.songs === current.songs) coverJob.current.songs = songs;
    if (starting.current?.track === previous) starting.current.track = row;
    if (isLocalTrack(row)) {
      if (row.unavailable && starting.current &&
          (!resolvedRef.current?.playUrl || document.querySelector('[data-queue-player]')?.paused)) {
        cancelStart();
        setResolvedTrack(missingLocal);
      } else if (!row.unavailable && previous.unavailable && resolvedRef.current?.ok === false) {
        setResolvedTrack({awaitingPlay:true,resumeAt});
      }
    }
    setQueue({songs,index});
    saveSession(songs,index,resumeAt);
  }, [cancelStart,currentPlayback,queueRef,refreshRecent,resolvedRef,setQueue,setResolvedTrack]);

  useEffect(() => {
    if (enabled && owner && initial?.songs.some(isLocalTrack)) void refreshLocalQueue(false);
  }, [enabled,owner,initial,refreshLocalQueue]);

  const confirmPlayback = useCallback(track => {
    if (starting.current?.track !== track) return;
    const {record} = starting.current;
    starting.current = null;
    if (!record) return;
    history.record(track);
    recordRecent(track);
    refreshRecent();
    radio.heard();
  }, [history, refreshRecent, radio]);

  const start = useCallback(async ({songs,index}, {resumeAt = 0, autoPlay = true, switching = false, advance} = {}) => {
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
    let failureCode;
    await resolveLatest(request, async () => {
        if (localCandidate(track)) return resolveLocalTrack(track);
        try {
          const response = await window.animeBox.music.resolveTrack(track, quality);
          failureCode = response?.code;
          if (response?.ok && !response.playUrl) return {ok:false,reason:'未获取到音频地址，按播放重试'};
          return response;
        } catch (error) {
          failureCode = 'network';
          throw error;
        }
      },
      result => {
        if (!result.ok) {
          starting.current = null;
          // A file can disappear between scans. Mark every copy before
          // stepping again, so an entirely missing list stops in one pass.
          if (isLocalTrack(track)) {
            const current = queueRef.current;
            const marked = current.songs.map(item => item.id === track.id
              ? {...item,cover:'',unavailable:true} : item);
            setQueue({songs:marked,index:current.index});
            if (advance) {
              const at = stepIndex(marked,current.index,advance.delta,advance.loopMode);
              if (at >= 0) {
                void start({songs:marked,index:at},{advance});
                return;
              }
            }
          }
        } else {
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
        if (!result.ok && autoPlay && !switching) radio.failed(failureCode,resumeAt);
      });
  }, [cancelStart, preferences, queueRef, resolvedRef, setQueue, setResolvedTrack, radio]);

  const playMusicTrack = useCallback((track, listQueue = null, index = 0, seconds = 0) => {
    if (!active.current || !track) return;
    let songs = Array.isArray(listQueue) && listQueue.length ? listQueue : [track];
    if (!Number.isInteger(index) || !songs[index]) return;
    if (songs.some(localCandidate)) {
      songs = songs.map(row => localCandidate(row) ? localTrack(row) : row);
      if (songs.includes(null)) return;
    }
    if (!sameSongOrder(queueRef.current.songs,songs)) {
      radio.stop();
      history.clear();
    } else if (!listQueue?.length) radio.stop();
    else radio.select();
    const resumeAt = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    return start({songs,index}, {resumeAt});
  }, [queueRef, start, history, radio]);

  const failPlayback = (url,seconds,code) => {
    const stream = resolvedRef.current;
    if (stream?.playUrl !== url) return;
    const interrupted = !starting.current;
    starting.current = null;
    const {songs,index} = queueRef.current;
    const source = localCandidate(songs[index]) ? '本地' : '网易云';
    const resumeAt = seconds || stream.resumeAt || 0;
    setResolvedTrack({ok:false, reason:source + '音频加载失败，按播放重试', resumeAt});
    // A confirmed stream that subsequently breaks must not skip repeatedly
    // through every recommendation. Keep the interrupted playhead for retry.
    if (interrupted || stream.autoPlay !== false) radio.failed(interrupted ? 'interrupted' : code,resumeAt);
  };

  const resumeTrack = () => {
    const stream = resolvedRef.current;
    if (stream?.awaitingPlay || stream?.ok === false) {
      radio.select();
      return start(queueRef.current, {resumeAt:stream.resumeAt});
    }
  };

  // A new account must obtain fresh playback permission even for the same song.
  const invalidateAudio = () => {
    radio.stop();
    const {songs,index} = queueRef.current;
    if (localCandidate(songs[index])) return;
    history.clear();
    const {resumeAt} = currentPlayback();
    cancelStart();
    setResolvedTrack(queueRef.current.songs.length ? {awaitingPlay:true,resumeAt} : null);
  };

  const applyEdit = useCallback((next, removedCurrent = false) => {
    const previous = queueRef.current;
    if (next.songs === previous.songs) return;
    const {resumeAt, autoPlay} = currentPlayback();
    if (removedCurrent && next.songs.length && !queuePlayable(next.songs[next.index])) {
      const at = stepIndex(next.songs,next.index,1,'list');
      if (at >= 0) next = {...next,index:at};
    }
    if (removedCurrent && queuePlayable(next.songs[next.index]) && autoPlay) {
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
      const paused = queuePlayable(next.songs[next.index]) ? {awaitingPlay:true,resumeAt:0} : missingLocal;
      setResolvedTrack(next.songs.length ? paused : null);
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
    if (localCandidate(track)) track = localTrack(track);
    if (!track) return;
    const next = insertNext(queueRef.current,track);
    if (next.songs !== queueRef.current.songs) radio.stop();
    applyEdit(next);
  }, [applyEdit,queueRef,radio]);

  const handleAudioControl = useCallback((action, value) => {
    if (!active.current) return false;
    if (action === 'startRadio') {
      radio.begin(value || {});
      return true;
    }
    if (action === 'stopRadio') {
      if (preferences.current.radioActive && starting.current) pauseGlobalAudio();
      radio.stop();
      return true;
    }
    if (action === 'retryRadio') {
      radio.retry();
      return true;
    }
    if (['queueAppend','queueRemove','queueRemoveMany','queueMove','queueClear'].includes(action)) {
      const queue = queueRef.current;
      const next = editQueue(queue,action,value);
      if (next === queue) return true;
      const removed = action === 'queueRemove' && value === queue.index ||
        action === 'queueRemoveMany' && value.includes(queue.index);
      if (!next.songs.length || action === 'queueAppend') radio.stop();
      else radio.select();
      applyEdit(next,removed);
      return true;
    }
    if (action === 'recentClear') {
      clearRecent();
      refreshRecent();
      return true;
    }
    if (!['quality','lyricOffset','eqPreset','eqBand'].includes(action)) return false;
    if (action === 'quality' && localCandidate(queueRef.current.songs[queueRef.current.index])) return true;
    const next = updateAudioPreferences(preferences.current,action,value);
    if (next !== preferences.current) {
      setPreferences(next);
      saveAudioPreferences(next);
      if (action === 'quality' && (starting.current || resolvedRef.current?.playUrl)) {
        radio.select();
        void start(queueRef.current, {...currentPlayback(),switching:true});
      }
    }
    return true;
  }, [applyEdit, currentPlayback, preferences, queueRef, refreshRecent, resolvedRef, setPreferences, start, radio, pauseGlobalAudio]);

  const stepAudioQueue = useCallback(
    (delta, loopMode = 'list') => {
      const {songs,index} = queueRef.current;
      if (!songs.length) return;
      if (radio.step(delta)) return;
      if (preferences.current.radioActive) radio.stop();
      const back = delta === -1 && loopMode === 'shuffle' ? history.previous(songs,index) : null;
      const next = back ?? stepIndex(songs,index,delta,loopMode);
      if (next < 0) {
        cancelStart();
        setResolvedTrack(missingLocal);
        saveSession(songs,index,0);
        return;
      }
      return start({songs,index:next},{advance:{delta,loopMode}});
    },
    [queueRef, start, history, radio, preferences, cancelStart, setResolvedTrack]
  );

  // Keep the latest position without rerendering unrelated pages on every audio tick.
  useEffect(() => { if (showProgress) setAudioCurrentTime(position.current); }, [showProgress]);
  const onProgressTick = useCallback(time => {
    position.current = time;
    if (showProgress) setAudioCurrentTime(time);
  }, [showProgress]);

  return {
    audioQueue, audioIndex, resolvedTrack, audioPauseSignal,
    audioCurrentTime, confirmPlayback, audioPreferences, handleAudioControl, refreshLocalQueue,
    playMusicTrack, pauseGlobalAudio, stepAudioQueue, onProgressTick, enqueueNext, resumeTrack, invalidateAudio, failPlayback,
  };
}
