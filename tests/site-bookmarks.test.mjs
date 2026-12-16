import test from 'node:test';
import assert from 'node:assert/strict';
import { siteAddress, sameBookmark, moveBookmark, mergeDefaults } from '../src/core/siteBookmarks.mjs';

const base = [
  {id:'bili', name:'B', url:'https://www.bilibili.com/'},
  {id:'douyin', name:'D', url:'https://www.douyin.com/'},
];

test('store channel URLs independently, normalise domains, reject invalid input', () => {
  const channel = siteAddress(' example.org/channel/7?source=a#live ');
  assert.equal(channel.href, 'https://example.org/channel/7?source=a#live');
  assert.equal(sameBookmark(base,'https://WWW.BILIBILI.COM:443'), base[0]);
  assert.equal(sameBookmark(base,'https://www.bilibili.com/video/BVTest/'), undefined);
  assert.equal(siteAddress('localhost:3000/path').protocol,'https:');
  for (const input of ['', 'https://', 'javascript:alert(1)', 'file:///index', 'bad url',
    'https://a:b@example.org/', 'data:text/plain,x', 'https://example.org/\nsite']) {
    assert.equal(siteAddress(input),null,input);
  }
});

test('move bookmarks without changing their identities or unrelated items', () => {
  assert.deepEqual(moveBookmark(base,'douyin','bili'),[base[1],base[0]]);
  assert.equal(moveBookmark(base,'missing','douyin'),base);
  assert.equal(moveBookmark(base,'bili','bili'),base);
  assert.equal(base[0].id,'bili');
});

test('restore missing defaults without overwriting renamed sites or duplicating a channel id', () => {
  const original = [{...base[1],name:'Renamed'}, {...base[0],url:'https://live.bilibili.com/42'}];
  const result = mergeDefaults(original,base);
  assert.deepEqual(result.slice(0,2),original);
  assert.equal(result[2].url,base[0].url);
  assert.equal(new Set(result.map(x=>x.id)).size,3);
  assert.deepEqual(mergeDefaults(result,base),result);
  assert.deepEqual(mergeDefaults([],base),base);
});
