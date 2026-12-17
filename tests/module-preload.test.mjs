import test from 'node:test';
import assert from 'node:assert/strict';
import { entryLoader, prepareEntry, warmVisible } from '../src/core/modulePreload.mjs';
import { createDiscoveryCache } from '../src/core/discoveryCache.mjs';
import { getVideoShelf, fetchDiscoverFeeds, videoListingsCache } from '../electron/services/discoverFeeds.cjs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('idle import, pointer and mount share one component, but preparation requires selection', async () => {
  let loads=0, selected=0;
  const mod = { load:entryLoader(async()=>{
    loads++;
    return {default:()=>{},prepare:({page})=>{assert.equal(page,'flow');selected++;}};
  }) };
  const pending = mod.load();
  assert.equal(mod.load.peek(),undefined);
  prepareEntry(mod,null);
  assert.equal(mod.load(),pending);
  const entry = await pending;
  assert.equal(mod.load.peek(),entry);
  assert.equal(selected,0);
  prepareEntry(mod,{page:'flow'});
  assert.equal(selected,1);
  assert.equal(loads,1);
});

test('failed speculative entry import is retryable',async()=>{
  let loads = 0;
  const mod={load:entryLoader(async()=>{if(++loads===1)throw Error('transient');return {default:()=>{}}})};
  prepareEntry(mod);
  await assert.rejects(mod.load(),/transient/);
  assert.equal(mod.load.peek(),undefined);
  assert.ok((await mod.load()).default);
  assert.equal(loads,2);
});

test('idle work honors visibility, landing page, order and cancellation without opening sites',async()=>{
  const document = new EventTarget();
  document.hidden=true;
  const calls=[], queue=new Map();
  let key=0;
  const win={document,requestIdleCallback(fn){queue.set(++key,fn);return key;},cancelIdleCallback(id){queue.delete(id)}};
  const run=async()=>{const [id,fn]=queue.entries().next().value;queue.delete(id);await fn();};
  const mod=(id,props={})=>({id,enabled:true,landing:'discover',load:entryLoader(()=>{calls.push(id);return {}}),...props});
  const preferred=mod('comic');
  const visible=[mod('hidden',{hidden:true}),mod('disabled',{enabled:false}),mod('detached'),
    mod('local',{kind:'web'}),mod('video',{landing:'search'}),preferred,mod('novel')];
  const stop=warmVisible({visible,preferred},['detached'],id=>calls.push('prime '+id),win);
  assert.equal(queue.size,0);
  document.hidden=false;
  document.dispatchEvent(new Event('visibilitychange'));
  await run();
  assert.deepEqual(calls,['comic','prime comic']);
  await run();
  assert.deepEqual(calls,['comic','prime comic','video']);
  stop();
  assert.equal(queue.size,0);
});

test('primed reading shelves refresh only when selected and never restore stale data after clear or live results',async()=>{
  const data=title=>({items:[{title}]});
  let live=0, resolve;
  const cache=createDiscoveryCache(async()=>{live++;return data('live')});
  const novel=cache('novel'), comic=cache('comic');
  await novel.prime(async()=>data('disk'));
  await comic.prime(async()=>({...data('old'),stale:true}));
  assert.equal(live,0);
  assert.equal(comic.read().items[0].title,'old');
  await novel.load();
  assert.equal(live,0);
  await comic.load();
  assert.equal(live,1);
  assert.equal(comic.read().items[0].title,'live');
  for (const cleared of [false,true]) {
    comic.invalidate();
    const late=comic.prime(()=>new Promise(done=>{resolve=done}));
    if (cleared) comic.invalidate(); else await comic.load();
    resolve(data('late'));
    await late;
    assert.equal(comic.read().items[0]?.title,cleared?undefined:'live');
  }
});

test('video landing page is bounded, filtered and scoped to the current sources and cache policy across restarts',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'il-video-peek-'));
  t.after(async()=>{videoListingsCache.clear();await rm(dir,{recursive:true,force:true})});
  const store={dataDir:dir}, options={includeMovies:false,sources:[{
    id:'huazidm',searchApiConfig:{request:{url:'https://fixture.invalid/catalog'}}
  }]};
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({
    list:Array.from({length:20},(_,i)=>({vodId:i+1,vodName:'片'+i,vodPic:'https://fixture.invalid/1?token=private'}))
  })});
  const shelf=getVideoShelf(store);
  assert.equal(await shelf.peek(options),null);
  assert.equal(calls,0);
  await fetchDiscoverFeeds({...options,store,force:true});
  const sent=calls;
  await shelf.stats();
  const reboot=getVideoShelf({dataDir:dir});
  const snapshot=await reboot.peek(options);
  assert.equal(snapshot.anime.length,12);
  assert.equal(snapshot.anime[0].title,'片0');
  assert.equal(snapshot.anime[0].cover,'');
  assert.equal(await reboot.peek({...options,includeMovies:true}),null);
  assert.equal(await reboot.peek({...options,sources:[]}),null);
  assert.equal(await reboot.peek({...options,page:2}),null);
  reboot.setEnabled(false);
  assert.equal(await reboot.peek(options),null);
  await reboot.clear();
  reboot.setEnabled(true);
  assert.equal(await reboot.peek(options),null);
  assert.equal(calls,sent);
});
