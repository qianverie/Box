const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const hosts=require('./host-files.json');

const assets=['icon.ico','icon.png','tray.png'];
const docs=['README.md','MAINTENANCE.md','RELEASE_NOTES.md','VIDEO_RULES.md','READING_RULES.md',
  'SOURCE_SUBSCRIPTIONS.md','THIRD_PARTY_SOURCES.md','PRIVACY.md','SECURITY.md'];
const runtimeFiles=[
  'chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','electron_wer.dll',
  'electron.exe','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak',
  'snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll'
];

function privateName(file) {
  if (/^(?:music-stats-v\d+|local-music-v\d+\.json|music-updates-[\w-]+\.json|(?:usage-stats|source-maintenance|Interlude-diagnostics|music-hearts|music-playlists)\.json(?:\..*)?)$/i.test(file)) return true;
  return /^(?:\.env(?:\..*)?|\.npmrc|\.git|id_(?:rsa|ed25519)|anime-box-data|backup-points|partitions|cookies|local state|(?:netease-auth|music-hearts|music-updates|settings|favorites|downloads|history|platforms|sources|anime-prefs|window-layout|music-playlists)\.json(?:\..*)?|(?:Interlude|anime-box)-backup-.*\.json|.*\.(?:pem|pfx|key|p12|log|damaged|restore|bak|db|sqlite\d*|map|tmp))$/i.test(file);
}

function copyListed(from,to,files) {
  for (const file of files) {
    const parts=file.split('/');
    assert.ok(parts.every(part=>/^[\w.-]+$/.test(part)&&!privateName(part)&&!['.','..'].includes(part)),'Invalid release entry '+file);
    const src=path.join(from,...parts);
    assert.ok(fs.lstatSync(src).isFile() && fs.realpathSync(src)===path.join(fs.realpathSync(from),...parts),'Expected a regular file: '+file);
    const dest=path.join(to,...parts);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);
  }
}

function copyApp(root,target,stage) {
  copyListed(path.join(root,'electron'),path.join(target,'electron'),hosts);
  copyListed(path.join(root,'build'),path.join(target,'build'),assets);
  const dist=path.join(root,'dist');
  const bundle=fs.readdirSync(path.join(dist,'assets')).filter(f=>/^[\w-]+-[\w-]{8}\.(?:css|js|png|webp|svg|woff2?)$/.test(f));
  assert.ok(bundle.some(s=>s.startsWith('index-')&&s.endsWith('.js')),'Vite output missing');
  copyListed(dist,path.join(target,'dist'),['index.html',...bundle.map(f=>'assets/'+f)]);
  copyListed(root,stage,docs);
  for(const doc of docs) {
    const file=path.join(stage,doc);
    const text=fs.readFileSync(file,'utf8')
      .replace(/\]\(electron\//g,'](resources/app/electron/')
      .replace(/\]\(third-party\//g,'](licenses/')
      .replace('](LICENSE)','](Interlude-LICENSE.txt)')
      .replace('src="build/icon.png"','src="resources/app/build/icon.png"');
    fs.writeFileSync(file,text);
  }
  fs.copyFileSync(path.join(root,'LICENSE'),path.join(stage,'Interlude-LICENSE.txt'),fs.constants.COPYFILE_EXCL);
}

function copyRuntime(runtime,stage) {
  const localeDir=path.join(runtime,'locales');
  const locales=fs.readdirSync(localeDir).filter(f=>/^[A-Za-z0-9-]+\.pak$/.test(f));
  assert.ok(locales.includes('en-US.pak')&&locales.includes('zh-CN.pak'));
  copyListed(runtime,stage,[...runtimeFiles,...locales.map(f=>'locales/'+f)]);
  fs.renameSync(path.join(stage,'electron.exe'),path.join(stage,'Interlude.exe'));
}

// Check the actual extraction as well as the staging tree.
function checkRelease(root) {
  let count=0;
  for(const file of fs.readdirSync(root,{recursive:true,withFileTypes:true})) {
    assert.ok(!file.isSymbolicLink()&&!privateName(file.name),'Unexpected entry '+file.name);
    if(file.isFile()) count++;
  }
  for(const file of [...docs,'Interlude-LICENSE.txt','THIRD_PARTY_NOTICES.md','licenses/manifest.json','Interlude.exe']) {
    assert.ok(fs.statSync(path.join(root,file)).isFile(),file);
  }
  return count;
}
module.exports={copyApp,copyRuntime,checkRelease,privateName};
