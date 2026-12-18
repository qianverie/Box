import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React, {act, createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {load} from './music-renderer.mjs';

const HeartSync = load('modules/music/HeartSync.jsx').default;
const account = {loggedIn:true,profile:{userId:71,nickname:'燕子'}};
const plan = {
  localCount:8, cloudCount:10, addLocal:3, addCloud:1, removeLocal:0, removeCloud:0, mergeOnly:true,
};

async function mount(t, reply, initial = account) {
  const {window} = new JSDOM('<main></main>');
  const {document} = window;
  const stubs = {window, document, IS_REACT_ACT_ENVIRONMENT:true};
  const original = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,stubs);
  const root = createRoot(document.querySelector('main'));
  const calls = [], events = new Set(), refreshes = [];
  let logins = 0;
  window.animeBox = {
    music:{hearts:async params => { calls.push(params); return reply(params); }},
    windows:{onEvent:listener => {events.add(listener); return () => events.delete(listener);}},
  };
  const show = user => act(async () => {
    const ctx = {account:user, refresh:data => refreshes.push(data), login:() => logins++};
    root.render(createElement(HeartSync,{ctx}));
  });
  t.after(() => {
    act(() => root.unmount());
    window.close();
    for (const key of Object.keys(stubs)) {
      if (original[key]) Object.defineProperty(globalThis,key,original[key]);
      else delete globalThis[key];
    }
  });
  await show(initial);
  const button = name => [...document.querySelectorAll('button')].find(el => el.textContent === name);
  return {
    calls, refreshes, show, button, events, document, hide:() => act(async () => root.render(null)),
    get text() { return document.body.textContent; },
    get logins() { return logins; },
    click:name => act(async () => {
      const target = button(name);
      assert.ok(target, '未找到 ' + name + ' · ' + document.body.textContent);
      target.click();
    }),
  };
}

test('opening the panel only checks status, and cancellation never submits the merge', async t => {
  const ui = await mount(t, ({action}) => {
    if (action === 'preview') return {enabled:false, preview:plan, token:'one-use'};
    if (action === 'enable') return {enabled:true, paired:11, lastSync:Date.now(), cloudChanged:true};
    return {enabled:false};
  });
  assert.deepEqual(ui.calls,[{action:'status',userId:71}]);
  assert.equal(ui.button('确认合并并开启'),undefined);
  await ui.click('预览合并');
  assert.deepEqual([...ui.document.querySelectorAll('tbody tr')].map(tr =>
    [...tr.children].map(el => el.textContent)), [['本机','8','3','0','11'],['网易云','10','1','0','11']]);
  await ui.click('取消');
  assert.deepEqual(ui.calls.at(-1), {action:'cancel',userId:71,token:'one-use'});
  assert.ok(!ui.calls.some(call => call.action === 'enable'));
  await ui.click('预览合并');
  await ui.click('确认合并并开启');
  assert.deepEqual(ui.calls.at(-1), {action:'enable',userId:71,token:'one-use'});
  assert.deepEqual(ui.refreshes,[{action:'like'}]);
  assert.match(ui.text,/已配对 11 首/);
  await ui.click('关闭同步');
  assert.equal(ui.calls.at(-1).action,'disable');
  assert.match(ui.text,/未开启/);
});

test('a paused sync shows affected songs and requires explicit confirmation after a fresh preview', async t => {
  const ui = await mount(t, ({action}) => {
    if (action === 'preview') return {enabled:true,token:'check', preview:{
      ...plan, mergeOnly:false, removeLocal:1, removeCloud:1, warning:'请核对数量',
      removals:[{id:'10',side:'local',title:'保留或取消'},{id:'11',side:'cloud'}],
    }};
    if (action === 'confirm') throw Error('红心已变化，请重新预览');
    return {enabled:true,needsConfirmation:true,paused:true,message:'等待核对'};
  });
  assert.equal(ui.button('立即同步'),undefined);
  await ui.click('重新预览');
  assert.match(ui.text,/请核对数量/);
  assert.match(ui.text,/保留或取消/);
  assert.match(ui.text,/歌曲编号 11/);
  await ui.click('确认取消红心并同步');
  assert.deepEqual(ui.calls.at(-1),{action:'confirm',token:'check',userId:71});
  assert.match(ui.text,/红心已变化/);
  assert.equal(ui.button('确认取消红心并同步'),undefined);
});

test('a guest never contacts sync and the previous user cannot reopen a late preview', async t => {
  let finish;
  const ui = await mount(t, ({action}) => action === 'preview'
    ? new Promise(resolve => { finish = resolve; }) : {enabled:false}, {loggedIn:false});
  assert.equal(ui.calls.length,0);
  await ui.click('登录网易云音乐');
  assert.equal(ui.logins,1);
  await ui.show(account);
  await ui.click('预览合并');
  await ui.show({loggedIn:true,profile:{userId:72,nickname:'新账号'}});
  await act(async () => finish({enabled:false,token:'late',preview:plan}));
  assert.doesNotMatch(ui.text,/燕子|确认合并并开启/);
  assert.match(ui.text,/新账号/);
  await act(async () => ui.events.forEach(send => send({type:'music-hearts-changed'})));
  assert.deepEqual(ui.calls.at(-1),{action:'status',userId:72});
  await ui.show({...account, stale:true});
  assert.equal(ui.button('预览合并'),undefined);
  assert.ok(ui.button('重新登录网易云音乐'));
});

test('removal details paginate locally and a numeric zero exclusion count adds no stray label', async t => {
  const removals = Array.from({length:19},(_, i) => ({
    side:'local', id:String(i+1), title:'曲目 ' + (i+1),
  }));
  const ui = await mount(t, ({action}) => action === 'preview' ? {
    enabled:true, needsConfirmation:true, token:'large',
    preview:{...plan, localCount:30, removeLocal:19, excluded:0, removals},
  } : {enabled:true, needsConfirmation:true, paused:true});
  await ui.click('重新预览');
  const get = selector => ui.document.querySelector(selector);
  const main = get('.il-heart-main');
  assert.ok(![...main.childNodes].some(el => el.nodeType === 3 && el.textContent.trim() === '0'));
  assert.equal(get('details').open,false);
  await act(async () => get('summary').click());
  assert.ok(get('details').open);
  assert.equal(ui.document.querySelectorAll('li').length,8);
  assert.equal(get('nav output').textContent,'1 / 3');
  assert.ok(ui.button('上一页').disabled);
  const confirm = ui.button('确认取消红心并同步');
  await ui.click('下一页');
  await ui.click('下一页');
  assert.equal(ui.document.querySelectorAll('li').length,3);
  assert.match(get('ul').textContent,/曲目 19/);
  assert.equal(ui.button('确认取消红心并同步'),confirm);
  assert.ok(ui.button('下一页').disabled);
  assert.equal(ui.calls.length,2);
  await ui.click('关闭预览，保持暂停');
  assert.deepEqual(ui.calls.at(-1),{action:'cancel',userId:71,token:'large'});
  assert.equal(ui.button('立即同步'),undefined);
});

test('enabled preview explains continued sync, and stopping a live sync supersedes its response', async t => {
  let finish;
  const ui = await mount(t, ({action}) => {
    if (action === 'sync') return new Promise(resolve => { finish = resolve; });
    if (action === 'preview') return {enabled:true,preview:plan,token:'active'};
    return {enabled:action !== 'disable'};
  });
  await ui.click('预览变更');
  assert.ok(ui.button('关闭同步'));
  await ui.click('关闭预览，仍自动同步');
  await ui.click('立即同步');
  assert.ok(!ui.button('关闭同步').disabled);
  await ui.click('关闭同步');
  await act(async () => finish({enabled:true,cloudChanged:true}));
  assert.match(ui.text,/未开启/);
  assert.equal(ui.button('立即同步'),undefined);
  assert.equal(ui.refreshes.length,0);
  assert.deepEqual(ui.calls.at(-1),{action:'disable',userId:71});
});

test('leaving and reopening the library tab during activation preserves the stop control', async t => {
  let live = false, finish;
  const ui = await mount(t, ({action}) => {
    if (action === 'preview') return {enabled:false, preview:plan, token:'enable-once'};
    if (action === 'enable') {
      live = true;
      return new Promise(resolve => { finish = resolve; });
    }
    if (action === 'disable') live = false;
    return {enabled:false,enabling:live,inProgress:live};
  });
  await ui.click('预览合并');
  await ui.click('确认合并并开启');
  assert.match(ui.text,/正在合并红心/);
  await ui.hide();
  assert.equal(ui.events.size,0);
  await ui.show(account);
  assert.deepEqual(ui.calls.map(c => c.action),['status','preview','enable','status']);
  assert.match(ui.text,/正在合并红心/);
  assert.doesNotMatch(ui.text,/未开启|待核对|预览合并/);
  assert.ok(!ui.button('关闭同步').disabled);
  await ui.click('关闭同步');
  assert.deepEqual(ui.calls.at(-1),{action:'disable',userId:71});
  await act(async () => finish({enabled:true,cloudChanged:true}));
  assert.equal(ui.refreshes.length,0);
  assert.match(ui.text,/未开启/);
  assert.equal(ui.button('关闭同步'),undefined);
});
