import React from 'react';
import PlatformsView from '../../components/PlatformsView.jsx';

export { prepareSites as prepare } from '../../components/PlatformsView.jsx';

export default function PlatformsEntry({ player: { pauseGlobalAudio } }) {
  return <PlatformsView onPlaybackStarted={pauseGlobalAudio} />;
}
