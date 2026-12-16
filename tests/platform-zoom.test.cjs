const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const vm = require('node:vm');
const { attachPlatformZoom, platformZoomItems } = require('../electron/services/platformZoom.cjs');

function guest(factor = 1) {
  const view = new EventEmitter();
  view.ipc = new EventEmitter();
  view.mainFrame = {};
  view.isDestroyed = () => false;
  view.getZoomFactor = () => factor;
  view.setZoomFactor = value => { factor = value; };
  view.hostWebContents = { setZoomFactor: () => assert.fail('host zoom changed') };
  view.dispatch = (name, data) => {
    let prevented = false;
    view.emit(name, { preventDefault() { prevented = true; } }, data);
    return prevented;
  };
  view.keyDown = input => view.dispatch('before-input-event', { type:'keyDown', control:true, ...input });
  attachPlatformZoom(view);
  return view;
}

test('page shortcuts zoom once, accept the keypad and reset to 100%', () => {
  const view = guest();
  for (const [input, expected] of [
    [{key:'=', code:'Equal'}, 1.1],
    [{key:'+', code:'Equal', shift:true}, 1.25],
    [{key:'-', code:'Minus'}, 1.1],
    [{key:'0', code:'Digit0'}, 1],
    [{code:'NumpadSubtract'}, 0.9],
    [{code:'NumpadAdd'}, 1],
    [{key:'+', code:'NumpadAdd'}, 1.1],
    [{key:'0', code:'Numpad0'}, 1],
  ]) {
    assert.equal(view.keyDown(input), true);
    assert.equal(view.getZoomFactor(), expected);
  }
});

test('ordinary input, copy, composition and other modifier combinations pass through', () => {
  const view = guest(1.5);
  for (const input of [
    {key:'+', control:false}, {key:'0', control:false}, {key:'c'},
    {key:'Insert', code:'Numpad0'}, {key:')', code:'Digit0', shift:true},
    {key:'_', code:'Minus', shift:true}, {key:'=', alt:true}, {key:'-', meta:true},
    {key:'0', isComposing:true}, {key:'+', type:'keyUp'},
  ]) assert.equal(view.keyDown(input), false);
  assert.equal(view.getZoomFactor(), 1.5);
});

test('wheel requests follow native site zoom, tolerate rounding and stop at both bounds', () => {
  const view = guest(1.2);
  const wheel = direction => view.dispatch('zoom-changed', direction);
  assert.equal(view.getZoomFactor(), 1.2);
  assert.equal(wheel('in'), true);
  assert.equal(view.getZoomFactor(), 1.25);
  view.setZoomFactor(0.8999999999999999);
  assert.equal(wheel('out'), true);
  assert.equal(view.getZoomFactor(), 0.8);
  for (let i = 0; i < 20; i++) assert.equal(wheel('out'), true);
  assert.equal(view.getZoomFactor(), 0.5);
  for (let i = 0; i < 20; i++) assert.equal(wheel('in'), true);
  assert.equal(view.getZoomFactor(), 3);
  assert.equal(wheel('unknown'), false);
  assert.equal(view.getZoomFactor(), 3);
});

test('menu commands target the original guest and ignore a closed page', () => {
  const view = guest();
  const [out, reset, enlarge] = platformZoomItems(view);
  out.click();
  assert.equal(view.getZoomFactor(), 0.9);
  reset.click();
  assert.equal(view.getZoomFactor(), 1);
  enlarge.click();
  assert.equal(view.getZoomFactor(), 1.1);
  view.isDestroyed = () => true;
  reset.click();
  assert.equal(view.getZoomFactor(), 1.1);
});

test('embedded guest accepts only trusted, unclaimed Ctrl+wheel gestures from its main frame', () => {
  const view = guest();
  const source = fs.readFileSync(require.resolve('../electron/platformZoomPreload.cjs'), 'utf8');
  const ipcRenderer = {
    once(channel) { assert.equal(channel, 'platforms:viewport'); },
    send: (channel, direction) => view.ipc.emit(channel, {senderFrame:view.mainFrame}, direction),
  };
  let onWheel;
  vm.runInNewContext(source, {
    process: {isMainFrame:true},
    require: () => ({ipcRenderer}),
    window: { addEventListener(name, handler, options) {
      assert.equal(name, 'wheel');
      assert.equal(options.passive, false);
      assert.ok(!options.capture);
      onWheel = handler;
    } },
  });
  const wheel = input => {
    let prevented = false;
    onWheel({ isTrusted:true, ctrlKey:true, cancelable:true, deltaY:120, ...input,
      preventDefault() { prevented = true; } });
    return prevented;
  };
  for (const input of [
    {isTrusted:false}, {ctrlKey:false}, {cancelable:false}, {defaultPrevented:true},
    {deltaY:0}, {altKey:true}, {shiftKey:true}, {metaKey:true},
  ]) assert.equal(wheel(input), false);
  assert.equal(view.getZoomFactor(), 1);
  assert.equal(wheel({deltaY:-120}), true);
  assert.equal(view.getZoomFactor(), 1.1);
  view.ipc.emit('platforms:wheelZoom', {senderFrame:{}}, 'out');
  view.ipc.emit('platforms:wheelZoom', {senderFrame:view.mainFrame}, 'reset');
  assert.equal(view.getZoomFactor(), 1.1);
  assert.equal(wheel({deltaY:120}), true);
  assert.equal(view.getZoomFactor(), 1);
});
