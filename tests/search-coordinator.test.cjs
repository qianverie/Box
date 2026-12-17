const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {SearchCoordinator} = require('../electron/services/searchCoordinator.cjs');

function windowStub() {
  const sender = new EventEmitter();
  sender.isDestroyed = () => false;
  sender.messages = [];
  sender.send = (type, message) => {
    assert.equal(type,'search:result');
    sender.messages.push(message);
  };
  return sender;
}
const request = (token, id = 'video') => ({id, keyword:'测试', scope:'all', token});
const success = {items:[{title:'匹配'}]};
const source = (sourceId, run) => ({sourceId, sourceName:sourceId, run});

test('a fast film source after many slow sources renders first, final order follows the plan', async () => {
  const engine = new SearchCoordinator();
  const sender = windowStub();
  let release;
  const slow = new Promise(resolve=>{release=resolve;});
  const list = Array.from({length:19},(_,i)=>source(String(i),()=>i===18?success:slow));
  engine.register('video',({keyword,scope})=>{
    assert.deepEqual([keyword,scope],['测试','all']);
    return list;
  });
  const done=engine.run(sender,request('A'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sender.messages.map(m=>[m.group.sourceId,m.total,m.token]),[['18',19,'A']]);
  release({items:[]});
  assert.deepEqual((await done).map(group=>group.sourceId),list.map(item=>item.sourceId));
  assert.deepEqual(sender.eventNames(),[]);
});

test('two failures start cooldown, explicit retry bypasses it, clean results reset health', async () => {
  let now=500, calls=0, mode='timeout';
  const engine=new SearchCoordinator(null,{now:()=>now});
  engine.register('comic',()=>[source('a',()=>{
    calls++;
    return mode?{items:[],issue:mode,error:mode}:{items:[]};
  })]);
  engine.register('novel',()=>[source('a',()=>success)]);
  const sender=windowStub(), attempt=async id=>(await engine.run(sender,{...request('sample','comic'),sourceId:id}))[0];
  await attempt();
  await attempt();
  assert.equal((await attempt()).retryAt,now+30000);
  assert.equal(calls,2);
  assert.equal((await engine.run(sender,request('nov','novel')))[0].items.length,1);
  await attempt('a');
  assert.equal(calls,3);
  assert.equal((await attempt()).retryAt,now+60000);
  now+=60000;
  mode=null;
  assert.equal((await attempt()).issue,undefined);
  mode='network';
  await attempt();
  assert.equal((await attempt()).issue,'network');
  assert.equal((await attempt()).issue,'cooldown');
  engine.reset('comic');
  mode='verify';
  for(let i=0;i<4;i++) assert.equal((await attempt()).issue,'verify');
  await assert.rejects(attempt('foreign'), /移除/);
});

test('partial catalogue failures do not suppress matching or healthy empty lists',async()=>{
  const sender=windowStub();
  const engine=new SearchCoordinator();
  engine.register('novel',()=>[
    source('some',()=>({items:[{title:'book'}],issue:'network'})),
    source('none',()=>({items:[],issue:'timeout',partial:true})),
  ]);
  for(let n=0;n<4;n++){
    const results=await engine.run(sender,request('partial','novel'));
    assert.deepEqual(results.map(r=>r.issue),['network','timeout']);
  }
});

test('cancel, replacement and destruction isolate renderers and modules even with identical tokens', async () => {
  const engine = new SearchCoordinator();
  const a = windowStub(), b = windowStub();
  const signals=[];
  const tasks = ()=>[source('s',signal=>{signals.push(signal);return new Promise(()=>{});})];
  engine.register('novel',tasks);
  engine.register('video',tasks);
  const a1=engine.run(a,request('first'));
  const b1=engine.run(b,request('first'));
  const a2=engine.run(a,request('reader','novel'));
  const a3=engine.run(a,request('replacement'));
  assert.deepEqual(signals.map(s=>s.aborted),[true,false,false,false]);
  engine.cancel(a,'first');
  a.emit('did-start-navigation',{isMainFrame:false,isSameDocument:false});
  a.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});
  assert.deepEqual(signals.map(s=>s.aborted),[true,false,false,false]);
  engine.cancel(a,'reader');
  assert.deepEqual(signals.map(s=>s.aborted),[true,false,true,false]);
  a.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});
  b.emit('destroyed');
  assert.deepEqual(await Promise.all([a1,b1,a2,a3]),[[],[],[],[]]);
  assert.equal(engine.active.size,0);
  assert.ok(signals.every(s=>s.aborted));
  assert.deepEqual([...a.messages,...b.messages],[]);
  assert.deepEqual([...a.eventNames(),...b.eventNames()],[]);
});

test('one throw or non-cooperative provider never takes down the entire batch, disabled domains cannot run', async () => {
  const sender=windowStub();
  const engine=new SearchCoordinator({enabled:id=>id==='comic'},{timeout:20});
  engine.register('video',()=>{throw Error('should not run');});
  engine.register('comic',()=>[
    source('broken',()=>{throw Error('secret URL');}),
    source('silent',()=>new Promise(()=>{})),
    source('ok',()=>success),
  ]);
  await assert.rejects(engine.run(sender, request('disabled')),/停用/);
  const results=await engine.run(sender,request('ok','comic'));
  assert.deepEqual(results.map(r=>r.issue),['unavailable','timeout',undefined]);
  assert.doesNotMatch(JSON.stringify(results),/secret/);
  assert.equal(results[2].items.length,1);
  assert.equal(sender.messages.length,3);
});
