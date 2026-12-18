// Offline, synchronous staging. No package scripts, network access, or worktree globbing.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const renderer = ['react', 'react-dom', 'scheduler', 'lucide-react', 'hls.js', 'tailwindcss','opencc-js'];
// The source map of the ESM build imported by Vite lists these embedded packages.
// They do not appear as production dependencies of Interlude in package-lock.json.
const embedded = {
  'eventemitter3': ['5.0.4', 'MIT', 'eventemitter3-5.0.4.txt'],
  'url-toolkit': ['2.2.5', 'Apache-2.0', 'url-toolkit-2.2.5.txt'],
  '@svta/cml-cmcd': ['2.4.0', 'Apache-2.0', 'svta-cml-cmcd-2.4.0.txt'],
  '@svta/cml-id3': ['1.0.6', 'Apache-2.0', 'svta-cml-id3-and-structured.txt'],
  '@svta/cml-structured-field-values': ['1.1.3', 'Apache-2.0', 'svta-cml-id3-and-structured.txt'],
};

// Source details are in THIRD_PARTY_NOTICES.md. Only these reviewed files may
// be copied from third-party, even if additional files are present locally.
const originals = {
  'Nemu-Orchestrator-MIT.txt': '35b7f5780727c94811d58d2bc17dc72bbd8f7e3924de7d4389b99f6260742741',
  'KazumiRules-MIT.txt': '89331c2a35f4d73bb9f30dff98c9222971366ab1e46e757cb9a8bb865ed4ee8a',
  'Feather-MIT.txt': '308028e93fcf84972523cdf6e616f73168546b4953895f516d01287f16fe7bee',
  'Apache-2.0.txt': 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'saxes-6.0.0.txt': '0fac2374380621b22e6b50451057721a9c52935b02d16d106a9f04897f061d0e',
  'm3u8parse-BSD-2-Clause.md': 'a242a4160c81247da8eff3231a3b3b6f506152d1589900f50f1922288af2a1a0',
  'eventemitter3-5.0.4.txt': '3aecc12b1cb28832b5f65ab64291de96568c3f236a74d646281b4491f7bcadbf',
  'url-toolkit-2.2.5.txt': '0fa4bd51fab4d066970c481917d77f222253ee82344caf07efd03801aa558dff',
  'svta-cml-cmcd-2.4.0.txt': '5994a6fd6ce598174918ed40464bda1cf7f9a43248912bc62134b6020c6641c8',
  'svta-cml-id3-and-structured.txt': '95cdf13a152329c8a60cf739d442f578a172727f0584bff42406126719312f62',
};

function read(root, relative) {
  const file = path.join(root,relative);
  const info = fs.lstatSync(file);
  assert.ok(info.isFile() && info.size > 0 && path.relative(file,fs.realpathSync(file)) === '',
    'Expected an ordinary file: ' + relative);
  return fs.readFileSync(file);
}

function excerpt(bytes, pattern, source) {
  const match = bytes.toString('utf8').match(pattern);
  assert.ok(match, 'Missing upstream notice: ' + source);
  return Buffer.from(match[0]);
}

function writeNotices(root,stage) {
  root = fs.realpathSync(root);
  const packages = JSON.parse(read(root,'package-lock.json')).packages;
  const files = new Map();
  const manifest = {schema:1, runtime:[], renderer:[], production:[], supplemental:[]};
  function record(group, source, file, bytes, extra={}) {
    if (group !== 'runtime') {
      assert.ok(bytes.length && !bytes.includes(0) &&
        !/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|MUSIC_U\s*=|[A-Z]:[\\/]Users[\\/])/i.test(bytes.toString()),
        'Invalid license text: ' + source);
      const previous = files.get(file);
      if (previous) assert.ok(bytes.equals(previous), 'Different licenses for ' + file);
      else files.set(file,bytes);
    }
    manifest[group].push({...extra, source, file, sha256:sha(bytes)});
  }
  function metadata(dir) {
    const names = dir.split(/(?:^|\/)node_modules\//);
    assert.ok(names.shift() === '' && names.length && names.every(name =>
      /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/.test(name)), 'Invalid package directory');
    const dep = packages[dir];
    const pkg = JSON.parse(read(root,dir+'/package.json'));
    assert.ok(dep && pkg.name === names.at(-1) && pkg.version === dep.version &&
      typeof pkg.license === 'string' && pkg.license === dep.license, 'Lock mismatch: ' + dir);
    assert.match(pkg.version,/^[0-9][\w.+-]*$/);
    return {name:pkg.name,version:pkg.version,license:pkg.license};
  }
  for (const [filename, expected] of Object.entries(originals)) {
    const source = 'third-party/' + filename;
    const bytes = read(root,source);
    assert.equal(sha(bytes),expected,'Upstream text changed: ' + source);
    record('supplemental',source,'licenses/'+filename,bytes);
  }

  // The executable's original two notices are copied with the runtime.
  // Compare the staged bytes before allowing a Windows package to proceed.
  if (fs.existsSync(path.join(stage,'Interlude.exe'))) {
    const electron = metadata('node_modules/electron');
    for (const file of ['LICENSE','LICENSES.chromium.html']) {
      const source = 'node_modules/electron/dist/'+file;
      const bytes = read(root,source);
      assert.ok(bytes.equals(read(stage,file)), 'Different runtime notice: ' + file);
      record('runtime',source,file,bytes,{name:electron.name,version:electron.version});
    }
  }

  for (const name of renderer) {
    const dir = 'node_modules/'+name, source = dir+'/LICENSE';
    record('renderer',source,'licenses/'+name+'.txt',read(root,source),metadata(dir));
  }
  const dictionary='node_modules/opencc-js/THIRD_PARTY_LICENSES.md';
  record('supplemental',dictionary,'licenses/opencc-data.md',read(root,dictionary));
  // Only the Vite helper injected into the renderer is shipped.
  const vite = 'node_modules/vite/LICENSE.md';
  record('renderer',vite,'licenses/vite.txt',
    excerpt(read(root,vite),/^MIT License\r?\n[\s\S]*?^SOFTWARE\.\r?\n/m,vite),metadata('node_modules/vite'));

  const hlsDir = 'node_modules/hls.js/';
  const hls = JSON.parse(read(root,hlsDir+'package.json'));
  assert.equal(hls.version,'1.7.5','Review the embedded notices before upgrading hls.js');
  const map = JSON.parse(read(root,hlsDir+'dist/hls.mjs.map'));
  const bundled = new Set(map.sources.filter(s=>s.startsWith('node_modules/'))
    .map(s => s.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]));
  assert.deepEqual(bundled,new Set(Object.keys(embedded)),'Review new hls.js dependencies');
  for (const [name,[version,license,filename]] of Object.entries(embedded)) {
    assert.equal(hls.devDependencies[name],version,'Review embedded ' + name);
    const source = 'third-party/'+filename;
    const file = 'licenses/'+filename;
    record('renderer',source,file,files.get(file),{name,version,license,bundledBy:'hls.js'});
  }
  // Preserve the complete, original comments that minification drops.
  for (const [utility,marker] of [
    ['cea-608-parser','DASH Industry Forum'], ['vttcue','vtt.js Contributors'], ['utf8-utils','Masanao Izumo'],
  ]) {
    const source = hlsDir+'src/utils/'+utility+'.ts';
    const notice = excerpt(read(root,source),/\/\*[\s\S]*?\*\/\r?\n/,source);
    assert.ok(notice.includes(marker),'Review hls.js notice: '+source);
    record('supplemental',source,'licenses/hls.js-'+utility+'.txt',notice);
  }

  // Handle nested dependencies by their actual locked paths. Identical
  // package/version copies can share the same file only if their bytes match.
  for (const dir of Object.keys(packages).sort()) {
    const dep = packages[dir];
    if (!dir || dep.dev || (dep.optional && !fs.existsSync(path.join(root,dir)))) continue;
    const pkg = metadata(dir);
    const filename = 'licenses/npm/'+pkg.name.replace('/','+')+'@'+pkg.version;
    if (pkg.name === 'saxes' && pkg.version === '6.0.0') {
      const file = 'licenses/saxes-6.0.0.txt';
      record('production','third-party/saxes-6.0.0.txt',file,files.get(file),{...pkg,dir});
      continue;
    }
    if (pkg.name === '@tokenizer/token' && pkg.version === '0.3.0') {
      const source = dir+'/README.md';
      const text = excerpt(read(root,source),/^\(The MIT License\)[\s\S]*?THE SOFTWARE\.\r?\n/m,source);
      record('production',source,filename+'.txt',text,{...pkg,dir});
      continue;
    }
    const names = fs.readdirSync(path.join(root,dir)).filter(file =>
      /^(?:LICEN[CS]E(?:-MIT)?|COPYING|NOTICE|THIRD[-_]PARTY[-_]NOTICES?)(?:\.md|\.txt)?$/i.test(file)).sort();
    assert.ok(names.some(n=>/^(?:LICEN[CS]E|COPYING)/i.test(n)),'Missing license: '+dir);
    for (const name of names) {
      const source = dir+'/'+name;
      const suffix = path.extname(name) ? name : name+'.txt';
      record('production',source,filename+'-'+suffix,read(root,source),{...pkg,dir});
    }
  }

  fs.mkdirSync(stage,{recursive:true});
  fs.mkdirSync(path.join(stage,'licenses'));
  fs.mkdirSync(path.join(stage,'licenses','npm'));
  files.set('THIRD_PARTY_NOTICES.md',read(root,'THIRD_PARTY_NOTICES.md'));
  files.set('licenses/manifest.json',Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
  for (const [file,bytes] of files) fs.writeFileSync(path.join(stage,file),bytes,{flag:'wx'});
  return manifest;
}

module.exports={writeNotices};
