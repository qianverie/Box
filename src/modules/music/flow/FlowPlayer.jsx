import React, { useLayoutEffect, useRef } from 'react';
import { mountFlow } from './controller';

// Keep gestures and animation state alive across React updates and audio ticks.
export default function FlowPlayer(props) {
  const host = useRef(null);
  const view = useRef(null);
  useLayoutEffect(() => {
    const player = mountFlow(host.current, props);
    view.current = player;
    return () => {
      player.destroy();
      view.current = null;
    };
  }, [props.transport]);
  useLayoutEffect(() => {
    view.current?.update(props);
  });
  return <div data-music-flow="" ref={host} />;
}
