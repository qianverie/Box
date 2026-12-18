const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {writeNotices} = require('../scripts/third-party-notices.cjs');

const root = path.resolve(__dirname,'..');
function temporary(t) {
  const base = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(base,'interlude-notices-'));
  t.after(()=>{
    const actual = fs.realpathSync(dir);
    assert.equal(path.dirname(actual),base);
    assert.match(path.basename(actual),/^interlude-notices-/);
    fs.rmSync(actual,{recursive:true,force:true,maxRetries:3});
  });
  return dir;
}

test('offline notice staging covers the locked production tree and renderer without copying package sources',t=>{
  const dir = temporary(t);
  t.mock.method(global,'fetch',()=>assert.fail('Packaging must stay offline'));
  const source = file => fs.readFileSync(path.join(root,file));
  const first = path.join(dir,'one'), second = path.join(dir,'two');
  const manifest = writeNotices(root,first);
  assert.deepEqual(writeNotices(root,second),manifest);
  const copy = file => fs.readFileSync(path.join(first,file));
  assert.deepEqual(copy('THIRD_PARTY_NOTICES.md'),source('THIRD_PARTY_NOTICES.md'));
  assert.deepEqual(JSON.parse(copy('licenses/manifest.json')),manifest);
  assert.ok(!copy('licenses/manifest.json').includes(Buffer.from(root)));
  assert.deepEqual(fs.readdirSync(first).sort(),['THIRD_PARTY_NOTICES.md','licenses']);
  const packages = JSON.parse(source('package-lock.json')).packages;
  const expected = Object.keys(packages).filter(dir=>dir && !packages[dir].dev &&
    (!packages[dir].optional || fs.existsSync(path.join(root,dir))));
  assert.deepEqual(new Set(manifest.production.map(row=>row.dir)),new Set(expected));
  for (const group of [manifest.production,manifest.renderer,manifest.supplemental]) {
    for (const row of group) {
      assert.match(row.file,/^licenses\/(?:npm\/)?[\w@+.-]+\.(?:txt|md)$/i);
      const bytes = copy(row.file);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256);
      assert.ok(source(row.source).includes(bytes),'Missing upstream original: '+row.source);
      assert.deepEqual(fs.readFileSync(path.join(second,row.file)),bytes);
    }
  }
  for (const name of ['react','react-dom','scheduler','lucide-react','tailwindcss','hls.js']) {
    assert.deepEqual(copy('licenses/'+name+'.txt'),source('node_modules/'+name+'/LICENSE'));
  }
  assert.match(copy('licenses/vite.txt').toString(),/Vite contributors/);
  assert.match(copy('licenses/Nemu-Orchestrator-MIT.txt').toString(),/YueQ-v and Nemu Orchestrator contributors/);
  assert.match(copy('licenses/KazumiRules-MIT.txt').toString(),/2024 Predidit/);
  assert.match(copy('licenses/Feather-MIT.txt').toString(),/Cole Bemis/);
  assert.match(copy('licenses/Apache-2.0.txt').toString(),/END OF TERMS AND CONDITIONS/);
  assert.match(copy('licenses/hls.js-cea-608-parser.txt').toString(),/DASH Industry Forum/);
  assert.match(copy('licenses/hls.js-vttcue.txt').toString(),/vtt\.js Contributors/);
  assert.match(copy('licenses/hls.js-utf8-utils.txt').toString(),/Masanao Izumo/);
  assert.match(copy('licenses/m3u8parse-BSD-2-Clause.md').toString(),/Gil Pedersen/);
  assert.deepEqual(manifest.renderer.filter(r=>r.bundledBy==='hls.js').map(r=>r.name).sort(),
    ['@svta/cml-cmcd','@svta/cml-id3','@svta/cml-structured-field-values','eventemitter3','url-toolkit']);
  const saxes = manifest.production.find(r=>r.name==='saxes');
  assert.match(copy(saxes.file).toString(),/Copyright \(c\) Isaac Z\. Schlueter and Contributors/);
  const token = manifest.production.find(r=>r.name==='@tokenizer/token' && r.version==='0.3.0');
  assert.match(copy(token.file).toString(),/2020 Borewit/);
  assert.doesNotMatch(copy(token.file).toString(),/badge\.fury|npmcharts/);
});

test('a Windows stage keeps Electron notices intact and rejects missing or overwritten runtime text',t=>{
  const base = path.join(root,'node_modules/electron/dist');
  const files = ['LICENSE','LICENSES.chromium.html'];
  if (!fs.existsSync(base) || process.platform !== 'win32') return t.skip('Requires the Windows Electron runtime');
  const stage = temporary(t);
  fs.writeFileSync(path.join(stage,'Interlude.exe'),'fixture');
  fs.writeFileSync(path.join(stage,'LICENSE'),'wrong');
  assert.throws(()=>writeNotices(root,stage),/runtime notice/);
  fs.copyFileSync(path.join(base,'LICENSE'),path.join(stage,'LICENSE'));
  assert.throws(()=>writeNotices(root,stage),/LICENSES\.chromium\.html/);
  fs.copyFileSync(path.join(base,files[1]),path.join(stage,files[1]));
  const {runtime} = writeNotices(root,stage);
  assert.deepEqual(runtime.map(row=>row.file),files);
  for (const {file,sha256} of runtime) {
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(stage,file))).digest('hex'),sha256);
  }
});

test('changed upstream text, unreviewed embedded packages and missing licenses fail before staging',t=>{
  const dir = temporary(t), stage = path.join(dir,'stage');
  const read = fs.readFileSync, list = fs.readdirSync;
  const change = t.mock.method(fs,'readFileSync',(file,...args)=>
    file===path.join(root,'third-party/KazumiRules-MIT.txt') ? Buffer.from('unexpected') : read(file,...args));
  assert.throws(()=>writeNotices(root,stage),/Upstream text changed/);
  change.mock.mockImplementation((file,...args)=>file===path.join(root,'node_modules/hls.js/dist/hls.mjs.map')
    ? Buffer.from('{"sources":["node_modules/new-package/index.js"]}') : read(file,...args));
  assert.throws(()=>writeNotices(root,stage),/Review new hls.js dependencies/);
  change.mock.mockImplementation((file,...args)=>file===path.join(root,'node_modules/react/LICENSE')
    ? Buffer.from('MUSIC_U=fixture-only') : read(file,...args));
  assert.throws(()=>writeNotices(root,stage),/Invalid license text/);
  change.mock.restore();
  t.mock.method(fs,'readdirSync',(dir,...args)=>dir===path.join(root,'node_modules/jsdom')
    ? ['.env','license-private.txt','LICENSE.key','secret.json'] : list(dir,...args));
  assert.throws(()=>writeNotices(root,stage),/Missing license: node_modules\/jsdom/);
  assert.equal(fs.existsSync(stage),false);
});
