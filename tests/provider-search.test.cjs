const test = require('node:test');
const assert = require('node:assert/strict');
const { searchSource } = require('../electron/services/sourceEngine.cjs');
const { DEFAULT_COMIC_SOURCES, searchComicsAll } = require('../electron/services/comicEngine.cjs');
const { DEFAULT_NOVEL_SOURCES, searchNovelsAll } = require('../electron/services/novelEngine.cjs');

const video = {
  id:'movie', title:'Movie', category:'movie', baseURL:'https://v.invalid/', searchMode:'api',
  searchApiConfig:{
    request:{url:'https://v.invalid/find',query:{q:'@keyword'}},
    listPath:'$.list[*]', namePath:'$.name', sourcePath:'$.id',
  },
};
const anime = {
  id:'anime', title:'Anime', category:'anime', baseURL:'https://a.invalid/', searchMode:'xpath',
  searchURL:'https://a.invalid/search/@keyword', searchList:'//article', searchName:'//a',
  searchResult:'//a',
};
const comic = {
  id:'comic', name:'Comic', category:'comic', baseURL:'https://c.invalid', _readingOrigin:'https://old.invalid',
  mode:'custom', searchURL:'https://c.invalid/find/@keyword', searchList:'article',
};
const novel = {
  id:'novel', name:'Novel', category:'novel', baseURL:'https://n.invalid', _readingOrigin:'https://old.invalid',
  mode:'legado', legado:{bookSourceUrl:'https://n.invalid', searchUrl:'/find/{{key}}',
    ruleSearch:{bookList:'article', name:'a@text', bookUrl:'a@href'}},
};
const hidden = source => ({ ...source, enabled:false });
function fixture() {
  const store = {
    movie:true,
    getSettings:() => ({ enableMovieSources:store.movie }),
    getSources:() => [anime, video, hidden({...video,id:'disabled'}), {...anime,id:'hidden',category:'nsfw'}],
    getJsonList:key => key === 'comicSources' ? [...DEFAULT_COMIC_SOURCES.map(hidden),comic] :
      [...DEFAULT_NOVEL_SOURCES.map(hidden),novel],
  };
  const api = {}, plans = {};
  for (const id of ['video', 'novel', 'comic']) {
    const {register} = require('../electron/ipc/' + id + '.cjs');
    register((key,fn) => { api[key] = fn; }, {store, registerSearch:(domain,plan) => { plans[domain] = plan; }});
  }
  return {store,api,plans};
}

test('plans are lazy, respect scope/settings and keep legacy group order and migrated reading identities', async t => {
  const {store,api,plans} = fixture();
  const request = t.mock.method(global, 'fetch', async url => {
    const target = new URL(url);
    if (target.hostname === 'v.invalid') {
      assert.equal(target.searchParams.get('q'), 'a&b');
      return Response.json({list:[{name:'Just a moment...',id:123}]});
    }
    assert.match(target.pathname, /a%26b$/);
    return new Response('<article><a href="/one">Title</a></article>');
  });
  const query = {keyword:'a&b'};
  const ids = scope => plans.video({...query,scope}).map(s => s.sourceId);
  assert.deepEqual(ids('movie'),['movie']);
  assert.deepEqual(ids('anime'),['anime']);
  assert.deepEqual(ids('all'),['anime','movie']);
  store.movie = false;
  assert.deepEqual(ids('movie'),[]);
  assert.deepEqual(ids('all'),['anime']);
  store.movie = true;
  assert.equal(request.mock.callCount(),0);
  for (const id of ['video','comic','novel']) {
    const plan = plans[id](query);
    if (id !== 'video') assert.deepEqual(plan.map(s => s.sourceId),[id]);
    const groups = await Promise.all(plan.map(s => s.run()));
    const legacy = await api[(id === 'video' ? 'anime' : id) + ':searchAll'](query);
    for (const [index,group] of groups.entries()) {
      assert.equal(group.sourceId,plan[index].sourceId);
      assert.equal(group.error,null);
      assert.equal(group.items.length,1);
      assert.deepEqual(group.items,legacy[index].items);
      if (id !== 'video') assert.equal(group.items[0].detailUrl,'https://old.invalid/one');
    }
  }
});

test('plain 403s, block pages, actionable challenges and throttling have distinct results in each provider', async t => {
  const {plans} = fixture();
  let reply;
  const request = t.mock.method(global, 'fetch', async () => reply());
  const cases = [
    ['forbidden', () => new Response('<title>403 Forbidden</title>',{status:403})],
    ['forbidden', () => new Response('<title>Attention Required! | Cloudflare</title>blocked',{status:403})],
    ['verify', () => new Response('<title>Just a moment...</title>',{status:403})],
    ['verify', () => new Response('<form action="/captcha/verify"></form>')],
    ['verify', () => new Response('<body>搜索验证</body>')],
    ['verify', () => new Response('',{headers:{'cf-mitigated':'challenge'}})],
    ['verify', () => Response.json({message:'请输入验证码'},{status:403})],
    ['rateLimit', () => new Response('later',{status:429})],
    ['rateLimit', () => new Response('<h1>访问频繁</h1>')],
    ['timeout', () => new Response('',{status:504})],
    ['timeout', () => { throw Error('net::ERR_CONNECTION_TIMED_OUT'); }],
    ['network', () => { throw Error('net::ERR_CONNECTION_CLOSED at https://secret.invalid'); }],
    ['unavailable', () => new Response('failure',{status:503})],
  ];
  const tasks = Object.values(plans).flatMap(plan => plan({keyword:'keyword'}));
  for (const [issue,respond] of cases) {
    reply = respond;
    for (const source of tasks) {
      const group = await source.run();
      assert.equal(group.issue,issue,source.sourceId);
      assert.equal(group.blocked,issue === 'verify');
      assert.equal(group.items.length,0);
      assert.doesNotMatch(group.error,/secret/);
      if (group.blocked) assert.match(group.verificationUrl,/^https:\/\/[avcn]\.invalid\/$/);
      else assert.equal(group.verificationUrl,undefined);
    }
  }
  assert.equal(request.mock.callCount(),cases.length * tasks.length);
});

test('verification shares the original site partition and never leaks a query token or retries outside the session', async t => {
  const electron = require.resolve('electron');
  const original = require.cache[electron];
  t.after(() => {
    if (original) require.cache[electron] = original;
    else delete require.cache[electron];
  });
  const fallback = t.mock.method(global, 'fetch', async () => { throw Error('unexpected fallback'); });
  const partitions = [];
  const browser = {fetch:async () => new Response('<title>人机验证</title>',{status:403})};
  require.cache[electron] = {exports:{session:{fromPartition(partition) {
    partitions.push(partition);
    return browser;
  }}}};
  const guarded = await searchSource({...video,baseURL:'https://v.invalid/home?key=secret'},'query');
  assert.equal(guarded.verificationUrl,'https://v.invalid/');
  assert.doesNotMatch(JSON.stringify(guarded),/secret|query/);
  browser.fetch = async () => { throw Error('net::ERR_CONNECTION_CLOSED'); };
  const [book] = await searchNovelsAll([novel],'title');
  const [manga] = await searchComicsAll([comic],'title');
  assert.equal(book.issue,'network');
  assert.equal(manga.issue,'network');
  assert.deepEqual(partitions,Array(3).fill('persist:anime-browser'));
  assert.equal(fallback.mock.callCount(),0);
});

test('API envelopes, changed rules and malformed selectors do not become healthy empty results', async t => {
  let reply;
  t.mock.method(global,'fetch',async () => new Response(reply));
  for (const [payload,issue] of [
    ['{"code":429}', 'rateLimit'], ['{"code":403}', 'forbidden'], ['{"code":403,"message":"人机验证"}','verify'],
    ['<html>invalid JSON</html>', 'parse'], ['{"rows":[]}', 'parse'], ['{"list":[{"bad":1}]}','parse'],
    ['{"list":[]}', undefined],
  ]) {
    reply = payload;
    const group = await searchSource(video,'test');
    assert.equal(group.issue,issue,payload);
    assert.deepEqual(group.items,[]);
  }
  reply = '<p>no results</p>';
  const [comics] = await searchComicsAll([comic],'test');
  const [novels] = await searchNovelsAll([novel],'test');
  for (const group of [comics,novels,await searchSource(anime,'test')]) {
    assert.equal(group.error,null);
    assert.deepEqual(group.items,[]);
  }
  assert.equal((await searchSource({...anime,searchList:'//*['},'test')).issue,'parse');
  assert.equal((await searchComicsAll([{...comic,searchList:'['}],'test'))[0].issue,'parse');
  assert.equal((await searchNovelsAll([{...novel,legado:{}}],'test'))[0].issue,'parse');
});

test('abort stops every source without reporting a failure and deadlines remain distinguishable', async t => {
  const {plans} = fixture();
  const requests = [];
  t.mock.method(global,'fetch',async (_url,{signal}) => new Promise((_,reject) => {
    requests.push(signal);
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  }));
  const controller = new AbortController();
  const tasks = Object.values(plans).flatMap(plan => plan({keyword:'a'}));
  const waiting = tasks.map(src => src.run(controller.signal));
  controller.abort();
  for (const result of await Promise.allSettled(waiting)) assert.equal(result.reason?.name,'AbortError');
  assert.equal(requests.length,tasks.length);
  assert.ok(requests.every(signal => signal.aborted));
  await assert.rejects(tasks[0].run(controller.signal),{name:'AbortError'});
  assert.equal(requests.length,tasks.length);
  assert.equal((await searchSource(video,'a',30)).issue,'timeout');
});

test('multi-page novel search preserves partial results and reports complete outages', async t => {
  const source = DEFAULT_NOVEL_SOURCES.find(s => s.id === 'linovelib');
  let offline = false;
  t.mock.method(global,'fetch', async url => {
    if (offline || url.includes('/top/')) throw Error('offline');
    return new Response('<a href="/novel/123.html">novel</a>');
  });
  const [partial] = await searchNovelsAll([source], 'novel');
  assert.equal(partial.items.length,1);
  assert.equal(partial.issue,'network');
  assert.equal(partial.partial,true);
  const [empty] = await searchNovelsAll([source],'missing book');
  assert.equal(empty.partial,true);
  assert.deepEqual(empty.items,[]);
  offline = true;
  const [failure] = await searchNovelsAll([source], 'novel');
  assert.equal(failure.issue,'network');
  assert.deepEqual(failure.items,[]);
  assert.equal(failure.partial,false);
});

test('a rate-limited comic endpoint never falls through to another host', async t => {
  const source = DEFAULT_COMIC_SOURCES.find(s => s.id === 'copymanga');
  const request = t.mock.method(global, 'fetch', async url => url.includes('/system/')
    ? Response.json({results:{api:['https://c.invalid']}}) : Response.json({code:210}));
  const [result] = await searchComicsAll([source], 'a');
  assert.equal(result.issue,'rateLimit');
  assert.equal(request.mock.callCount(),2);
});
