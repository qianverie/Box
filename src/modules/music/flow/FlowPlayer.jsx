import React, { useLayoutEffect, useRef } from 'react';
import { useHandoff } from '../../../core/useWorkspace';
import { mountFlow } from './controller';

// Keep gestures and animation state alive across React updates and audio ticks.
export default function FlowPlayer(props) {
  const host = useRef(null);
  const view = useRef(null);
  // A window can be recalled before React unmounts the view.
  useHandoff(() => { view.current?.savePlace(); });
  useLayoutEffect(() => {
    const player = mountFlow(host.current, props, props.place);
    view.current = player;
    return () => {
      player.destroy();
      view.current = null;
    };
  }, [props.transport, props.place]);
  useLayoutEffect(() => {
    view.current?.update(props);
  });
  return <div data-music-flow="" ref={host} />;
}
