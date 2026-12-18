import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {JSDOM} from 'jsdom';
import {createMusicStats} from '../electron/services/musicStats.cjs';
import {load} from './music-renderer.mjs';

const ListeningStats = load('modules/music/ListeningStats.jsx').default;
const song = id => ({id:String(id),title:'曲目 '+id,artist:'演奏者',artists:[{id:'96',name:'演奏者'}],album:'专辑',albumId:'77'});
async function mount(t) {
  const {window} = new JSDOM('<main></main>');
  const {document} = window;
  const base = fs.realpathSync(os.tmpdir());
  const dataDir = fs.mkdtempSync(path.join(base,'interlude-stats-ui-'));
  const now = new Date(2026,4,9,18).getTime();
  const service = createMusicStats({dataDir},null,()=>now);
  for (let i=1;i<=13;i++) {
    const startMs = now-3600000*i;
    service.record({track:song(Math.min(i,12)),sessionId:'trial'+i,sequence:1,startMs,endMs:startMs+20000});
  }
  const globals = {window,document,IS_REACT_ACT_ENVIRONMENT:true};
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,globals);
  const root = createRoot(document.querySelector('main'));
  t.after(()=>{
    act(()=>root.unmount());
    window.close();
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis,key,previous[key]);
      else delete globalThis[key];
    }
    assert.equal(path.dirname(fs.realpathSync(dataDir)),base);
    assert.ok(path.basename(dataDir).startsWith('interlude-stats-ui-'));
    fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  const actions = [], queries = [];
  let callback;
  const music = {
    statsSummary:params=>service.summary(params),
    statsClear:()=>{actions.push('clear');return service.clear();},
    statsRank:async params=>{queries.push(params);return {items:[{track:song(99),playCount:null,score:66}]};},
  };
  window.animeBox = {music,windows:{onEvent:fn=>{callback=fn;return ()=>{callback=null;};}}};
  const ctx = {account:{loggedIn:false},open:route=>actions.push(route),
    play:(...args)=>actions.push(args),login:()=>actions.push('login')};
  const render = changes=>act(async()=>{Object.assign(ctx,changes);root.render(React.createElement(ListeningStats,{ctx}));});
  await render();
  return {
    document,music,actions,queries,service,render,
    changed:()=>act(async()=>callback({type:'music-stats-changed'})),
    text:()=>document.body.textContent,
    click:async name=>{
      const el = [...document.querySelectorAll('button')].find(button =>
        (button.getAttribute('aria-label') || button.textContent) === name);
      assert.ok(el,'button '+name);
      assert.equal(el.disabled,false);
      await act(async()=>el.click());
    },
  };
}

test('local statistics navigate periods, credits and playback without reading the account',async t=>{
  const ui = await mount(t);
  assert.match(ui.text(),/月度回顾/);
  assert.match(ui.text(),/00:04:20/);
  assert.equal(ui.document.querySelectorAll('.ls-row').length,10);
  assert.equal(ui.document.querySelectorAll('.ls-hours i').length,24);
  await ui.click('排行下一页');
  assert.equal(ui.document.querySelectorAll('.ls-row').length,2);
  await ui.click('排行上一页');
  await ui.click('播放 曲目 12');
  const [track,tracks,index] = ui.actions.at(-1);
  assert.equal(track.id,'12');
  assert.equal(tracks.length,12);
  assert.equal(index,0);
  await ui.click('歌曲操作 曲目 12');
  assert.equal(ui.actions.at(-1).kind,'track');
  await ui.click('歌手');
  await ui.click('查看 演奏者');
  assert.deepEqual(ui.actions.at(-1),{kind:'artist',id:'96',name:'演奏者'});
  await ui.click('专辑');
  await ui.click('查看 专辑');
  assert.equal(ui.actions.at(-1).id,'77');
  await ui.click('重复播放');
  assert.equal(ui.document.querySelectorAll('.ls-row').length,1);
  await ui.click('年');
  assert.match(ui.text(),/年度回顾/);
  assert.equal(ui.document.querySelectorAll('.ls-bars button').length,12);
  await ui.click('周');
  assert.equal(ui.document.querySelectorAll('.ls-bars button').length,7);
  await ui.click('日');
  assert.equal(ui.document.querySelectorAll('.ls-bars button').length,24);
  assert.equal(ui.queries.length,0);
});

test('local deletion requires confirmation and another window can refresh an open summary',async t=>{
  const ui = await mount(t);
  await ui.click('清空本机统计');
  assert.match(ui.text(),/无法撤销/);
  await ui.click('取消');
  assert.equal(ui.actions.length,0);
  await ui.click('清空本机统计');
  await ui.click('确认清空');
  assert.deepEqual(ui.actions,['clear']);
  assert.match(ui.text(),/00:00:00/);
  assert.equal(ui.document.querySelectorAll('.ls-row').length,0);
  await ui.changed();
  assert.equal(ui.document.querySelectorAll('.ls-row').length,0);
});

test('cloud rankings require a live account, preserve undisclosed counts and reject late results',async t=>{
  const ui = await mount(t);
  await ui.click('网易云排行');
  assert.equal(ui.queries.length,0);
  await ui.click('登录网易云音乐');
  assert.deepEqual(ui.actions,['login']);
  await ui.render({account:{loggedIn:true,profile:{userId:26}}});
  assert.match(ui.text(),/次数未公开/);
  assert.deepEqual(ui.queries,[{period:'week',userId:'26'}]);
  let finish;
  ui.music.statsRank = params => new Promise(resolve=>{ui.queries.push(params);finish=resolve;});
  await ui.click('全部时间');
  assert.deepEqual(ui.queries.at(-1),{period:'all',userId:'26'});
  await ui.render({account:{loggedIn:false}});
  await act(async()=>finish({items:[{track:song(999),playCount:4}]}));
  assert.doesNotMatch(ui.text(),/999/);
  ui.music.statsRank = async()=>{throw Error('网易云未开放此账号的听歌排行');};
  await ui.render({account:{loggedIn:true,profile:{userId:35}}});
  assert.match(ui.text(),/未开放/);
  assert.equal(ui.document.querySelectorAll('.ls-row').length,0);
});

test('available height paginates both local and cloud rankings and keeps the visible row after resize',async t=>{
  let resize, height = 425;
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  globalThis.ResizeObserver = class {
    constructor(fn) {resize = fn;}
    observe(node) {
      Object.defineProperty(node,'clientHeight',{get:()=>height});
      resize();
    }
    disconnect() {}
  };
  globalThis.getComputedStyle = () => ({getPropertyValue:key=>key==='--ls-row-height'?'55px':'36px'});
  t.after(()=>{
    for (const key of ['ResizeObserver','getComputedStyle']) {
      if (saved[key]) Object.defineProperty(globalThis,key,saved[key]);
      else delete globalThis[key];
    }
  });
  const ui = await mount(t);
  const rows = ()=>ui.document.querySelectorAll('.ls-row').length;
  assert.equal(rows(),7);
  await ui.click('排行下一页');
  assert.equal(rows(),5);
  height = 260;
  act(resize);
  assert.equal(rows(),4);
  assert.equal(ui.document.querySelector('.ls-list').start,5);
  ui.music.statsRank = async()=>({items:Array.from({length:24},(_,i)=>({track:song(i+1),playCount:3}))});
  await ui.render({account:{loggedIn:true,profile:{userId:88}}});
  await ui.click('网易云排行');
  assert.equal(rows(),4);
  height = 610;
  act(resize);
  assert.equal(rows(),10);
});
