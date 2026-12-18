// The navigation glyph and the Windows icon use the same two 38 × 40 planes.
export const interludeMark = 'M0 0H38C28 5 25 12 24 18.8H14C13 11 8 4 0 0ZM0 40H38C28 35 25 28 24 21.2H14C13 29 8 36 0 40Z';

// One projection per visible shortcut. Overflow entries keep their configured order.
export function partitionModules(visible) {
  return { primary: visible.slice(0, 5), overflow: visible.slice(5) };
}

// Cold modules can use most of a CSS animation's wall time before the next
// paint. Give the existing artwork a frame, then advance on every repaint.
// Never catch up a missed block of frames in one jump.
export function playDeparture(layer, finish, win = window) {
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const animations = layer.getAnimations({subtree:true}).filter(
    a => a.animationName === 'il-depart' || a.animationName === 'il-release');
  const cut = animations.find(a => a.animationName === 'il-depart');
  if (!cut || motion.matches || win.document.hidden) {
    finish();
    return;
  }
  const duration = cut.effect.getComputedTiming().endTime;
  let elapsed = 0, last, frame, deadline, stopped = false;
  function stop() {
    stopped = true;
    win.cancelAnimationFrame(frame);
    win.clearTimeout(deadline);
    win.document.removeEventListener('visibilitychange', end);
    motion.removeEventListener('change', end);
  }
  function end() {
    if (stopped) return;
    stop();
    finish();
  }
  function advance(now) {
    if (stopped) return;
    if (last !== undefined) elapsed += Math.min(24, Math.max(0, now - last));
    last = now;
    if (elapsed >= duration) return end();
    for (const animation of animations) animation.currentTime = elapsed;
    frame = win.requestAnimationFrame(advance);
  }
  win.document.addEventListener('visibilitychange', end);
  motion.addEventListener('change', end);
  // A minimized or occluded native window may stop producing frames.
  deadline = win.setTimeout(end, 1500);
  frame = win.requestAnimationFrame(advance);
  return stop;
}

// Coordinates share the same vanishing point in the 1600 × 960 entrance artwork.
const folds = [
  [837,292,866,284,666,654], [754,269,811,255,682,660],
  [611,236,716,212,701,660], [388,202,565,152,722,652], [-60,244,328,116,731,639],
];
export function projectPlanes(primary) {
  return (primary.length ? primary : [null]).map((module, i, items) => {
    const [x,y,u,v,base,hinge] = folds[folds.length - items.length + i];
    const shadow = (x, y) => (x - (1040 - y) * 0.92).toFixed(2);
    return {
      module,
      // Project the middle of this face onto the stage (the first 110 units are the rail).
      origin: ((1710 - 0.91 * (x + u) / 2 - 110) / 1490 * 100).toFixed(2) + '%',
      path: `M${x} ${y}L${u} ${v}V${hinge}L${shadow(u,hinge)} 1040H${shadow(x,base)}L${x} ${base}Z`,
    };
  });
}
