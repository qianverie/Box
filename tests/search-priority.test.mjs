import test from 'node:test';
import assert from 'node:assert/strict';
import {assess,searchIntent,compactReadingRows,orderWorks} from '../src/core/workSearch.mjs';
import {cleanTitle,normalizeTitle,editionKind,searchText} from '../src/core/searchIdentity.mjs';
import {groupReadingWorks,readingCredit} from '../src/core/readingWorks.mjs';
import * as video from '../electron/services/videoGrouping.mjs';
import * as identity from '../src/core/searchIdentity.mjs';
import * as workSearch from '../src/core/workSearch.mjs';
import {load} from './music-renderer.mjs';
const {groupSearchResults}=load('utils/animeGrouping.js',{
  '../../electron/services/videoGrouping.mjs':video,'../core/searchIdentity.mjs':identity,'../core/workSearch.mjs':workSearch,
});

const book=(title,author='',extra={})=>({title,author,category:'comic',...extra});
function results(query,items,sort) {
  const intent=searchIntent(query,'comic');
  const groups=groupReadingWorks(items.map((item,index)=>({...item,sourceId:'s'+index,detailUrl:'id'+index})));
  const rows=groups.map(({item,key})=>({item,key,title:item.title,subtitle:readingCredit(item),
    confidence:item.author?8:0,rank:0,...assess(item,intent)}));
  return orderWorks(compactReadingRows(rows),sort).filter(row=>row.primary);
}

test('traditional exact matches outrank split subtitle characters and every single-character hit',()=>{
  assert.equal(normalizeTitle('魂環'),'魂环');
  assert.equal(normalizeTitle('彌留之國的愛麗絲'),'弥留之国的爱丽丝');
  const data=[book('夏日车魂：环法赛百年传奇'),book('銀魂'),book('棋魂'),book('魂'),book('魂環','水上悟志')];
  const rows=results('魂环',data);
  assert.deepEqual(rows.map(row=>row.title),['魂環']);
  assert.equal(rows[0].kind,'original');
  assert.equal(results('Spirit Circle',data)[0].item.author,'水上悟志');
  assert.ok(!results('魂环',data.slice(0,-1)).length);
  assert.equal(editionKind(book('魂环','姓名冲突')),'unknown');
  assert.equal(editionKind(book('魂环','水上悟志',{editionLabel:'重制版'})),'remake');
  assert.equal(editionKind(book('魂环','水上悟志',{remarks:'重绘版'})),'remake');
  assert.equal(editionKind(book('堀桑与宫村君','SuperHero')),'unknown');
  assert.equal(groupReadingWorks([book('魂环','水上悟志',{sourceId:'a',detailUrl:'a'}),
    book('魂環','水上悟志',{sourceId:'b',detailUrl:'b',remarks:'重绘版'})]).length,2);
});

test('confirmed originals lead by default, explicit editions and pure relevance can override',()=>{
  const pair=[book('堀與宮村','HERO · 萩原ダイスケ'),book('堀桑与宫村君 7.3分','HERO'),book('安達與島村')];
  assert.deepEqual(results('堀与宫村',pair).map(row=>row.kind),['original','adaptation']);
  assert.equal(results('堀与宫村',pair,'match')[0].kind,'adaptation');
  assert.equal(results('堀与宫村 漫画版',pair)[0].kind,'adaptation');
  const generic=[book('故事','甲',{isOriginal:true}),book('故事 重制版','乙'),book('故事 番外','甲'),book('旅行原作','乙')];
  assert.equal(results('故事 番外',generic)[0].kind,'extra');
  assert.equal(results('故事 重制版',generic)[0].kind,'remake');
  assert.equal(results('故事',generic)[0].kind,'original');
  assert.equal(results('样片第二季',[book('样片 第三季'),book('样片 第2季'),book('样片')])[0].title,'样片 第2季');
  assert.equal(results('样片第2卷',[book('样片第二卷'),book('样片第二册'),book('别的第二卷')])[0].title,'样片第二卷');
  assert.equal(results('样片第二季',[book('样片第02季')])[0].title,'样片第02季');
  assert.equal(editionKind(book('未确认的故事','原作：作者',{originalAuthor:'作者',remarks:'原作：作者'})),'unknown');
});

test('similarly named manga, RETRY and spinoff stay separate, and a rating is not a version',()=>{
  const set=[book('弥留之国的爱丽丝 7.7分'),book('彌留之國的愛麗絲','麻生羽呂'),
    book('弥留之国的爱丽丝 RETRY','麻生羽吕'),book('彌留之路的愛麗絲','麻生羽呂 · 黑田高祥'),
    book('心之国的爱丽丝'),book('不思议之国的爱丽丝')];
  const visible=results('弥留之国的爱丽丝',set);
  assert.deepEqual(visible.map(row=>row.kind),['original','sequel','extra']);
  assert.equal(visible[0].subtitle,'麻生羽呂');
  assert.equal(visible[0].variants.length,2);
  assert.deepEqual(visible[0].item.readingAlternates,[]);
  assert.equal(results('弥留之国的爱丽丝 RETRY',set)[0].kind,'sequel');
  assert.equal(results('弥留之国的爱丽丝 RETRY',[
    book('弥留之国的爱丽丝','麻生羽吕',{aliases:['弥留之国的爱丽丝 RETRY']}),
    book('今际之国的爱丽丝 RETRY','麻生羽吕')])[0].kind,'sequel');
  for(const t of ['86','第7卷','8.5分的恋爱','秒速5厘米','2024','雨停在7分','10分']) assert.equal(cleanTitle(t),t);
});

test('aliases are searchable but never authorize cross-provider resume; same name different authors remain distinct',()=>{
  const x=book('小镇','甲',{aliases:['其他名字']});
  assert.equal(results('其他名字',[x])[0].item.title,'小镇');
  assert.equal(results('小镇',[x,book('小鎮','乙')]).length,2);
  assert.equal(results('小镇',[x,book('小鎮')])[0].item.readingAlternates.length,0);
  assert.equal(results('田中',[book('风与海','田中太郎')]).length,1);
  const group=[{key:'a',item:book('作品'),primary:false,preferred:true,score:0},
    {key:'b',item:book('作品','阿甲'),subtitle:'阿甲',primary:true,score:6700}];
  const [winner]=compactReadingRows(group);
  assert.equal(winner.item.author,'阿甲');
  assert.equal(compactReadingRows([{...group[0],primary:true},group[1]])[0].subtitle,undefined);
  assert.equal(results('星 夜',[book('星之夜'),book('天空')]).length,1);
  assert.equal(searchText('作品 Ｓ０２'),'作品s02');
});

test('release, year and season have priority over the number of video mirrors',()=>{
  const make=(title,i,year)=>({sourceId:'s'+i,items:[{title,year,category:'movie',detailUrl:'film:'+i}]});
  const groups=[...Array.from({length:16},(_,i)=>make('样片 外传',i)),make('样片',20),make('样片 第三季',21),make('样片 S02',22)];
  assert.equal(groupSearchResults(groups,new Map(),'样片')[0].title,'样片');
  assert.equal(groupSearchResults(groups,new Map(),'样片 第二季')[0].title,'样片 S02');
  assert.equal(groupSearchResults([make('样片',1,'1996'),make('样片',2,'2020')],new Map(),'样片').length,2);
  const ambiguous=make('样片',1);
  ambiguous.items.push({title:'样片',category:'movie',detailUrl:'film:other'});
  assert.equal(groupSearchResults([ambiguous]).length,2);
  const conflicting=make('样片',1);
  conflicting.items.push({...conflicting.items[0],title:'样片 第二季'});
  assert.deepEqual(groupSearchResults([conflicting,make('样片',2)]).map(r=>r.matchedSources.length),[1,1]);
});
