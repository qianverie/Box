import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfPage } from '../src/core/shelfPage.mjs';

for (const size of [7,11]) {
  test('discovery keeps every title in order, capacity ' + size, () => {
    for (let length=0;length<=size*5;length++) {
      const items = Array.from({length}, (_,i) => i);
      const { count } = shelfPage(items,0,size);
      const all = [];
      for (let i=0;i<count;i++) {
        const { rows } = shelfPage(items,i,size);
        assert.ok(rows.length<=size && rows.length>0);
        if(count>1) assert.ok(rows.length>=Math.floor(size/2));
        all.push(...rows);
      }
      assert.deepEqual(all,items);
      assert.equal(shelfPage(items,100,size).index,Math.max(0,count-1));
      assert.equal(shelfPage(items,-1,size).index,0);
    }
  });
}
