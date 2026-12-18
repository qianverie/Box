// Only GlobalAudioBar, the owner of the media element, creates this clock.
// The media position proves that playback advanced. Monotonic time bounds
// the advance so a seek or a system sleep cannot turn into listening time.
export function createListeningClock(send, {
  wall = () => Date.now(), monotonic = () => performance.now(),
  newId = () => globalThis.crypto.randomUUID(),
} = {}) {
  let track, sessionId, sequence = 0, confirmed = false, anchor = null;
  let start = 0, duration = 0;
  const pending = new Set();
  const point = audio => ({
    wall:wall(), at:monotonic(), media:audio.currentTime * 1000, rate:audio.playbackRate || 1,
    audible:!audio.paused && !audio.seeking && !audio.muted && audio.volume !== 0,
  });
  const flush = () => {
    if (!duration) return;
    let startMs = Math.round(start);
    const until = Math.min(Math.round(start + duration),wall());
    duration = 0;
    // Background tabs can deliver a single delayed update. Keep IPC bounded.
    while (startMs < until) {
      const endMs = Math.min(until,startMs + 60000);
      try {
        const outcome = send({track,sessionId,sequence:++sequence,startMs,endMs});
        if (outcome?.then) {
          // Disk errors are shown in the statistics view. Playback never
          // waits for storage, but before-quit can await the outstanding IPCs.
          const ack = Promise.resolve(outcome).catch(()=>{}).finally(()=>pending.delete(ack));
          pending.add(ack);
        }
      } catch { /* A closing window can lose its IPC channel before pagehide. */ }
      startMs = endMs;
    }
  };
  function tick(audio) {
    if (!anchor || !audio) return;
    const last = anchor;
    anchor = point(audio);
    const elapsed = anchor.at - last.at;
    const moved = (anchor.media - last.media) / last.rate;
    if (audio.seeking || !last.audible || !Number.isFinite(moved) || moved <= 0 ||
        elapsed < 0 || moved > elapsed + 500 || anchor.wall < last.wall) {
      flush();
      return;
    }
    const played = Math.min(moved,elapsed + 50);
    const gap = anchor.wall - last.wall - played;
    if (Math.abs(gap) > 750) flush();
    if (!duration) start = gap > 750 ? anchor.wall - played : last.wall;
    duration += played;
    if (duration >= (sequence ? 10000 : 1000)) flush();
  }
  function hold(audio) {
    tick(audio);
    flush();
    anchor = null;
  }
  function playing(audio) {
    if (!track || audio.paused || audio.seeking) return;
    if (!sessionId) {
      sessionId = newId();
      sequence = 0;
    }
    confirmed = true;
    if (!anchor) anchor = point(audio);
  }
  return {
    load(row, continuing = false) {
      hold();
      if (!continuing || row.id !== track?.id || row.provider !== track?.provider) sessionId = null;
      confirmed = false;
      const {id,title,artist,album,albumId,sourceId,provider,durationSec} = row;
      const artists = Array.isArray(row.artists) ? row.artists.slice(0,64).map(a => ({id:a?.id,name:a?.name})) : [];
      track = {id,title,artist,artists,album,albumId,sourceId,provider,durationSec};
    },
    playing,tick,hold,
    finish(audio) {
      hold(audio);
      confirmed = false;
      return Promise.allSettled([...pending]);
    },
    cleared(audio) {
      // A hidden main window may receive a clear request from the detached
      // view while an interval is still buffered. Discard the old baseline.
      const running = !!anchor;
      duration = 0;
      anchor = sessionId = null;
      if (running && audio) playing(audio);
    },
    seeked(audio) { if (confirmed && audio.readyState >= 3) playing(audio); },
    checkpoint(audio) { tick(audio); flush(); },
    ended(audio) {
      hold(audio);
      confirmed = false;
      sessionId = null;
    },
  };
}
