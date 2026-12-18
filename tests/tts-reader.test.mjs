import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {load} from './music-renderer.mjs';
import * as works from '../src/core/readingWorks.mjs';
import * as layout from '../src/modules/novel/readingLayout.mjs';

const Reader = load('components/NovelReader.jsx',{
  '../core/useWorkspace':{useHandoff:()=>null},
  '../core/readingWorks.mjs':works,
  '../modules/novel/readingLayout.mjs':layout,
  './CrossMediaBar.jsx':()=>null,
  './ChapterTickRail.jsx':()=>null,
  './ReaderPanel.jsx':load('components/ReaderPanel.jsx'),
}).default;
const key = 'interlude.novel.speech-mode.v1';

async function reader(t,text='第一段\n第二段') {
  const {window} = new JSDOM('<main></main>',{url:'https://reader.invalid'});
  const {document} = window;
  const calls=[],audio=[],starts=[];
  let boss;
  class FakeAudio {
    constructor() {audio.push(this);}
    async play() {this.playing=true;}
    pause() {this.playing=false;}
    removeAttribute() {this.src='';}
  }
  const initial=Object.getOwnPropertyDescriptors(globalThis);
  const env={window,document,Audio:FakeAudio,IS_REACT_ACT_ENVIRONMENT:true};
  Object.assign(globalThis,env);
  const root=createRoot(document.querySelector('main'));
  t.after(()=>{
    act(()=>root.unmount());window.close();
    for (const k of Object.keys(env)) {
      if(initial[k]) Object.defineProperty(globalThis,k,initial[k]);
      else delete globalThis[k];
    }
  });
  window.animeBox={
    appEvents:{onBossHide:handler=>{boss=handler;return ()=>{};}},
    tts:{voices:async()=>[{id:'zh-CN-XiaoxiaoNeural',label:'晓晓'}],
      synthesize:async payload=>{calls.push(payload);return {ok:true,dataUrl:'data:audio/wav;base64,AA=='};}},
    novel:{details:async()=>({chapters:[{name:'第一章',url:'one'}]}),cachedChapters:async()=>[],
      chapterContent:async()=>({ok:true,text})},
  };
  const render=()=>act(async()=>root.render(React.createElement(Reader,{
    novelItem:{sourceId:'sample',title:'故事',detailUrl:'https://reader.invalid/book'},favorites:[],
    settings:{ttsVoice:'zh-CN-XiaoxiaoNeural',ttsRate:'+0%',ttsMode:'online'},
    onAudioPlaybackStarted:()=>starts.push(true),onSaveHistory:()=>true,
  })));
  await render();
  return {window,document,calls,audio,starts,
    boss:()=>act(()=>boss()),
    reopen:async()=>{act(()=>root.render(null));await render();},
    click:name=>act(async()=>{
      const button=[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent.trim())===name);
      assert.ok(button,name);
      button.focus();button.click();
    }),
  };
}

test('first listen asks before synthesis, Escape returns focus and the choice persists across reader mounts',async t=>{
  const ui=await reader(t);
  await ui.click('听书');
  const panel=ui.document.querySelector('[aria-label="选择听书方式"]');
  assert.match(panel.textContent,/分段发送给微软/);
  assert.deepEqual(ui.calls,[]);
  assert.deepEqual(ui.starts,[]);
  act(()=>ui.document.dispatchEvent(new ui.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
  assert.equal(ui.document.querySelector('[role=dialog]'),null);
  assert.equal(ui.document.activeElement.textContent,'听书');
  assert.equal(ui.window.localStorage.getItem(key),null);
  await ui.click('听书');
  await ui.click('Windows 本机听书');
  assert.equal(ui.calls[0].mode,'local');
  assert.equal(ui.window.localStorage.getItem(key),'local');
  assert.equal(ui.audio[0].playing,true);
  await ui.click('停止听书');
  assert.equal(ui.audio[0].playing,false);
  await ui.reopen();
  await ui.click('听书');
  assert.equal(ui.calls[1].mode,'local');
  ui.boss();
  assert.equal(ui.audio.at(-1).playing,false);
});

test('reader settings stop the prior mode and only a deliberate new listen sends the next paragraph',async t=>{
  const ui=await reader(t);
  await ui.click('听书');
  await ui.click('在线听书');
  assert.equal(ui.calls[0].mode,'online');
  await ui.click('阅读设置');
  assert.ok(ui.document.querySelector('select[aria-label="听书音色"]').selectedOptions.length);
  await ui.click('Windows 本机听书');
  assert.equal(ui.audio[0].playing,false);
  assert.equal(ui.document.querySelector('select[aria-label="听书音色"]').disabled,true);
  assert.equal(ui.calls.length,1);
  await ui.click('关闭阅读设置');
  await ui.click('听书');
  const second=ui.document.querySelectorAll('article p')[1];
  await act(async()=>second.dispatchEvent(new ui.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
  assert.equal(ui.calls.at(-1).text,'第二段');
  assert.equal(ui.calls.at(-1).mode,'local');
  ui.window.localStorage.removeItem(key);
  act(()=>ui.window.dispatchEvent(new ui.window.StorageEvent('storage',{key})));
  assert.equal(ui.audio[0].playing,false);
  await ui.click('听书');
  assert.ok(ui.document.querySelector('[aria-label="选择听书方式"]'));
});

test('long paragraphs continue in bounded chunks without cutting a surrogate pair',async t=>{
  const text='甲'.repeat(1199)+'🔊乙';
  const ui=await reader(t,text);
  await ui.click('听书');
  await ui.click('Windows 本机听书');
  assert.equal(ui.calls[0].text.length,1199);
  await act(async()=>ui.audio[0].onended());
  assert.equal(ui.calls[1].text,'🔊乙');
  assert.ok(ui.calls.every(call=>call.mode==='local'));
});
