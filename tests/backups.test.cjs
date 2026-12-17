const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { AppStore } = require('../electron/services/store.cjs');
const { BackupService, limits, retained } = require('../electron/services/backups.cjs');

function fixture(t) {
  const root = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(root, 'interlude-backup-'));
  const store = new AppStore(dir);
  store.saveFavorites([{ key: 'stays', title: '甲' }, { key: 'old' }]);
  store.upsertHistory({ key: 'old', currentTime: 10 });
  let now = new Date(2026, 11, 16, 23, 59).getTime();
  const clock = () => now;
  const backups = new BackupService(store, clock);
  const file = path.join(dir, 'external.json');
  const external = (patch = {}) => {
    const data = { app: 'anime-box', version: 1, favorites: [{ key: 'stays', title: '乙' }, { key: 'new' }],
      history: [], ...patch };
    fs.writeFileSync(file, JSON.stringify(data));
    return { file };
  };
  t.after(() => {
    backups.stop();
    assert.equal(path.dirname(fs.realpathSync(dir)), root);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { store, backups, dir, file, external, clock, advance: (ms = 86400000) => { now += ms; } };
}

test('local backups are opt-in, use local days and remain off after disabling and importing settings', async t => {
  const { store, backups, dir, clock, advance } = fixture(t);
  backups.start();
  assert.equal(backups.status().enabled, false);
  assert.equal(backups.checkDaily(), false);
  assert.equal(fs.existsSync(backups.dir), false);
  assert.equal(backups.automatic(true).points.length, 1);
  store.removeFavorite('old');
  assert.equal(backups.checkDaily(), false);
  backups.stop();
  const reopened = new BackupService(new AppStore(dir), clock);
  t.after(() => reopened.stop());
  assert.equal(reopened.checkDaily(), false);
  advance(2 * 60000);
  reopened.start(1);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(reopened.index().points.map(p => p.day), ['2026-12-17', '2026-12-16']);
  reopened.automatic(false);
  store.importBackup({ settings: { autoBackup: true } });
  advance();
  assert.equal(reopened.checkDaily(), false);
  assert.equal(reopened.status().points.length, 2);
});

test('local copies exclude login and browser data while manual export retains its existing v2 scope', t => {
  const { store, backups, file } = fixture(t);
  store.saveNeteaseAuth({ cookie: 'secret-login' });
  store.updateSettings({ sessionStorage: 'secret-web', nested: { accessToken: 'secret-token' } });
  store.saveJsonList('novelSources', [{ id: 'x', headers: { Authorization: 'Bearer secret-auth' } }]);
  store.saveDownloads([{ id: 'x', status: 'finished', filePath: 'secret-output' }]);
  store.updateUsageMeta({ quickNotes: 'secret-note' });
  backups.automatic(true);
  const local = backups.verify(backups.index().points[0]).toString();
  assert.doesNotMatch(local, /secret-/);
  assert.equal(JSON.parse(local).favorites.length, 2);
  backups.exportFile(file);
  const original = store.exportBackup(), manual = JSON.parse(fs.readFileSync(file));
  assert.equal(manual.version, 2);
  assert.deepEqual({ ...manual, exportedAt: original.exportedAt }, original);
  assert.equal(manual.neteaseAuth, undefined);
  assert.equal(manual.settings.sessionStorage, 'secret-web');
});

test('Legado JSON headers and raw HTTP lines lose credentials in daily and before-restore copies only', t => {
  const { parseLegadoBookSources } = require('../electron/services/novelEngine.cjs');
  const { store, backups, external } = fixture(t);
  const entries = parseLegadoBookSources([
    { bookSourceName: 'JSON', bookSourceUrl: 'https://json.invalid', searchUrl: '/q/{{key}}',
      header: '{"CoOkIe":"fake-login","auTHORIZATION":"Bearer fake-auth","User-Agent":"Reader"}' },
    { bookSourceName: 'text', bookSourceUrl: 'https://text.invalid', searchUrl: '/q/{{key}}',
      HeAdErS: 'Accept: text/html\r\nCookie: fake-cookie\r\n fake-continuation\r\nX-Api-Key: fake-key\r\nUser-Agent: Reader' },
  ]);
  store.saveJsonList('novelSources', entries);
  backups.automatic(true);
  const preview = backups.preview(external({ novelSources: [] }));
  assert.deepEqual(preview.skipped, ['小说源']);
  assert.deepEqual(backups.restore(preview.token).changed.sort(), ['favorites', 'history']);
  assert.deepEqual(store.exportBackup().novelSources, entries);
  assert.deepEqual(backups.status().points.map(p => p.kind), ['before', 'daily']);
  for (const point of backups.index().points) {
    const raw = backups.verify(point).toString();
    assert.doesNotMatch(raw, /fake-/);
    const [json, text] = JSON.parse(raw).novelSources;
    assert.deepEqual(JSON.parse(json.legado.header), { 'User-Agent': 'Reader' });
    assert.equal(text.legado.HeAdErS, 'Accept: text/html\r\nUser-Agent: Reader');
  }
});

test('structured headers remove mixed-case secrets while ordinary serialized headers keep their exact formatting', t => {
  const { store, backups } = fixture(t);
  const plain = ' { "User-Agent" : "Cookie Reader", "Accept": "application/json" } ';
  const custom = { id: 'custom', header: plain, urls: [
    { HEADERS: { 'Proxy-Authorization': 'fake-proxy', 'X-Auth-Token': 'fake-token', Accept: 'text/plain' } },
    { headers: [['Set-Cookie', 'fake-cookie'], ['Referer', 'https://books.invalid/']] },
    { HEADER: [{ NAME: 'Cookie', value: 'fake-pair' }, { name: 'Accept', value: 'image/*' }] },
    { header: '{"Authorization":"fake-incomplete",}' },
    { headers: 'User-Agent: Cookie Reader\nAccept: text/html' },
  ] };
  store.saveJsonList('comicSources', [custom]);
  const { text, bundle } = backups.snapshot();
  assert.doesNotMatch(text, /fake-/);
  const [clean] = bundle.comicSources;
  assert.equal(clean.header, plain);
  assert.deepEqual(clean.urls, [
    { HEADERS: { Accept: 'text/plain' } },
    { headers: [['Referer', 'https://books.invalid/']] },
    { HEADER: [{ name: 'Accept', value: 'image/*' }] },
    {}, custom.urls[4],
  ]);
});

test('rotation never scans or deletes unregistered files, replacement files or a manual export', t => {
  const { backups, advance } = fixture(t);
  backups.automatic(true);
  const first = backups.index().points[0], changed = backups.file(first);
  const unregistered = path.join(backups.dir, 'interlude-' + randomUUID() + '.json');
  const manual = path.join(backups.dir, 'manual.json');
  fs.writeFileSync(changed, 'user replacement');
  fs.writeFileSync(unregistered, 'private');
  backups.exportFile(manual);
  assert.throws(() => backups.preview({ id: first.id }), /校验失败/);
  assert.throws(() => backups.preview({ id: '../manual.json' }), /不可用/);
  assert.equal(backups.checkDaily(), true);
  assert.equal(backups.status().points.length, 1);
  for (let i = 0; i < 9; i++) { advance(); backups.checkDaily(); }
  assert.equal(backups.status().points.length, limits.daily);
  assert.equal(fs.readFileSync(changed, 'utf8'), 'user replacement');
  assert.equal(fs.readFileSync(unregistered, 'utf8'), 'private');
  assert.equal(JSON.parse(fs.readFileSync(manual)).app, 'anime-box');
  assert.equal(fs.readdirSync(backups.dir).length, limits.daily + 4);
});

test('size and count limits keep both the newest daily copy and the last restore point', t => {
  const points = Array.from({ length: 12 }, (_, i) => ({ kind: i < 8 ? 'daily' : 'before', bytes: limits.file }));
  const keep = retained(points);
  assert.equal(keep.reduce((sum, p) => sum + p.bytes, 0), limits.total);
  assert.ok(keep.includes(points[0]) && keep.includes(points[8]));
  const { store, backups, advance, file } = fixture(t);
  const initial = backups.automatic(true).points;
  fs.writeFileSync(file, '');
  fs.truncateSync(file, limits.total + 1);
  assert.throws(() => backups.preview({ file }), /超过/);
  fs.truncateSync(store.files.history, limits.total + 1);
  advance();
  assert.throws(() => backups.checkDaily(), /上限/);
  assert.deepEqual(backups.status().points, initial);
});

test('external preview is non-mutating, scoped to a window, expiring, and bound to both versions', t => {
  const { store, backups, external, advance } = fixture(t);
  const source = external();
  const initial = store.getFavorites();
  const preview = backups.preview(source, 4);
  assert.deepEqual(preview.rows.find(row => row.key === 'favorites'), {
    key: 'favorites', label: '收藏', before: 2, after: 2, added: 1, removed: 1, changed: 1,
  });
  assert.deepEqual(store.getFavorites(), initial);
  assert.equal(fs.existsSync(backups.dir), false);
  assert.throws(() => backups.restore(preview.token, 5), /预览/);
  advance(600001);
  assert.throws(() => backups.restore(preview.token, 4), /过期/);
  const again = backups.preview(source, 4);
  store.upsertHistory({ key: 'more', currentTime: 30 });
  assert.throws(() => backups.restore(again.token, 4), /已变化/);
  const other = backups.preview(source, 4);
  external({ favorites: [] });
  assert.throws(() => backups.restore(other.token, 4), /已变化/);
  assert.deepEqual(store.getFavorites(), initial);
  assert.equal(store.getHistory()[0].key, 'more');
  assert.equal(backups.status().points.length, 0);
});

test('a verified restore creates a usable undo point including previously absent files and settings', t => {
  const { backups, store, external, dir } = fixture(t);
  const before = store.exportBackup();
  const input = external({ settings: { theme: 'light', adBlockEnabled: false }, platforms: [], musicPlaylists: [{ id: 'p' }] });
  const { token } = backups.preview(input);
  const { restorePoint } = backups.restore(token);
  assert.equal(store.getSettings().theme, 'light');
  assert.equal(store.networkSettings.adBlockEnabled, false);
  assert.equal(store.getHistory().length, 0);
  assert.deepEqual(store.getJsonList('platforms'), []);
  assert.throws(() => backups.restore(token), /过期/);
  const reopened = new AppStore(dir);
  const service = new BackupService(reopened);
  assert.equal(service.status().enabled, false);
  assert.equal(service.status().points[0].id, restorePoint);
  service.restore(service.preview({ id: restorePoint }).token);
  assert.equal(reopened.networkSettings.adBlockEnabled, true);
  assert.equal(fs.existsSync(reopened.files.platforms), false);
  assert.equal(fs.existsSync(reopened.files.musicPlaylists), false);
  assert.deepEqual({ ...reopened.exportBackup(), exportedAt: before.exportedAt }, before);
  assert.equal(service.status().points.length, 2);
});

test('restoring a daily copy makes a separate undo point and bounds repeated restores', t => {
  const { store, backups } = fixture(t);
  const daily = backups.automatic(true).points[0];
  const today = store.getFavorites();
  for (let i = 0; i < 5; i++) {
    store.saveFavorites([{ key: 'overwrite-' + i }]);
    backups.restore(backups.preview({ id: daily.id }).token);
    assert.deepEqual(store.getFavorites(), today);
  }
  assert.equal(backups.checkDaily(), false);
  assert.deepEqual(backups.status().points.map(p => p.kind), ['before', 'before', 'before', 'daily']);
});

test('failed restore-point writes and failed data commits leave the library and older backups intact', t => {
  const { store, backups, external } = fixture(t);
  const before = store.exportBackup();
  const previous = backups.automatic(true).points;
  const source = external({ settings: { theme: 'light', adBlockEnabled: false }, musicPlaylists: [{ id: 'p' }] });
  const badIndex = t.mock.method(backups, 'writeIndex', () => { throw Error('index full'); });
  assert.throws(() => backups.restore(backups.preview(source).token), /index full/);
  badIndex.mock.restore();
  assert.deepEqual(store.getFavorites(), before.favorites);
  const write = store._writeJson.bind(store);
  t.mock.method(store, '_writeJson', (file, value) => {
    if (file === store.files.musicPlaylists) throw Error('disk full');
    write(file, value);
  });
  assert.throws(() => backups.restore(backups.preview(source).token), /disk full/);
  assert.deepEqual({ ...store.exportBackup(), exportedAt: before.exportedAt }, before);
  assert.equal(store.networkSettings.adBlockEnabled, true);
  assert.deepEqual(backups.status().points, previous);
  assert.equal(fs.readdirSync(backups.dir).length, 2);
});

test('invalid files and local damage leave both the original bytes and the last good copy in place', t => {
  const { store, backups, external, advance } = fixture(t);
  const previous = backups.automatic(true).points;
  assert.throws(() => backups.preview(external({ version: 999 })), /版本/);
  assert.throws(() => backups.preview(external({ history: [null] })), /格式/);
  fs.writeFileSync(store.files.history, '[{"key":');
  advance();
  assert.throws(() => backups.checkDaily(), /损坏/);
  assert.equal(fs.readFileSync(store.files.history, 'utf8'), '[{"key":');
  assert.deepEqual(backups.status().points, previous);
  fs.writeFileSync(backups.manifest, '{');
  assert.throws(() => backups.automatic(false), /损坏/);
  assert.equal(fs.readFileSync(backups.manifest, 'utf8'), '{');
});

test('a private directory redirected through a junction is never used for backup or cleanup', t => {
  const { dir, backups } = fixture(t);
  const other = path.join(dir, 'unrelated');
  fs.mkdirSync(other);
  fs.symlinkSync(other, backups.dir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => backups.automatic(true), /目录不可用/);
  assert.deepEqual(fs.readdirSync(other), []);
});

test('settings data panel previews before modifying, supports cancel, and restores the previous state', async t => {
  const { store, backups, external } = fixture(t);
  const { JSDOM } = require('jsdom');
  const { transformSync } = require('esbuild');
  const React = require('react');
  const { act } = React;
  const { createRoot } = require('react-dom/client');
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(global, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    delete global.window;
    delete global.document;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  function component(filename, mocks = {}) {
    const source = fs.readFileSync(require.resolve('../src/components/' + filename + '.jsx'), 'utf8');
    const mod = { exports: {} };
    const { code } = transformSync(source, { loader: 'jsx', format: 'cjs' });
    new Function('module', 'exports', 'require', code)(mod, mod.exports, id => mocks[id] || require(id));
    return mod.exports.default;
  }
  const SettingsModal = component('SettingsModal', {
    './ContentMaintenance': component('ContentMaintenance',{'./contentMaintenance.css':{}}),
    './CachePreferences': component('CachePreferences',{'./cachePreferences.css':{},'./Overlay':({children})=>children}),
    './SecondsField':component('SecondsField'),
    './DataPreferences': component('DataPreferences',{'../../package.json':require('../package.json')}),
    './Overlay': ({ children }) => children, './ModuleManager': () => null, './BlockRules': () => null,
    '../modules': { useModules: () => ({ get: () => null, sourceManagers: [] }) },
  });
  const source = external();
  window.animeBox = { backup: {
    status: async () => backups.status(),
    automatic: async enabled => backups.automatic(enabled),
    import: async id => backups.preview(id ? { id } : source),
    restore: async token => backups.restore(token),
  } };
  let reloads = 0;
  await act(async () => root.render(React.createElement(SettingsModal, {
    open: true, settings: {}, onBackupImported: () => { reloads++; },
  })));
  async function click(label) {
    const button = [...document.querySelectorAll('button')].find(el =>
      el.textContent.trim().startsWith(label) || el.getAttribute('aria-label') === label);
    assert.ok(button, label);
    await act(async () => button.click());
  }
  await click('数据');
  assert.equal(document.querySelector('[role=switch]').getAttribute('aria-checked'), 'false');
  await click('每日自动备份');
  assert.equal(document.querySelector('[role=switch]').getAttribute('aria-checked'), 'true');
  await click('从备份文件恢复');
  assert.match(document.body.textContent, /校验通过.*新增 1.*更新 1.*移除 1/);
  await click('取消');
  assert.equal(reloads, 0);
  assert.equal(store.getFavorites().at(-1).key, 'old');
  await click('从备份文件恢复');
  await click('确认覆盖并恢复');
  assert.equal(store.getFavorites().at(-1).key, 'new');
  await click('恢复前');
  await click('确认覆盖并恢复');
  assert.equal(store.getFavorites().at(-1).key, 'old');
  assert.equal(reloads, 2);
});
