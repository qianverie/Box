const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {EventEmitter} = require('node:events');
const {createRequire} = require('node:module');
const {AppStore} = require('../electron/services/store.cjs');

const session = (id = 1) => ({
  cookie:'fixture-cookie-' + id, profile:{userId:id, nickname:'fixture-name-' + id}, updatedAt:Date.now(),
});
const profile = id => ({...session(id).profile, cookie:'private-field', token:'private-field'});

// The test provider uses blind handles into an in-memory map. Never access
// Electron, the OS keyring, a real login partition or the application profile.
function provider() {
  const records = new Map();
  return {
    records, available:true, backend:'gnome_libsecret',
    getSelectedStorageBackend() { return this.backend; },
    async isAsyncEncryptionAvailable() { return this.available; },
    async encryptStringAsync(text) {
      const handle = Buffer.concat([Buffer.from(this.tag || 'v11'), randomBytes(48)]);
      records.set(handle.toString('base64'), text);
      return handle;
    },
    async decryptStringAsync(handle) {
      const result = records.get(handle.toString('base64'));
      if (!result) throw Error('private-field');
      return {result,shouldReEncrypt:handle.toString('base64') === this.rotated};
    },
  };
}

function fixture(t, original) {
  const parent = fs.realpathSync(__dirname);
  const dir = fs.mkdtempSync(path.join(parent,'.credential-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)),parent);
    assert.ok(path.basename(dir).startsWith('.credential-fixture-'));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const file = path.join(dir,'anime-box-data','netease-auth.json');
  fs.mkdirSync(path.dirname(file));
  if (original !== undefined) fs.writeFileSync(file,original);
  const key = provider();
  return {
    file, key, open:(safeStorage = key) => new AppStore(dir,{safeStorage}),
    bytes:() => fs.readFileSync(file,'utf8'),
    files:() => fs.readdirSync(path.dirname(file)).filter(name => name.startsWith('netease-auth')),
  };
}

function assertSealed(f) {
  assert.deepEqual(f.files(), ['netease-auth.json']);
  const contents = f.bytes();
  assert.doesNotMatch(contents,/fixture-|private-field|cookie|profile|updatedAt/i);
  const record = JSON.parse(contents);
  assert.equal(record.storage,'safeStorage');
  assert.ok(f.key.records.has(record.ciphertext));
  return record;
}

function holdEncryption(key) {
  let release, entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const encrypt = key.encryptStringAsync.bind(key);
  key.encryptStringAsync = async text => {
    key.encryptStringAsync = encrypt;
    entered();
    await gate;
    return encrypt(text);
  };
  return {ready,release};
}

function routes(t, store, overrides = {}) {
  const file = require.resolve('../electron/ipc/music.cjs');
  const local = createRequire(file);
  const target = {exports:{}};
  const engine = {
    loginNeteaseWithCookie:async cookie => ({cookie,profile:profile(1)}),
    createNeteaseQrLogin:async () => ({unikey:'qr-key'}),
    checkNeteaseQrLogin:async () => ({status:'authorized',cookie:'fixture-cookie-qr',profile:profile(2)}),
    cancelNeteaseQr:() => {}, getNeteaseAccountProfile:async () => profile(3),
    ...overrides,
  };
  const handles = {}, tasks = {}, partitions = [], cleared = [];
  let timer, win;
  new Function('require','module','setInterval','clearInterval',fs.readFileSync(file,'utf8'))(
    id => id === '../services/musicEngine.cjs' ? engine : local(id),target,
    fn => {timer = fn; return fn;}, fn => {if (fn === timer) timer = null;});
  class LoginWindow extends EventEmitter {
    constructor(opts) { super(); win = this; this.opts = opts; this.webContents = {setUserAgent(){}}; }
    setMenuBarVisibility() {}
    isDestroyed() { return !!this.closed; }
    destroy() { this.closed = true; this.emit('closed'); }
    async loadURL() {}
  }
  const electronSession = {
    fromPartition(name) {
      partitions.push(name);
      return {
        cookies:{get:async () => [{name:'MUSIC_U',value:'fixture-cookie-browser'}]},
        clearStorageData:async () => { cleared.push(name); },
      };
    },
  };
  target.exports.register((name,fn) => {handles[name] = fn;},{
    store, musicTasks:tasks, session:electronSession, BrowserWindow:LoginWindow,
    getWindow:() => undefined, getAppIconPath:() => '',
  });
  t.after(() => tasks.stop());
  return {
    partitions, cleared, tasks, get win() { return win; }, poll:() => timer(),
    call:(name,...args) => handles['music:netease' + name](...args),
  };
}

test('legacy auth migrates atomically, survives a restart and rotates an old OS key once', async t => {
  const old = session();
  const f = fixture(t,'\ufeff' + JSON.stringify(old));
  const store = f.open();
  await Promise.all([store.prepareNeteaseAuth(),store.prepareNeteaseAuth()]);
  assert.equal(f.key.records.size,1);
  const initial = assertSealed(f);
  assert.equal(store.getNeteaseAuthStatus().mode,'encrypted');
  assert.deepEqual(store.getNeteaseAuth(),old);
  store.getNeteaseAuth().profile.nickname = 'untrusted';
  assert.deepEqual(store.getNeteaseAuth(),old);
  assert.doesNotMatch(JSON.stringify([store,store.exportBackup()]),/fixture-cookie|fixture-name/);
  assert.throws(() => store.saveJsonList('neteaseAuth',old),/凭据服务/);
  assert.throws(() => store.getJsonList('neteaseAuth'),/凭据服务/);
  f.key.rotated = initial.ciphertext;
  const second = f.open();
  await second.prepareNeteaseAuth();
  assert.deepEqual(second.getNeteaseAuth(),old);
  const rotated = assertSealed(f);
  assert.notEqual(rotated.ciphertext,initial.ciphertext);
  const third = f.open();
  await third.prepareNeteaseAuth();
  assert.equal(assertSealed(f).ciphertext,rotated.ciphertext);
  await third.clearNeteaseAuth();
  assert.deepEqual(f.files(),[]);
  assert.equal(third.getNeteaseAuth(),null);
});

test('unavailable providers and Linux fallback backends only allow volatile new sessions', async t => {
  const f = fixture(t);
  for (const storage of [null, {...provider(),available:false}, {...provider(),backend:'basic_text'}, {...provider(),tag:'v10'},
    {...provider(),backend:'unknown'}, {...provider(),isAsyncEncryptionAvailable:async () => { throw Error('private-field'); }},
    {...provider(),encryptStringAsync:async text => Buffer.from(text)}]) {
    const store = f.open(storage);
    await store.prepareNeteaseAuth();
    await store.saveNeteaseAuth(session());
    assert.equal(store.getNeteaseAuth().cookie,'fixture-cookie-1');
    assert.equal(store.getNeteaseAuthStatus().mode,'memory');
    assert.doesNotMatch(store.getNeteaseAuthStatus().warning,/private-field/);
    assert.deepEqual(f.files(),[]);
    store.clearNeteaseAuth();
    assert.equal(store.getNeteaseAuth(),null);
  }
});

test('bad JSON, damaged ciphertext and unknown formats stay untouched until explicit logout', async t => {
  const f = fixture(t);
  for (const raw of ['{"cookie":"fixture-cookie-corrupt"', '{}', '{"cookie":1}',
    '{"version":9,"cookie":"fixture-cookie-unsupported"}',
    '{"version":1,"storage":"safeStorage","ciphertext":"bad..."}',
    '{"version":1,"storage":"safeStorage","ciphertext":"AA=="}']) {
    fs.writeFileSync(f.file,raw);
    const store = f.open();
    await store.prepareNeteaseAuth();
    assert.equal(store.getNeteaseAuth(),null);
    assert.equal(store.getNeteaseAuthStatus().mode,'locked');
    await assert.rejects(store.saveNeteaseAuth(session()), /原文件已保留/);
    assert.deepEqual(f.files(),['netease-auth.json']);
    assert.equal(f.bytes(),raw);
    assert.doesNotMatch(store.getNeteaseAuthStatus().warning,/fixture|private-field/);
    await store.clearNeteaseAuth();
    assert.deepEqual(f.files(),[]);
  }
});

test('a Linux fallback or failed round trip cannot replace the only legacy copy', async t => {
  const raw = JSON.stringify(session());
  const f = fixture(t,raw);
  for (const storage of [{...provider(),backend:'basic_text'},
    {...provider(),decryptStringAsync:async () => ({result:'other',shouldReEncrypt:false})}]) {
    const store = f.open(storage);
    await store.prepareNeteaseAuth();
    assert.equal(store.getNeteaseAuthStatus().mode,'locked');
    assert.match(store.getNeteaseAuthStatus().warning,/明文/);
    assert.equal(store.getNeteaseAuth(),null);
    assert.equal(f.bytes(),raw);
  }
  await f.open().prepareNeteaseAuth();
  assertSealed(f);
});

test('failed atomic replacement leaves the source intact and never puts plaintext in a temporary file', async t => {
  const raw = JSON.stringify(session());
  const f = fixture(t,raw);
  const rename = fs.renameSync;
  let staged;
  const hook = t.mock.method(fs,'renameSync',(from,to) => {
    if (to !== f.file) return rename(from,to);
    staged = fs.readFileSync(from,'utf8');
    throw Error('private-field');
  });
  const store = f.open();
  await store.prepareNeteaseAuth();
  assert.equal(store.getNeteaseAuthStatus().mode,'locked');
  assert.equal(f.bytes(),raw);
  assert.equal(JSON.parse(staged).storage,'safeStorage');
  assert.doesNotMatch(staged,/fixture|cookie/);
  assert.deepEqual(f.files(),['netease-auth.json']);
  hook.mock.restore();
  await f.open().prepareNeteaseAuth();
  assertSealed(f);
});

test('logout interrupts both migration and a pending save; a superseded login cannot replace a newer one', async t => {
  const f = fixture(t,JSON.stringify(session()));
  const store = f.open();
  const migration = holdEncryption(f.key);
  const preparing = store.prepareNeteaseAuth();
  await migration.ready;
  store.clearNeteaseAuth();
  migration.release();
  await preparing;
  assert.equal(store.getNeteaseAuth(),null);
  assert.deepEqual(f.files(),[]);
  const first = holdEncryption(f.key);
  const old = store.saveNeteaseAuth(session(2));
  await first.ready;
  const latest = session(3);
  await store.saveNeteaseAuth(latest);
  first.release();
  assert.equal(await old,false);
  assert.deepEqual(store.getNeteaseAuth(),latest);
  assertSealed(f);
  const second = holdEncryption(f.key);
  const waiting = store.saveNeteaseAuth(session(4));
  await second.ready;
  store.clearNeteaseAuth();
  second.release();
  assert.equal(await waiting,false);
  assert.equal(store.getNeteaseAuth(),null);
  assert.deepEqual(f.files(),[]);
});

test('all login paths persist encrypted data and keep credentials out of IPC replies', async t => {
  const f = fixture(t);
  const store = f.open();
  await store.prepareNeteaseAuth();
  const api = routes(t,store);
  const direct = await api.call('LoginCookie','fixture-cookie-direct');
  assert.equal(direct.profile.userId,1);
  assertSealed(f);
  await api.call('QrCreate');
  const qr = await api.call('QrCheck','qr-key');
  assert.equal(qr.status,'authorized');
  assert.equal(store.getNeteaseAuth().profile.userId,2);
  assertSealed(f);
  const browser = api.call('OpenWebLogin');
  const partition = api.win.opts.webPreferences.partition;
  assert.ok(partition && !partition.startsWith('persist:'));
  await api.poll();
  const web = await browser;
  assert.equal(web.profile.userId,3);
  assert.deepEqual(api.cleared,[partition]);
  const refreshed = await api.call('Status',{forceRefresh:true});
  assert.equal(refreshed.profile.userId,3);
  assert.doesNotMatch(JSON.stringify([direct,qr,web,refreshed]),/cookie|MUSIC_U|private-field|token/i);
  assertSealed(f);
  const next = f.open();
  await next.prepareNeteaseAuth();
  assert.equal(next.getNeteaseAuth().cookie,'MUSIC_U=fixture-cookie-browser');
  await api.call('Logout');
  assert.deepEqual(api.cleared,[partition,'persist:netease-login']);
  assert.deepEqual(f.files(),[]);
});

test('locked login attempts do not hang the official window or silently replace undecryptable data', async t => {
  const f = fixture(t,'not valid JSON');
  const store = f.open();
  await store.prepareNeteaseAuth();
  const api = routes(t,store);
  const status = await api.call('Status');
  assert.equal(status.loggedIn,false);
  assert.equal(status.credentialMode,'locked');
  await assert.rejects(api.call('LoginCookie','fixture-cookie-new'),/原文件已保留/);
  await api.call('QrCreate');
  const qr = await api.call('QrCheck','qr-key');
  assert.equal(qr.status,'expired');
  assert.match(qr.message,/原文件已保留/);
  const browser = api.call('OpenWebLogin');
  await api.poll();
  await assert.rejects(browser,/原文件已保留/);
  assert.ok(api.win.isDestroyed());
  assert.equal(f.bytes(),'not valid JSON');
  await api.call('Logout');
  assert.equal((await api.call('Status')).loggedIn,false);
  assert.deepEqual(f.files(),[]);
});

test('logout, QR cancellation and closing a web window take precedence during OS encryption', async t => {
  const f = fixture(t);
  const store = f.open();
  await store.prepareNeteaseAuth();
  const api = routes(t,store);
  const direct = holdEncryption(f.key);
  const attempt = api.call('LoginCookie','fixture-cookie-new');
  await direct.ready;
  await api.call('Logout');
  direct.release();
  await assert.rejects(attempt,/取消/);
  await api.call('QrCreate');
  const qr = holdEncryption(f.key);
  const checking = api.call('QrCheck','qr-key');
  await qr.ready;
  api.call('QrCancel','qr-key');
  qr.release();
  assert.equal((await checking).status,'expired');
  const web = holdEncryption(f.key);
  const browser = api.call('OpenWebLogin');
  const poll = api.poll();
  await web.ready;
  api.win.destroy();
  web.release();
  await poll;
  assert.equal((await browser).cancelled,true);
  assert.equal(store.getNeteaseAuth(),null);
  assert.deepEqual(f.files(),[]);
});

test('a missing OS key never overwrites a saved session or silently switches accounts', async t => {
  const f = fixture(t);
  const store = f.open();
  const saved = session(1);
  await store.saveNeteaseAuth(saved);
  const before = f.bytes();
  f.key.available = false;
  await assert.rejects(store.saveNeteaseAuth(session(2)), /原网易云登录已保留/);
  assert.deepEqual(store.getNeteaseAuth(),saved);
  assert.equal(f.bytes(),before);
  for (const storage of [f.key,provider()]) {
    const locked = f.open(storage);
    await locked.prepareNeteaseAuth();
    assert.equal(locked.getNeteaseAuthStatus().mode,'locked');
    await assert.rejects(locked.saveNeteaseAuth(session(3)), /原文件已保留/);
    assert.equal(f.bytes(),before);
  }
  f.key.available = true;
  const recovered = f.open();
  await recovered.prepareNeteaseAuth();
  assert.deepEqual(recovered.getNeteaseAuth(),saved);
});

test('concurrent external replacement is preserved and a failed logout is reported without a stale session', async t => {
  const f = fixture(t);
  const store = f.open();
  await store.saveNeteaseAuth(session());
  const hold = holdEncryption(f.key);
  const writing = store.saveNeteaseAuth(session(2));
  await hold.ready;
  fs.writeFileSync(f.file,'unknown replacement');
  hold.release();
  await assert.rejects(writing,/原文件未改动/);
  assert.equal(f.bytes(),'unknown replacement');
  assert.deepEqual(f.files(),['netease-auth.json']);
  const api = routes(t,store);
  const unlink = fs.unlinkSync;
  const hook = t.mock.method(fs,'unlinkSync',file => {
    if (file === f.file) throw Error('private-field');
    return unlink(file);
  });
  const logout = await api.call('Logout');
  assert.equal(logout.ok,true);
  assert.equal(logout.credentialMode,'locked');
  assert.match(logout.credentialWarning,/未能删除/);
  assert.doesNotMatch(logout.credentialWarning,/private-field/);
  assert.equal(store.getNeteaseAuth(),null);
  assert.equal((await api.call('Status')).credentialMode,'locked');
  await assert.rejects(api.call('LoginCookie','fixture-cookie-new'),/再次清除/);
  await api.call('QrCreate');
  assert.equal((await api.call('QrCheck','qr-key')).status,'expired');
  assert.equal(f.bytes(),'unknown replacement');
  assert.deepEqual(api.cleared,['persist:netease-login']);
  hook.mock.restore();
  await api.call('Logout');
  assert.deepEqual(f.files(),[]);
});

test('profile refresh cannot race a new explicit login or save after shutdown', async t => {
  const f = fixture(t);
  const store = f.open();
  await store.saveNeteaseAuth(session(3));
  const api = routes(t,store);
  const hold = holdEncryption(f.key);
  const refresh = api.call('Status',{forceRefresh:true});
  await hold.ready;
  await api.call('LoginCookie','fixture-cookie-new');
  hold.release();
  assert.equal((await refresh).profile.userId,1);
  const second = holdEncryption(f.key);
  const late = api.call('LoginCookie','fixture-cookie-late');
  await second.ready;
  assert.equal((await api.call('Status',{forceRefresh:true})).profile.userId,1);
  api.tasks.stop();
  second.release();
  await assert.rejects(late,/取消/);
  const reopened = f.open();
  await reopened.prepareNeteaseAuth();
  assert.equal(reopened.getNeteaseAuth().cookie,'fixture-cookie-new');
});

test('session-only mode is visible on login and later status requests without exposing any secrets', async t => {
  const f = fixture(t);
  f.key.backend = 'basic_text';
  const api = routes(t,f.open());
  await api.call('QrCreate');
  const qr = await api.call('QrCheck','qr-key');
  const cookie = await api.call('LoginCookie','fixture-cookie');
  const web = api.call('OpenWebLogin');
  await api.poll();
  for (const response of [qr,cookie,await web,await api.call('Status')]) {
    assert.match(response.credentialWarning,/内存/);
    assert.equal(response.credentialMode,'memory');
    assert.doesNotMatch(JSON.stringify(response),/cookie|private-field|MUSIC_U/i);
  }
  assert.deepEqual(f.files(),[]);
});

test('a QR response without a verified owner cannot replace an existing encrypted login', async t => {
  const f = fixture(t);
  const store = f.open();
  const original = session(1);
  await store.saveNeteaseAuth(original);
  const before = f.bytes();
  const api = routes(t,store,{
    checkNeteaseQrLogin:async () => ({status:'authorized',cookie:'fixture-unknown',profile:null}),
  });
  await api.call('QrCreate');
  const qr = await api.call('QrCheck','qr-key');
  assert.equal(qr.status,'expired');
  assert.match(qr.message,/未能核实/);
  assert.deepEqual(store.getNeteaseAuth(),original);
  assert.equal(f.bytes(),before);
});

test('logout broadcasts loss of access even if both disk and legacy partition cleanup fail', async t => {
  const {mountIpc} = require('../electron/ipc/index.cjs');
  const f = fixture(t);
  const store = f.open();
  await store.saveNeteaseAuth(session());
  const original = f.bytes();
  const oldFiles = [f.file + '.tmp', f.file + '.fixture.damaged'];
  for (const file of oldFiles) fs.writeFileSync(file,'historical fixture');
  const routes = {}, sent = [], partitions = [];
  let failBrowser = true;
  const unmount = mountIpc({
    handle:(name,handler) => { routes[name] = handler; },
    removeHandler:name => { delete routes[name]; },
  },{
    store,
    windows:{broadcast:(channel,event,except) => sent.push([channel,event.type,except])},
    session:{fromPartition:name => ({
      clearStorageData:async () => {
        partitions.push(name);
        if (failBrowser) throw Error('private-field');
      },
    })},
  },[require('../electron/ipc/music.cjs')]);
  t.after(unmount);
  const sender = {id:5};
  const logout = () => routes['music:neteaseLogout']({sender});
  const unlink = fs.unlinkSync;
  const hook = t.mock.method(fs,'unlinkSync',file => {
    if (file === f.file) throw Error('private-field');
    return unlink(file);
  });
  const failed = await logout();
  assert.equal(failed.ok,true);
  assert.equal(failed.credentialMode,'locked');
  assert.match(failed.credentialWarning,/未能删除.*旧登录窗口/);
  assert.doesNotMatch(failed.credentialWarning,/private-field/);
  assert.deepEqual(sent,[
    ['windows:event','netease-changed',sender],
    ['windows:event','refresh-audio-access',undefined],
  ]);
  const status = await routes['music:neteaseStatus']({sender});
  assert.equal(status.loggedIn,false);
  assert.equal(status.credentialMode,'locked');
  assert.equal(f.bytes(),original);
  hook.mock.restore();
  const partial = await logout();
  assert.equal(partial.ok,true);
  assert.match(partial.credentialWarning,/旧登录窗口/);
  assert.equal(store.getNeteaseAuthStatus().mode,'empty');
  assert.ok(!fs.existsSync(f.file));
  failBrowser = false;
  await store.saveNeteaseAuth(session(2));
  assert.deepEqual(await logout(),{ok:true});
  assert.deepEqual(partitions,Array(3).fill('persist:netease-login'));
  for (const file of oldFiles) assert.equal(fs.readFileSync(file,'utf8'),'historical fixture');
});

test('a failed clear before initialization cannot reopen a previous login through prepare or save', async t => {
  const f = fixture(t);
  await f.open().saveNeteaseAuth(session());
  const original = f.bytes();
  const store = f.open();
  const unlink = fs.unlinkSync;
  const hook = t.mock.method(fs,'unlinkSync',file => {
    if (file === f.file) throw Error('private-field');
    return unlink(file);
  });
  assert.throws(() => store.clearNeteaseAuth(),/再次清除/);
  await store.prepareNeteaseAuth();
  assert.equal(store.getNeteaseAuth(),null);
  await assert.rejects(store.saveNeteaseAuth(session(2)),/再次清除/);
  assert.equal(f.bytes(),original);
  hook.mock.restore();
  store.clearNeteaseAuth();
  assert.equal(store.getNeteaseAuthStatus().mode,'empty');
});
