const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createRequire} = require('node:module');
const {fetchMusicComments} = require('../electron/services/musicComments.cjs');

const threadId = 'R_SO_4_123';
const avatar = 'https://p3.music.126.net/user.jpg';
const proxy = {buildImageProxyUrl:url=>'proxy:'+url};
const comment = (id, fields) => ({
  commentId:id, threadId, time:500-id, user:{nickname:'听众',avatarUrl:avatar,userId:77},
  content:'第'+id+'条', likedCount:8, showFloorComment:{replyCount:3}, ipLocation:{location:'private'},
  ...fields,
});

function fixture(handler) {
  const file = require.resolve('../electron/services/musicComments.cjs');
  const local = createRequire(file);
  const mod = {exports:{}};
  const calls = [];
  const neteaseRequest = async (path, body, cookie) => {
    assert.equal(cookie,'');
    calls.push({path,body});
    return {data:handler(path,body)};
  };
  new Function('require','module',fs.readFileSync(file,'utf8'))(id =>
    id === './musicNetease.cjs' ? {...local(id),neteaseRequest} : local(id), mod);
  return {read:p => mod.exports.fetchMusicComments({id:'123',...p},proxy),calls};
}

test('public hot comments use the provider cursor, keep reply counts and strip unrelated metadata', async () => {
  const {read,calls}=fixture((_,body)=>({
    comments:[comment(1),comment(1),comment(2,{user:{avatarUrl:'https://other.invalid/a'}}),
      comment(3,{threadId:'R_SO_4_999'}),null,comment(0)],
    totalCount:100,hasMore:true,cursor:body.pageNo===1?'normalHot#6':'normalHot#10',sortType:2,
  }));
  const result=await read({sort:'hot',limit:6});
  assert.equal(result.more,true);
  assert.equal(result.total,100);
  assert.equal(result.cursor,'normalHot#6|1,2');
  assert.deepEqual(result.items.map(c=>c.id),['1','2']);
  assert.deepEqual(result.items[0],{
    id:'1',nickname:'听众',content:'第1条',avatar:'proxy:'+avatar,time:499,likes:8,replies:3,replyTo:'',
  });
  assert.equal(result.items[1].avatar,'');
  assert.doesNotMatch(JSON.stringify(result),/private|userId|other.invalid/);
  await read({sort:'hot',limit:6,offset:2,cursor:result.cursor});
  assert.deepEqual(calls[0],{path:'/weapi/v2/resource/comments',body:{
    threadId,pageNo:1,showInner:true,pageSize:6,cursor:'normalHot#0',sortType:2,
  }});
  assert.equal(calls[1].body.pageNo,2);
  assert.equal(calls[1].body.cursor,'normalHot#6');
});

test('hot cursors remove cross-page duplicates, remain bounded and send no local history to NetEase', async () => {
  const {read,calls} = fixture((_,body)=>{
    const base=(body.pageNo-1)*50;
    const comments=Array.from({length:50},(_,i)=>comment(base+i+1));
    if(base) comments[0]=comment(base);
    return {comments,totalCount:1000,hasMore:true,cursor:'normalHot#'+(base+50)};
  });
  let offset=0,cursor='';
  for (let page=0;page<7;page++) {
    const next=await read({sort:'hot',offset,limit:50,cursor});
    assert.equal(next.items.length,page ? 49 : 50);
    assert.equal(calls[page].body.cursor,'normalHot#'+(page*50));
    assert.ok(!JSON.stringify(calls[page]).includes('|'));
    assert.ok(next.cursor.split('|')[1].split(',').length<=100);
    assert.ok(next.cursor.length<=1800);
    offset+=next.items.length;
    cursor=next.cursor;
  }
  await assert.rejects(read({sort:'new',cursor}),/分页/);
  await assert.rejects(read({sort:'replies',parentId:4,cursor}),/分页/);
  await assert.rejects(read({sort:'hot',cursor:'normalHot#5|1,foo'}),/分页/);
  await assert.rejects(read({sort:'hot',cursor:'x'.repeat(1801)}),/分页/);
});

test('newest comments use the timestamp cursor even when a page contains fewer than requested', async () => {
  const {read,calls} = fixture(() => ({comments:[comment(7)],totalCount:101,hasMore:true,cursor:'493',sortType:3}));
  const first = await read({sort:'new'});
  assert.equal(calls[0].body.cursor,'0');
  assert.equal(calls[0].body.sortType,3);
  assert.equal(first.cursor,'493');
  const next = await read({sort:'new',offset:1,cursor:first.cursor});
  assert.equal(calls[1].body.cursor,'493');
  assert.equal(next.more,false);
  assert.equal(next.cursor,'');
});

test('floor pages retain parent identity and reply nicknames and never repeat a cursor', async () => {
  const {read,calls} = fixture((_,body) => ({
    ownerComment:body.time<0 ? {commentId:4} : null,
    comments:[comment(6,{parentCommentId:4,beReplied:[{user:{nickname:'原作者'},content:'private'}]}),
      comment(8,{parentCommentId:9})],
    totalCount:8,hasMore:body.time<0,time:494,
  }));
  const page = await read({sort:'replies',parentId:4,limit:2});
  assert.deepEqual(calls[0], {path:'/weapi/resource/comment/floor/get',
    body:{threadId,parentCommentId:4,time:-1,limit:2}});
  assert.equal(page.items.length,1);
  assert.equal(page.items[0].replyTo,'原作者');
  assert.equal(page.cursor,'494');
  const next = await read({sort:'replies',parentId:'4',cursor:page.cursor,offset:1});
  assert.equal(calls[1].body.time,494);
  assert.equal(next.more,false);
  await assert.rejects(read({sort:'replies',parentId:'5'}),/核对/);
});

test('invalid, local and unverified records cannot select arbitrary comment threads or actions',async()=>{
  const {read,calls} = fixture(()=>null);
  for (const fields of [
    {id:0}, {id:'1?x'}, {id:Number.MAX_SAFE_INTEGER+1}, {provider:'local'}, {sourceId:'other'},
    {requiresSearch:true}, {sort:'add'}, {sort:'replies',parentId:'0'}, {sort:'replies',parentId:'4',cursor:'-99'},
    {offset:-1}, {limit:51}, {cursor:'12&x'}, {cursor:[]}, {sort:'new',offset:30},
  ]) await assert.rejects(read(fields),/评论|编号/);
  assert.equal(calls.length,0);
  await assert.rejects(read({sort:'hot'}),/核对/);
});

test('real transport is anonymous, read-only and rejects redirects', async t=>{
  const original = global.fetch;
  t.after(()=>{global.fetch = original;});
  const sent = [];
  global.fetch = async (input,options)=>{
    sent.push({input,options});
    return Response.json({code:200,data:{comments:[],totalCount:0,hasMore:false}});
  };
  const result = await fetchMusicComments({id:123,sort:'new',cookie:'must-not-send'});
  assert.deepEqual(result,{items:[],total:0,more:false,cursor:''});
  assert.equal(sent.length,1);
  assert.equal(sent[0].input,'https://music.163.com/weapi/v2/resource/comments');
  assert.equal(sent[0].options.redirect,'error');
  assert.doesNotMatch(sent[0].options.headers.Cookie,/MUSIC_U|must-not-send/);
});
