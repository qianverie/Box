const fs = require('fs');
const os = require('os');
const path = require('path');
const { DEFAULT_SOURCES } = require('./defaultSources.cjs');

const DEFAULT_SETTINGS = {
  adBlockEnabled: true,
  filterM3u8Ads: true,
  useStreamProxy: true,
  defaultSpeed: 1.0,
  autoPlayNext: true,
  skipIntroSec: 0,
  skipOutroSec: 0,
  sniffTimeoutMs: 16000,
  customBlockDomains: [],
  enableMovieSources: true,
  autoSelectBestSource: true,
  minimizeToTray: true,
  bossKeyEnabled: true,
  bossKey: 'CommandOrControl+Shift+H',
  readerTheme: 'obsidian',
  readerFontSize: 18,
  readerLineHeight: 1.85,
  comicReadMode: 'strip',
  comicDoublePage: false,
  ttsVoice: 'zh-CN-XiaoxiaoNeural',
  ttsRate: '+0%',
  downloadDir: path.join(os.homedir(), 'Downloads', 'AnimeBox'),
};

class AppStore {
  constructor(userDataDir) {
    this.dataDir = path.join(userDataDir, 'anime-box-data');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.files = {
      sources: path.join(this.dataDir, 'sources.json'),
      favorites: path.join(this.dataDir, 'favorites.json'),
      history: path.join(this.dataDir, 'history.json'),
      settings: path.join(this.dataDir, 'settings.json'),
      animePrefs: path.join(this.dataDir, 'anime-prefs.json'),
      downloads: path.join(this.dataDir, 'downloads.json'),
      calendar: path.join(this.dataDir, 'calendar-cache.json'),
      comicSources: path.join(this.dataDir, 'comic-sources.json'),
      novelSources: path.join(this.dataDir, 'novel-sources.json'),
      musicSources: path.join(this.dataDir, 'music-sources.json'),
      platforms: path.join(this.dataDir, 'platforms.json'),
      iptvSources: path.join(this.dataDir, 'iptv-sources.json'),
      musicPlaylists: path.join(this.dataDir, 'music-playlists.json'),
      neteaseAuth: path.join(this.dataDir, 'netease-auth.json'),
    };
    this._initDefaults();
  }

  _readJson(filePath, fallback) {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  _writeJson(filePath, data) {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  _initDefaults() {
    const existingSources = this._readJson(this.files.sources, null);
    if (!Array.isArray(existingSources) || existingSources.length === 0) {
      this._writeJson(this.files.sources, DEFAULT_SOURCES);
    } else {
      const defMap = new Map(DEFAULT_SOURCES.map((d) => [d.id, d]));
      let changed = false;

      const upgraded = existingSources.map((src) => {
        const def = defMap.get(src.id);
        if (!def) return { category: src.category || 'anime', ...src };
        let next = src;
        if (!src.category && def.category) {
          next = { ...next, category: def.category };
          changed = true;
        }
        if (src.id === 'LMM' && src.searchMode === 'xpath' && def.searchMode === 'api') {
          next = { ...def, enabled: src.enabled, priority: src.priority };
          changed = true;
        }
        return next;
      });

      const existingIds = new Set(upgraded.map((s) => s.id || s.name));
      for (const def of DEFAULT_SOURCES) {
        if (!existingIds.has(def.id) && !existingIds.has(def.name)) {
          upgraded.push(def);
          changed = true;
        }
      }
      if (changed) {
        this._writeJson(this.files.sources, upgraded);
      }
    }

    if (!fs.existsSync(this.files.favorites)) this._writeJson(this.files.favorites, []);
    if (!fs.existsSync(this.files.history)) this._writeJson(this.files.history, []);
    if (!fs.existsSync(this.files.animePrefs)) this._writeJson(this.files.animePrefs, {});
    if (!fs.existsSync(this.files.downloads)) this._writeJson(this.files.downloads, []);

    const existingSettings = this._readJson(this.files.settings, {});
    this._writeJson(this.files.settings, { ...DEFAULT_SETTINGS, ...existingSettings });
  }

  getSources() {
    const list = this._readJson(this.files.sources, DEFAULT_SOURCES);
    return [...list].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  }

  saveSources(sources) {
    this._writeJson(this.files.sources, sources);
    return this.getSources();
  }

  resetDefaultSources() {
    const current = this.getSources();
    const defaultIds = new Set(DEFAULT_SOURCES.map((s) => s.id));
    const customOnly = current.filter((s) => !defaultIds.has(s.id));
    const merged = [...DEFAULT_SOURCES, ...customOnly];
    this._writeJson(this.files.sources, merged);
    return this.getSources();
  }

  getSettings() {
    return { ...DEFAULT_SETTINGS, ...this._readJson(this.files.settings, {}) };
  }

  updateSettings(patch) {
    const next = { ...this.getSettings(), ...patch };
    this._writeJson(this.files.settings, next);
    return next;
  }

  getFavorites() {
    return this._readJson(this.files.favorites, []);
  }

  saveFavorites(list) {
    this._writeJson(this.files.favorites, list);
    return list;
  }

  upsertFavorite(item) {
    const list = this.getFavorites();
    const now = Date.now();
    const idx = list.findIndex((f) => f.key === item.key);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...item, updatedAt: now };
    } else {
      list.unshift({ status: 'watching', hasNewEpisode: false, ...item, addedAt: now, updatedAt: now });
    }
    this._writeJson(this.files.favorites, list);
    return list;
  }

  removeFavorite(key) {
    const list = this.getFavorites().filter((f) => f.key !== key);
    this._writeJson(this.files.favorites, list);
    return list;
  }

  getHistory() {
    return this._readJson(this.files.history, []);
  }

  upsertHistory(item) {
    const list = this.getHistory();
    const now = Date.now();
    const filtered = list.filter((h) => h.key !== item.key);
    const updated = [{ ...item, updatedAt: now }, ...filtered].slice(0, 150);
    this._writeJson(this.files.history, updated);
    return updated;
  }

  removeHistory(key) {
    const list = this.getHistory().filter((h) => h.key !== key);
    this._writeJson(this.files.history, list);
    return list;
  }

  clearHistory() {
    this._writeJson(this.files.history, []);
    return [];
  }

  getAllAnimePrefs() {
    return this._readJson(this.files.animePrefs, {});
  }

  getAnimePref(key) {
    const all = this.getAllAnimePrefs();
    return all[key] || null;
  }

  setAnimePref(key, patch) {
    const all = this.getAllAnimePrefs();
    all[key] = { ...(all[key] || {}), ...patch, updatedAt: Date.now() };
    this._writeJson(this.files.animePrefs, all);
    return all[key];
  }

  getDownloads() {
    return this._readJson(this.files.downloads, []);
  }

  saveDownloads(list) {
    this._writeJson(this.files.downloads, list);
    return list;
  }

  getCalendarCache() {
    return this._readJson(this.files.calendar, null);
  }

  saveCalendarCache(payload) {
    this._writeJson(this.files.calendar, payload);
  }

  getJsonList(key, fallback = []) {
    if (!this.files[key]) return fallback;
    return this._readJson(this.files[key], fallback);
  }

  saveJsonList(key, list) {
    if (!this.files[key]) return list;
    this._writeJson(this.files[key], list);
    return list;
  }

  getNeteaseAuth() {
    return this._readJson(this.files.neteaseAuth, null);
  }

  saveNeteaseAuth(auth) {
    this._writeJson(this.files.neteaseAuth, auth || null);
    return auth || null;
  }

  clearNeteaseAuth() {
    this._writeJson(this.files.neteaseAuth, null);
    return null;
  }

  exportBackup() {
    return {
      app: 'anime-box',
      version: 2,
      exportedAt: Date.now(),
      sources: this.getSources(),
      favorites: this.getFavorites(),
      history: this.getHistory(),
      settings: this.getSettings(),
      animePrefs: this.getAllAnimePrefs(),
      comicSources: this.getJsonList('comicSources', []),
      novelSources: this.getJsonList('novelSources', []),
      musicSources: this.getJsonList('musicSources', []),
      platforms: this.getJsonList('platforms', []),
      iptvSources: this.getJsonList('iptvSources', []),
      musicPlaylists: this.getJsonList('musicPlaylists', []),
    };
  }

  importBackup(bundle) {
    if (!bundle || typeof bundle !== 'object') {
      throw new Error('无效的备份文件格式');
    }
    if (Array.isArray(bundle.sources) && bundle.sources.length > 0) {
      this.saveSources(bundle.sources);
    }
    if (Array.isArray(bundle.favorites)) {
      this.saveFavorites(bundle.favorites);
    }
    if (Array.isArray(bundle.history)) {
      this._writeJson(this.files.history, bundle.history.slice(0, 150));
    }
    if (bundle.settings && typeof bundle.settings === 'object') {
      this.updateSettings(bundle.settings);
    }
    if (bundle.animePrefs && typeof bundle.animePrefs === 'object') {
      this._writeJson(this.files.animePrefs, bundle.animePrefs);
    }
    for (const k of ['comicSources', 'novelSources', 'musicSources', 'platforms', 'iptvSources', 'musicPlaylists']) {
      if (Array.isArray(bundle[k])) {
        this.saveJsonList(k, bundle[k]);
      }
    }
    return true;
  }
}

module.exports = { AppStore, DEFAULT_SETTINGS };
