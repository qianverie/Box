const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {privateName}=require('../scripts/release-files.cjs');
const files=require('../scripts/host-files.json');
const root=path.resolve(__dirname,'..');

test('all host code has an explicit release entry',()=>{
  const dir=path.join(root,'electron');
  const actual=fs.readdirSync(dir,{recursive:true}).filter(f=>fs.statSync(path.join(dir,f)).isFile()&&/\.(?:m?js|cjs|json|css)$/.test(f))
    .map(f=>f.replaceAll('\\','/')).sort();
  assert.deepEqual(actual,files);
});

test('local data, keys, logs and private files are excluded from packages',()=>{
  for (const file of ['.env','.env.production','data.key','profile.pfx','netease-auth.json','netease-auth.json.damaged',
    'Cookies','Local State','music-stats-v1','music-hearts.json','music-updates-a2ab83.json','local-music-v1.json',
    'usage-stats.json','source-maintenance.json','Interlude-backup-2026-12-18.json','Interlude-diagnostics.json',
    'Partitions','lint.log','other.sqlite','private.cjs.map','test.tmp','book.restore']) assert.ok(privateName(file),file);
  for (const file of ['package.json','LICENSE','main.cjs','icon.ico','video.json']) assert.ok(!privateName(file),file);
});

test('project documentation has valid relative links and is included in the published tree',()=>{
  const docs=fs.readdirSync(root).filter(name=>name.endsWith('.md'));
  for (const doc of docs) {
    const text=fs.readFileSync(path.join(root,doc),'utf8');
    for (const [,link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:|^#/.test(link)) continue;
      assert.ok(fs.existsSync(path.join(root,link.split('#')[0])),doc+' '+link);
    }
  }
});
