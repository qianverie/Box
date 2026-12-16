import assert from 'node:assert/strict';
import test from 'node:test';
import { readingLayout } from '../src/modules/novel/readingLayout.mjs';
import { parseLrc, lyricIndex } from '../src/modules/music/lyrics.mjs';

test('reading layout keeps narrow screens fluid, validates old settings and permits zero paragraph spacing', () => {
  const base = {family:'system',para:16,width:0};
  assert.deepEqual(readingLayout(null),base);
  assert.deepEqual(readingLayout({family:'__proto__',para:-1,width:9999}),base);
  const custom = {family:'kai',para:0,width:660};
  assert.deepEqual(readingLayout(custom),custom);
});

test('expand multi-stamp LRC, strip word markers and attach only matching translated lines', () => {
  const lines=parseLrc('[ar:stage]\n[00:01.5][01:05.300]<00:01.5>样<00:01.8>本\n[00:10:07]第二行',
    '[00:01.500]译文 A\n[00:02.05]不匹配\n[00:10.07]第二行\n[01:05.303]译文 B');
  assert.deepEqual(lines,[
    {time:1.5,text:'样本',translation:'译文 A'},
    {time:10.07,text:'第二行'},
    {time:65.3,text:'样本',translation:'译文 B'},
  ]);
});

test('lyric selection handles seeks, early intros and unavailable text without fake timings', () => {
  const lines=parseLrc('没有时间\n[00:06.1]A\n[00:02.30]B\n[01:98]无效');
  assert.equal(lyricIndex(lines,0),-1);
  assert.equal(lyricIndex(lines,6.2),1);
  assert.equal(lyricIndex(lines,2.25),0);
  assert.equal(lyricIndex(parseLrc(),5),-1);
});
