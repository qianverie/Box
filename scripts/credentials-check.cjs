// Windows integration check. Two clean Electron processes share only a
// disposable profile. No real accounts, user files, or HTTP calls.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const tmp=fs.realpathSync(os.tmpdir());
const prefix='interlude-credentials-';

if (!process.versions.electron) {
  assert.equal(process.platform,'win32','Windows safeStorage check');
  const root=fs.mkdtempSync(path.join(tmp,prefix));
  try {
    const env={...process.env,INTERLUDE_CREDENTIAL_CHECK:root};
    delete env.ELECTRON_RUN_AS_NODE;
    for (const step of ['migrate','restore']) {
      const r=spawnSync(require('electron'),[__filename,'--user-data-dir='+root,'--disable-background-networking',
        '--mute-audio','--disable-component-update','--step='+step],{env,stdio:'inherit',windowsHide:true,timeout:45000});
      if (r.error) throw r.error;
      assert.equal(r.status,0,'safeStorage '+step+' failed');
    }
    console.log('CREDENTIALS_PASS migration, round trip, process restart, logout');
  } finally {
    if(fs.realpathSync(root)===root && path.dirname(root)===tmp && path.basename(root).startsWith(prefix)) {
      fs.rmSync(root,{recursive:true,force:true,maxRetries:6,retryDelay:200});
    }
  }
} else {
  const {app,safeStorage}=require('electron');
  const root=process.env.INTERLUDE_CREDENTIAL_CHECK;
  assert.equal(path.dirname(fs.realpathSync(root)),tmp);
  assert.ok(path.basename(root).startsWith(prefix));
  assert.equal(app.commandLine.getSwitchValue('user-data-dir'),root);
  app.setPath('userData',root);
  app.setPath('sessionData',root);
  app.disableHardwareAcceleration();
  app.whenReady().then(async()=>{
    const {AppStore}=require('../electron/services/store.cjs');
    const step=app.commandLine.getSwitchValue('step');
    const auth={cookie:'fixture-session-'+step,profile:{userId:31337,nickname:'fixture-profile-only'},updatedAt:123};
    const dir=path.join(root,'anime-box-data');
    const file=path.join(dir,'netease-auth.json');
    if (step==='migrate') {
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(file,JSON.stringify(auth),{flag:'wx'});
    }
    const store=new AppStore(root,{safeStorage});
    await store.prepareNeteaseAuth();
    assert.equal(store.getNeteaseAuthStatus().mode,'encrypted');
    assert.ok(store.getNeteaseAuth().cookie==='fixture-session-migrate'+(step==='restore'?'-next':''));
    function verify() {
      const bytes=fs.readFileSync(file,'utf8');
      assert.ok(!bytes.includes('fixture-'));
      assert.ok(!bytes.includes('"cookie"'));
      assert.equal(JSON.parse(bytes).storage,'safeStorage');
      assert.deepEqual(fs.readdirSync(dir).filter(f=>f.startsWith('netease-auth')),['netease-auth.json']);
    }
    verify();
    if(step==='migrate') {
      await store.saveNeteaseAuth({...auth,cookie:auth.cookie+'-next'});
      verify();
    } else {
      await store.clearNeteaseAuth();
      assert.ok(!store.getNeteaseAuth());
      assert.ok(!fs.existsSync(file));
    }
    app.quit();
  }).catch(e=>{console.error('Credential check failed:',e.message);app.exit(1);});
}
