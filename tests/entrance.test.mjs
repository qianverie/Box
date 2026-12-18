import test from 'node:test';
import assert from 'node:assert/strict';
import { partitionModules, projectPlanes } from '../src/core/entrance.mjs';
import { configuredRegistry } from '../src/core/modulePolicy.mjs';
import * as entrance from '../src/core/entrance.mjs';
import {JSDOM} from 'jsdom';
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {load} from './music-renderer.mjs';

const ids = ['video', 'comic', 'novel', 'music', 'platforms'];
const builtins = ids.map((id, i) => ({
  id, name: id, schema: 'interlude.module/v1', tabs: [{ id:'main', label:'Main' }],
  order:i, load() {},
}));

test('the five planes, primary shortcuts and overflow follow the same visible order', () => {
  const extras = Array.from({length: 9}, (_, i) => ({id:'local-' + i, name:'web ' + i}));
  const { visible } = configuredRegistry(builtins, extras, {
    order:['music', ...ids.filter(id => id !== 'music')], hidden:['comic'], disabled:['novel'], landing:{},
  }, () => {});
  const { primary, overflow } = partitionModules(visible);
  assert.deepEqual(primary.map(m => m.id), ['music', 'video', 'platforms', 'local-0', 'local-1']);
  assert.equal(overflow.length, 7);
  assert.deepEqual(projectPlanes(primary).map(p => p.module), primary);
  assert.deepEqual([...primary,...overflow], visible);
});

test('all entry origins fall on their own face, left to right, for every visible count', () => {
  for (let count = 1; count <= 5; ++count) {
    const planes = projectPlanes(builtins.slice(0,count));
    assert.equal(planes.length, count);
    let previous = 0;
    for (const p of planes) {
      const origin = parseFloat(p.origin);
      const [,left,right] = p.path.match(/^M(-?\d+) \d+L(\d+) /);
      const x = (1600 - origin * 14.9) / 0.91;
      assert.ok(x > Number(left) && x < Number(right));
      assert.ok(origin > previous && origin < 100);
      previous = origin;
    }
  }
});

test('hiding everything leaves no actionable plane', () => {
  const {primary, overflow} = partitionModules([]);
  assert.equal(overflow.length,0);
  assert.ok(projectPlanes(primary).every(p => !p.module));
});

const Interlude=load('components/Interlude.jsx',{
  '../modules':{useModules:()=>({visible:builtins})},
  '../core/entrance.mjs':entrance,'./interlude.svg':'home.svg','./interlude.css':{},
}).default;

function mount(t,reduced=false) {
  const dom=new JSDOM('<div id="app"></div>',{pretendToBeVisual:true});
  const win=dom.window;
  const previous={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:globalThis.IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis,{window:win,document:win.document,IS_REACT_ACT_ENVIRONMENT:true});
  const prefs=new win.EventTarget();
  prefs.matches=reduced;
  win.matchMedia=()=>prefs;
  let token=0;
  const frames=new Map();
  win.requestAnimationFrame=fn=>{frames.set(++token,fn);return token;};
  win.cancelAnimationFrame=id=>frames.delete(id);
  const cut={animationName:'il-depart',currentTime:0,effect:{getComputedTiming:()=>({endTime:370})}};
  const title={animationName:'il-release',currentTime:0};
  win.HTMLElement.prototype.getAnimations=()=>[cut,title];
  const root=createRoot(win.document.getElementById('app'));
  function Demo() {
    const [domain,open]=React.useState('welcome');
    return React.createElement(Interlude,{home:domain==='welcome',domain,onOpen:open,detached:[],onPrepare(){}},
      React.createElement('main',{'data-section':domain}));
  }
  t.after(()=>{act(()=>root.unmount());win.close();Object.assign(globalThis,previous);});
  act(()=>root.render(React.createElement(Demo)));
  return {
    cut,title,frames,prefs,
    click:id=>act(()=>win.document.querySelector('[data-entry='+id+']').click()),
    layer:()=>win.document.querySelector('.il-entrance'),
    domain:()=>win.document.querySelector('main').dataset.section,
    tick:ms=>act(()=>{const pending=[...frames.values()];frames.clear();pending.forEach(fn=>fn(ms));}),
  };
}

for (const id of ids) test('cold home → '+id+' retains the painted artwork and survives missed frames',t=>{
  const ui=mount(t);
  const layer=ui.layer();
  ui.click(id);
  assert.equal(ui.domain(),id);
  assert.equal(ui.layer(),layer);
  assert.equal(layer.dataset.motion,'enter');
  assert.ok(layer.querySelector('[data-plane='+id+'].is-lit'));
  // The original cold trace skipped from 33 ms to 317 ms. The clock also
  // must not consume any time while waiting for the first frame.
  ui.tick(200);
  assert.equal(ui.cut.currentTime,0);
  ui.tick(217);ui.tick(233);ui.tick(517);
  assert.ok(ui.cut.currentTime>33 && ui.cut.currentTime<=57);
  assert.equal(ui.cut.currentTime,ui.title.currentTime);
  for (let f=1;f<=44;f++) ui.tick(517+f*1000/120);
  assert.equal(ui.layer(),null);
  assert.equal(ui.frames.size,0);
});

test('a second selection or Home releases the old clock and ignores an already queued frame',t=>{
  const ui=mount(t);
  ui.click('music');
  const late=[...ui.frames.values()][0];
  ui.click('novel');
  assert.equal(ui.frames.size,0);
  assert.equal(ui.layer(),null);
  ui.click('welcome');
  act(()=>late(601));
  assert.equal(ui.layer().dataset.motion,'back');
  ui.click('platforms');
  assert.equal(ui.layer().dataset.motion,'enter');
  act(()=>ui.prefs.dispatchEvent(new window.Event('change')));
  assert.equal(ui.layer(),null);
  assert.equal(ui.frames.size,0);
});

test('reduced motion never leaves an invisible home overlay intercepting input',t=>{
  const ui=mount(t,true);
  ui.click('comic');
  assert.equal(ui.layer(),null);
  assert.equal(ui.frames.size,0);
  ui.click('welcome');
  assert.ok(ui.layer());
  assert.equal(ui.layer().dataset.motion,undefined);
});
