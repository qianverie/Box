import shellStyles from './interlude.css?raw';
import scrollbars from '../../../../electron/scrollbars.css?raw';
import washUrl from './wash.webp';
import apertureUrl from './aperture.png';
import deckStyles from './controls.css?raw';
import verseStyles from './verses.css?raw';
import { createDeck } from './controls.js';
import { createVerses } from './verses.js';
import { createMeter } from './meter.js';
import ICONS from './icons';
import styles from './view.css?raw';
import template from './view.html?raw';
import { coverThumbnail } from '../discovery.mjs';
import { parseLrc, lyricIndex } from '../lyrics.mjs';
import { asTrack, trackKey, indexLibrary, placeholder, artwork, credits, isLocalSong } from './library.mjs';
import { dialRadius, findPositions, shelfGrid, savePosition, findPosition } from './browse.mjs';

// The shell is static. All track metadata is inserted as text or escaped.
export function mountFlow(host, initial, place = {}) {
  let props = initial,
    destroyed = false,
    suspended = false,
    resuming = false,
    coverPending = false;
  const surface = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const lifetime = new AbortController();
  const listen = (target, name, fn, options) =>
    target.addEventListener(name, fn, { ...options, signal: lifetime.signal });
  surface.innerHTML = '<style>' + styles + deckStyles + verseStyles + shellStyles + scrollbars + '</style>' + template;
  const $ = (s) => surface.querySelector(s),
    all = (s) => [...surface.querySelectorAll(s)];
  const art = (id) => id || placeholder;
  function loadImage(img, url, size) {
    const src = art(url),
      thumb = coverThumbnail(src, size);
    img.dataset.art = url || '';
    img.crossOrigin = 'anonymous';
    img.onerror = () => {
      if (destroyed) return;
      if (img.getAttribute('src') === thumb && thumb !== src) {
        img.src = src;
        return;
      }
      img.onerror = null;
      img.src = placeholder;
    };
    img.src = thumb;
  }
  function syncTheme() {
    root.classList.toggle('light', document.documentElement.dataset.theme === 'light');
    if (H) {
      paintRows();
      awaken();
    }
  }

  const svg = (k) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
    (ICONS[k] || '') +
    '</svg>';
  all('[data-icon]').forEach((e) => (e.outerHTML = svg(e.dataset.icon)));
  const esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
    );
  const clip = (v, a, b) => Math.max(a, Math.min(b, v)),
    mix = (a, b, u) => a + (b - a) * u,
    mod = (x, n) => ((x % n) + n) % n;
  const time = (v) => Math.floor(v / 60) + ':' + String(Math.floor(v % 60)).padStart(2, '0');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)'),
    root = $('.surface'),
    app = $('#app');
  const TAU = 2 * Math.PI,
    sin = Math.sin,
    cos = Math.cos,
    glow = $('#glow'),
    rail = $('#rail');
  const c = glow.getContext('2d', { willReadFrequently: true }),
    rc = rail.getContext('2d', { willReadFrequently: true });
  const paper = () => root.classList.contains('light');
  let W = 0,
    H = 0,
    D = 1,
    V = 1,
    mobile = false,
    waveId = 0,
    force = false,
    lastDraw = 0,
    blend = 0,
    lastTimeUpdate = 0;
  let tone = [46, 151, 224],
    accent = [124, 211, 255],
    ink = [22, 80, 148],
    texture = new Float32Array(64);
  const color = (t, v = 1) => 'rgba(' + t.join(',') + ',' + v + ')';
  function sample(img) {
    const a = document.createElement('canvas');
    a.width = a.height = 32;
    const x = a.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 32, 32);
    const rgb = x.getImageData(0, 0, 32, 32).data;
    const avg = [0, 0, 0];
    let total = 0;
    for (let i = 0; i < rgb.length; i += 4) {
      const p = rgb[i],
        q = rgb[i + 1],
        r = rgb[i + 2],
        w = (Math.max(p, q, r) - Math.min(p, q, r) + 6) ** 3;
      total += w;
      avg[0] += p * w;
      avg[1] += q * w;
      avg[2] += r * w;
    }
    const target = avg.map((x) => x / total);
    const sat = Math.max(...target) - Math.min(...target);
    tone =
      sat < 25 ? [130, 153, 176] : target.map((n) => Math.round((n / Math.max(...target)) * 224 + 12));
    accent = tone.map((x) => Math.round(0.58 * x + 107));
    ink = tone.map((x) => Math.round(x * 0.55));
    root.style.setProperty('--blue', accent);
    root.style.setProperty('--ink', ink);
    root.style.setProperty('--halo', tone);
    // A low-resolution radial brightness profile supplies the local shape.
    for (let i = 0; i < 64; i++) {
      const a = (i * TAU) / 64;
      let s = 0;
      for (let k = 3; k <= 15; k++) {
        const j = 4 * (Math.round(15.5 + cos(a) * k) + 32 * Math.round(15.5 + sin(a) * k));
        s += (rgb[j] * 0.23 + rgb[j + 1] * 0.67 + rgb[j + 2] * 0.1) / 255;
      }
      texture[i] = s / 13 - 0.5;
    }
    for (let j = 0; j < 4; j++) {
      const t = texture.slice();
      for (let i = 0; i < 64; i++) texture[i] = (t[mod(i - 1, 64)] + 2 * t[i] + t[(i + 1) % 64]) / 4;
    }
    awaken();
  }
  const geometry = () => {
    if (mobile) return { cx: -1.2 * W, R: W * 1.235, mid: 0.64 * H };
    return { cx: -W * 0.106, R: W * 0.61, mid: H * 0.527 };
  };
  function scaleCanvas(node, g, s) {
    const w = Math.ceil(W * s),
      h = Math.ceil(H * s);
    if (node.width !== w) node.width = w;
    if (node.height !== h) node.height = h;
    g.setTransform(s, 0, 0, s, 0, 0);
  }
  function resize() {
    if (suspended) return;
    const width = host.clientWidth,
      height = host.clientHeight;
    const dpi = Math.min(1.75, devicePixelRatio || 1);
    if (width === W && height === H && dpi === D) return;
    W = width;
    H = height;
    if (!W || !H) {
      cancelAnimationFrame(waveId);
      waveId = 0;
      return;
    }
    mobile = W < 680 || W / H < 1.1;
    D = dpi;
    V = Math.min(1.42, D, 1700 / W, 1150 / H);
    if (mobile) scaleCanvas(glow, c, V);
    scaleCanvas(rail, rc, D);
    $('#sleeve').style.setProperty(
      '--native',
      Math.floor(($('#sleeve img').naturalWidth || 420) / Math.max(1, devicePixelRatio)) + 'px',
    );
    refreshLayout();
    fitCaption();
    awaken();
  }
  function awaken() {
    if (destroyed || !W || !H) return;
    force = true;
    if (!waveId && !document.hidden) waveId = requestAnimationFrame(draw);
  }
  let drive = 0;
  function ripple(value = 0.32) {
    if (reduce.matches || immersed) return;
    drive = value;
    awaken();
  }
  function draw(t) {
    waveId = 0;
    const to = immersed ? 1 : 0;
    let moving = Math.abs(blend - to) > 0.001;
    const interval = moving ? 16 : 29;
    if (!force && t - lastDraw < interval) {
      waveId = requestAnimationFrame(draw);
      return;
    }
    const dt = clip(t - lastDraw, 1, 80);
    lastDraw = t;
    force = false;
    blend = moving && !reduce.matches ? mix(blend, to, 1 - Math.exp(-dt / 162)) : to;
    if (Math.abs(blend - to) < 0.001) blend = to;
    drive *= Math.exp(-dt / 192);
    if (Math.abs(drive) < 0.002) drive = 0;
    // Only interpolate the ambience between audio events. The clock and verses use the real playhead.
    const visualTime = elapsed + (running ? clip((t - lastTimeUpdate) / 1000, 0, 0.3) : 0);
    meter.draw(t, dt, paper(), progress);
    if (mobile) drawField(blend, visualTime);
    else animateStage(visualTime);
    if ((blend !== to || drive !== 0 || (running && !reduce.matches)) && !document.hidden)
      waveId = requestAnimationFrame(draw);
  }
  listen(document, 'visibilitychange', () => {
    if (!document.hidden) awaken();
  });
  function drawField(u, time) {
    const { cx, R, mid } = geometry(),
      light = paper(),
      t = time * 0.138;
    const cx0 = mix(
      mobile ? W * 0.16 : W * 0.232,
      W * (reading ? 0.26 : 0.49) + W * 0.058 * sin(t * 0.5),
      u,
    );
    const cy0 = mix(
      mobile ? H * 0.09 : H * 0.388,
      H * (mobile ? 0.38 : 0.426) + H * 0.056 * cos(t * 0.73),
      u,
    );
    const scale = mix(
      mobile ? W * 0.29 : Math.min(W * 0.265, H * 0.437),
      Math.min(W * 0.407, H * 0.584),
      u,
    );
    const bright = light ? ink : accent;
    c.clearRect(0, 0, W, H);
    c.save();
    if (!mobile && u < 0.997) {
      c.beginPath();
      c.arc(cx, mid, R - W * 0.013 + u * W * 0.86, 0, TAU);
      c.clip();
    }
    const aura = c.createRadialGradient(cx0, cy0, 0, cx0, cy0, scale * 1.55);
    aura.addColorStop(0, color(tone, light ? 0.16 : 0.34));
    aura.addColorStop(0.48, color(tone, 0.16));
    aura.addColorStop(1, color(tone, 0));
    c.fillStyle = aura;
    c.fillRect(0, 0, W, H);
    c.translate(cx0, cy0);
    c.rotate(-0.46 + u * 0.22 * sin(t * 0.44) - drive * 0.34);
    const sweep = c.createLinearGradient(-scale, scale * 0.9, scale, -scale);
    sweep.addColorStop(0, color(tone, 0.06));
    sweep.addColorStop(0.26, color(bright, 0.97));
    sweep.addColorStop(0.43, color(tone, 0.54));
    sweep.addColorStop(0.65, color(bright, 0.9));
    sweep.addColorStop(0.86, color(tone, 0.87));
    sweep.addColorStop(1, color(bright, 0.03));
    const segments = u > 0.02 ? 166 : 130;
    const N = mobile ? 49 : 79;
    const p0 = sin(t * 0.43),
      p1 = cos(t * 0.31);
    // Project nested, non-planar contours. The angle and height vary continuously over the surface.
    for (let k = 0; k < N; k++) {
      const a = k / (N - 1),
        f = a * TAU;
      const turn = (0.23 + 0.13 * u) * sin(f * 0.53 + t * 0.58) + a * (0.53 + drive * 0.18);
      const st = sin(turn),
        ct = cos(turn);
      const rr = (0.462 + 0.68 * a + 0.045 * sin(f + t)) * (1 + u * 0.048 * p0);
      const rz = 0.16 + 0.53 * u + 0.089 * p1;
      const phase = 0.58 * t - 2.42 * a;
      c.beginPath();
      for (let i = 0; i <= segments; i++) {
        const j = i / segments,
          q = j * TAU,
          at = j * 64,
          ca = cos(q),
          sa = sin(q);
        const imprint = mix(texture[Math.floor(at) % 64], texture[(Math.floor(at) + 1) % 64], at % 1);
        const r =
          rr +
          0.122 * sin(q * 3 + phase) +
          (0.05 + 0.08 * u) * cos(q * 2 + f * 0.76 + t * 0.35) +
          0.073 * imprint;
        const z =
          (0.51 * cos(2 * q + phase) + 0.24 * sin(3 * q - 0.78 * f + t * 0.79) + imprint * 0.34) * rz;
        const px = ca * r * (1.06 + 0.16 * u),
          py = sa * r * (0.72 + 0.048 * sin(f * 0.47 + t * 0.28));
        const zoom = 1 / (1.23 - z * 0.48);
        const x = scale * (ct * px - st * py + 0.089 * z) * zoom * 1.3,
          y = scale * (st * px + ct * py + z * 0.65) * zoom * 1.23;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.closePath();
      c.strokeStyle = sweep;
      c.globalAlpha =
        (light ? 0.54 : 0.75) * (0.085 + 0.52 * Math.pow(sin(a * Math.PI), 1.65) + 0.25 * u);
      c.lineWidth = 0.65 + u * 0.24;
      c.stroke();
    }
    c.restore();
  }
  function axis(x, y) {
    const { cx, R, mid } = geometry();
    const sinA = clip((y - mid) / R, -0.998, 0.998),
      cosA = Math.sqrt(1 - sinA * sinA);
    return { x: cx + R * cosA + x * cosA, y: y + x * sinA, ax: cosA, ay: sinA };
  }
  function drawRail(rows, step, selected) {
    rc.clearRect(0, 0, W, H);
    if (mobile || !rows.length) return;
    const { cx, R, mid } = geometry(),
      light = paper(),
      clr = light ? [32, 47, 59] : [200, 219, 246],
      hi = light ? ink : accent;
    const fade = rc.createLinearGradient(0, 0, 0, H);
    for (let [pt, val] of [
      [0, 0],
      [0.12, 0.19],
      [0.49, 0.66],
      [0.82, 0.26],
      [1, 0],
    ])
      fade.addColorStop(pt, color(clr, val));
    rc.strokeStyle = fade;
    rc.lineWidth = 0.9;
    rc.beginPath();
    rc.arc(cx, mid, R, -1.35, 1.35);
    rc.stroke();
    const align = rows[0].y;
    const parts = step > H * 0.105 ? 12 : 4;
    const spacing = step / parts;
    const L = W * 0.025;
    for (let k = Math.floor(-align / spacing); k <= (H - align) / spacing; k++) {
      const y = align + k * spacing,
        m = axis(0, y),
        major = k % parts === 0;
      const length = major ? 0.53 * L : (k % 2 ? 0.15 : 0.27) * L;
      rc.strokeStyle = fade;
      rc.lineWidth = major ? 1.3 : 0.82;
      rc.beginPath();
      rc.moveTo(m.x + 3 * m.ax, y + 3 * m.ay);
      rc.lineTo(m.x + (length + 3) * m.ax, y + (length + 3) * m.ay);
      rc.stroke();
    }
    if (selected) {
      const m = axis(0, selected.y);
      rc.strokeStyle = color(hi);
      rc.fillStyle = color(hi);
      rc.lineWidth = 1.65;
      rc.beginPath();
      rc.moveTo(m.x - 4, m.y);
      rc.lineTo(m.x + W * 0.029, m.y);
      rc.stroke();
      rc.beginPath();
      rc.arc(m.x + W * 0.029, m.y, 3.4, 0, TAU);
      rc.fill();
    }
  }

  const stage = $('#stage'),
    wash = $('#wash'),
    ig = $('#figure'),
    pool = $('#pool');
  const isAcross = () => !mobile && mode === 'tracks',
    coord = (e) => (isAcross() ? e.clientX : e.clientY);
  let columns = 4,
    capacity = 5,
    radius = 2,
    spread = 0,
    spreadFrame = 0,
    foldTimer = 0,
    scope = null,
    matches = [],
    searchOrigin = null,
    oldEntry = null,
    phase = 0,
    progress = 0;
  function prepare() {
    $('#credit').addEventListener('transitionend', (e) => {
      if (e.propertyName === 'width' && e.target.id === 'credit') fitCaption();
    });
    for (const b of all('button[title]'))
      if (!b.hasAttribute('aria-label') && !b.textContent.trim()) b.setAttribute('aria-label', b.title);
    wash.src = washUrl;
    syncTheme();
    setupMotion();
    $('#screen').onclick = full;
    listen(document, 'fullscreenchange', () => {
      const on = document.fullscreenElement === host;
      $('#screen').innerHTML = svg(on ? 'Minimize' : 'Maximize');
      $('#screen').title = on ? '退出全屏　Shift+F' : '全屏　Shift+F';
      $('#screen').setAttribute('aria-label', $('#screen').title);
    });
    $('#position').addEventListener('pointermove', (e) => {
      const v = (e.clientX - slider.getBoundingClientRect().left) / slider.clientWidth;
      slider.title = time(clip(v, 0, 1) * song().dur);
    });
  }
  async function full() {
    try {
      if (document.fullscreenElement === host) await document.exitFullscreen();
      else {
        if (!immersed) focusMode(true);
        await host.requestFullscreen();
      }
    } catch {
      notice('当前窗口不支持全屏');
    }
  }
  function fitCaption() {
    const title = $('#song strong');
    title.style.removeProperty('font-size');
    if (mobile || !title.textContent) return;
    const size = parseFloat(getComputedStyle(title).fontSize);
    if (!title.clientWidth || title.scrollWidth <= title.clientWidth + 2) return;
    title.style.fontSize =
      clip(Math.floor((size * title.clientWidth) / title.scrollWidth), 18, size) + 'px';
  }
  function progressPaint(p) {
    progress = p;
    if (!mobile) animateStage(elapsed);
  }
  function refreshLayout() {
    if (!H) return;
    if (mobile) {
      columns = 1;
      fallbackLayout();
      return;
    }
    const tracks = mode === 'tracks';
    const grid = shelfGrid(rotor.clientWidth, rotor.clientHeight, content.length);
    columns = tracks ? 1 : grid.columns;
    capacity = grid.capacity;
    radius = dialRadius(W, content.length);
    maxRows = tracks ? 7 : capacity * columns;
    spacing = tracks ? W * 0.192 : rotor.clientHeight / capacity;
    if (!tracks) {
      rotor.style.setProperty('--cell-cover', Math.floor(Math.min(spacing * 0.78, W * 0.042, 84)) + 'px');
      scroll = aim = Math.floor(aim / columns) * columns;
    }
    if (!circular()) {
      const limit = tracks ? Math.max(0, content.length - 1) : gridLimit();
      aim = clip(aim, 0, limit);
      scroll = clip(scroll, 0, limit);
    }
    mark = clip(mark, 0, Math.max(0, content.length - 1));
    paintRows();
  }
  function gridLimit() {
    return Math.max(0, Math.ceil((content.length - maxRows) / columns) * columns);
  }
  function expandDial(to) {
    cancelAnimationFrame(spreadFrame);
    spreadFrame = 0;
    const start = performance.now(), from = spread;
    const animate = (now) => {
      const u = reduce.matches ? 1 : clip((now - start) / (to ? 215 : 330), 0, 1);
      spread = mix(from, to, u * u * (3 - 2 * u));
      spreadFrame = u === 1 ? 0 : requestAnimationFrame(animate);
      if (!frame) paintRows();
    };
    if (from !== to) spreadFrame = requestAnimationFrame(animate);
  }
  function browseDial() {
    if (!isAcross() || radius <= 2 || immersed) return;
    clearTimeout(foldTimer);
    if (!rotor.classList.contains('expanded')) {
      rotor.classList.add('expanded');
      expandDial(1);
    }
    const finish = () => {
      if (drag || frame) {
        foldTimer = setTimeout(finish, 200);
        return;
      }
      rotor.classList.remove('expanded');
      expandDial(0);
    };
    foldTimer = setTimeout(finish, 1250);
  }
  function paintRows() {
    if (mobile) {
      fallbackRows();
      if (mode === 'tracks' && content.length) updatePosition();
      return;
    }
    const isDial = mode === 'tracks',
      wrap = circular(),
      n = content.length,
      shown = new Set();
    const rw = rotor.clientWidth,
      rh = rotor.clientHeight,
      gap = 0.016 * W,
      cw = (rw - gap * (columns - 1)) / columns;
    const side = spread > 0 && radius === 4 ? 4 : 3;
    const start = isDial ? Math.round(scroll) - side : Math.round(scroll / columns) * columns,
      end = isDial ? start + 2 * side + 1 : Math.min(start + maxRows, n);
    const reach = mix(2, radius, spread);
    if (isDial) {
      spacing = W * mix(0.192, 0.99 / (2 * radius + 1), spread);
      rotor.style.setProperty('--thumb-width', spacing * 0.69 + 'px');
    }
    if (isDial && n) mark = wrap ? mod(Math.round(scroll), n) : clip(Math.round(scroll), 0, n - 1);
    if (isDial && n) updatePosition();
    for (let i = start; i < end; i++) {
      const j = wrap ? mod(i, n) : i;
      if (j < 0 || j >= n) continue;
      shown.add(j);
      const b = keyRows.get(j) || makeRow(j),
        lit = mark === j;
      let x,
        y,
        w = cw,
        h = spacing,
        alpha = 1,
        zoom = 1,
        rotation = 0,
        depth = 0;
      if (isDial) {
        const d = i - scroll,
          a = Math.abs(d),
          near = Math.exp(-d * d * 1.58);
        const s = arcX(d);
        w = spacing;
        h = rh * 0.91;
        x = rw * 0.5 + s - w * 0.5;
        const offset = d * 2 / reach;
        y = rh * (0.526 + 0.018 * offset * offset - 0.004 * near);
        zoom = 0.67 + near * 0.29 + Math.exp(-a * a * 0.58) * 0.067;
        rotation = -offset * 13.7;
        depth = Math.min(1, a * 0.59);
        alpha = clip(1.04 - 0.146 * Math.abs(offset), 0.47, 1) * clip((reach + 0.78 - a) * 1.62, 0, 1);
      } else {
        const k = j - start;
        x = (k % columns) * (cw + gap);
        y = (Math.floor(k / columns) + 0.5) * spacing;
      }
      b.style.cssText =
        'left:' +
        x +
        'px;top:' +
        y +
        'px;width:' +
        w +
        'px;--height:' +
        h +
        'px;opacity:' +
        alpha +
        ';--scale:' +
        zoom +
        ';--depth:' +
        depth +
        ';--turn:' +
        rotation +
        'deg;pointer-events:' +
        (alpha < 0.22 ? 'none' : 'auto');
      b.toggleAttribute('data-lit', lit);
      if (isDial) b.style.setProperty('--near', Math.exp(-((i - scroll) ** 2) * 1.5));
      b.tabIndex = alpha < 0.22 ? -1 : 0;
    }
    for (const [j, b] of keyRows)
      if (!shown.has(j)) {
        b.remove();
        keyRows.delete(j);
      }
    if (isDial && n) {
      phase = (scroll * TAU * Math.max(1, Math.round(n / 9))) / n;
      ticks(rh);
    } else {
      rc.clearRect(0, 0, W, H);
      phase = 0;
    }
    project();
    animateStage(elapsed);
  }

  // The wash and halftone are normalized textures, generated by scripts/music-textures.cjs.
  // Resizing changes their projection, never their pixels.
  const surfaces = new Map(),
    waiting = new Map();
  const VIVID = [48, 139, 243];
  let lightA = VIVID,
    lightB = [109, 66, 224],
    layers = [],
    lastKey = '',
    lastLayout = '',
    sweep = 0;
  const smooth = (u) => u * u * (3 - 2 * u);
  const mix3 = (a, b, k) => a.map((v, i) => Math.round(mix(v, b[i], k)));
  function palette(img) {
    const mini = document.createElement('canvas');
    mini.width = mini.height = 20;
    const g = mini.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 20, 20);
    const pixels = g.getImageData(0, 0, 20, 20).data;
    let bins = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2],
        mx = Math.max(r, g, b),
        m = mx - Math.min(r, g, b);
      if (m < 12) continue;
      const hue = mx === r ? (g - b) / m : mx === g ? (b - r) / m + 2 : (r - g) / m + 4;
      const bin = bins[mod(Math.round(2 * hue), 12)],
        w = m * m;
      bin[0] += r * w;
      bin[1] += g * w;
      bin[2] += b * w;
      bin[3] += w;
    }
    const best = bins.reduce((a, b) => (a[3] >= b[3] ? a : b)),
      j = bins.indexOf(best);
    if (!best[3])
      return [
        [161, 172, 192],
        [138, 157, 177],
      ];
    const normal = (b) => {
      const t = b.slice(0, 3),
        peak = Math.max(...t);
      return t.map((s) => Math.round(16 + (226 * s) / peak));
    };
    const a = normal(best),
      alt = bins
        .filter((b, i) => Math.abs(i - j) > 1 && Math.abs(i - j) < 11)
        .sort((a, b) => b[3] - a[3])[0];
    const b =
      alt[3] > best[3] * 0.065
        ? normal(alt)
        : a[2] > a[0]
          ? [95, 63, 221]
          : a[1] > a[0]
            ? [45, 156, 167]
            : [200, 57, 95];
    return [a, b];
  }
  const aperture = 'url("' + apertureUrl + '")';
  function printArtwork(img, id) {
    const size = Math.min(1024, img.naturalWidth || 1024);
    const plate = document.createElement('canvas');
    plate.width = plate.height = size;
    const ctx = plate.getContext('2d', { alpha: true, willReadFrequently: true });
    const x = 0.526,
      y = 0.413;
    ctx.save();
    ctx.translate(0.57 * size, 0.33 * size);
    ctx.rotate(-0.104);
    const d = size * 1.27;
    ctx.drawImage(img, -x * d, -y * d, d, d);
    ctx.globalCompositeOperation = 'destination-in';
    for (const vertical of [true, false]) {
      const edge = ctx.createLinearGradient(
        -x * d,
        -y * d,
        (-x + (vertical ? 0 : 1)) * d,
        (-y + (vertical ? 1 : 0)) * d,
      );
      edge.addColorStop(0, '#0000');
      edge.addColorStop(0.134, '#000');
      edge.addColorStop(0.858, '#000');
      edge.addColorStop(1, '#0000');
      ctx.fillStyle = edge;
      ctx.fillRect(-x * d, -y * d, d, d);
    }
    ctx.restore();
    plate.style.maskSize = '100% 100%';
    plate.dataset.art = id;
    return { id, plate, colors: palette(img), fallback: img.src === placeholder };
  }
  function getPlate(id, urgent) {
    const old = surfaces.get(id);
    if (old?.fallback && id) {
      // A large artwork request can fail even after its thumbnail decoded.
      // Only recover from the exact same URL, never the neighbouring sleeve.
      const ready = image => image?.dataset.art === id && image.complete &&
        image.naturalWidth && image.src !== placeholder && image.currentSrc !== placeholder;
      let decoded = ready(cover) ? cover : null;
      if (!decoded) for (const row of keyRows.values()) {
        const thumb = row.querySelector('img');
        if (ready(thumb)) { decoded = thumb; break; }
      }
      if (decoded) {
        const record = printArtwork(decoded, id);
        putPlate(record);
        return record;
      }
    }
    if (old) {
      surfaces.delete(id);
      surfaces.set(id, old);
      return old;
    }
    // The visible sleeve has already decoded this artwork. Reuse its pixels:
    // the CDN can serve the sleeve and still time out for a second size.
    if (id && cover.dataset.art === id) {
      if (!cover.complete || !cover.naturalWidth) return old;
      const record = printArtwork(cover, id);
      putPlate(record);
      return record;
    }
    let img = waiting.get(id);
    if (!img) {
      img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      waiting.set(id, img);
      img.onload = () => {
        if (destroyed) return;
        waiting.delete(id);
        if (suspended) return;
        if (urgent || targets().some((t) => t.id === id)) {
          if (!surfaces.has(id)) putPlate(printArtwork(img, id));
          project();
        } else warm(id, img);
      };
      loadImage(img, id, 1024);
    }
    return old;
  }
  function putPlate(record) {
    surfaces.set(record.id, record);
    const keep = new Set([...layers.map((v) => v.f.id), song()?.art, record.id]);
    for (const id of surfaces.keys()) {
      if (surfaces.size <= 6) break;
      if (!keep.has(id)) surfaces.delete(id);
    }
  }
  function warm(id, img) {
    const doIt = () => {
      if (destroyed || suspended || mobile || !isAcross() || surfaces.has(id) || !content.some((t) => t.art === id))
        return;
      putPlate(printArtwork(img, id));
    };
    if (window.requestIdleCallback) requestIdleCallback(doIt);
    else setTimeout(doIt, 100);
  }
  function targets() {
    const dial = isAcross() && !immersed && content.length;
    if (!dial) return [{ id: !immersed && hoverArt !== null ? hoverArt : song().art, weight: 1, u: 0 }];
    const base = Math.floor(scroll),
      p = scroll - base;
    const trackAt = (i) => content[circular() ? mod(i, content.length) : clip(i, 0, content.length - 1)];
    if (reduce.matches || p < 0.0001 || p > 0.9999)
      return [{ id: trackAt(Math.round(scroll)).art, weight: 1, u: 0 }];
    const a = trackAt(base),
      b = trackAt(base + 1);
    if (a.art === b.art) return [{ id: a.art, weight: 1, u: 0 }];
    return [
      { id: a.art, weight: 1 - smooth(p), u: -p },
      { id: b.art, weight: smooth(p), u: 1 - p },
    ];
  }
  let oldWarm = '';
  function project() {
    if (destroyed) return;
    if (mobile || !W) return;
    const ts = targets(),
      wanted = ts.map((t) => ({ ...t, f: getPlate(t.id, true) }));
    if (!wanted.some((t) => t.f)) return;
    const ready = wanted.filter((t) => t.f);
    if (ready.length === 1) {
      ready[0].weight = 1;
      ready[0].u = 0;
    }
    const single = ready.length === 1;
    const state = immersed ? 'focus' : mode;
    const shiftLayer = lastLayout !== state || !isAcross() || immersed;
    const nextKey = ready.map((t) => t.id).join('|');
    if (lastKey !== nextKey || ready.some((t) => !t.f.plate.isConnected)) {
      const animate = !resuming && !reduce.matches && shiftLayer;
      for (const t of layers) {
        const a = t.f.plate;
        if (ready.some((s) => s.f.plate === a)) continue;
        if (animate) {
          const fade = a.animate([{ opacity: parseFloat(a.style.opacity) || 1 }, { opacity: 0 }], {
            duration: 380,
            easing: 'ease-in-out',
          });
          fade.onfinish = () => {
            if (!layers.some((s) => s.f.plate === a)) a.remove();
          };
        } else a.remove();
      }
      for (const t of ready) {
        const a = t.f.plate,
          existing = a.isConnected;
        if (!existing || a.getAnimations().length) a.getAnimations().forEach((x) => x.cancel());
        ig.append(a);
        if (!existing && animate)
          a.animate(
            [
              { opacity: 0, translate: '5% 2%' },
              { opacity: 1, translate: '0 0' },
            ],
            { duration: 480, easing: 'cubic-bezier(.2,.76,.18,1)' },
          );
      }
      lastKey = nextKey;
    }
    layers = ready;
    lastLayout = state;
    const p = single ? 0 : ready[1].weight;
    sweep = single ? 0 : 4 * p * (1 - p);
    const left = ready[0].f.colors,
      right = ready.at(-1).f.colors;
    lightA = mix3(left[0], right[0], p);
    lightB = mix3(left[1], right[1], p);
    const c1 = 'rgb(' + lightA + ')',
      c2 = 'rgb(' + lightB + ')';
    if (stage.style.getPropertyValue('--ink1') !== c1) stage.style.setProperty('--ink1', c1);
    if (stage.style.getPropertyValue('--ink2') !== c2) stage.style.setProperty('--ink2', c2);
    for (let k = 0; k < ready.length; k++) {
      const a = ready[k].f.plate;
      const seam = 123 - 141 * p;
      const cut =
        k === 0
          ? 'linear-gradient(110deg,#000 ' + (seam - 19) + '%,transparent ' + (seam + 15) + '%)'
          : 'linear-gradient(110deg,transparent ' + (seam - 19) + '%,#000 ' + (seam + 15) + '%)';
      a.style.maskImage = single ? aperture : aperture + ', ' + cut;
      a.style.opacity = single ? '1' : String(0.48 + 0.52 * ready[k].weight);
    }
    if (isAcross() && !immersed && content.length) {
      const id = content[mark]?.art;
      if (id !== oldWarm) {
        oldWarm = id;
        for (const n of [-1, 1, -2, 2]) {
          const t = content[circular() ? mod(mark + n, content.length) : mark + n];
          if (t) getPlate(t.art, false);
        }
      }
    }
    animateStage(elapsed);
  }
  function animateStage(t) {
    if (mobile || !W) return;
    const still = reduce.matches,
      m = still ? 0 : t * 0.083,
      p = still ? 0 : phase;
    const impulse = still ? 0 : drive;
    const x = sin(m + p) * 3.8 - impulse * 4.2 + (progress - 0.5) * 6.4;
    const y = cos(m * 0.65 + p) * 2.7 + impulse * 2;
    const breath = still ? 0 : Math.abs(impulse) * 0.025 + meter.bass * 0.066;
    wash.style.transform =
      'translate3d(' +
      x +
      '%,' +
      y +
      '%,0) scale(' +
      (1.19 + breath) +
      ') rotate(' +
      sin(p + m * 0.42) * 3.2 +
      'deg)';
    for (const { f, u } of layers) {
      f.plate.style.transform =
        'translate3d(' +
        (u * 38 - x * 0.46) +
        '%,' +
        (Math.abs(u) * 7 - y * 0.46) +
        '%,0) rotate(' +
        u * -8 +
        'deg) scale(' +
        (1 + breath * 0.34 - 0.175 * Math.abs(u)) +
        ')';
    }
    pool.style.transform =
      'translate3d(' +
      (x * 2.4 + 12 * sin(p)) +
      '%,' +
      y * 1.3 +
      '%,0) rotate(' +
      x * 1.2 +
      'deg) scale(' +
      (1 + breath * 2) +
      ')';
    pool.style.opacity = String(0.6 + Math.abs(impulse) * 0.13 + 0.09 * sin(m) + meter.bass * 0.34);
    const travel = still ? 0.41 : progress,
      tilt = sin(p);
    flare.style.transform =
      'translate3d(' +
      ((travel - 0.5) * 63 + tilt * 13 - impulse * 12) +
      '%,' +
      (tilt * 8 + cos(m) * 3) +
      '%,0) rotate(' +
      (-18 + tilt * 14) +
      'deg)';
    flare.style.opacity = String(0.32 + 0.39 * sweep + meter.treble * 0.36);
  }

  const flare = document.createElement('div');
  flare.id = 'flare';
  stage.append(flare);
  let hoverArt = null,
    hoverTimer = 0,
    hovered = null,
    velocity = 0,
    lift = null,
    returnCard = null;
  let flights = new Set(),
    entrances = new Set();
  const easeOut = 'cubic-bezier(.18,.8,.2,1)';
  const arcX = (d) => spacing * (d + 0.106 * Math.tanh(d * 1.88) - 0.0065 * d ** 3 / (1 + 3 * spread));
  function setupMotion() {
    rotor.addEventListener('pointerover', (e) => {
      if (mobile || drag || mode !== 'shelf' || e.pointerType === 'touch' || immersed) return;
      const row = e.target.closest('.item');
      if (!row || hovered === row) return;
      clearTimeout(hoverTimer);
      hovered = row;
      const art = content[+row.dataset.id]?.art;
      hoverTimer = setTimeout(() => {
        if (hovered !== row || !row.isConnected || immersed || mode !== 'shelf') return;
        hoverArt = art;
        project();
        ripple((row.getBoundingClientRect().left / W - 0.42) * 0.72);
      }, 130);
    });
    rotor.addEventListener('pointerleave', () => {
      clearHover();
      project();
    });
    listen(window, 'blur', () => {
      clearHover();
      project();
    });
  }
  function clearHover() {
    clearTimeout(hoverTimer);
    hoverArt = null;
    hovered = null;
  }
  function stopDial(keepSpread = false) {
    if (!keepSpread) {
      clearTimeout(foldTimer);
      cancelAnimationFrame(spreadFrame);
      spread = spreadFrame = 0;
      rotor.classList.remove('expanded');
    }
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    velocity = 0;
    rotor.classList.remove('turning', 'dragging');
    for (const x of entrances) x.cancel();
    entrances.clear();
  }
  function startPull() {
    stopDial(true);
    browseDial();
    aim = scroll;
    rotor.classList.add('dragging');
  }
  function pullIndex(v) {
    aim = scroll = circular() ? v : clip(v, 0, content.length - 1);
    if (!reduce.matches) ripple(clip(drag.velocity * 0.38, -1, 1));
    paintRows();
  }
  function releaseIndex(boost) {
    rotor.classList.remove('dragging');
    velocity = clip(boost * 5.7, -6.8, 6.8);
    moveTo(Math.round(scroll + boost));
  }
  function moveFrame(t) {
    if (!isAcross()) {
      defaultMoveFrame(t);
      return;
    }
    frame = 0;
    rotor.classList.add('turning');
    // Damped spring evaluated in closed form so a slow frame cannot turn into an overshoot.
    const dt = clip(t - when, 0.5, 72) * 0.001;
    when = t;
    const a = 13.6,
      w = 8.35,
      d = scroll - aim,
      k = (velocity + a * d) / w,
      b = Math.exp(-a * dt),
      s = sin(dt * w),
      c = cos(dt * w);
    scroll = aim + b * (d * c + k * s);
    velocity = b * ((w * k - d * a) * c - (w * d + k * a) * s);
    if (!circular()) scroll = clip(scroll, 0, content.length - 1);
    if (Math.abs(aim - scroll) < 0.00068 && Math.abs(velocity) < 0.028) {
      scroll = aim;
      velocity = 0;
    }
    ripple(clip(velocity * 0.165, -1, 1));
    paintRows();
    if (scroll !== aim) frame = requestAnimationFrame(moveFrame);
    else rotor.classList.remove('turning');
  }
  function ticks(h) {
    const pos = $('#browse').offsetTop + rotor.offsetTop + h * 0.102;
    const c = paper() ? '#181818' : '#f8f8f8';
    rc.clearRect(0, 0, W, H);
    rc.save();
    rc.translate(W * 0.5, pos);
    rc.strokeStyle = c;
    rc.fillStyle = c;
    const fraction = scroll - Math.round(scroll),
      swell = 1 - Math.cos(fraction * Math.PI * 2);
    const limit = Math.ceil(25 * W / (2 * spacing)) + 22;
    for (let i = -limit; i <= limit; i++) {
      const d = i / 25 - fraction,
        x = arcX(d),
        q = x / (W * 0.5),
        a = Math.abs(q);
      if (a > 1) continue;
      const y = h * 0.079 * a * a,
        major = i % 25 === 0,
        minor = i % 5 === 0;
      const bump = Math.exp(-90 * d * d);
      const length = clip(W * 0.0063, 5, 14) * (major ? 1.92 : minor ? 1.11 : 0.53) * (1 + bump * 0.94);
      rc.globalAlpha =
        (0.24 + 0.44 * (1 - a) + 0.28 * bump) * (major ? 1 : minor ? 0.85 : 0.64) * (1 - a ** 7);
      rc.lineWidth = major ? 1.6 : 1;
      rc.beginPath();
      rc.moveTo(x, y - length * 0.32);
      rc.lineTo(x - 0.095 * length * q, y + length * 0.68);
      rc.stroke();
    }
    rc.lineWidth = 1.65;
    rc.globalAlpha = 1;
    const fall = H * 0.019 + H * 0.004 * swell;
    rc.beginPath();
    rc.moveTo(0, -8);
    rc.lineTo(0, fall);
    rc.stroke();
    rc.beginPath();
    rc.moveTo(-4, fall);
    rc.lineTo(4, fall);
    rc.lineTo(0, fall + 5);
    rc.fill();
    rc.restore();
  }
  function tracked(el, frames, opts, bank = entrances) {
    const anim = el.animate(frames, opts);
    bank.add(anim);
    const del = () => bank.delete(anim);
    if (!['forwards', 'both'].includes(opts.fill)) anim.onfinish = del;
    anim.oncancel = del;
    return anim;
  }
  function bridge(t, from, dest, ms = 540, bend = 0.046) {
    if (!from || !dest || !from.width || !dest.width || reduce.matches || mobile) return;
    const box = document.createElement('img');
    box.className = 'traveller';
    loadImage(box, t.art, 400);
    box.alt = '';
    const width = Math.max(from.width, dest.width);
    box.style.width = box.style.height = width + 'px';
    app.append(box);
    const route = [],
      bounds = app.getBoundingClientRect();
    for (let j = 0; j <= 28; j++) {
      const p = j / 28,
        u = p * p * (3 - 2 * p);
      const ox =
        -bounds.left + mix(from.left + from.width * 0.5, dest.left + dest.width * 0.5, u) - width * 0.5;
      const oy =
        -bounds.top +
        mix(from.top + from.height * 0.5, dest.top + dest.height * 0.5, u) -
        width * 0.5 -
        H * bend * sin(Math.PI * p);
      const zoom = mix(from.width / width, dest.width / width, u);
      route.push({
        offset: p,
        opacity: Math.min(1, (1 - p) * 10),
        transform:
          'translate3d(' +
          ox +
          'px,' +
          oy +
          'px,0) scale(' +
          zoom +
          ') rotate(' +
          -4 * sin(p * 3.14159) +
          'deg)',
      });
    }
    const a = tracked(box, route, { duration: ms, easing: 'cubic-bezier(.32,.09,.23,1)' }, flights);
    a.finished.then(
      () => box.remove(),
      () => box.remove(),
    );
    return a;
  }
  function stopFlight() {
    for (const a of flights) a.cancel();
    flights.clear();
  }
  // Contract around the chosen sleeve while its song data arrives. A new
  // selection cancels this transition without waiting on the earlier request.
  let pendingRow = null;
  const folds = new Set();
  function finishFold() {
    pendingRow?.removeAttribute('data-pending');
    pendingRow = null;
    for (const a of folds) a.cancel();
    folds.clear();
  }
  function beginFold(j) {
    const row = keyRows.get(j);
    pendingRow = row;
    if (!row) return;
    row.toggleAttribute('data-pending', true);
    if (!reduce.matches) {
      tracked(
        row.querySelector('.thumb'),
        [{ scale: '.9' }, { scale: '1.09', offset: 0.58 }, { scale: '1.04' }],
        { duration: 205, fill: 'forwards', easing: easeOut },
        folds,
      );
      ripple(0.24);
    }
    hoverArt = content[j].art;
    project();
  }
  async function depart(j) {
    const row = keyRows.get(j);
    if (!row || suspended || reduce.matches) return;
    const a = row.querySelector('.thumb').getBoundingClientRect();
    const origin = a.left + a.width / 2;
    const positions = [...keyRows.values()].map((el) => [el, el.getBoundingClientRect()]);
    for (const [el, r] of positions) {
      if (el === row) continue;
      const dx = origin - r.left - r.height * 0.5,
        dy = a.top - r.top;
      tracked(
        el,
        [
          { opacity: 1, translate: '0 0' },
          { opacity: 0, translate: dx * 0.043 + 'px ' + dy * 0.09 + 'px' },
        ],
        { duration: 106, easing: 'cubic-bezier(.35,0,.74,.55)', fill: 'forwards' },
        folds,
      );
    }
    const title = tracked(
      row.querySelector('.copy'),
      [
        { opacity: 1, translate: '0 0' },
        { opacity: 0, translate: '-12px 0' },
      ],
      { duration: 102, fill: 'forwards', easing: easeOut },
      folds,
    );
    await title.finished.catch(() => {});
    if (row.isConnected && pendingRow === row) {
      oldEntry = {
        box: row.querySelector('.thumb').getBoundingClientRect(),
        t: content[j],
        src: row.querySelector('img').src,
      };
    }
  }
  function rememberDial() {
    if (mode !== 'tracks' || immersed || reduce.matches) return;
    const b = keyRows.get(mark);
    if (b) returnCard = { collection, box: b.querySelector('.thumb').getBoundingClientRect() };
  }
  function unfold() {
    const start = oldEntry,
      back = returnCard;
    oldEntry = returnCard = null;
    if (reduce.matches) return;
    const tracks = mode === 'tracks';
    const center = keyRows.get(mark);
    const pivot = center?.querySelector('.thumb');
    const mid = pivot?.getBoundingClientRect();
    const from = start ? start.box.left + start.box.width * 0.5 : W * 0.5;
    const timing = 'cubic-bezier(.17,.8,.24,1)';
    if (tracks && start && mid) {
      stopFlight();
      // Reuse the decoded source. Only reveal the new sleeve at the end
      // of the flight, with the dial already spreading behind it.
      const cover = document.createElement('img');
      cover.className = 'traveller';
      cover.alt = '';
      cover.crossOrigin = 'anonymous';
      cover.src = start.src;
      const bounds = app.getBoundingClientRect();
      const origin = start.box;
      cover.style.cssText =
        'width:' +
        mid.width +
        'px;height:' +
        mid.height +
        'px;left:' +
        (mid.left - bounds.left) +
        'px;top:' +
        (mid.top - bounds.top) +
        'px';
      app.append(cover);
      const x = origin.left + origin.width / 2 - mid.left - mid.width / 2,
        y = origin.top + origin.height / 2 - mid.top - mid.height / 2;
      const startScale = origin.width / mid.width;
      const hero = tracked(
        cover,
        [
          { transform: 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + startScale + ')', opacity: 1 },
          { offset: 0.66, transform: 'translate3d(0,-3px,0) scale(1.02)', opacity: 1 },
          { offset: 0.82, transform: 'none', opacity: 1 },
          { transform: 'none', opacity: 0 },
        ],
        { duration: 356, easing: 'cubic-bezier(.26,.72,.22,1)' },
      );
      hero.finished.then(
        () => cover.remove(),
        () => cover.remove(),
      );
      tracked(pivot, [{ opacity: 0 }, { opacity: 1 }], { duration: 125, delay: 128, fill: 'backwards' });
    }
    let landing = -1;
    if (!tracks && back) {
      landing = content.findIndex((t) => t.id === back.collection.id);
      const dest = keyRows.get(landing)?.querySelector('.thumb');
      if (dest && !mobile) bridge(content[landing], back.box, dest.getBoundingClientRect(), 340, 0.032);
    }
    const positions = [...keyRows].map(([j, b]) => [
      j,
      b,
      b.querySelector('.thumb').getBoundingClientRect(),
    ]);
    for (const [j, b, rect] of positions) {
      const dx = mid ? rect.left + rect.width / 2 - mid.left - mid.width / 2 : 0;
      const dy = mid ? rect.top + rect.height / 2 - mid.top - mid.height / 2 : 0;
      const dist = Math.abs(mobile ? dy : dx) / Math.max(1, spacing);
      const alpha = parseFloat(b.style.opacity);
      if (tracks) {
        const delay = (start ? 86 : 0) + Math.min(75, dist * 32);
        if (b !== center || !start)
          tracked(
            b,
            [
              {
                opacity: 0,
                translate: (mobile ? 0 : -dx * 0.88) + 'px ' + (mobile ? -dy * 0.77 : 14) + 'px',
                scale: '.68',
              },
              {
                opacity: alpha,
                translate: (mobile ? 0 : dx * 0.014) + 'px -1px',
                scale: '1.01',
                offset: 0.79,
              },
              { opacity: alpha, translate: '0px 0px', scale: '1' },
            ],
            { duration: 335, delay, fill: 'backwards', easing: timing },
          );
        tracked(
          b.querySelector('.copy'),
          [
            { opacity: 0, translate: '0 -9px' },
            { opacity: 1, translate: '0 0' },
          ],
          { duration: 193, delay: delay + 82, fill: 'backwards', easing: timing },
        );
      } else {
        const n = j - Math.floor(scroll);
        const delay =
          landing >= 0
            ? Math.min(116, Math.abs(j - landing) * 11)
            : Math.max(0, Math.floor(n / columns) * 20 + (n % columns) * 12);
        tracked(
          b,
          [
            { opacity: 0, translate: (back ? dx * -0.14 : 0) + 'px 12px', scale: '.93' },
            { opacity: alpha, translate: '0 0', scale: '1' },
          ],
          { duration: 268, delay, fill: 'backwards', easing: timing },
        );
      }
    }
    if (tracks && !mobile) {
      tracked(
        rail,
        [
          { opacity: 0, transform: 'scaleX(.02) translateY(13px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 343, easing: timing, fill: 'backwards', delay: start ? 45 : 0 },
      );
      tracked(
        $('#path'),
        [
          { opacity: 0, translate: '-12px 0' },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: 250, easing: timing },
      );
    }
    ripple((from / W - 0.5) * 1.34);
  }
  function glideTab(j) {
    if (j === tab || reduce.matches) return;
    const tabs = all('#tabs [data-tab]'),
      a = tabs[tab].getBoundingClientRect(),
      b = tabs[j].getBoundingClientRect();
    const line = document.createElement('i');
    line.className = 'tabTravel';
    app.append(line);
    const bounds = app.getBoundingClientRect();
    line.style.cssText =
      'left:' +
      (a.left - bounds.left) +
      'px;top:' +
      (a.bottom - 4 - bounds.top) +
      'px;width:' +
      a.width +
      'px';
    const anim = line.animate(
      [
        { opacity: 1, transform: 'translateX(0)' },
        { opacity: 0.93, transform: 'translateX(' + (b.left - a.left) * 0.45 + 'px) scaleX(1.9)' },
        { opacity: 0, transform: 'translateX(' + (b.left - a.left) + 'px)' },
      ],
      { duration: 390, easing: easeOut },
    );
    anim.onfinish = () => line.remove();
  }
  function prepareLift(t, j) {
    lift = null;
    if (!t || t === song() || immersed || mobile || reduce.matches) return;
    const b = keyRows.get(j);
    if (!b || t !== content[j]) return;
    const box = b.querySelector('.thumb').getBoundingClientRect();
    if (box.width > 0 && box.left >= 0 && box.right <= W) lift = { t, box };
  }
  function releaseLift() {
    lift = null;
  }
  function swapSong(t) {
    if (mobile || reduce.matches || t === song()) return;
    stopFlight();
    const sleeve = $('#sleeve'),
      to = sleeve.getBoundingClientRect();
    const origin = lift?.t === t ? lift.box : null;
    lift = null;
    const delay = origin ? 146 : 0;
    if (origin) bridge(t, origin, to, 594, 0.082);
    if (!immersed) {
      const prev = document.createElement('img');
      prev.src = cover.src;
      prev.alt = '';
      prev.className = 'traveller';
      const bounds = app.getBoundingClientRect();
      prev.style.cssText =
        'left:' +
        (to.left - bounds.left) +
        'px;top:' +
        (to.top - bounds.top) +
        'px;width:' +
        to.width +
        'px;height:' +
        to.height +
        'px';
      app.append(prev);
      const out = tracked(
        prev,
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'translateY(-12%) scale(.82)' },
        ],
        { duration: 305, easing: easeOut },
        flights,
      );
      out.finished.then(
        () => prev.remove(),
        () => prev.remove(),
      );
      tracked(
        sleeve,
        [
          { opacity: 0, scale: origin ? '1' : '.86' },
          { opacity: 1, scale: '1' },
        ],
        { delay: origin ? 405 : 85, duration: origin ? 153 : 380, fill: 'backwards', easing: easeOut },
        flights,
      );
    }
    for (const [selector, d] of [
      ['#song strong', 0],
      ['#song span', 52],
      ['#transport', 90],
    ]) {
      const el = $(selector),
        dist = selector === '#transport' ? 5 : 19;
      tracked(
        el,
        [
          { opacity: selector === '#transport' ? 0.78 : 0, translate: '0 ' + dist + 'px' },
          { opacity: 1, translate: '0 0' },
        ],
        { duration: 465, easing: easeOut, delay: delay + d, fill: 'backwards' },
        flights,
      );
    }
    tracked(
      $('#timebar'),
      [
        { opacity: 0.52, scale: '1 .6' },
        { opacity: 1, scale: '1 1' },
      ],
      { duration: 470, easing: easeOut },
      flights,
    );
    ripple(0.61);
  }
  function cueLine() {
    if (resuming || reduce.matches || !reading || lyrics.classList.contains('dragging')) return;
    flare.getAnimations().forEach((a) => a.cancel());
    flare.animate([{ opacity: 0.77 }, { opacity: 0.36 }], { duration: 340, easing: easeOut });
  }

  const rotor = $('#rotor'),
    rows = $('#rows'),
    slider = $('#position'),
    lyrics = $('#verses'),
    cover = $('#sleeve img'),
    input = $('#query');
  const queue = { id: 'queue', name: '播放队列', tracks: [] };
  let mode = 'shelf',
    tab = 0,
    collection = queue,
    when = 0,
    scroll = 0,
    aim = 0,
    frame = 0,
    content = [],
    spacing = 1,
    mark = 0,
    saved = null,
    maxRows = 19,
    queueMode = false;

  // Library state is private to this account and window. The app owns the actual queue.

  const empty = { title: '选择一首歌', artist: '', art: '', dur: 0 };
  let index = 0,
    elapsed = 0,
    running = false,
    immersed = false,
    reading = false,
    order = 0,
    drag = null,
    didDrag = 0,
    volume = 55,
    lastGain = 55;
  let autoHidden = 0,
    toastTimer,
    lyricSource,
    lyricTranslation,
    lyricData = [];
  let tracks = [],
    albums = [],
    liked = [],
    chosen = new Set(),
    lists = [],
    cue = null,
    selection = 0,
    requested = null;
  const song = () => queue.tracks[index] || cue?.tracks[0] || empty;
  const regular = () => lists;
  const favorites = () => liked;
  const currentItems = () => (tab === 0 ? regular() : tab === 1 ? albums : favorites());
  const memories = new Map(),
    tabs = [0, 0, 0],
    tops = [0, 0, 0];
  let pendingPlace = place.current,
    restoringList = null,
    resumeLyrics = false;
  // A late playlist response must never navigate over a newer gesture.
  for (const event of ['pointerdown', 'wheel', 'keydown', 'click']) {
    listen(app, event, () => { pendingPlace = null; }, { capture:true, passive:true });
  }
  const connected = () => props.account?.loggedIn && !props.account.stale;
  function refreshIndex() {
    const lib = indexLibrary(lists, liked, queue.tracks);
    albums = lib.albums;
    tracks = [...lib.songs.values()];
    for (const t of queue.tracks) if (!t.art) t.art = lib.songs.get(trackKey(t))?.art || '';
  }
  function renderBlank() {
    if (content.length) return;
    const blank = $('#blank');
    const offer = (label, action, text) => {
      blank.textContent = label;
      if (action) {
        const b = document.createElement('button');
        b.dataset.action = action;
        b.textContent = text;
        blank.append(b);
      }
    };
    if (mode === 'tracks') return offer(queueMode ? '播放队列为空' : '歌单为空');
    if (mode === 'search' && scope) return offer('当前列表中没有匹配项');
    if (mode === 'search')
      return input.value.trim()
        ? offer('曲库中没有匹配项', 'online', '到网易云搜歌')
        : offer('输入歌名或歌手');
    if (tab === 2) return offer('还没有收藏歌曲');
    if (tab === 1) return offer('暂无已载入的专辑', 'discover', '发现音乐');
    if (props.loading) return offer('正在读取歌单…');
    if (props.error) return offer(props.error, 'refresh', '重试');
    if (!connected()) return offer(props.account?.stale ? '登录已过期' : '', 'login', '登录网易云音乐');
    offer('暂无歌单', 'refresh', '刷新');
  }
  function cancelLoading() {
    selection++;
    finishFold();
    app.removeAttribute('aria-busy');
  }
  function loadList(list) {
    if (list.tracks.length || !list.cloud) return Promise.resolve(list);
    if (list.loading) return list.loading;
    list.loading = window.animeBox.music
      .neteasePlaylistDetail(list.cloud)
      .then((res) => {
        if (destroyed || !lists.includes(list)) return list;
        if (!res?.ok || !Array.isArray(res.tracks)) throw Error('歌单读取失败');
        list.tracks = res.tracks.filter((t) => t?.title).map(asTrack);
        list.missing = res.playlist?.missingCount || 0;
        refreshIndex();
        return list;
      })
      .finally(() => {
        list.loading = null;
      });
    return list.loading;
  }
  async function openList(list, j) {
    cancelLoading();
    beginFold(j);
    const ticket = selection;
    app.setAttribute('aria-busy', 'true');
    try {
      await loadList(list);
      if (destroyed || ticket !== selection) return;
      if (!list.tracks.length) {
        notice(list.missing ? '歌单曲目暂时无法读取，请重试' : '歌单中暂无歌曲');
        return;
      }
      await depart(j);
      if (destroyed || ticket !== selection) return;
      if (!queue.tracks.length) cue = list;
      updateCover();
      showList(list);
    } catch {
      if (!destroyed && ticket === selection) notice('读取歌单失败，请重新打开');
    } finally {
      if (ticket === selection) cancelLoading();
    }
  }
  function setLibrary() {
    const online = connected() ? props.online || [] : [];
    lists = [
      ...online.map((pl) => ({
        id: 'cloud:' + pl.id,
        cloud: pl.id,
        name: pl.name,
        art: artwork(pl.cover),
        tracks: [],
        liked: pl.specialType === 5,
      })),
      ...(props.local || []).map((pl) => ({
        id: 'local:' + pl.id,
        name: pl.name,
        art: artwork(pl.cover || pl.tracks?.[0]?.cover),
        tracks: (pl.tracks || []).map(asTrack),
      })),
    ];
    const first = lists.find((l) => l.liked) || lists[0];
    cue = null;
    if (!first || props.loading || pendingPlace?.active.list || pendingPlace?.back?.list) return;
    // Cue a real song for a fresh session. Do not resolve an audio URL or start playing.
    if (!queue.tracks.length || (!song().art && !window.animeBox.music.trackInfo))
      loadList(first)
        .then((list) => {
          if (destroyed || !lists.includes(list)) return;
          if (!queue.tracks.length && !cue && list.tracks.length) cue = list;
          updateCover();
          project();
          if (mode === 'shelf' && tab === 1) rebuild();
        })
        .catch(() => {
          /* Opening the playlist retries the request. */
        });
  }

  function notice(s, ms = 2000) {
    clearTimeout(toastTimer);
    $('#message').textContent = s;
    $('#message').hidden = false;
    toastTimer = setTimeout(() => ($('#message').hidden = true), ms);
  }
  function viewState() {
    return { mode, tab, collection, queueMode, aim, mark };
  }
  function savePlace() {
    if (!started || destroyed || pendingPlace || props.loading) return;
    rememberView();
    // Return from a private find operation to its origin without saving the query.
    const visible = searchOrigin || viewState();
    place.current = {
      active:savePosition(visible, lists),
      back:visible.queueMode ? savePosition(saved, lists) : null,
      tabs:[...tabs], tops:[...tops], focused:immersed, lyrics:reading || resumeLyrics,
    };
  }
  function restorePlace() {
    const point = pendingPlace;
    if (!point || props.loading || props.queueReady === false || destroyed || suspended) return;
    const source = point.active.list || point.back?.list;
    const list = source && lists.find(p => p.id === source);
    if (list?.cloud && !list.tracks.length && restoringList !== list) {
      restoringList = list;
      loadList(list).catch(() => {
        if (!destroyed && pendingPlace === point && lists.includes(list)) notice('歌单读取失败，请重新打开');
      }).then(() => {
        if (pendingPlace === point && lists.includes(list)) restorePlace();
      });
      return;
    }
    if (list?.loading) return;
    pendingPlace = null;
    Object.assign(tabs, point.tabs);
    Object.assign(tops, point.tops);
    const library = {lists, albums, liked, queue};
    saved = findPosition(point.back, library);
    const target = findPosition(point.active, library) || saved;
    if (target) {
      if (target === saved) saved = null;
      if (!queue.tracks.length && target.mode === 'tracks') cue = target.collection;
      const sourceList = target.queueMode ? saved : target;
      const tracks = sourceList?.collection.tracks;
      if (sourceList?.mode === 'tracks' && tracks.length === queue.tracks.length &&
          tracks.every((song, i) => trackKey(song) === trackKey(queue.tracks[i]))) {
        queue.id = sourceList.collection.id;
      }
      restore(target);
      updateCover();
    } else shelf(point.active.tab);
    if (point.focused || props.startFocused) focusMode(true);
    if (point.lyrics && immersed && !reading) {
      if (lyricData.length) toggleLines();
      else resumeLyrics = !props.resolved || !!props.resolved.awaitingPlay;
    }
  }
  function restore(v) {
    if (!v) return;
    ({ mode, tab, collection, queueMode, aim, mark } = v);
    scroll = aim;
    rebuild();
  }
  function rememberView() {
    if (mode === 'shelf') {
      tabs[tab] = mark;
      tops[tab] = Math.round(aim);
    }
    if (mode === 'tracks' && !queueMode && collection.tracks.length)
      memories.set(collection.id, mod(Math.round(aim), collection.tracks.length));
  }
  function updatePosition() {
    const b = $('#trackFind');
    const withheld = collection.missing ? ' · ' + collection.missing + ' 首未载入' : '';
    const label = (mark + 1) + ' / ' + content.length + withheld;
    if (b.textContent !== label) b.textContent = label;
  }
  function shelf(which = tab) {
    rememberDial();
    rememberView();
    searchOrigin = scope = null;
    mode = 'shelf';
    queueMode = false;
    tab = which;
    scroll = aim = tops[tab];
    mark = tabs[tab];
    saved = null;
    rebuild(true);
  }
  function showList(p, j, asQueue = false) {
    if (!p.tracks.length) {
      notice(asQueue ? '播放队列为空' : '歌单为空');
      return;
    }
    rememberView();
    searchOrigin = scope = null;
    mode = 'tracks';
    queueMode = asQueue;
    collection = p;
    const n = p.tracks.length;
    aim = scroll = mark = clip(j ?? memories.get(p.id) ?? (queue.id === p.id ? index : 0), 0, n - 1);
    rebuild(true);
  }
  function search(inList = mode === 'tracks') {
    if (immersed) focusMode(false);
    if (mode === 'search') {
      input.focus();
      input.select();
      return;
    }
    searchOrigin = viewState();
    scope = inList ? collection : null;
    input.value = '';
    mode = 'search';
    aim = scroll = mark = 0;
    rebuild();
    input.focus();
  }
  function exitSearch() {
    const old = searchOrigin;
    searchOrigin = scope = null;
    if (old) restore(old);
    else shelf(tab);
  }
  function cancelOrUp() {
    cancelLoading();
    if (immersed) {
      focusMode(false);
      return;
    }
    if (mode === 'search') {
      exitSearch();
      return;
    }
    if (queueMode && saved) {
      const back = saved;
      saved = null;
      restore(back);
      return;
    }
    if (mode !== 'shelf') shelf();
  }
  function normalized(s) {
    return s.toLowerCase().normalize('NFKC').replace(/\s+/g, '');
  }
  function results() {
    if (scope) {
      matches = findPositions(scope.tracks, input.value);
      return matches.map((j) => scope.tracks[j]);
    }
    const q = normalized(input.value);
    const bank = [...regular(), ...tracks, ...albums];
    return q
      ? bank.filter((t) => normalized([t.name, t.title, t.album, t.artist].join(' ')).includes(q))
      : regular();
  }
  function rebuild(anim = false) {
    cancelLoading();
    stopDial();
    drag = null;
    clearHover();
    app.dataset.mode = mode;
    if (immersed) updateReturnLabel();
    $('header').hidden = mode === 'search';
    $('#finder').hidden = mode !== 'search';
    $('#searchScope').hidden = searchOrigin?.mode !== 'tracks';
    $('#searchScope').textContent = scope ? '当前列表' : '曲库';
    input.placeholder = scope ? '歌名、歌手、专辑或 #序号' : '歌单或已载入的音乐';
    input.setAttribute('aria-label', scope ? '在当前列表中定位' : '搜索曲库');
    $('#path').hidden = mode !== 'tracks';
    $('#trackFind').hidden = mode !== 'tracks' || !collection.tracks.length;
    $('#tabs').hidden = mode === 'tracks';
    $('#path span').textContent = queueMode ? '播放队列' : collection.name;
    $('#path').title = (queueMode ? '播放队列' : collection.name) + ' · 返回上一级　Esc';
    const searchButton = $('[data-action="search"]');
    searchButton.title = mode === 'tracks' ? '定位歌曲　Ctrl+F' : '搜索曲库　/';
    searchButton.setAttribute('aria-label', searchButton.title);
    all('[data-tab]').forEach((b, j) => b.toggleAttribute('aria-current', tab === j));
    $('#queue').setAttribute('aria-pressed', String(mode === 'tracks' && queueMode));
    content = mode === 'tracks' ? collection.tracks : mode === 'search' ? results() : currentItems();
    if (mode === 'tracks' && content.length) updatePosition();
    $('#blank').hidden = content.length > 0;
    renderBlank();
    rows.replaceChildren();
    keyRows.clear();
    refreshLayout();
    if (anim && !suspended && !reduce.matches) unfold();
  }
  const circular = () => mode === 'tracks' && content.length >= 7;
  function fallbackLayout() {
    if (!H) return;
    const total = content.length;
    maxRows = mobile
      ? Math.max(5, Math.floor((H * 0.55) / 42))
      : Math.min(19, Math.max(7, Math.floor((H * 0.836) / 23)));
    const long = mode === 'tracks',
      shelfHeight = H * (mobile ? 0.556 : 0.838);
    spacing = long
      ? H * (mobile ? 0.091 : 0.117)
      : shelfHeight / (mode === 'shelf' && tab === 0 ? maxRows : Math.min(maxRows, mobile ? 9 : 14));
    if (!long && !(mode === 'shelf' && tab === 0)) maxRows = Math.min(maxRows, mobile ? 9 : 14);
    const max = Math.max(0, total - (long ? 1 : maxRows));
    if (!circular()) {
      aim = clip(aim, 0, max);
      scroll = clip(scroll, 0, max);
    }
    mark = clip(mark, 0, Math.max(0, total - 1));
    paintRows();
  }
  const keyRows = new Map();
  const active = (t) =>
    !!queue.tracks.length && (t.tracks ? queue.id === t.id : trackKey(song()) === trackKey(t));
  const bars = '<span class="playingIcon" aria-label="正在播放"><i></i><i></i><i></i></span>';
  function describe(track) {
    if (track?.id) props.onExplore?.({kind:'track',track});
  }
  function drawCredits(node, track, album = false) {
    node.replaceChildren();
    if (!track) return;
    const names = credits(track);
    const link = (label, target, cls) => {
      const b = document.createElement('button');
      b.className = cls;
      b.title = label;
      b.textContent = label;
      b.onclick = event => {
        event.stopPropagation();
        props.onExplore?.(target);
      };
      node.append(b);
    };
    names.slice(0,2).forEach(({id,name},i) => {
      if (i) node.append(' / ');
      link(name, {kind:'artist',id,name}, 'byline');
    });
    if (names.length>2) link('+'+(names.length-2),{kind:'track',track},'byline more');
    if (album && track.album) {
      if (names.length) node.append(' · ');
      link(track.album,{kind:'album',id:track.albumId,name:track.album},'byline album');
    }
  }
  function makeRow(j) {
    const t = content[j],
      b = document.createElement('div'),
      songRow = !t.tracks;
    b.className = 'item';
    b.dataset.id = j;
    b.tabIndex = 0;
    b.setAttribute('role', 'button');
    const txt = t.name || t.title;
    const durationLabel = songRow && t.dur ? ' · ' + time(t.dur) : '';
    b.setAttribute('aria-label', txt + (songRow ? ' · ' + t.artist : '') + durationLabel);
    b.toggleAttribute('data-active', active(t));
    const extra = songRow && (mode === 'tracks' || mode === 'search');
    const full = mode === 'tracks' && songRow;
    b.innerHTML =
      '<div class="thumb"><img alt="" draggable="false"></div>' +
      '<div class="copy"><b>' +
      esc(txt) +
      '</b>' +
      (extra ? '<small>' + esc(t.artist) + '</small>' : '') +
      '</div>' +
      '<div class="end">' +
      (active(t) ? bars : full ? svg('Play') : t.tracks || scope ? svg('ChevronRight') : svg('Play')) +
      (full
        ? '<button data-next="' +
          j +
          '" title="下一首播放" aria-label="下一首播放">' +
          svg('ListPlus') +
          '</button>'
        : '') +
      '</div>';
    const img = b.querySelector('img');
    // A find-by-number operation can replace the whole search grid before
    // the first paint. Do not start downloads for those discarded rows.
    if (mode === 'search') img.loading='lazy';
    img.onload = () => {
      if (destroyed || suspended || !img.isConnected || !t.art || img.src === placeholder) return;
      if (surfaces.get(t.art)?.fallback && targets().some(item=>item.id===t.art)) project();
    };
    loadImage(img, t.art, full ? 400 : 160);
    b.addEventListener('pointerenter', () => {
      const el = b.querySelector('.copy b'),
        sub = b.querySelector('.copy small');
      if (
        (full && durationLabel) ||
        el.scrollHeight > el.clientHeight + 2 ||
        el.scrollWidth > el.clientWidth + 1 ||
        (sub && sub.scrollWidth > sub.clientWidth + 1)
      )
        b.title = b.getAttribute('aria-label');
      else b.removeAttribute('title');
    });
    if (extra) drawCredits(b.querySelector('small'),t.raw);
    b.addEventListener('contextmenu', e => {
      if (!props.onExplore) return;
      e.preventDefault();
      if (songRow) describe(t.raw);
      else if (t.cloud) props.onExplore({kind:'playlist',id:t.cloud,name:t.name});
      else if (t.id.startsWith('album:')) props.onExplore({kind:'album',id:t.albumId,name:t.name});
      else props.onExplore({kind:'collections'});
    });
    b.addEventListener('focus', () => {
      if (mode !== 'tracks' && !drag) {
        mark = j;
        paintRows();
      }
    });
    b.addEventListener('pointermove', (e) => {
      if (drag || e.pointerType === 'touch' || mode === 'tracks' || mark === j) return;
      mark = j;
      paintRows();
    });
    b.addEventListener('keydown', (e) => {
      if (e.target === b && (e.key === 'Enter' || e.key === ' ')) {
        e.stopPropagation();
        e.preventDefault();
        choose(j);
      }
    });
    rows.append(b);
    keyRows.set(j, b);
    return b;
  }
  function fallbackRows() {
    const trackMode = mode === 'tracks',
      n = content.length;
    const circle = circular();
    const first = circle
      ? Math.round(scroll) - 3
      : trackMode
        ? Math.max(0, Math.floor(scroll) - 3)
        : Math.max(0, Math.floor(scroll));
    const last = circle
      ? first + 7
      : trackMode
        ? Math.min(n, Math.ceil(scroll) + 4)
        : Math.min(n, Math.ceil(scroll + maxRows));
    const origin = rotor.offsetTop + (mobile ? H * 0.32 : 0);
    const mid = H * (mobile ? 0.68 : 0.526),
      y0 = H * (mobile ? 0.397 : 0.112) + spacing * 0.5;
    const list = [];
    let selected;
    if (trackMode) mark = circle ? mod(Math.round(scroll), n) : clip(Math.round(scroll), 0, n - 1);
    const shown = new Set();
    for (let i = first; i < last; i++) shown.add(circle ? mod(i, n) : i);
    for (const [k, el] of keyRows) {
      if (!shown.has(k)) {
        el.remove();
        keyRows.delete(k);
      }
    }
    for (let i = first; i < last; i++) {
      const j = circle ? mod(i, n) : i;
      const d = i - scroll,
        f = Math.abs(d),
        chosen = j === mark;
      const b = keyRows.get(j) || makeRow(j);
      let y = trackMode ? mid + spacing * d : y0 + spacing * d;
      let opacity = 1;
      if (trackMode) opacity = clip((3.58 - f) * 1.24, 0.001, 1) * clip(1.13 - 0.183 * f, 0.46, 1);
      else opacity = Math.min(1, d + 1, maxRows - d);
      const axisPoint = axis(0, y);
      const x = mobile ? W * 0.063 : axisPoint.x + W * (trackMode ? 0.052 : 0.046);
      const s = trackMode ? Math.max(0.78, 1 - 0.09 * f) : 1;
      let h = spacing * (trackMode ? 0.925 - 0.117 * Math.min(2.5, f) : 1);
      const right = W * (mobile ? 0.055 : 0.04);
      const angle = mobile || !trackMode ? 0 : Math.asin(axisPoint.ay) * 0.11;
      b.style.left = x - (mobile ? 0 : 0.4 * W) + 'px';
      b.style.top = y - origin + 'px';
      b.style.width = W - x - right - 1 + 'px';
      b.style.setProperty('--height', h + 'px');
      b.style.transform = 'translateY(-50%) rotate(' + angle + 'rad)';
      b.style.opacity = opacity;
      b.toggleAttribute('data-lit', chosen);
      b.style.pointerEvents = opacity < 0.1 ? 'none' : 'auto';
      const k = { j, y };
      list.push(k);
      if (chosen) selected = k;
    }
    if (trackMode && selected) selected = { ...selected, y: mid };
    drawRail(list, spacing, selected);
  }
  function choose(j) {
    const v = content[j];
    if (!v) return;

    if (v.tracks) {
      if (mode === 'shelf') mark = j;
      if (v.id.startsWith('album:') && props.onExplore) {
        props.onExplore({kind:'album',id:v.albumId,name:v.name});
        return;
      }
      if (mode === 'search') {
        saved = null;
        tab = albums.includes(v) ? 1 : 0;
      }
      openList(v, j);
      return;
    }
    if (mode === 'shelf' && tab === 2) {
      const f = { id: 'likes', name: '喜欢', tracks: favorites(), art: v.art };
      playFrom(f, j);
      return;
    }
    if (mode === 'search') {
      if (scope) {
        const at = matches[j];
        const back = searchOrigin;
        searchOrigin = scope = null;
        restore({ ...back, mark: at, aim: at });
        rotor.focus({ preventScroll: true });
        return;
      }
      const p = regular().find((a) => a.tracks.includes(v));
      if (p) {
        saved = null;
        tab = 0;
        playFrom(p, p.tracks.indexOf(v));
      } else playFrom({ id: 'results', name: '搜索结果', tracks: [v] }, 0);
      return;
    }
    if (queueMode && j === index) {
      setPlay(!running);
      return;
    }
    playFrom(collection, j);
  }
  function moveTo(n, instant = false) {
    const track = mode === 'tracks',
      max = track ? Math.max(0, content.length - 1) : gridLimit();
    aim = circular() ? n : clip(track ? n : Math.round(n / columns) * columns, 0, max);
    if (instant || reduce.matches) {
      stopDial(reduce.matches && !instant);
      scroll = aim;
      paintRows();
      return;
    }
    if (!frame) {
      when = performance.now();
      frame = requestAnimationFrame(moveFrame);
    }
  }
  function defaultMoveFrame(now) {
    frame = 0;
    const dt = clip(now - when, 1, 55);
    when = now;
    scroll = mix(scroll, aim, 1 - Math.exp(-dt / (drag ? 34 : 90)));
    if (Math.abs(aim - scroll) < 0.001) scroll = aim;
    if (mode === 'tracks') ripple(clip(aim - scroll, -1, 1));
    paintRows();
    if (scroll !== aim) frame = requestAnimationFrame(moveFrame);
  }
  function shift(d) {
    if (mode === 'tracks' && entrances.size) stopDial();
    if (mode === 'tracks') {
      browseDial();
      if (velocity * d < 0) velocity *= 0.22;
      moveTo(Math.round(aim) + d);
    } else {
      mark = clip(mark + d, 0, Math.max(0, content.length - 1));
      if (mark < aim) moveTo(Math.floor(mark / columns) * columns);
      else if (mark > aim + maxRows - 1) moveTo(Math.ceil((mark - maxRows + 1) / columns) * columns);
      paintRows();
    }
  }

  function updateCover() {
    if (suspended) {
      coverPending = true;
      return;
    }
    coverPending = false;
    const t = song();
    $('#song strong').textContent = t.title;
    drawCredits($('#song .credits'),t.raw,true);
    $('#trackMore').disabled = !t.raw;
    const quality = props.resolved?.ok
      ? [props.resolved.format, props.resolved.br ? props.resolved.br + ' kbps' : '']
          .filter(Boolean)
          .join(' · ')
      : '';
    $('#song').title = [t.title, t.artist, quality].filter(Boolean).join(' · ');
    $('#like').disabled = !t.raw;
    slider.disabled = !props.resolved?.playUrl;
    $('#toggle').disabled = queue.tracks.length > 0 && !props.resolved;
    $('#like').setAttribute('aria-pressed', String(chosen.has(trackKey(t))));
    const arrive = () => {
      if (destroyed || song() !== t || !cover.naturalWidth) return;
      if (suspended) {
        coverPending = true;
        return;
      }
      $('#sleeve').style.setProperty(
        '--native',
        Math.floor(cover.naturalWidth / Math.max(devicePixelRatio || 1, 1)) + 'px',
      );
      sample(cover);
      project();
    };
    cover.onload = arrive;
    if (cover.dataset.art !== String(t.art)) {
      cover.dataset.art = t.art;
      loadImage(cover, t.art, 800);
    } else if (cover.complete) arrive();
    initLines();
    tickUI();
    setOrder(order, false);
    drawVolume();
    fitCaption();
  }
  function tickUI() {
    const p = song().dur ? clip(elapsed / song().dur, 0, 1) : 0;
    $('#elapsed').textContent = time(elapsed);
    $('#duration').textContent = time(song().dur);
    slider.value = Math.round(clip(p, 0, 1) * 10000);
    slider.style.setProperty('--pct', p * 100 + '%');
    slider.setAttribute('aria-valuetext', time(elapsed));
    if (reading) score.follow(currentLine(), elapsed + lyricOffset / 1000, song().dur);
    progressPaint(p);
  }
  function displayPlay() {
    const b = $('#toggle');
    b.setAttribute('aria-label', running ? '暂停' : '播放');
    b.title = (running ? '暂停' : '播放') + '　Space';
    b.innerHTML = running
      ? '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="5" height="18" rx="1.4"/><rect x="14" y="3" width="5" height="18" rx="1.4"/></svg>'
      : svg('Play');
    root.classList.toggle('running', running);
    awaken();
    fadeTimer();
  }

  // User gestures delegate to the owning window. Browsing never starts a stream.
  const command = (action, value) => props.transport.dispatch(action, value);
  const turnTo = (j) =>
    moveTo(circular() ? j + Math.round((scroll - j) / content.length) * content.length : j);
  function playFrom(p, j) {
    const t = p.tracks[j];
    if (!t) return;
    if (t.raw.unavailable) return notice('本地文件不可用，请重新导入');
    if (t.raw.requiresSearch) return props.onSearch([t.title, t.artist].join(' '));
    if (queue.tracks.length && queue.id === p.id && j === index && trackKey(song()) === trackKey(t)) {
      command('toggle');
    } else {
      const playable = p.tracks.filter((s) => !s.raw.requiresSearch && !s.raw.unavailable);
      const at = playable.indexOf(t);
      prepareLift(t, j);
      requested = { id: p.id, key: trackKey(t), t };
      props.onPlay(
        t.raw,
        playable.map((s) => s.raw),
        at,
      );
    }
    if (mode === 'tracks' && collection === p) turnTo(j);
    else if (mode === 'search' || tab === 2) showList(p, j);
  }
  function setPlay() {
    if (queue.tracks.length) return command('toggle');
    if (cue) return playFrom(cue, 0);
    if (!connected() && !lists.length) return props.onLogin();
    notice('请先选择歌曲');
  }
  function next(d) {
    if (queue.tracks.length) command(d === 1 ? 'next' : 'prev');
    else if (cue) playFrom(cue, mod(d, cue.tracks.length));
    else notice('播放队列为空');
  }
  function addNext(j) {
    const t = content[j];
    if (!t?.raw) return;
    if (t.raw.unavailable) return notice('本地文件不可用，请重新导入');
    if (t.raw.requiresSearch) return props.onSearch(t.title + ' ' + t.artist);
    props.onNext(t.raw);
    notice('已加入下一首', 1200);
  }
  function seekTo(n) {
    if (!props.resolved?.playUrl || !song().dur) {
      tickUI();
      return;
    }
    command('seek', clip(n, 0, song().dur));
  }
  function setVolume(n) {
    volume = clip(n, 0, 100);
    drawVolume();
    command('volume', volume / 100);
  }
  function heart() {
    const t = song();
    if (!t.raw) return;
    const { title, artist, album, cover, id, vipOnly, provider, sourceId, sourceName } = t.raw;
    props.onFavorite({
      key: trackKey(t),
      artists:t.raw.artists, albumId:t.raw.albumId, mvId:t.raw.mvId, durationSec:t.dur,
      mediaType: 'music',
      title,
      artist,
      album,
      cover:isLocalSong(t.raw) ? '' : cover,
      id,
      vipOnly,
      provider,
      sourceId,
      sourceName,
      category: 'music',
    });
  }
  function restoreInfo() {
    const t = queue.tracks[index];
    if (
      !t ||
      props.loading ||
      !props.resolved?.awaitingPlay ||
      t.infoRequest ||
      !window.animeBox.music.trackInfo
    )
      return;
    const read = isLocalSong(t.raw)
      ? window.animeBox.localMusic.resolve(t.id)
      : window.animeBox.music.trackInfo({ id: t.id, provider: t.raw.provider, sourceId: t.sourceId });
    t.infoRequest = read
      .then((info) => {
        if (destroyed || !info || song() !== t || !props.resolved?.awaitingPlay) return;
        t.info = info;
        if (info.artists?.length || info.albumId) {
          t.raw = {...t.raw, artists:info.artists?.length ? info.artists : t.raw.artists,
            albumId:info.albumId || t.raw.albumId};
        }
        t.art = artwork(info.cover) || t.art;
        updateCover();
        project();
        syncQueueCovers();
      })
      .catch(() => {})
      .finally(() => {
        t.infoReady = true;
      });
  }

  function initLines() {
    const data = props.resolved?.awaitingPlay ? song().info : props.resolved;
    const src = data?.lyric,
      translation = data?.tlyric;
    if (src === lyricSource && translation === lyricTranslation) return;
    lyricSource = src;
    lyricTranslation = translation;
    lyricData = parseLrc(src, translation);
    if (resumeLyrics && immersed && lyricData.length) {
      resumeLyrics = false;
      toggleLines();
      return;
    }
    if (!reading) return;
    if (!lyricData.length) {
      if (!props.resolved) {
        score.clear();
        return;
      }
      hideLines();
      notice('暂无同步歌词');
      return;
    }
    score.load(lyricData, currentLine());
  }
  let lyricOffset = 0, roaming = false, radioError = '';
  function currentLine() {
    return lyricIndex(lyricData, elapsed, lyricOffset);
  }
  function receive(state) {
    if (!state || destroyed) return;
    lyricOffset = state.lyricOffset || 0;
    const nextOrder = ['list', 'one', 'shuffle'].indexOf(state.loopMode);
    const activeRadio = !!state.radioActive;
    if (state.radioError && state.radioError!==radioError) notice(state.radioError,3500);
    if ((nextOrder>=0 && order!==nextOrder) || roaming!==activeRadio || radioError!==(state.radioError||'')) {
      roaming=activeRadio;
      radioError=state.radioError||'';
      setOrder(nextOrder>=0?nextOrder:order,false);
    }
    const level = state.muted ? 0 : Math.round(state.volume * 100);
    if (state.volume > 0) lastGain = Math.max(1, Math.round(state.volume * 100));
    if (Number.isFinite(level) && level !== volume) {
      volume = level;
      drawVolume();
    }
    const sleep = $('#sleep'),
      remaining = state.sleepRemainingSec;
    const label = remaining ? '定时关闭 · ' + Math.ceil(remaining / 60) + ' 分钟' : '定时关闭';
    if (sleep.title !== label) {
      sleep.title = label;
      sleep.dataset.remaining = remaining ? Math.ceil(remaining / 60) + '′' : '';
      sleep.setAttribute('aria-label', label);
      sleep.setAttribute('aria-pressed', String(!!remaining));
    }
    if (!queue.tracks.length || String(state.id) !== String(song().id)) return;
    const playing = !!state.playing && !!props.resolved?.playUrl;
    if (playing !== running) {
      running = playing;
      displayPlay();
    }
    elapsed = state.time || 0;
    lastTimeUpdate = performance.now();
    if (state.duration > 0) song().dur = state.duration;
    tickUI();
  }

  function setOrder(i, announce = true) {
    order = i;
    const b = $('#order');
    b.innerHTML = roaming ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="2"/><path d="M8 7a6.5 6.5 0 0 0 0 10m8-10a6.5 6.5 0 0 1 0 10M5 4a10 10 0 0 0 0 16m14-16a10 10 0 0 1 0 16"/></svg>' : svg(['Repeat', 'Repeat1', 'Shuffle'][order]);
    b.title = roaming ? (radioError || '私人漫游 · 管理') : ['列表循环', '单曲循环', '随机播放'][order];
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', String(roaming || i !== 0));
    if (announce) notice(b.title, 1100);
  }
  function drawVolume() {
    deck.volume(volume);
  }
  function browseLines(d) {
    if (reading) score.shift(d);
  }
  function hideLines() {
    resumeLyrics = false;
    reading = false;
    score.clear();
    lyrics.hidden = true;
    $('#catch').hidden = true;
    app.classList.remove('reading');
    $('#lyricButton').setAttribute('aria-pressed', 'false');
    $('#lyricButton').title = '歌词　L';
    $('#lyricButton').setAttribute('aria-label', '歌词');
    awaken();
  }
  function toggleLines() {
    if (reading) {
      focusMode(false);
      return;
    }
    const target = song();
    if (props.resolved?.awaitingPlay && target.infoRequest && !target.infoReady) {
      target.infoRequest.then(() => {
        if (!destroyed && song() === target && !reading) toggleLines();
      });
      return;
    }
    if (!lyricData.length) {
      notice(queue.tracks.length ? '暂无同步歌词' : '播放后可查看歌词');
      return;
    }
    if (!immersed) focusMode(true);
    reading = true;
    lyrics.hidden = false;
    app.classList.add('reading');
    fitCaption();
    $('#lyricButton').setAttribute('aria-pressed', 'true');
    $('#lyricButton').title = '返回列表　L';
    $('#lyricButton').setAttribute('aria-label', '返回列表');
    score.load(lyricData, currentLine());
    score.follow(currentLine(), elapsed, song().dur);
    awaken();
  }
  function fadeTimer() {
    app.classList.remove('idle');
    clearTimeout(autoHidden);
    if (immersed && running)
      autoHidden = setTimeout(() => {
        if (
          !$('#unit button:hover,#position:hover,#lyricButton:hover,#screen:hover,#immersive:hover') &&
          !$('#deck:hover')
        )
          app.classList.add('idle');
      }, 3600);
  }
  function updateReturnLabel() {
    $('#listenBack span').textContent = mode === 'tracks' ? (queueMode ? '返回队列' : '返回选曲')
      : mode === 'search' ? '返回搜索' : ['返回歌单', '返回专辑', '返回喜欢'][tab];
  }
  function focusMode(on) {
    if (on === immersed) return;
    clearHover();
    if (on && isAcross()) {
      stopDial();
      scroll = aim = Math.round(scroll);
      paintRows();
    }
    immersed = on;
    if (!on) {
      hideLines();
      if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
    }
    app.classList.toggle('listening', on);
    project();
    fitCaption();
    $('#browse').inert = on;
    $('#listenBack').hidden = !on;
    if (on) updateReturnLabel();
    $('#sleeve').inert = on;
    deck.reset();
    $('#immersive').setAttribute('aria-label', on ? '返回播放器' : '沉浸聆听');
    $('#immersive').title = on ? '返回播放器　Esc' : '沉浸聆听　F';
    awaken();
    fadeTimer();
  }
  function showQueue() {
    const origin = searchOrigin || viewState();
    if (!origin.queueMode) saved = origin;
    showList(queue, index, true);
  }
  function locate() {
    if (immersed) focusMode(false);
    if (queue.tracks.length) showQueue();
    else if (cue) showList(cue, 0);
  }
  const actions = {
    details: () => describe(song().raw),
    sound: () => props.onExplore?.({kind:'sound'}),
    recent: () => props.onExplore?.({kind:'recent'}),
    up: cancelOrUp,
    focus: () => focusMode(!immersed),
    lyrics: toggleLines,
    sync: () => score.sync(),
    order: () => roaming ? props.onExplore?.({kind:'radio'}) : command('order'),
    toggle: () => setPlay(!running),
    prev: () => next(-1),
    next: () => next(1),
    like: heart,
    queue: () => {
      if (immersed) focusMode(false);
      if (mode === 'tracks' && queueMode) {
        cancelOrUp();
        return;
      }
      if (!queue.tracks.length) {
        notice('播放队列为空');
        return;
      }
      showQueue();
    },
    mute: () => (props.transport.snapshot()?.volume === 0 ? setVolume(lastGain) : command('mute')),
    sleep: () => command('sleep'),
    search: () => search(),
    find: () => search(true),
    scope: () => {
      if (searchOrigin?.mode !== 'tracks') return;
      scope = scope ? null : searchOrigin.collection;
      mark = aim = scroll = 0;
      rebuild();
      input.focus();
    },
    cancel: exitSearch,
    locate,
    manage: () => props.onPage('library'),
    account: () => (connected() ? props.onPage('library') : props.onLogin()),
    login: () => props.onLogin(),
    refresh: () => props.refresh(),
    discover: () => props.onPage('discover'),
    online: () => props.onSearch(input.value),
    official: () => isLocalSong(song().raw) ? props.onExplore?.({kind:'local'}) : props.onOfficial(song().raw),
  };
  app.addEventListener('click', (e) => {
    if (e.detail && performance.now() < didDrag && e.target.closest('.item')) return;
    const tag = e.target.closest('button');
    if (tag) {
      const d = tag.dataset;
      if (pendingRow && ['focus', 'lyrics', 'locate', 'account', 'manage', 'queue'].includes(d.action))
        cancelLoading();
      if (d.tab != null) {
        glideTab(+d.tab);
        shelf(+d.tab);
        return;
      }
      if (d.next != null) {
        addNext(+d.next);
        return;
      }
      if (d.action) actions[d.action]();
      return;
    }
    if (e.target.id === 'song') return locate();
    const b = e.target.closest('.item');
    if (b) choose(+b.dataset.id);
  });
  $('#song').addEventListener('contextmenu', event => {
    event.preventDefault();
    describe(song().raw);
  });
  $('#queue').addEventListener('contextmenu', event => {
    event.preventDefault();
    props.onExplore?.({kind:'queue'});
  });
  slider.oninput = (e) => seekTo((+slider.value / 10000) * song().dur);
  $('#gain').oninput = (e) => setVolume(+e.target.value);
  input.oninput = () => {
    mark = scroll = aim = 0;
    rebuild();
  };
  input.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      exitSearch();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (content.length) choose(mark);
      else if (!scope && input.value.trim()) props.onSearch(input.value);
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      shift(e.key === 'ArrowUp' ? -1 : 1);
    }
  };
  let lastWheel = 0;
  app.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const now = performance.now(),
        dir = Math.sign(Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX);
      if (!dir) return;
      if (e.target.closest('#volume')) {
        setVolume(clip(volume - dir * 4, 0, 100));
        return;
      }
      if (now - lastWheel < 88) return;
      lastWheel = now;
      if (immersed) {
        if (reading) browseLines(dir);
        else seekTo(elapsed + dir * 4);
        return;
      }
      if (mode === 'tracks' || content.length <= maxRows) shift(dir);
      else moveTo(Math.round(aim) + dir * (mobile ? 2 : Math.max(2, columns)));
    },
    { passive: false },
  );
  rotor.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    if (mode === 'tracks' && entrances.size) stopDial();
    drag = {
      id: e.pointerId,
      y: coord(e),
      start: scroll,
      last: coord(e),
      t: performance.now(),
      velocity: 0,
      held: false,
      sel: mark,
      pitch: spacing,
    };
  });
  listen(window, 'pointermove', (e) => {
    if (suspended) return;
    if (immersed) fadeTimer();
    if (!drag || e.pointerId !== drag.id) return;
    const t = performance.now(),
      dy = drag.y - coord(e);
    if (!drag.held && Math.abs(dy) < 6) return;
    if (!drag.held) {
      if (pendingRow) cancelLoading();
      if (isAcross()) startPull();
      drag.held = true;
      rotor.setPointerCapture(drag.id);
      rotor.style.cursor = 'grabbing';
    }
    drag.velocity = mix(drag.velocity, (drag.last - coord(e)) / Math.max(16, t - drag.t), 0.52);
    drag.last = coord(e);
    drag.t = t;
    if (mode !== 'tracks' && content.length <= maxRows) {
      mark = clip(drag.sel + Math.round(-dy / spacing), 0, content.length - 1);
      paintRows();
    } else if (isAcross()) pullIndex(drag.start + dy / drag.pitch);
    else moveTo(drag.start + dy * columns / spacing);
  });
  function finishDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.held) {
      didDrag = performance.now() + 180;
      rotor.style.cursor = '';
      const delta = performance.now() - drag.t > 120 ? 0 : clip(drag.velocity * 0.64, -1.2, 1.2);
      if (isAcross()) releaseIndex(delta);
      else moveTo(Math.round(aim + delta));
    }
    drag = null;
  }
  listen(window, 'pointerup', finishDrag);
  listen(window, 'pointercancel', finishDrag);
  listen(window, 'keydown', (e) => {
    if (suspended || !host.clientHeight) return;
    const target = e.composedPath()[0];
    if (immersed && !props.modal && !e.defaultPrevented && e.key === 'Escape' &&
        (surface.contains(target) || target === document.body || target === document.documentElement)) {
      pendingPlace = null;
      e.preventDefault();
      focusMode(false);
      return;
    }
    if (
      props.modal ||
      e.defaultPrevented ||
      target === input ||
      target.isContentEditable ||
      target.matches?.('input,textarea,select')
    )
      return;
    if (
      !host.matches(':focus-within') &&
      !['BODY', 'HTML'].includes(target.tagName) &&
      !target.closest?.('header')
    )
      return;
    if (!e.altKey && !e.shiftKey && !e.isComposing && (e.ctrlKey || e.metaKey)) {
      const key=e.key.toLowerCase();
      const panel={j:'queue',e:'sound',o:'local'}[key];
      if (panel || ['arrowup','arrowdown','arrowleft','arrowright'].includes(key)) {
        e.preventDefault();
        if (panel) {
          if(!e.repeat) props.onExplore?.({kind:panel});
        } else if (key==='arrowup' || key==='arrowdown') {
          setVolume(clip(volume+(key==='arrowup'?5:-5),0,100));
        } else if (!e.repeat) next(key==='arrowright'?1:-1);
        return;
      }
    }
    if (!e.altKey && !e.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      pendingPlace = null;
      e.preventDefault();
      search();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    pendingPlace = null;
    if (e.key === 'Escape') {
      cancelOrUp();
      return;
    }
    if (e.key === ' ' && !target.closest?.('button,.item')) {
      e.preventDefault();
      setPlay(!running);
      return;
    }
    if (e.key === 'Enter' && !target.closest?.('button,.item') && !immersed) {
      choose(mark);
      return;
    }
    if (e.key.toLowerCase() === 'f') {
      if (e.shiftKey) full();
      else focusMode(!immersed);
      return;
    }
    if (e.key === 'l' || e.key === 'L') {
      toggleLines();
      return;
    }
    if (!immersed && e.key === '/') {
      e.preventDefault();
      search();
      return;
    }
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const d = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1;
    if (!immersed && isAcross() && ['ArrowLeft', 'ArrowRight'].includes(e.key)) shift(d);
    else if (!immersed && !isAcross() && !mobile) {
      shift(['ArrowUp', 'ArrowDown'].includes(e.key) ? columns * d : d);
      return;
    } else if (['ArrowLeft', 'ArrowRight'].includes(e.key)) seekTo(elapsed + d * 5);
    else if (immersed) {
      if (reading) browseLines(d);
      else next(d);
    } else shift(d);
  });
  let scrub = null;
  app.addEventListener('pointerdown', (e) => {
    if (!immersed || reading || e.button || e.target.closest('button,input,#playing,#deck')) return;
    scrub = { id: e.pointerId, x: e.clientX, at: elapsed, track: song(), moved: false };
    app.setPointerCapture(e.pointerId);
    app.classList.add('pulling');
    fadeTimer();
  });
  function pull(e) {
    if (!scrub || e.pointerId !== scrub.id || !immersed || scrub.track !== song()) return;
    const dx = e.clientX - scrub.x;
    if (Math.abs(dx) < 4 && !scrub.moved) return;
    scrub.moved = true;
    seekTo(scrub.at + (dx / W) * song().dur);
  }
  app.addEventListener('pointermove', pull);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    app.addEventListener(event, (e) => {
      if (!scrub || scrub.id !== e.pointerId) return;
      if (event === 'pointerup') pull(e);
      app.classList.remove('pulling');
      scrub = null;
    });

  function syncQueueCovers() {
    if (!queueMode || mode !== 'tracks') return;
    for (const [i,row] of keyRows) {
      const t=content[i], img=row.querySelector('img');
      if (t?.art && img && img.dataset.art !== t.art) loadImage(img,t.art,400);
    }
  }

  function update(next, first = false) {
    if (destroyed || (!first && next === props)) return;
    const prev = props;
    const changedQueue = first || next.queue !== prev.queue || next.index !== prev.index;
    const sameRows = changedQueue && !first && next.index === prev.index &&
      next.queue?.length === queue.tracks.length && next.queue.every((track,i)=>{
        const before=queue.tracks[i];
        return trackKey(track)===trackKey(before) && track.title===before.title && (track.artist||'')===before.artist;
      });
    const changedLists =
      first ||
      next.online !== prev.online ||
      next.local !== prev.local ||
      next.loading !== prev.loading ||
      next.error !== prev.error;
    const changedLikes = first || next.favorites !== prev.favorites;
    const resolved = first || next.resolved !== prev.resolved;
    const old = song();
    if (!first && !pendingPlace && (next.online!==prev.online || next.local!==prev.local)) {
      // A collection can be edited while it is visible or behind the queue.
      // Rebind by playlist and song ID instead of retaining an obsolete array.
      const view = searchOrigin || viewState();
      const source = view.queueMode ? saved : view;
      if (source?.mode==='tracks' && /^(cloud|local):/.test(source.collection?.id)) {
        pendingPlace = {
          active:savePosition(view,lists),back:view.queueMode ? savePosition(saved,lists) : null,
          tabs:[...tabs], tops:[...tops], focused:immersed, lyrics:false,
        };
        saved = searchOrigin = scope = null;
        if (view.queueMode) {
          mode = 'tracks';
          collection = queue;
        } else {
          mode = 'shelf';
          collection = queue;
          scroll = mark = aim = 0;
        }
      }
    }
    props = next;
    if (changedQueue) {
      const known = new Map(queue.tracks.filter(t=>t.art).map(t=>[trackKey(t),t.art]));
      const entries = (props.queue || []).map((raw,i)=>{
        const entry = asTrack(raw);
        entry.art ||= known.get(trackKey(entry)) || '';
        // Keep the selected row and any in-flight lyric lookup when only
        // artwork arrives. Replacing the dial would move it to the playhead.
        return sameRows ? Object.assign(queue.tracks[i],entry) : entry;
      });
      index = props.index || 0;
      const t = entries[index],
        fromTap = t && requested?.key === trackKey(t);
      if (!first && !resuming && t && (fromTap || trackKey(t) !== trackKey(old))) swapSong(fromTap ? requested.t : t);
      if (fromTap) queue.id = requested.id;
      else if (!entries.length || !queue.tracks.length) queue.id = 'queue';
      requested = null;
      releaseLift();
      if (!sameRows) queue.tracks = entries;
      if (!t || trackKey(old) !== trackKey(t)) {
        running = false;
        elapsed = 0;
        displayPlay();
      }
    }
    if (changedLists) setLibrary();
    if (changedLikes) {
      liked = (props.favorites || []).filter((f) => f.mediaType === 'music').map(asTrack);
      chosen = new Set(liked.map(trackKey));
      $('#like').setAttribute('aria-pressed', String(chosen.has(trackKey(song()))));
    }
    if (changedQueue || changedLists || changedLikes) refreshIndex();
    if (changedLists) {
      const account = $('#account');
      account.title = connected()
        ? (props.account.profile?.nickname || '网易云账号') + ' · 管理歌单'
        : '登录网易云音乐';
      account.setAttribute('aria-label', account.title);
    }
    if (changedQueue || resolved || changedLists || coverPending) {
      if (queue.tracks.length && props.resolved?.cover)
        song().art = artwork(props.resolved.cover) || song().art;
      if (sameRows || !changedQueue) syncQueueCovers();
      const failure = $('#failure');
      failure.hidden = props.resolved?.ok !== false;
      failure.textContent = failure.hidden
        ? ''
        : (props.resolved.reason || '播放失败') + (isLocalSong(song().raw) ? '　·　本地音乐' : '　·　在网易云打开');
      updateCover();
      restoreInfo();
      project();
      receive(props.transport.snapshot());
    }
    if (changedQueue && !queue.tracks.length && queueMode) {
      if (immersed) focusMode(false);
      searchOrigin = scope = null;
      const parent = saved;
      saved = null;
      if (parent && !parent.queueMode && (parent.mode!=='tracks' || parent.collection.tracks.length)) restore(parent);
      else shelf();
    } else if (changedLists || ((changedLikes || changedQueue) && mode !== 'tracks')) rebuild();
    else if (changedQueue && !sameRows && mode === 'tracks') {
      if (queueMode) {
        collection = queue;
        content = queue.tracks;
      }
      rows.replaceChildren();
      keyRows.clear();
      const target = queueMode
        ? index
        : collection.tracks.findIndex((t) => trackKey(t) === trackKey(song()));
      if (resuming && queueMode) moveTo(index, true);
      else if (!resuming && (queueMode || queue.id === collection.id) && target >= 0) turnTo(target);
      paintRows();
    }
    if (props.startFocused && (first || resuming || !prev.startFocused)) focusMode(true);
    restorePlace();
  }
  const deck = createDeck(app, reduce);
  const score = createVerses(lyrics, $('#catch'), reduce, cueLine, (seconds) => {
    seconds = Math.max(0,seconds-lyricOffset/1000);
    if (props.resolved?.awaitingPlay && queue.tracks[index]) {
      props.onPlay(
        song().raw,
        queue.tracks.map((t) => t.raw),
        index,
        seconds,
      );
    } else seekTo(seconds);
  });
  const meter = createMeter($('#spectrum'), props.transport, reduce, awaken);
  let started = false, unsubscribe;
  // Keep this window's dial and decoded artwork. The audio owner continues
  // playing independently, so no timeline or spectrum work is needed offstage.
  function sync(next) {
    if (destroyed) return;
    if (next.active === false) {
      if (suspended) return;
      suspended = true;
      unsubscribe?.();
      unsubscribe = null;
      meter.setActive(false);
      score.setActive(false);
      cancelAnimationFrame(waveId);
      waveId = drive = W = H = 0;
      stopDial();
      stopFlight();
      finishFold();
      clearHover();
      scroll = aim = Math.round(aim);
      drag = scrub = lift = oldEntry = returnCard = null;
      rotor.style.cursor = '';
      app.classList.remove('pulling');
      clearTimeout(autoHidden);
      clearTimeout(toastTimer);
      $('#message').hidden = true;
      for (const animation of app.getAnimations({subtree:true})) {
        if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
      }
      return;
    }
    resuming = suspended;
    suspended = false;
    if (!started || resuming) resize();
    if (!started) displayPlay();
    update(next, !started);
    started = true;
    // subscribe() delivers the owner's latest snapshot synchronously. Only
    // measure the lyric strip once it knows which line should be visible.
    unsubscribe ??= next.transport.subscribe(receive);
    if (resuming) {
      score.setActive(true);
      meter.setActive(true);
      fadeTimer();
      resuming = false;
    }
  }
  prepare();
  sync(initial);
  const measure = new ResizeObserver(resize);
  measure.observe(host);
  const theme = new MutationObserver(syncTheme);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return {
    update:sync,
    savePlace,
    destroy() {
      savePlace();
      destroyed = true;
      cancelLoading();
      unsubscribe?.();
      score.destroy();
      meter.destroy();
      lifetime.abort();
      measure.disconnect();
      theme.disconnect();
      if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
      stopDial();
      stopFlight();
      clearHover();
      cancelAnimationFrame(waveId);
      for (const timer of [toastTimer, autoHidden]) clearTimeout(timer);
      for (const img of waiting.values()) img.onload = img.onerror = null;
      cover.onload = cover.onerror = null;
      for (const a of app.getAnimations({ subtree: true })) a.cancel();
      waiting.clear();
      surfaces.clear();
      surface.replaceChildren();
    },
  };
}
