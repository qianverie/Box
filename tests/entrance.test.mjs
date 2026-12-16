import test from 'node:test';
import assert from 'node:assert/strict';
import { partitionModules, projectPlanes } from '../src/core/entrance.mjs';
import { configuredRegistry } from '../src/core/modulePolicy.mjs';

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
