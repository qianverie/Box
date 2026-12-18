// Package from the installed, locked Electron runtime. No signing, upload,
// application install, user profile copy or external packaging service.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');
const {brandWindows,verifyWindowsBrand} = require('./windows-brand.cjs');
const root = path.resolve(__dirname,'..');
const meta = require('../package.json');
const lock = require('../package-lock.json');
const runtime = path.dirname(require('electron'));
const version = meta.version;
assert.equal(meta.productName,'Interlude');
assert.equal(meta.name,lock.name);
assert.equal(meta.name,lock.packages[''].name);
const name = 'Interlude-' + version + '-win-x64';
assert.equal(process.platform,'win32');
assert.equal(process.arch,'x64');
assert.equal(version,lock.version);
assert.equal(version,lock.packages[''].version);
assert.match(version,/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.]+)?$/i);
assert.equal(fs.readFileSync(path.join(runtime,'version'),'utf8').trim(),lock.packages['node_modules/electron'].version);
assert.ok(fs.existsSync(path.join(root,'dist/index.html')),'Build the renderer before packaging');
const output = path.join(root,'release');
fs.mkdirSync(output,{recursive:true});
const work = fs.mkdtempSync(path.join(output,'build-'));
const stage = path.join(work,name);
const zip = path.join(work,name+'.zip');
const target = path.join(stage,'resources','app');
const cp = (from,to) => fs.cpSync(from,to,{
  recursive:true, errorOnExist:true, force:false,
  filter(source) {
    if (path.basename(source)==='node_modules' || path.basename(source)==='default_app.asar') return false;
    assert.ok(!fs.lstatSync(source).isSymbolicLink(),'Unexpected link: '+source);
    return true;
  }
});
function run(command,args,env=process.env) {
  const r = spawnSync(command,args,{cwd:root,env,stdio:'inherit',windowsHide:true,timeout:300000});
  if (r.error) throw r.error;
  if (r.status!==0) throw Error(path.basename(command)+' failed ('+r.status+')');
}
console.log('Staging',stage);
fs.mkdirSync(stage);
for (const file of fs.readdirSync(runtime)) {
  cp(path.join(runtime,file),path.join(stage,file==='electron.exe'?'Interlude.exe':file));
}
const stagedExe=path.join(stage,'Interlude.exe');
const iconPath=path.join(root,'build','icon.ico');
brandWindows(stagedExe,iconPath);
fs.mkdirSync(target,{recursive:true});
for(const file of ['dist','electron','build']) cp(path.join(root,file),path.join(target,file));
for(const file of ['MAINTENANCE.md','RELEASE_NOTES.md','VIDEO_RULES.md','READING_RULES.md','SOURCE_SUBSCRIPTIONS.md']) {
  cp(path.join(root,file),path.join(stage,file));
}
// The renderer is already bundled. Retain its third-party notices without
// shipping extra copies of whole browser libraries in the desktop package.
fs.mkdirSync(path.join(stage,'licenses'));
for(const library of ['react','react-dom','scheduler','lucide-react','hls.js','tailwindcss']) {
  cp(path.join(root,'node_modules',library,'LICENSE'),path.join(stage,'licenses',library+'.txt'));
}
fs.writeFileSync(path.join(target,'package.json'),JSON.stringify({
  name:meta.name,productName:meta.productName,version,main:meta.main,description:meta.description,dependencies:meta.dependencies
},null,2));
let count=0;
for(const [p,dep] of Object.entries(lock.packages)) {
  if(!p || dep.dev) continue;
  assert.ok(p.startsWith('node_modules/') && !p.split('/').includes('..') && !p.includes('\\'));
  const dir = path.join(root,p);
  if(!fs.existsSync(dir) && dep.optional) continue;
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8')).version,dep.version,p);
  cp(dir,path.join(target,p));
  count++;
}
console.log('Locked production dependencies:',count);
run('tar.exe',['-a','-c','-f',zip,'-C',work,name]);
const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const digest = sha256(zip);
fs.writeFileSync(zip+'.sha256',digest+'  '+path.basename(zip)+'\n');
const tmp=fs.realpathSync(os.tmpdir());
const temp=fs.mkdtempSync(path.join(tmp,'interlude-check-'));
try {
  run('tar.exe',['-xf',zip,'-C',temp]);
  const unpack=path.join(temp,name);
  const env={...process.env,NODE_ENV:'production'};
  delete env.ELECTRON_RUN_AS_NODE;
  const exe=path.join(unpack,'Interlude.exe');
  assert.equal(sha256(exe),sha256(stagedExe));
  console.log(JSON.stringify({event:'BRAND_PASS',...verifyWindowsBrand(exe,iconPath)}));
  // Start the actual packaged executable with the same entry point as the user.
  run(exe,['--user-data-dir='+temp,'--smoke-test'],env);
  assert.ok(fs.readdirSync(temp).some(p=>p.startsWith('interlude-smoke-')),'No isolated smoke profile was created');
  // The full offline suite loads both renderer and host from the unmodified extraction.
  run(process.execPath,[path.join(root,'scripts/desktop-check.cjs'),'--app-root='+path.join(unpack,'resources/app'),
    ...(process.argv.includes('--stress')?['--stress']:[])],env);
  console.log(JSON.stringify({event:'PACKAGE_PASS',zip,bytes:fs.statSync(zip).size,sha256:digest}));
} finally {
  if(fs.existsSync(temp) && path.dirname(fs.realpathSync(temp))===tmp && path.basename(temp).startsWith('interlude-check-')) {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:8,retryDelay:300});
  }
}
