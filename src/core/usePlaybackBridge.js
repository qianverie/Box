import { useEffect, useLayoutEffect, useState } from 'react';
import { createTransport } from '../modules/music/transport.mjs';
import { command, useWindowEvent } from './useWorkspace';

// The main window owns the audio element, queue, sleep timer and tray integration.
// Send track metadata separately from lyric line changes.
export function usePlaybackBridge(popup, connected, local) {
  const [transport] = useState(() => createTransport(popup === 'music'
    ? payload => command('music-control', payload) : null, local));
  const [remote, setRemote] = useState({});
  const [playing, setPlaying] = useState(false);
  useLayoutEffect(() => {
    if (!popup) transport.setPreferences(local.audioPreferences);
  }, [popup, transport, local.audioPreferences]);
  const track = local.audioQueue[local.audioIndex];
  const publish = data => command('playback', data, 'music');
  const sync = () => publish({
    track, resolvedTrack:local.resolvedTrack, playing, queue:local.audioQueue, index:local.audioIndex,
    controls:transport.snapshot(),
    audioCurrentTime:transport.snapshot()?.time ?? 0,
  });
  useWindowEvent(({type, data, id}) => {
    if (popup === 'music' && type === 'playback') {
      if ('spectrum' in data) { transport.spectrum.publish(data.spectrum); return; }
      const {controls, ...rest} = data;
      if (controls) transport.publish(controls);
      if (Object.keys(rest).length) setRemote(prev => ({...prev, ...rest}));
    }
    if (popup) return;
    if (type === 'music-control' && data) transport.dispatch(data.action, data.value);
    if (type === 'ready' && id === 'music') sync();
    if (type === 'refresh-audio-access') local.invalidateAudio();
    if (type === 'local-music-changed') void local.refreshLocalQueue();
    if (type === 'play' && Array.isArray(data)) local.playMusicTrack(...data);
    if (type === 'enqueueNext') local.enqueueNext(data);
    if (type === 'pause') local.pauseGlobalAudio();
  });
  useEffect(() => {
    if (connected) sync();
  }, [connected, track, local.resolvedTrack, local.audioQueue, local.audioIndex]);
  useEffect(() => {
    if (connected && !popup) return transport.subscribe(controls => publish({controls}));
  }, [transport, connected, popup]);
  useEffect(() => {
    if (connected && !popup) return transport.spectrum.watch(spectrum => publish({spectrum}));
  }, [transport, connected, popup]);
  useEffect(() => { if (connected) publish({playing}); }, [connected, playing]);

  if (popup) return {
    ...local, transport, audioQueue:remote.queue || (remote.track ? [remote.track] : []), audioIndex:remote.index || 0, resolvedTrack:remote.resolvedTrack,
    audioCurrentTime:remote.audioCurrentTime || 0, playing:remote.playing,
    playMusicTrack:(...args) => command('play', args),
    enqueueNext:track => command('enqueueNext',track),
    pauseGlobalAudio:() => command('pause'),
  };
  return { ...local, transport, playing, setPlaying, onProgressTick:time => {
    local.onProgressTick(time);
    if (connected) publish({audioCurrentTime:time});
  }};
}
