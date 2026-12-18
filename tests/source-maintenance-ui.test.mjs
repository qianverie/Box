import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {load} from './music-renderer.mjs';

const ContentMaintenance=load('components/ContentMaintenance.jsx',{'./contentMaintenance.css':{}}).default;

test('source settings render unselected defaults and distinguish opt-in from updating existing rules', async t=>{
  const {window}=new JSDOM('<main></main>');
  const {document}=window;
  const globals={window,document,IS_REACT_ACT_ENVIRONMENT:true};
  const original=Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,globals);
  const root=createRoot(document.querySelector('main'));
  t.after(()=>{
    act(()=>root.unmount());
    window.close();
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis,key,original[key]);
      else delete globalThis[key];
    }
  });
  let state={automatic:true,totals:[],feeds:[]},notify;
  const commands=[];
  window.animeBox={maintenance:{
    status:async()=>state,
    onChanged:handler=>{notify=handler;return ()=>{notify=null;};},
    command:async({type,value})=>{
      commands.push([type,value]);
      return state={...state,[type]:value};
    },
  }};
  await act(async()=>root.render(React.createElement(ContentMaintenance)));
  const [maintain,discover]=document.querySelectorAll('[role=switch]');
  const value=el=>el.getAttribute('aria-checked');
  assert.deepEqual([value(maintain),value(discover)],['true','false']);
  assert.match(document.getElementById(discover.getAttribute('aria-describedby')).textContent,/只维护已有规则/);
  await act(async()=>maintain.click());
  assert.deepEqual([value(maintain),value(discover)],['false','false']);
  await act(async()=>discover.click());
  assert.deepEqual(commands,[['automatic',false],['discover',true]]);
  assert.equal(value(discover),'true');
  assert.match(document.body.textContent,/后续搜索/);
  state={...state,discover:false};
  await act(async()=>notify());
  assert.equal(value(discover),'false');
});
