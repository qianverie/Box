const test = require('node:test');
const assert = require('node:assert/strict');
const iconv = require('iconv-lite');
const {searchComicsAll} = require('../electron/services/comicEngine.cjs');
const {searchNovelsAll} = require('../electron/services/novelEngine.cjs');

const baseURL = 'https://books.invalid';
const source = mode => ({id:'fixture-'+mode,name:'测试目录',mode,baseURL});

// Both transport paths are fixtures. No catalogue, image or detail server is contacted.
function responses(t,reply) {
  const requests = [];
  const fetch = async raw => {
    const url = new URL(raw);
    requests.push(url.pathname);
    const payload = typeof reply==='function' ? reply(url) : reply;
    if (payload instanceof Response) return payload;
    return typeof payload==='string' ? new Response(payload) : Response.json(payload);
  };
  t.mock.method(globalThis,'fetch',fetch);
  const electron = require.resolve('electron');
  const previous = require.cache[electron];
  require.cache[electron] = {exports:{session:{fromPartition:()=>({fetch})}}};
  t.after(()=>{if (previous) require.cache[electron]=previous; else delete require.cache[electron];});
  return requests;
}

for (const mode of ['manhuaren','dm5']) {
  test(mode+' extracts the book link, score, status and original/illustrator credits separately',async t=>{
    const requests=responses(t,`
      <ul class="book-list"><li>
        <a class="mh-cover" href="/manhua-hori/?key=one"><img data-src="/h.jpg"></a>
        <div class="book-list-info-title">
          <a href="/manhua-hori/?key=one"><em>堀桑</em>与宫村君</a>
          <span>7.3分</span><span>已完结</span>
        </div>
        <p class="book-list-info-tip"><span>原作：</span><a>HERO</a> / <span>作画：</span><a>萩原ダイスケ</a></p>
        <p>别名：堀与宫村、Horimiya</p>
        <p class="book-list-info-desc">简介：校园的故事。</p>
        <div class="chapter">第 12 话</div>
      </li></ul>`);
    const [group] = await searchComicsAll([source(mode)],'堀');
    assert.equal(group.error,null);
    assert.deepEqual(requests,['/search']);
    assert.deepEqual(group.items,[{
      title:'堀桑与宫村君',detailUrl:baseURL+'/manhua-hori/?key=one',cover:baseURL+'/h.jpg',
      score:7.3,status:'已完结',originalAuthor:'HERO',artist:'萩原ダイスケ',author:'HERO · 萩原ダイスケ',
      intro:'校园的故事。',aliases:['堀与宫村','Horimiya'],remarks:'第 12 话',
      category:'comic',sourceId:'fixture-'+mode,sourceName:'测试目录',
    }]);
  });
}

test('XManhua uses the complete card even when its image link appears first, without erasing meaningful numbers',async t=>{
  const titles = ['秒速5厘米','第7卷','86','8.5分的恋爱','<span>8.5分</span>的恋爱','第 7 卷 · 特别篇'];
  const requests = responses(t,titles.map((title,i)=>`
    <div class="mh-item">
      <div><a href="/${i+1}xm/"><img alt="封面" src="/cover-${i}.jpg"></a></div>
      <div class="title"><a href="/${i+1}xm/">${title}<em class="score">8.4分</em><i class="status">连载中</i></a></div>
      <p class="mh-item-author">作者：甲${i}</p>
      <p class="intro">原作：剧情中的字句</p>
    </div>`).join(''));
  const [{items}] = await searchComicsAll([source('xmanhua')],'作品');
  assert.deepEqual(requests,['/search']);
  assert.deepEqual(items.map(s=>s.title),['秒速5厘米','第7卷','86','8.5分的恋爱','8.5分的恋爱','第 7 卷 · 特别篇']);
  items.forEach((s,i)=>{
    assert.equal(s.detailUrl,baseURL+'/'+(i+1)+'xm/');
    assert.equal(s.author,'甲'+i);
    assert.equal(s.originalAuthor,undefined);
    assert.equal(s.score,8.4);
    assert.equal(s.status,'连载中');
  });
});

test('comic links with only cover/title keep missing fields empty and do not borrow a neighboring credit',async t=>{
  responses(t,`<div>
    <a href="/1xm/" title="标题"><img src="/one"></a>
    <a href="/2xm/">另一本 7.3分 已完结</a>
    <p class="author">作者：不能串到整页</p>
  </div>`);
  const [{items}] = await searchComicsAll([source('xmanhua')],'标题');
  assert.deepEqual(items.map(s=>[s.title,s.author,s.score,s.status]),
    [['标题','',undefined,undefined],['另一本','',7.3,'已完结']]);
  assert.equal(items[0].cover,baseURL+'/one');
  assert.ok(items.every(s=>!s.originalAuthor && !s.artist && !s.aliases && !s.intro));
});

test('custom comic selectors retain their explicit URL and separate credited roles',async t=>{
  responses(t,`<article><a class="read" href="/item/27?k=8"></a>
    <h3 class="name">作品 第7卷<span class="status">连载中</span></h3>
    <strong class="person">原著：甲 作畫：乙</strong><span class="alias">另一本名</span>
  </article>`);
  const rule={...source('custom'),searchURL:baseURL+'/s/@keyword',searchList:'article',
    titleSelector:'.name',authorSelector:'.person',urlSelector:'.read'};
  const [{items:[item]}] = await searchComicsAll([rule],'作品');
  assert.equal(item.title,'作品 第7卷');
  assert.equal(item.detailUrl,baseURL+'/item/27?k=8');
  assert.equal(item.originalAuthor,'甲');
  assert.equal(item.artist,'乙');
  assert.deepEqual(item.aliases,['另一本名']);
});

test('bylines alone are not edition markers and explicit aliases split without rewriting titles or translations',async t=>{
  responses(t,`<div class="mh-item">
      <a class="title" href="/manhua-a/">原书名,完整标题<span>7.3分</span><span>已完结</span></a>
      <p class="tip">原作：HERO</p>
      <p>别名：堀与宫村,崛与宫村,堀桑与宫村君,堀與宮村；Horimiya，Alice in Borderland;Fate/stay night,堀与宫村</p>
      <p class="intro">剧情里的版本：原作版<script>bad text</script></p>
    </div>
    <div class="mh-item">
      <a class="title" href="/manhua-b/">作品</a>
      <p>作者：<a>甲</a><a>乙</a></p><span class="edition-label">重绘版</span>
    </div>`);
  const [{items:[first,second]}]=await searchComicsAll([source('dm5')],'作品');
  assert.equal(first.title,'原书名,完整标题');
  assert.equal(first.originalAuthor,'HERO');
  assert.equal(first.author,'');
  assert.equal(first.editionLabel,undefined);
  assert.equal(first.remarks,'已完结');
  assert.equal(first.intro,'剧情里的版本：原作版');
  assert.deepEqual(first.aliases,['堀与宫村','崛与宫村','堀桑与宫村君','堀與宮村','Horimiya','Alice in Borderland','Fate/stay night']);
  assert.equal(second.author,'甲 · 乙');
  assert.equal(second.editionLabel,'重绘版');
});

test('the comic JSON search passes through explicit metadata and makes no detail requests',async t=>{
  const requests = responses(t,url=>url.pathname.includes('/system/') ?
    {results:{api:['https://fixture.invalid']}} :
    {results:{list:[
      {name:'书名',path_word:'opaque_slug',author:[{name:'甲'},{name:'乙'}],alias:['别名','Book'],aliases:['别名,Book,Book Two'],
        status:{display:'连载中'},score:8.3,brief:'<b>原有简介</b>'},
      {name:'无署名',path_word:'opaque_2',cover:'https://img.invalid/t.jpg'},
    ]}});
  const [{items}] = await searchComicsAll([source('copymanga')],'书名');
  assert.deepEqual(requests,['/api/v3/system/network2','/api/v3/search/comic']);
  assert.equal(items[0].author,'甲 · 乙');
  assert.equal(items[0].originalAuthor,undefined);
  assert.equal(items[0].artist,undefined);
  assert.equal(items[0].detailUrl,'opaque_slug');
  assert.deepEqual(items[0].aliases,['别名','Book','Book Two']);
  assert.equal(items[0].intro,'原有简介');
  assert.equal(items[0].score,8.3);
  assert.equal(items[0].status,'连载中');
  assert.equal(items[1].title,'无署名');
  assert.equal(items[1].author,'');
});

test('Quanben ignores incidental category spans and uses matching structured book metadata',async t=>{
  const requests=responses(t,`<div class="list2">
    <div><a href="/n/a/"><img data-src="/cover.jpg" alt="封面"></a></div>
    <h3><a href="/n/a/"><span itemprop="name">第7卷</span><span class="score">9.6分</span></a></h3>
    <span>都市</span><span itemprop="author">作 者：乙</span><span class="status">完本</span>
    <span itemprop="alternateName">别名：旧名,旧译名;English Title，旧名</span>
    <p itemprop="description">简介：<span>原作：剧情内容</span></p>
    </div>
    <div class="list2"><span>玄幻</span><a href="/n/b/">另一本</a></div>`);
  const [{items}] = await searchNovelsAll([source('quanben')],'第');
  assert.deepEqual(requests,['/index.php']);
  assert.equal(items.length,2);
  assert.equal(items[0].title,'第7卷');
  assert.equal(items[0].detailUrl,baseURL+'/n/a/');
  assert.equal(items[0].cover,baseURL+'/cover.jpg');
  assert.equal(items[0].score,9.6);
  assert.equal(items[0].status,'完本');
  assert.deepEqual(items[0].aliases,['旧名','旧译名','English Title']);
  assert.equal(items[0].intro,'原作：剧情内容');
  assert.equal(items[0].originalAuthor,undefined);
  assert.equal(items[0].author,'乙');
  assert.equal(items[1].author,'');
});

test('GBK search respects the author column and rejects an unrelated footer as the byline',async t=>{
  const html=`<table><tr><th>书名</th><th>作 者</th><th>最新章节</th><th>状态</th></tr>
    <tr><td><a href="/novel/a/">86</a></td><td>丙</td><td>第7章</td><td>连载中</td></tr></table>
    <div class="item"><a href="/novel/b/">仅书名</a><div class="btm">更新时间：2026-01-01</div></div>`;
  responses(t,()=>new Response(iconv.encode(html,'gbk')));
  const [{items}] = await searchNovelsAll([source('biquge-gbk')],'86');
  assert.deepEqual(items.map(s=>[s.title,s.author,s.status]),[['86','丙','连载中'],['仅书名','',undefined]]);
});

test('GBK exact hits use the returned canonical URL and a labelled paragraph, not the first status line',async t=>{
  const html=`<meta property="og:url" content="https://books.invalid/book/a/">
    <div id="info"><h1>确切书名</h1><p>状态：已完结</p><p>作 者：丁</p></div>
    <div id="intro">简介：原文。</div><div id="list"><dd><a href="/x.html">第1章</a></dd></div>`;
  const requests=responses(t,()=>new Response(iconv.encode(html,'gbk')));
  const [{items:[row]}] = await searchNovelsAll([source('biquge-gbk')],'另一个检索词');
  assert.equal(requests.length,1);
  assert.deepEqual([row.title,row.author,row.detailUrl,row.intro],['确切书名','丁',baseURL+'/book/a/','原文。']);
});

test('Linovelib merges only corroborating fields for the same URL across the three original catalogue requests',async t=>{
  const requests=responses(t,url=>url.pathname==='/' ?
    '<a href="/novel/42.html"><img alt="星月" src="/a.jpg"></a>' :
    '<li><a href="/novel/42.html">星月</a><span class="author">作者：甲</span><p>插画：乙</p></li>'+
    '<li><a href="/novel/43.html">星月 外传</a></li>');
  const [{items}] = await searchNovelsAll([source('linovelib')],'星月');
  assert.equal(requests.length,3);
  assert.equal(items.length,2);
  assert.equal(items[0].author,'甲');
  assert.equal(items[0].artist,'乙');
  assert.equal(items[0].cover,baseURL+'/a.jpg');
  assert.equal(items[1].author,'');
  assert.equal(items[1].detailUrl,baseURL+'/novel/43.html');
});

test('Legado exposes the existing introduction as text and leaves selector positions and links intact',async t=>{
  const rule={...source('legado'),legado:{bookSourceUrl:baseURL,searchUrl:'/search?q={{key}}',
    ruleSearch:{bookList:'article',name:'tag.span.1@text',bookUrl:'a@href',author:'b@text',intro:'.summary@html'}}};
  const requests=responses(t,`<article><a href="/book/2"><span class="status">已完结</span>
    <span>秒速5厘米<i class="score">7.3分</i></span></a><b>作者：甲</b>
    <div class="summary"><em>书中</em>简介。<script>bad text</script></div></article>`);
  const [{items:[row]}] = await searchNovelsAll([rule],'秒速');
  assert.equal(requests.length,1);
  assert.deepEqual([row.title,row.author,row.detailUrl,row.intro,row.status,row.score],
    ['秒速5厘米','甲',baseURL+'/book/2','书中简介。','已完结',7.3]);
});
