// Measure the wrapped lyric and its translation together. Motion uses a
// single pixel coordinate, shared by the playhead, wheel and captured drag.
export function createVerses(panel, syncButton, reduce, onCue, onSeek) {
  const strip = panel.querySelector('#lyricStrip');
  const needle = panel.querySelector('#lyricNeedle');
  let lines = [],
    centers = [],
    active = true,
    playing = -1,
    selected = -1,
    preview = false,
    drag = null;
  let position = 0,
    frame = 0,
    restore = 0,
    blockClick = 0,
    last = 0,
    step = 1,
    lead = 0;
  const clamp = (n) => Math.min(centers.length - 1, Math.max(0, n));
  function nearest(y) {
    let lo = 0,
      hi = centers.length - 1;
    while (lo < hi) {
      const i = (lo + hi) >> 1;
      if (y > (centers[i] + centers[i + 1]) / 2) lo = i + 1;
      else hi = i;
    }
    return lo;
  }
  function select(i) {
    if (selected === i) return;
    if (selected >= 0) {
      const prev = strip.children[selected];
      prev.removeAttribute('aria-current');
    }
    selected = i;
    strip.children[i].setAttribute('aria-current', 'true');
    onCue(i);
  }
  let visible = [];
  function paint() {
    const active = nearest(position);
    const near = [];
    // A constant sized set avoids touching every line on each audio tick.
    const start = Math.max(0, active - 6),
      end = Math.min(centers.length, active + 7);
    for (const i of visible) if (i < start || i >= end) strip.children[i].style.visibility = 'hidden';
    strip.style.transform = 'translate3d(0,' + (lead - position) + 'px,0)';
    for (let i = start; i < end; i++) {
      const node = strip.children[i];
      const distance = Math.abs(centers[i] - position) / step;
      const focus = Math.exp(-distance * distance * 1.72);
      const x = (1 - focus) * 0.76 + Math.min(4, distance) * 0.15;
      node.style.visibility = 'visible';
      node.style.transform = 'translateX(' + x + 'em) scale(' + (0.78 + focus * 0.22) + ')';
      node.style.opacity = String(Math.max(0.12, 0.6 - distance * 0.094 + focus * 0.4));
      near.push(i);
    }
    visible = near;
    select(active);
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  function go(index, immediate = false) {
    if (!centers.length) return;
    stop();
    const dest = centers[clamp(index)],
      from = position;
    if (reduce.matches || immediate || Math.abs(dest - from) < 0.4) {
      position = dest;
      paint();
      return;
    }
    const delta = dest - from;
    const start = performance.now();
    // Large seeks bring in the destination directly instead of scrolling
    // through every intermediate line.
    const range = Math.sign(delta) * Math.min(Math.abs(delta), step * 2.2);
    const duration = preview ? 156 : 320;
    function move(t) {
      const u = Math.max(0, Math.min(1, (t - start) / duration));
      position = dest - range * (1 - u) ** 3.6;
      paint();
      frame = u === 1 ? 0 : requestAnimationFrame(move);
    }
    frame = requestAnimationFrame(move);
  }
  function measure() {
    if (!active || !lines.length || !panel.clientHeight) return;
    const items = Array.from(strip.children);
    lead = panel.clientHeight * 0.5;
    step = panel.clientHeight * 0.154;
    centers = items.map((el) => el.offsetTop + el.offsetHeight / 2);
    go(preview ? last : playing, true);
  }
  const observer = new ResizeObserver(measure);
  observer.observe(panel);
  function exitPreview() {
    clearTimeout(restore);
    preview = false;
    syncButton.hidden = true;
    panel.classList.remove('browsing');
  }
  function sync() {
    exitPreview();
    go(playing);
  }
  function browse() {
    clearTimeout(restore);
    preview = true;
    syncButton.hidden = false;
    panel.classList.add('browsing');
  }
  function settle(n) {
    if (!centers.length) return;
    browse();
    last = clamp(n);
    go(last);
    restore = setTimeout(sync, 4200);
  }
  function suspend() {
    stop();
    exitPreview();
    if (drag && panel.hasPointerCapture(drag.id)) panel.releasePointerCapture(drag.id);
    drag = null;
    panel.classList.remove('dragging');
  }
  function clear() {
    suspend();
    playing = selected = -1;
    visible = [];
    centers = [];
    lines = [];
    strip.replaceChildren();
    needle.style.setProperty('--read', '0');
  }
  function load(data, index) {
    clear();
    if (!data.length) return;
    lines = data;
    playing = index;
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const b = document.createElement('button');
      b.dataset.line = i;
      b.append(document.createElement('span'));
      b.firstChild.textContent = line.text;
      if (line.translation) {
        const sub = document.createElement('small');
        sub.textContent = line.translation;
        b.append(sub);
      }
      fragment.append(b);
    }
    strip.append(fragment);
    measure();
    if (active && !reduce.matches)
      panel.animate(
        [
          { opacity: 0.12, translate: '18px 0' },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: 300, easing: 'cubic-bezier(.2,.82,.16,1)' },
      );
  }
  function follow(index, time, duration) {
    if (!lines.length) return;
    if (index !== playing) {
      playing = index;
      if (active && !preview) go(playing);
    }
    const a = lines[index]?.time || 0,
      b = lines[index + 1]?.time ?? duration;
    const read = index < 0 || b <= a ? 0 : Math.max(0, Math.min(1, (time - a) / (b - a)));
    needle.style.setProperty('--read', String(read));
  }
  function shift(d) {
    if (drag || !centers.length) return;
    settle((preview ? last : Math.max(0, playing)) + d);
  }
  panel.addEventListener('pointerdown', (e) => {
    if (!centers.length || e.button !== 0 || drag) return;
    drag = { id: e.pointerId, y: e.clientY, origin: position, held: false };
  });
  panel.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const delta = drag.y - e.clientY;
    if (!drag.held && Math.abs(delta) < 4) return;
    if (!drag.held) {
      drag.held = true;
      stop();
      browse();
      panel.setPointerCapture(e.pointerId);
      panel.classList.add('dragging');
    }
    const y = drag.origin + delta,
      limit = centers.at(-1);
    const bounded = Math.max(centers[0], Math.min(limit, y));
    position = bounded + (y - bounded) * 0.12;
    paint();
  });
  function finish(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const held = drag.held;
    drag = null;
    if (held) {
      blockClick = performance.now() + 110;
      panel.classList.remove('dragging');
      settle(nearest(position));
    }
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave'])
    panel.addEventListener(name, (e) => {
      if (name !== 'pointerleave' || !drag?.held) finish(e);
    });
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-line]');
    if (!b) return;
    e.stopPropagation();
    if (e.detail && performance.now() < blockClick) return;
    const i = Number(b.dataset.line);
    exitPreview();
    go(i);
    onSeek(lines[i].time + 0.001);
  });
  panel.addEventListener('focusin', (e) => {
    const b = e.target.closest('[data-line]');
    if (b && b.matches(':focus-visible')) settle(+b.dataset.line);
  });
  return {
    load,
    setActive(value) {
      active = value;
      if (active) measure();
      else suspend();
    },
    follow,
    shift,
    clear,
    sync,
    destroy() {
      clear();
      observer.disconnect();
    },
  };
}
