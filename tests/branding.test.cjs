const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const meta=require('../package.json');
const {useExistingProfile}=require('../electron/services/appProfile.cjs');

test('the launcher, native shell and package use one product identity',()=>{
  const lock=require('../package-lock.json');
  assert.equal(meta.name,'interlude');
  assert.equal(meta.productName,'Interlude');
  assert.equal(meta.build.productName,meta.productName);
  assert.equal(lock.name,meta.name);
  assert.equal(lock.packages[''].name,meta.name);
  assert.equal(lock.version,meta.version);
  assert.ok(fs.existsSync(path.join(__dirname,'..','启动Interlude.bat')));
});

test('the tray matches the smallest frame and all ICO frames retain transparency',()=>{
  const read=file=>fs.readFileSync(path.join(__dirname,'../build',file));
  const icon=read('icon.ico');
  assert.equal(icon.readUInt16LE(2),1);
  const sizes=[];
  for(let i=0;i<icon.readUInt16LE(4);i++){
    const base=6+i*16,offset=icon.readUInt32LE(base+12);
    const png=icon.subarray(offset,offset+icon.readUInt32LE(base+8));
    const size=icon[base]||256;
    assert.equal(png.readUInt32BE(16),size);
    assert.equal(png.readUInt32BE(20),size);
    assert.equal(png[25],6);
    if (size===16) assert.deepEqual(png,read('tray.png'));
    sizes.push(size);
  }
  assert.deepEqual(sizes,[16,20,24,32,40,48,64,96,128,256]);
  assert.equal(read('icon.png').readUInt32BE(16),512);
});

test('a rename reuses the existing profile including web sessions, leaving clean and isolated profiles alone',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'interlude-profile-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const legacy=path.join(root,'anime-box');
  const fresh=path.join(root,meta.productName);
  function paths(folder,explicit=false) {
    const config={appData:root,userData:folder,sessionData:folder};
    useExistingProfile({getPath:key=>config[key],setPath:(key,value)=>{config[key]=value},
      commandLine:{hasSwitch:key=>explicit&&key==='user-data-dir'}},meta.productName);
    return [config.userData,config.sessionData];
  }
  assert.deepEqual(paths(fresh),[fresh,fresh]);
  fs.mkdirSync(path.join(legacy,'anime-box-data'),{recursive:true});
  assert.deepEqual(paths(fresh),[legacy,legacy]);
  assert.deepEqual(paths(legacy),[legacy,legacy]);
  assert.deepEqual(paths(fresh,true),[fresh,fresh]);
  const temp=path.join(root,'test');
  assert.deepEqual(paths(temp),[temp,temp]);
});
