const fs = require('node:fs');
const path = require('node:path');
const { builtins } = require('./modulePreferences.cjs');
const { songId, coverUrl } = require('./neteaseMedia.cjs');

const sizes = {
  video: [1100, 760], music: [1020, 740], platforms: [1120, 780],
  comic: [960, 780], novel: [900, 780],
};
const compact = { music: [480, 286], novel: [480, 730], comic: [570, 790], video: [672, 418] };
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
function validRect(r) {
  return r && ['width','height','x','y'].every(key => Number.isSafeInteger(r[key]) && Math.abs(r[key]) < 100000) &&
    r.width > 0 && r.height > 0;
}

// Queue edits never need a playable URL, authorization, or arbitrary provider data.
const localCandidate = track => track?.provider === 'local' || track?.sourceId === 'local' ||
  (typeof track?.id === 'string' && track.id.startsWith('local-'));
function queueTrack(track) {
  if (localCandidate(track)) {
    if (track.provider !== 'local' || track.sourceId !== 'local' || typeof track.id !== 'string' ||
        !/^local-[0-9a-f]{64}$/.test(track.id)) return null;
    const song = {id:track.id,provider:'local',sourceId:'local'};
    for (const key of ['title','artist','album']) {
      const label = typeof track[key] === 'string' ? track[key].trim().slice(0,180) : '';
      if (label && !/(?:\\|[a-z]:\/|^(?:\/|~\/)|(?:https?|file):\/\/|(?:^|\/)\.\.\/)/i.test(label)) song[key] = label;
    }
    song.title ||= '本地音乐';
    if (typeof track.cover === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/local-art\/[a-f0-9]{48}$/.test(track.cover)) {
      song.cover = track.cover;
    }
    if (Number.isFinite(track.durationSec)) song.durationSec = track.durationSec;
    if (track.queuedNext === true) song.queuedNext = true;
    if (track.unavailable === true) song.unavailable = true;
    return song;
  }
  const id = songId(track);
  if (!id || typeof track.title !== 'string' || !track.title.trim()) return null;
  const song = {id, title:track.title.slice(0,180)};
  for (const field of ['artist','album','sourceId','provider']) {
    if (typeof track[field] === 'string') song[field] = track[field].slice(0,180);
  }
  for (const field of ['cover','rawCover']) {
    if (typeof track[field] === 'string' && track[field].length <= 2048 && coverUrl(track[field])) {
      song[field] = track[field];
    }
  }
  for (const field of ['albumId','mvId']) {
    const value = track[field];
    if (typeof value === 'string' || Number.isSafeInteger(value)) song[field] = String(value).slice(0,256);
  }
  if (Number.isFinite(track.durationSec)) song.durationSec = track.durationSec;
  if (Array.isArray(track.artists)) {
    song.artists = track.artists.slice(0,64).filter(a => typeof a?.name === 'string').map(a => ({
      id:typeof a.id === 'string' || Number.isSafeInteger(a.id) ? String(a.id).slice(0,256) : '',
      name:a.name.slice(0,180),
    }));
  }
  return song;
}

function musicControl({action, value}) {
  const index = n => Number.isSafeInteger(n) && n >= 0;
  if (['toggle','prev','next','order','mute','sleep','queueClear','recentClear','stopRadio','retryRadio'].includes(action)) {
    return {action, value:undefined};
  }
  if (action === 'startRadio') {
    if (!Array.isArray(value?.tracks) || value.tracks.length > 200 ||
        !['number','string'].includes(typeof value.userId) || !/^[1-9]\d*$/.test(value.userId) ||
        !Number.isSafeInteger(Number(value.userId))) return;
    const tracks = Array.from(value.tracks,queueTrack);
    if (!tracks.every(track => track && !localCandidate(track))) return;
    if (value.index !== undefined && (!index(value.index) || value.index >= Math.max(1,tracks.length))) return;
    return {action,value:{tracks,userId:value.userId,...(value.index !== undefined && {index:value.index})}};
  }
  if ((action === 'volume' || action === 'seek') &&
      Number.isFinite(value) && value >= 0 && value <= (action === 'volume' ? 1 : 86400)) return {action,value};
  if (action === 'quality' && ['auto','standard','higher','exhigh','lossless'].includes(value)) return {action,value};
  if (action === 'lyricOffset' && Number.isInteger(value) && Math.abs(value) <= 10000) return {action,value};
  if (action === 'eqPreset' && ['flat','pop','rock','vocal','bass','acoustic'].includes(value)) return {action,value};
  if (action === 'eqBand' && index(value?.index) && value.index < 5 &&
      Number.isFinite(value.gain) && Math.abs(value.gain) <= 12) {
    return {action, value:{index:value.index, gain:value.gain}};
  }
  if (action === 'queueRemove' && index(value)) return {action,value};
  if (action === 'queueRemoveMany' && Array.isArray(value) && value.length && value.length <= 10000 &&
      Array.from(value).every(index)) return {action,value};
  if (action === 'queueMove' && index(value?.from) && index(value.to)) {
    return {action, value:{from:value.from, to:value.to}};
  }
  if (action === 'queueAppend') {
    const items = Array.isArray(value) ? value : [value];
    if (!items.length || items.length > 10000) return;
    const songs = Array.from(items,queueTrack);
    if (songs.every(Boolean)) return {action, value:Array.isArray(value) ? songs : songs[0]};
  }
}

// Electron screen and window bounds are both in device-independent pixels.
function fitBounds(area, saved, id, mini, dock = false) {
  const [w, h] = (mini ? compact : sizes)[id];
  const minWidth = Math.min(area.width, mini ? 410 : 790);
  const minHeight = Math.min(area.height, mini ? (id === 'music' ? 235 : 300) : 540);
  const rect = validRect(saved) ? saved : null;
  const width = clamp(rect?.width ?? w, minWidth, area.width);
  const height = clamp(rect?.height ?? h, minHeight, area.height);
  const right = area.x + area.width - width;
  const bottom = area.y + area.height - height;
  const x = dock || (!rect && id !== 'music') ? right - 24 : rect?.x ?? (area.x + right) / 2;
  const y = !rect && id === 'music' && mini ? bottom - 48 : rect?.y ?? (area.y + bottom) / 2;
  return { minWidth, minHeight, bounds: {
    width, height, x: clamp(Math.round(x), area.x, right), y: clamp(Math.round(y), area.y, bottom),
  } };
}

function snapToEdge(area, bounds) {
  const right = area.x + area.width - bounds.width;
  const bottom = area.y + area.height - bounds.height;
  const snap = (pos, start, end) => Math.abs(pos-start) <= 12 ? start : Math.abs(pos-end) <= 12 ? end : pos;
  return { x:snap(bounds.x, area.x, right), y:snap(bounds.y, area.y, bottom) };
}

// On fractional DPI Electron rounds both edges of getBounds() outwards.
// Reusing that rounded size for every move makes the window grow on every snap.
function stableBounds(entry, observed) {
  const { requested, measured } = entry;
  const result = { ...observed };
  for (const axis of ['width', 'height']) {
    // Either edge may add a DIP. The initial native frame can add a separate inset.
    const excess = observed[axis] - requested[axis];
    if ((excess >= 0 && excess <= 2) || Math.abs(observed[axis] - measured[axis]) <= 1) {
      result[axis] = requested[axis];
    }
  }
  return result;
}

function applyBounds(entry, bounds) {
  entry.win.setBounds(bounds, false);
  entry.requested = bounds;
  entry.measured = entry.win.getBounds();
}

class ModuleWindows {
  constructor({ store, screen, modules, create, load, getWindow, showMain }) {
    Object.assign(this, { screen, modules, create, load, getWindow, showMain });
    this.entries = new Map();
    this.silenced = new Set();
    this.file = path.join(store.dataDir, 'window-layout.json');
    this.saved = {};
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const id of builtins) for (const key of [id, id + '-mini']) {
        if (validRect(data[key])) this.saved[key] = data[key];
      }
    } catch { /* First launch or malformed layout. */ }
    this.save = () => {
      try { store._writeJson(this.file, this.saved); }
      catch (e) { console.warn('窗口位置保存失败', e.message); }
    };
    this.refit = () => {
      for (const entry of this.entries.values()) {
        if (!entry.win.isMaximized() && !entry.win.isMinimized() && !entry.win.isFullScreen())
          this.resize(entry, entry.mini);
      }
    };
    screen.on('display-removed', this.refit);
    screen.on('display-metrics-changed', this.refit);
  }

  owner(sender) {
    return [...this.entries.values()].find(e => sender && e.win.webContents === sender)?.win;
  }

  send(win, channel, payload) {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
  }

  broadcast(channel, payload, except) {
    for (const { win } of this.entries.values()) {
      if (win.webContents !== except) this.send(win, channel, payload);
    }
    const main = this.getWindow();
    if (main?.webContents !== except) this.send(main, channel, payload);
  }

  remember(entry) {
    const { id, win, mini } = entry;
    if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
    const bounds = win.getNormalBounds();
    if (validRect(bounds)) this.saved[mini ? id + '-mini' : id] = stableBounds(entry, bounds);
  }

  resize(entry, mini, dock = false) {
    const { win, id } = entry;
    if (mini && !compact[id]) return;
    this.remember(entry);
    if (win.isMaximized()) win.unmaximize();
    const area = this.screen.getDisplayMatching(win.getNormalBounds()).workArea;
    const saved = this.saved[mini ? id + '-mini' : id];
    const { bounds, minWidth, minHeight } = fitBounds(area, saved, id, mini, dock);
    entry.mini = mini;
    win.setMinimumSize(minWidth, minHeight);
    applyBounds(entry, bounds);
  }

  focus(entry) {
    if (!entry.active || this.hidden) return;
    if (entry.win.isMinimized()) entry.win.restore();
    entry.win.show();
    entry.win.focus();
  }

  // Keep the original view alive until the new renderer has reached its handoff point.
  prepare(id) {
    if (!builtins.includes(id) || !this.modules.enabled(id)) throw Error('该模块不能独立打开');
    const existing = this.entries.get(id);
    if (existing) { this.focus(existing); return false; }
    const saved = this.saved[id];
    const area = this.screen.getDisplayMatching(saved || this.getWindow().getBounds()).workArea;
    const { bounds, minWidth, minHeight } = fitBounds(area, saved, id, false);
    const win = this.create({ ...bounds, minWidth, minHeight });
    const entry = { id, win, mini:false, active:false, requested:bounds, measured:win.getBounds() };
    this.entries.set(id, entry);
    const result = new Promise(resolve => { entry.prepared = resolve; });
    entry.timer = setTimeout(() => this.stop(entry), 15000);
    // "moved" fires after native dragging on Windows. Never reposition on "move".
    win.on('moved', () => {
      if (entry.snapping || !entry.active || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return;
      const rect = win.getBounds();
      const { x, y } = snapToEdge(this.screen.getDisplayMatching(rect).workArea, rect);
      if (Math.abs(x - rect.x) <= 1 && Math.abs(y - rect.y) <= 1) return;
      entry.snapping = true;
      try { applyBounds(entry, { ...stableBounds(entry, rect), x, y }); }
      finally { entry.snapping = false; }
    });
    win.on('close', e => {
      if (!entry.active) return;
      e.preventDefault();
      if (entry.closing) return;
      entry.closing = true;
      this.send(win, 'windows:event', { type:'recall' });
      entry.timer = setTimeout(() => this.stop(entry), 2500);
    });
    win.once('closed', () => {
      clearTimeout(entry.timer);
      this.entries.delete(id);
      entry.prepared(false);
      entry.receive?.(null);
      this.save();
      if (entry.pending) entry.snapshot = entry.pending;
      this.send(this.getWindow(), 'windows:event', { type:'closed', id, snapshot:entry.snapshot, failed:Boolean(entry.pending || (entry.active && !entry.snapshot)) });
      if (entry.snapshot && !entry.pending && !this.hidden) this.showMain();
    });
    win.webContents.once('render-process-gone', () => this.stop(entry));
    this.load(win, id).catch(() => this.stop(entry));
    return result;
  }

  stop(entry, snapshot) {
    if (!entry || entry.win.isDestroyed()) return;
    this.remember(entry);
    entry.snapshot = snapshot;
    entry.win.destroy();
  }

  reconcile() {
    for (const entry of this.entries.values()) {
      if (!this.modules.enabled(entry.id)) {
        entry.active = false;
        entry.pending = null;
        this.stop(entry);
      } else this.send(entry.win, 'windows:event', { type:'config', config:this.modules.state });
    }
  }

  closeAll() {
    this.unsilence();
    this.hidden = false;
    for (const entry of this.entries.values()) {
      entry.active = false;
      entry.pending = null;
      this.stop(entry);
    }
  }

  silence(contents) {
    if (!this.hidden || !contents || contents.isDestroyed() || !contents.setAudioMuted || contents.isAudioMuted()) return;
    contents.setAudioMuted(true);
    this.silenced.add(contents);
  }

  unsilence() {
    for (const contents of this.silenced) if (!contents.isDestroyed()) contents.setAudioMuted(false);
    this.silenced.clear();
  }

  hide() {
    this.hidden = true;
    this.silence(this.getWindow()?.webContents);
    for (const { win } of this.entries.values()) {
      this.silence(win.webContents);
      win.hide();
    }
    this.broadcast('app:bossHide');
  }

  restore() {
    if (!this.hidden) return;
    this.hidden = false;
    this.broadcast('app:bossRestore');
    this.unsilence();
    for (const { win, active } of this.entries.values()) if (active && !win.isMinimized()) win.showInactive();
  }

  command(message, sender) {
    const { action, id, data } = message || {};
    const main = this.getWindow();
    if (sender && sender === main?.webContents) {
      if (action === 'prepare') return this.prepare(id);
      const entry = this.entries.get(id);
      if (!entry) return false;
      if (action === 'cancel' && !entry.active) this.stop(entry);
      if (action === 'commit' && entry.receive && !entry.active && data?.domain === id) {
        entry.pending = data;
        entry.receive(data);
        entry.receive = null;
        return true;
      }
      if (action === 'focus') {
        this.focus(entry);
        if (data) this.send(entry.win, 'windows:event', { type:'navigate', data });
      }
      if (action === 'playback' && id === 'music') this.send(entry.win, 'windows:event', { type:'playback', data });
      return entry.active;
    }
    const entry = [...this.entries.values()].find(item => sender && item.win.webContents === sender);
    if (!entry) throw Error('未知窗口');
    const { win } = entry;
    if (action === 'receive' && id === entry.id && !entry.receive && !entry.pending && !entry.active) {
      entry.prepared(true);
      return new Promise(resolve => { entry.receive = resolve; });
    }
    if (action === 'ready' && !entry.active && entry.pending) {
      entry.pending = null;
      clearTimeout(entry.timer);
      entry.active = true;
      if (this.hidden) {
        this.silence(win.webContents);
        this.send(win,'app:bossHide');
      }
      this.focus(entry);
      this.send(main, 'windows:event', { type:'ready', id:entry.id });
    }
    if (!entry.active) return;
    switch (action) {
      case 'return':
        if (data?.domain === entry.id) this.stop(entry, data);
        break;
      case 'navigate':
        this.send(main, 'windows:event', { type:'navigate', data });
        if (!this.hidden && !this.entries.has(data?.id)) this.showMain();
        break;
      case 'pin': win.setAlwaysOnTop(data === true); break;
      case 'opacity': if (Number.isFinite(data)) win.setOpacity(clamp(data, 0.5, 1)); break;
      case 'dock': this.resize(entry, entry.mini, true); break;
      case 'compact': this.resize(entry, data === true); break;
      case 'minimize': win.minimize(); break;
      case 'maximize': win.isMaximized() ? win.unmaximize() : win.maximize(); break;
      case 'pause': this.send(main, 'windows:event', { type:'pause' }); break;
      case 'play': {
        if (entry.id !== 'music' || !Array.isArray(data)) return false;
        const args = data.slice(0,4);
        if (localCandidate(args[0])) args[0] = queueTrack(args[0]);
        if (!args[0]) return false;
        if (Array.isArray(args[1]) && args[1].some(localCandidate)) {
          args[1] = args[1].map(item => localCandidate(item) ? queueTrack(item) : item);
          if (args[1].includes(null)) return false;
        }
        this.send(main, 'windows:event', {type:action,data:args});
        break;
      }
      case 'enqueueNext': {
        if (entry.id !== 'music') return false;
        const row = localCandidate(data) ? queueTrack(data) : data;
        if (row) this.send(main, 'windows:event', {type:action,data:row});
        break;
      }
      case 'music-control': {
        if (entry.id !== 'music' || !data || typeof data.action !== 'string') return false;
        const control = musicControl(data);
        if (!control) return false;
        this.send(main, 'windows:event', {type: 'music-control', data:control});
        break;
      }
      case 'audio':
        if (entry.id === 'music' && ['toggle','prev','next'].includes(data)) this.send(main, 'app:audioAction', data);
        break;
    }
  }
}

module.exports = { ModuleWindows, fitBounds, snapToEdge };
