const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {inventory,markdown,replaceBlock} = require('../scripts/source-inventory.cjs');

test('public catalogue reflects the shipped search modes, default toggles and HTTP exposure',()=>{
  const data=inventory();
  assert.deepEqual(data.groups.map(g=>[g.category,g.enabled,g.sources.length]),[
    ['anime',9,9],['movie',10,10],['comic',4,4],['novel',3,3],['music',1,1],
  ]);
  assert.equal(data.total,27);
  assert.equal(data.enabled,27);
  const anime=data.groups.find(g=>g.category==='anime').sources;
  for (const mode of ['api → api','api → xpath','xpath → xpath']) assert.equal(anime.filter(s=>s.mode===mode).length,3);
  assert.deepEqual(data.plainHttp,['dyttzy','ryzy']);
  assert.deepEqual(data.websites.map(row=>row.id),['bilibili','douyin']);
  assert.deepEqual([data.automatic,data.discover,data.videoPackCheck],[true,false,false]);
  assert.doesNotMatch(JSON.stringify(data),/https?:\/\/|[?&=]|cookie|token|authorization/i);
});

test('offline audit detects host-only changes and only updates the generated block',()=>{
  const original=fs.readFileSync(path.join(__dirname,'../THIRD_PARTY_SOURCES.md'),'utf8').replaceAll('\r\n','\n');
  const data=inventory(), block=markdown(data);
  assert.equal(replaceBlock(original,block),original);
  assert.ok(!block.includes('://'));
  data.groups[0].sources[0].hosts[0].hostname='new.example';
  const updated=markdown(data);
  assert.notEqual(updated,block);
  assert.equal(replaceBlock('prefix\n'+block+'\nsuffix',updated),'prefix\n'+updated+'\nsuffix');
  assert.throws(()=>replaceBlock('unmarked',updated),/标记/);
  assert.throws(()=>replaceBlock(block+block,updated),/标记/);
});
