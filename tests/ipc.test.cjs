const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mountIpc } = require('../electron/ipc/index.cjs');
const { createListFilter } = require('../electron/ipc/present.cjs');
const { AppStore } = require('../electron/services/store.cjs');
const { createDiagnostics } = require('../electron/services/diagnostics.cjs');

function transport() {
  const routes = new Map();
  return {
    routes,
    handle(channel, handler) {
      if (routes.has(channel)) throw Error('occupied');
      routes.set(channel, handler);
    },
    removeHandler(channel) { routes.delete(channel); },
  };
}

// Run the actual preload against a local transport. No desktop or network required.
function preload(invoke) {
  const source = fs.readFileSync(require.resolve('../electron/preload.cjs'), 'utf8');
  let api;
  const ipcRenderer = Object.assign(new EventEmitter(), { invoke });
  const contextBridge = { exposeInMainWorld(name, value) {
    assert.equal(name, 'animeBox');
    api = value;
  }};
  new Function('require', source)(name => {
    assert.equal(name, 'electron');
    return { ipcRenderer, contextBridge };
  });
  return { api, ipcRenderer };
}

function fixture(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'interlude-ipc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ipc = transport();
  const store = new AppStore(dir);
  const streamProxy = { port: 9876, buildProxyUrl: url => 'proxy/' + url };
  const context = {
    store, streamProxy, filterClean: createListFilter(streamProxy),
    getWindow: () => null, syncAudio: () => true,
    nativeTheme: {}, refreshTrayMenu() {}, registerBossShortcut() {},
    ...overrides,
  };
  const unmount = mountIpc(ipc, context);
  t.after(unmount);
  const { api } = preload(async (channel, payload) => {
    assert.ok(ipc.routes.has(channel), channel);
    return ipc.routes.get(channel)({}, payload);
  });
  return { api, context, dir, store };
}

test('manual diagnostics export contains only explicit health fields and count data', async t => {
  const diagnostics = createDiagnostics();
  let selected;
  const {api,dir,store} = fixture(t,{
    diagnostics,
    dialog:{showSaveDialog:async()=>selected || {canceled:true}},
    report:()=>diagnostics.report({
      metrics:[{memory:{privateBytes:1024},pid:4599,url:'secret'}],
      store,modules:{state:{warning:'secret',local:[{url:'secret'}]}},windows:1,guests:0,
    }),
  });
  const file = path.join(dir,'diagnostic.json');
  assert.equal((await api.settings.diagnostics()).canceled,true);
  assert.equal(fs.existsSync(file),false);
  selected={filePath:file};
  diagnostics.failed('secret');
  diagnostics.lost('main');
  diagnostics.lost('secret');
  await assert.rejects(api.backup.restore('secret'));
  assert.equal((await api.settings.diagnostics()).ok,true);
  const report = JSON.parse(fs.readFileSync(file,'utf8'));
  assert.deepEqual(report.failedRequests,{settings:1});
  assert.equal(report.rendererLosses.main,1);
  assert.equal(report.privateMiB,1);
  assert.equal(report.moduleConfigWarning,true);
  assert.equal(report.version,require('../package.json').version);
  assert.doesNotMatch(JSON.stringify(report),/secret|4599|interlude-ipc-/);
});

test('preload and main expose matching channels, with removable event subscriptions', () => {
  const calls = [];
  const { api, ipcRenderer } = preload((...args) => calls.push(args));
  for (const methods of Object.values(api)) {
    for (const [name, fn] of Object.entries(methods)) {
      if (name.startsWith('on')) {
        const off = fn(() => {});
        assert.equal(ipcRenderer.eventNames().length, 1);
        off();
        assert.equal(ipcRenderer.eventNames().length, 0);
      } else if (name === 'stream') {
        const task = fn({id:'video',keyword:'test'}, () => {});
        assert.equal(ipcRenderer.listenerCount('search:result'),1);
        task.cancel();
        assert.equal(ipcRenderer.listenerCount('search:result'),0);
      } else fn();
    }
  }
  const ipc = transport();
  const unmount = mountIpc(ipc, { syncAudio() {} });
  assert.equal(api.iptv, undefined);
  assert.ok(![...ipc.routes.keys()].some(channel => channel.startsWith('iptv:')));
  assert.deepEqual(calls.map(([name]) => name).sort(), [...ipc.routes.keys()].sort());
  assert.ok(calls.every(args => args.length <= 2));
  unmount();
  unmount();
  assert.equal(ipc.routes.size, 0);
});

test('no partial registrations after duplicate ids, channels or an occupied listener', () => {
  const ipc = transport();
  const provider = { id: 'a', register: handle => handle('a:first', () => true) };
  assert.throws(() => mountIpc(ipc, {}, [provider, provider]), /重复/);
  assert.throws(() => mountIpc(ipc, {}, [provider, {...provider, id: 'b'}]), /重复接口/);
  assert.equal(ipc.routes.size, 0);
  const original = () => 1;
  ipc.handle('a:second', original);
  assert.throws(() => mountIpc(ipc, {}, [provider, {
    id: 'b', register: handle => handle('a:second', () => false),
  }]), /occupied/);
  assert.deepEqual([...ipc.routes], [['a:second', original]]);
});

test('history, favorites and downloads preserve storage keys and rewrite only displayed covers', async t => {
  const item = { key: 's::a', title: 'test', cover: 'http://127.0.0.1:55/proxy-image?url=a' };
  const { api, store } = fixture(t, { downloadManager: { list: () => [item, {category:'nsfw'}] } });
  const expected = item.cover.replace(':55/', ':9876/');
  for (const service of [api.history, api.favorites]) {
    await service.upsert(item);
    const [saved] = await service.list();
    assert.equal(saved.key, item.key);
    assert.equal(saved.cover, expected);
  }
  assert.equal(store.getHistory()[0].cover, item.cover);
  assert.deepEqual(await api.downloads.list(), [{ ...item, cover: expected }]);
});

test('video playback gets source, proxy and current settings through the host', async t => {
  const { api, store } = fixture(t, { resolveEpisodeStream: async ({source, episode}) => {
    assert.equal(source.id, store.getSources()[0].id);
    assert.equal(episode.name, '1');
    return { ok: true, streamUrl: 'media' };
  } });
  const id = store.getSources()[0].id;
  const resolve = () => api.anime.resolveStream(id, { name: '1' });
  assert.equal((await resolve()).playUrl, 'proxy/media');
  await api.settings.update({ useStreamProxy: false });
  assert.equal((await resolve()).playUrl, 'media');
  await assert.rejects(api.anime.details('missing', {}), /片源不存在/);
  assert.equal((await api.sources.probe('missing')).ok, false);
});

test('video, comic and novel downloads keep source selection, music cannot export a playback stream', async t => {
  const echo = payload => payload;
  const { api } = fixture(t, { downloadManager: {
    enqueue: echo, enqueueComicChapter: echo, enqueueNovelExport: echo,
  }});
  for (const [sources, enqueue] of [
    [api.sources.list, api.downloads.start],
    [api.comic.sourcesList, api.downloads.comicChapter],
    [api.novel.sourcesList, api.downloads.novelExport],
  ]) {
    const sourceId = (await sources()).at(-1).id;
    assert.equal((await enqueue({ sourceId })).source.id, sourceId);
  }
  assert.equal(api.downloads.musicTrack,undefined);
  assert.equal(api.music.sourcesSave,undefined);
  assert.equal(api.proxy.audioUrl,undefined);
  assert.deepEqual((await api.music.sourcesList()).map(s=>s.id),['netease-web']);
  assert.deepEqual(await api.music.neteaseStatus(), {loggedIn:false, profile:null});
  await api.music.playlistsSave([{ name: 'test' }]);
  assert.deepEqual(await api.music.playlistsList(), [{ name: 'test' }]);
});

test('settings, backup round trip and canceled file dialogs use the current window', async t => {
  let win = {};
  const { api, context, dir } = fixture(t, { getWindow: () => win, dialog: {} });
  const file = path.join(dir, 'test.json');
  context.dialog.showSaveDialog = async w => {
    assert.equal(w, win);
    return {filePath: file};
  };
  context.dialog.showOpenDialog = async w => {
    assert.equal(w, win);
    return {filePaths: [file]};
  };
  await api.settings.update({theme:'light'});
  assert.equal((await api.backup.export()).ok, true);
  win = {};
  await api.settings.update({theme:'dark'});
  const preview = await api.backup.import();
  assert.equal(preview.ok, true);
  assert.equal(preview.rows.some(row => row.key === 'settings'), true);
  assert.equal(context.nativeTheme.themeSource, 'dark');
  assert.equal((await api.backup.restore(preview.token)).ok, true);
  assert.equal((await api.backup.status()).points[0].kind, 'before');
  assert.equal(context.nativeTheme.themeSource, 'light');
  context.dialog.showOpenDialog = async () => ({canceled:true});
  for (const choose of [api.rules.open, api.downloads.chooseDir]) {
    assert.equal(await choose(), null);
  }
  assert.equal((await api.backup.import()).canceled, true);
  assert.deepEqual(await api.platforms.list(), await api.platforms.defaults());
});

test('site defaults never write to disk and clearing all sites survives a restart and backup', async t => {
  const { api:{platforms}, store, dir } = fixture(t);
  const defaults = await platforms.defaults();
  assert.deepEqual(defaults.map(s => s.id), ['bilibili', 'douyin']);
  assert.ok(defaults.every(s => s.filter === 'smart'));
  assert.deepEqual(await platforms.list(), defaults);
  assert.deepEqual(store.exportBackup().platforms, defaults);
  assert.equal(fs.existsSync(store.files.platforms), false);
  const edited = { ...defaults[0], name:'动态', url:'https://t.bilibili.com/', theme:'dark' };
  assert.deepEqual(await platforms.save([edited]), [edited]);
  assert.deepEqual(await platforms.list(), [edited]);
  assert.deepEqual(await platforms.save([]), []);
  assert.deepEqual(await platforms.defaults(), defaults);
  assert.deepEqual(await platforms.list(), []);
  const reopened = new AppStore(dir);
  const backup = reopened.exportBackup();
  assert.deepEqual(backup.platforms, []);
  await platforms.save(defaults);
  reopened.importBackup(backup, {fromFile:true});
  assert.deepEqual(await platforms.list(), []);
});

test('existing sites stay in order and legacy backup entries keep their URLs and IPTV data', async t => {
  const { api:{platforms}, store } = fixture(t);
  const oldSites = [
    {id:'custom-1', name:'文章', url:'http://example.org/文章?q=A%2FB#part-1'},
    {id:'huya', name:'虎牙直播', url:'https://www.huya.com/', kind:'live', builtin:true},
    {id:'custom-2', name:'下一章', url:'http://example.org/文章?q=A%2FB#part-2'},
  ];
  const expected = oldSites.map(s => ({kind:'custom', theme:'auto', filter:'smart', ...s}));
  store.saveJsonList('platforms', oldSites);
  assert.deepEqual(await platforms.list(), expected);
  assert.deepEqual(store.getJsonList('platforms'), oldSites);
  const iptvSources = [{id:'old', name:'local', rawContent:'#EXTM3U'}];
  const backup = {...store.exportBackup(), version:1, iptvSources};
  await platforms.save([]);
  store.importBackup(backup, {fromFile:true});
  assert.deepEqual(await platforms.list(), expected);
  assert.deepEqual(store.getJsonList('platforms'), expected);
  const themed = expected.map((s, i) => ({...s, theme:['original','auto','light'][i]}));
  assert.deepEqual(await platforms.save(themed), themed);
  assert.deepEqual(await platforms.list(), themed);
  assert.deepEqual(store.exportBackup().iptvSources, iptvSources);
});

test('each site keeps its own filter across restart and backup import', async t => {
  const { api:{platforms}, store, dir } = fixture(t);
  const sites = [
    {id:'home', name:'Home', url:'https://example.org/', filter:'off'},
    {id:'live', name:'Live', url:'https://example.org/live', filter:'basic'},
    {id:'news', name:'News', url:'https://example.org/news', filter:'smart'},
    {id:'old', name:'Old', url:'https://example.org/old'},
  ];
  const expected = sites.map(site => ({kind:'custom', theme:'auto', filter:'smart', ...site}));
  assert.deepEqual(await platforms.save(sites), expected);
  const backup = new AppStore(dir).exportBackup();
  assert.deepEqual(backup.platforms, expected);
  await platforms.save([]);
  store.importBackup(backup, {fromFile:true});
  assert.deepEqual(await platforms.list(), expected);
});

test('open pages refresh their filters only after a successful site write', async t => {
  const snapshots = [];
  const { api:{platforms}, store } = fixture(t, {
    refreshPlatformFilters: () => snapshots.push(store.getJsonList('platforms')),
  });
  const [site] = await platforms.list();
  const edited = [{...site, filter:'basic'}];
  assert.deepEqual(await platforms.save(edited), edited);
  assert.deepEqual(snapshots, [edited]);
  await assert.rejects(platforms.save([{...site, filter:'unknown'}]), /广告过滤/);
  store._writeJson = () => { throw Error('disk full'); };
  await assert.rejects(platforms.save([]), /disk full/);
  assert.deepEqual(snapshots, [edited]);
});

test('invalid site edits and backup imports fail before any existing data is replaced', async t => {
  const { api:{platforms}, store } = fixture(t);
  const site = {id:'first', name:'First', url:'https://example.org/'};
  const other = {id:'next', name:'Next', url:'https://example.org/other'};
  await platforms.save([site]);
  const before = fs.readFileSync(store.files.platforms);
  const backup = {...store.exportBackup(), favorites:[{key:'replacement'}]};
  for (const list of [
    null, {}, [site, null], [site, { ...other, id:' first ' }], [site, { ...other, name:'  ' }],
    [site, {...other, theme:'invalid'}], [site, {...other, id:'__proto__'}],
    ...['invalid', '', false, null, ['basic']].map(filter => [site, {...other, filter}]),
    ...['https://EXAMPLE.org:443', 'https://', 'https:///bad', 'http:example.org',
      'javascript:alert(1)', 'file:///local', 'data:text/html,abc', 'https://user@example.org/',
      'https://:pass@example.org/'].map(url => [site, {...other, url}]),
  ]) {
    await assert.rejects(platforms.save(list), /站点/);
    assert.throws(() => store.importBackup({...backup, platforms:list}, {fromFile:true}), /备份|站点/);
    assert.deepEqual(fs.readFileSync(store.files.platforms), before);
    assert.deepEqual(store.getFavorites(), []);
  }
});

test('download progress is delivered to a replacement window and skips disposed views', () => {
  const {createDownloadBroadcast} = require('../electron/ipc/present.cjs');
  const sent = [];
  let win = null;
  const broadcast = createDownloadBroadcast(() => win, createListFilter({port:9876}));
  const tasks = [{category:'nsfw'}, {cover:'http://127.0.0.1:55/proxy-image?url=a'}];
  broadcast(tasks);
  win = {isDestroyed: () => true};
  broadcast(tasks);
  win = {isDestroyed: () => false, webContents: {isDestroyed: () => true}};
  broadcast(tasks);
  win = {isDestroyed: () => false, webContents: {
    isDestroyed: () => false, send: (...args) => sent.push(args),
  }};
  broadcast(tasks);
  assert.deepEqual(sent, [['downloads:updated', [{cover:'http://127.0.0.1:9876/proxy-image?url=a'}]]]);
});

test('late title bar requests do not call into a destroyed native window', async t => {
  const win = { isDestroyed:()=>true, isMaximized:()=>assert.fail('window already destroyed') };
  const { api } = fixture(t, { getWindow:()=>win });
  assert.equal(await api.windowControls.isMaximized(), false);
  assert.equal(await api.windowControls.toggleMaximize(), false);
  await api.windowControls.minimize();
  await api.windowControls.close();
});

test('host routes resolve the current window and retain audio and preferences payloads', async t => {
  let win, audio;
  const { api } = fixture(t, {
    getWindow: () => win, syncAudio: state => { audio = state; return true; },
  });
  assert.equal(await api.windowControls.toggleMaximize(), false);
  let maximized = false;
  win = {
    isMaximized: () => maximized,
    maximize: () => { maximized = true; },
    unmaximize: () => { maximized = false; },
  };
  assert.equal(await api.windowControls.toggleMaximize(), true);
  assert.equal(await api.windowControls.toggleMaximize(), false);
  assert.equal(await api.audio.syncState({playing:true}), true);
  assert.deepEqual(audio, {playing:true});
  await api.animePrefs.set('a', {speed:1.5});
  assert.equal((await api.animePrefs.get('a')).speed, 1.5);
});
