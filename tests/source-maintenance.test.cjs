const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { SourceMaintenance } = require('../electron/services/sourceMaintenance.cjs');
const { validateCatalogue } = require('../electron/services/catalogueProbe.cjs');
const { AppStore } = require('../electron/services/store.cjs');
const { SearchCoordinator } = require('../electron/services/searchCoordinator.cjs');
const { resolveDetailTarget } = require('../electron/services/sourceEngine.cjs');
const { parseSubscription,validateSubscriptionUrl } = require('../electron/services/sourceSubscriptions.cjs');
const { readingLink } = require('../electron/services/readingRules.cjs');
const DAY = 86400000;
const feed = {type:'add',value:'https://feed.example/index.json',label:'选集'};

function pack(version='1',host='shelf') {
  return {schema:1,video:[{name:'movies',version,api:'https://video.example/api.php/provide/vod'}],
    novel:[{bookSourceName:'books',bookSourceUrl:'https://'+host+'.example/',version,
      searchUrl:'/find?q={{key}}',ruleSearch:{bookList:'article',name:'a@text',bookUrl:'a@href'},
      ruleToc:{chapterList:'li',chapterName:'a@text',chapterUrl:'a@href'},ruleContent:{content:'article@text'}}],
    comic:[{name:'comics',version,baseURL:'https://'+host+'.example/',searchURL:'/search/@keyword',
      searchList:'article',chapterSelector:'li a',imageSelector:'img'}]};
}

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'il-maint-test-'));
  const store = new AppStore(tmp);
  const rows = [], tests = [], disabled = new Set();
  const ctx = {time:100*DAY,store,rows,tests,disabled,pack:pack(), decide:()=>true, idle:true};
  const options = {
    now:()=>ctx.time,idle:()=>ctx.idle,modules:{enabled:m=>!disabled.has(m)},
    probe:async(d,s,keyword)=>{tests.push([d,s.id,s.version,keyword]);return ctx.decide(d,s);},
    subscriptions:{
      validateSubscriptionUrl,fetchSubscription:async(_,options)=>parseSubscription(ctx.pack,options),
      fetchKazumiIndex:async()=>rows,fetchKazumiRule:async name=>rows.find(s=>s.name===name),
    },
  };
  ctx.reset = ()=>{ctx.manager?.stop();ctx.manager=new SourceMaintenance(store,options);};
  ctx.reset();
  t.after(()=>{ctx.manager.stop();fs.rmSync(tmp,{recursive:true,force:true});});
  return ctx;
}
const makeVideo = (name,version='1')=>({name,id:'kazumi-'+name,version,baseURL:'https://'+name.toLowerCase()+'.example',
  title:name,category:'anime',enabled:true,priority:99});
const bad = sourceId=>({sourceId,issue:'timeout',items:[]});

test('new installs maintain existing sources only, even during a manual check after subscribing',async t=>{
  const ctx=fixture(t), {manager:m,rows,store}=ctx;
  rows.push(makeVideo('DM84','1.6'),makeVideo('extra'));
  assert.equal(m.status().automatic,true);
  assert.equal(m.status().discover,false);
  const first=await m.run(false);
  assert.equal(first.last.updated,1);
  assert.equal(first.last.added,0);
  assert.equal(store.getSources().find(row=>row.id==='DM84').version,'1.6');
  assert.equal(ctx.tests.length,1);
  m.command(feed);
  ctx.tests.length=0;
  assert.equal((await m.run()).last.added,0);
  assert.deepEqual(ctx.tests,[]);
  assert.ok(!store.getSources().some(row=>row.name==='extra'));
  m.command({type:'automatic',value:false});
  m.command({type:'discover',value:true});
  ctx.reset();
  assert.equal(ctx.manager.status().automatic,false);
  assert.equal(ctx.manager.status().discover,true);
  await ctx.manager.run(false);
  assert.deepEqual(ctx.tests,[]);
  assert.equal((await ctx.manager.run()).last.added,4);
  ctx.manager.command({type:'discover',value:false});
  ctx.pack=pack('2');
  rows.push(makeVideo('another'));
  const later=await ctx.manager.run();
  assert.deepEqual([later.last.updated,later.last.added],[3,0]);
});

test('an old persisted true, missing data or a non-boolean flag cannot silently opt into new sources',async t=>{
  const ctx=fixture(t),{store,rows}=ctx;
  rows.push(makeVideo('extra'));
  for (const saved of [{},{discover:true},{discover:'true',discoverOptIn:true},
    {discover:true,discoverOptIn:1},{discover:false,discoverOptIn:true}]) {
    store._writeJson(store.files.sourceMaintenance,{...saved,automatic:false});
    ctx.reset();
    const state=await ctx.manager.run();
    assert.equal(state.automatic,false);
    assert.equal(state.discover,false);
    assert.equal(state.last.added,0);
  }
  assert.deepEqual(ctx.tests,[]);
  ctx.manager.command({type:'discover',value:true});
  ctx.reset();
  assert.equal((await ctx.manager.run()).last.added,1);
  const installed=store.getSources().find(s=>s.name==='extra');
  const legacy=JSON.parse(fs.readFileSync(store.files.sourceMaintenance,'utf8'));
  delete legacy.discoverOptIn;
  store._writeJson(store.files.sourceMaintenance,legacy);
  ctx.reset();
  rows[0]=makeVideo('extra','2');
  rows.push(makeVideo('other'));
  const migrated=await ctx.manager.run();
  assert.deepEqual([migrated.discover,migrated.last.updated,migrated.last.added],[false,1,0]);
  assert.equal(store.getSources().find(s=>s.id===installed.id).enabled,true);
});

test('switching off while a candidate is being verified cancels the late installation',async t=>{
  const ctx=fixture(t),{manager:m,rows,store}=ctx;
  rows.push(makeVideo('extra'));
  m.command({type:'discover',value:true});
  let release;
  ctx.decide=()=>new Promise(resolve=>{release=resolve;});
  const running=m.run();
  await new Promise(resolve=>setImmediate(resolve));
  m.command({type:'discover',value:false});
  release(true);
  assert.equal((await running).discover,false);
  assert.ok(!store.getSources().some(s=>s.name==='extra'));
  ctx.reset();
  assert.equal(ctx.manager.status().discover,false);
});

test('subscribed sources must match the query and parse a full public catalogue, without reading the work', async()=>{
  const data = parseSubscription(pack());
  for (const domain of ['video','novel','comic']) {
    const calls = [];
    const s = data[domain][0], signal = new AbortController().signal;
    async function read(url,{headers}) {
      calls.push(url);
      assert.ok(!headers.Cookie && !headers.Authorization);
      if(domain==='video') return JSON.stringify({list:[{vod_name:'测试作品',vod_id:'1',
        vod_play_from:'line',vod_play_url:'第一集$https://video.example/ep'}]});
      return url.endsWith('/book')?'<ul><li><a href="/ch1">第一章</a></li></ul>':
        '<article><a href="/book">测试作品</a></article>';
    }
    assert.ok(await validateCatalogue(domain,s,'测试作品',read,signal));
    assert.equal(calls.length,2);
    assert.equal(await validateCatalogue(domain,s,'无关',read,signal),false);
    assert.equal(calls.length,3);
  }
  const reject = async url=>url.endsWith('/book')?
    '<li><a href="/one">1</a><a href="https://localhost/other">2</a></li>':
    '<article><a href="/book">测试作品</a></article>';
  assert.equal(await validateCatalogue('comic',data.comic[0],'测试作品',reject,AbortSignal.timeout(1000)),false);
});

test('only verified entries are added, disabled modules stay untouched, rollback keeps stable IDs and skips the rejected version',async t=>{
  const ctx=fixture(t), {manager:m,rows,store}=ctx;
  const old=store.getSources().find(s=>s.id==='DM84');
  store.saveSources([...store.getSources(),makeVideo('legacy')]);
  rows.push(makeVideo('legacy','2'),makeVideo('DM84','1.6'),makeVideo('extra'),makeVideo('failed'));
  ctx.decide=(_,s)=>s.name!=='failed';
  ctx.disabled.add('comic');
  m.command({type:'discover',value:true});
  m.command(feed);
  const state=await m.run();
  assert.deepEqual([state.last.added,state.last.updated,state.last.skipped,state.last.failed],[3,1,1,0]);
  assert.ok(!JSON.stringify(state).includes('example'));
  assert.ok(!ctx.tests.some(t=>t[0]==='comic'));
  const live=store.getSources().find(s=>s.id===old.id);
  assert.equal(live.priority,old.priority);
  assert.equal(resolveDetailTarget(live, new URL('/episode',old.baseURL).href),'https://dm84.example/episode');
  assert.equal(store.getSources().find(s=>s.name==='legacy').version,'1');
  ctx.reset();
  const again=ctx.manager;
  again.undo();
  const back=store.getSources().find(s=>s.id===old.id);
  assert.equal(resolveDetailTarget(back,'https://dm84.example/episode'),new URL('/episode',old.baseURL).href);
  assert.equal(store.getSources().find(s=>s.name==='extra').enabled,false);
  assert.equal((await again.run()).last.updated,0);
  assert.equal(store.getSources().find(s=>s.name==='extra').enabled,false);
});

test('custom subscription upgrades, deactivation and reactivation never break a saved book or keep sending searches after removal',async t=>{
  const ctx=fixture(t), {manager:m,store}=ctx;
  m.command({type:'discover',value:true});
  m.command(feed);
  assert.equal((await m.run()).last.added,3);
  const first = store.getJsonList('novelSources',[]).find(s=>s.mode==='legado');
  ctx.pack=pack('1.1','moved');
  assert.equal((await m.run()).last.updated,3);
  const current=()=>store.getJsonList('novelSources',[]).find(s=>s.id===first.id);
  assert.equal(readingLink(current(),{url:'https://shelf.example/id'},'url').url,'https://moved.example/id');
  const remove={type:'remove',value:m.status().feeds[0].id};
  m.command(remove);
  assert.equal(current().enabled,false);
  assert.equal(m.status().canUndo,false);
  ctx.tests.length=0;
  await m.run();
  assert.equal(ctx.tests.length,0);
  m.command({type:'discover',value:false});
  m.command(feed);
  await m.run();
  assert.equal(current().enabled,false);
  assert.equal(ctx.tests.length,0);
  m.command({type:'discover',value:true});
  await m.run();
  assert.equal(current().enabled,true);
  m.undo();
  assert.equal(current().enabled,false);
});

test('new version outranks failed-source recheck, then rollback requires an independently working previous version',async t=>{
  const ctx=fixture(t), {manager:m,store}=ctx;
  m.command({type:'discover',value:true});
  m.command(feed);
  await m.run();
  const source=()=>store.getSources().find(s=>s.name==='movies');
  const id=source().id;
  const fail=()=>{for (let i=0;i<3;i++)m.record('video',bad(id));};
  fail();
  assert.equal(m.paused('video',id),true);
  ctx.pack=pack('2');
  await m.run();
  assert.equal(source().version,'2');
  fail();
  ctx.decide=(_,s)=>s.version==='1';
  ctx.time+=3*DAY;
  assert.equal((await m.run(false)).last.recovered,1);
  assert.equal(source().version,'1');
  assert.equal(m.paused('video',id),false);
  assert.equal((await m.run()).last.updated,0);
});

test('preserves existing manual changes and prevents installation if a user edits a rule mid-test',async t=>{
  const ctx=fixture(t),{manager:m,store,rows}=ctx;
  const change=()=>store.saveSources(store.getSources().map(x=>x.id==='DM84'?{...x,baseURL:'https://mine.example'}:x));
  rows.push(makeVideo('DM84','2'));
  ctx.decide=()=>{change();return true;};
  await assert.rejects(m.run(),/已改变/);
  ctx.tests.length=0;
  await m.run();
  assert.equal(ctx.tests.length,0);
  assert.equal(store.getSources().find(s=>s.id==='DM84').baseURL,'https://mine.example');
});

test('auto-discovery has a separate cadence, can be disabled, and yields to activity',async t=>{
  const ctx=fixture(t), {manager:m,rows}=ctx;
  m.command({type:'discover',value:true});
  await m.run(false);
  rows.push(makeVideo('extra'));
  ctx.time+=DAY;
  assert.equal((await m.run(false)).last.added,0);
  ctx.time+=6*DAY;
  ctx.idle=false;
  await m.run(false);
  assert.equal(ctx.tests.length,0);
  ctx.idle=true;
  assert.equal((await m.run(false)).last.added,1);
  rows.push(makeVideo('extra2'));
  m.command({type:'discover',value:false});
  assert.equal((await m.run()).last.added,0);
  m.command({type:'automatic',value:false});
  ctx.reset();
  assert.equal(ctx.manager.status().automatic,false);
});

test('scheduled edits do not reject in-flight extra batches or contaminate the new provider health', async()=>{
  const record=[];
  const c=new SearchCoordinator(null,{parallel:1,maintenance:{paused:()=>false,record:(_,g)=>record.push(g)}});
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false,send(){}});
  c.register('video',()=>['1','2'].map(sourceId=>({sourceId,run:async()=>{c.changed('video');return bad(sourceId);}})));
  const result=await c.run(sender,{id:'video',keyword:'作品',token:'one'});
  assert.equal(result.length,2);
  assert.equal(record.length,0);
});
