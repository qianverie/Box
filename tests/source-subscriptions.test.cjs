const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateSubscriptionUrl, parseSubscription, fetchSubscription, fetchKazumiIndex,
  fetchKazumiRule, downloadPublicText,
} = require('../electron/services/sourceSubscriptions.cjs');

const origin = 'https://media.example.com/';
const url = 'https://updates.example.com/list.json';
const publicIp = {address:'93.184.216.34', family:4};
const lookup = async () => [publicIp];
const fixture = data => ({lookup, request:async () => Response.json(data)});
const movie = {name:'电影', version:'1.0', api:origin + 'api.php/provide/vod/'};
const comic = {
  name:'漫画', version:'1.4', baseURL:origin, searchURL:'/find?q=@keyword', searchList:'article',
  chapterSelector:'.chapters a', imageSelector:'#reader img',
};
const novel = {
  bookSourceName:'小说', version:'2', bookSourceUrl:origin, searchUrl:'/find?q={{key}}',
  ruleSearch:{bookList:'tag.article', name:'tag.a.0@text', bookUrl:'a@href', coverUrl:'img@src'},
  ruleToc:{chapterList:'.chapters a', chapterName:'text', chapterUrl:'href'}, ruleContent:{content:'#content@html'},
};
const pack = {schema:1, video:[movie], comic:[comic], novel:[novel]};
const anime = {
  name:'Demo', type:'anime', version:'1.2', baseURL:origin, searchURL:origin + 'find?q=@keyword',
  searchList:'//article', searchName:'//a', searchResult:'//a', chapterRoads:'//section', chapterResult:'.//a',
};

test('only public HTTPS endpoints and anonymous requests are accepted', async () => {
  assert.equal(validateSubscriptionUrl('https://Example.com'), 'https://example.com/');
  for (const input of ['http://example.com', 'https://user:p@example.com', 'https://@example.com/',
    'https://127.1/', 'https://[::1]/', 'https://0x7f000001/', 'https://device.local/',
    'https://router.lan', 'https://test.localhost', 'file:///robots.txt', 'https://host/',
    url + '#x', url + '?access_token=abc', 'https://example.com:8443/', url + '\n']) {
    assert.throws(() => validateSubscriptionUrl(input));
  }
  for (const headers of [{Cookie:'a=1'}, {Authorization:'token'}, {'X-test':'test'}, {Accept:'a\r\nb'}]) {
    await assert.rejects(downloadPublicText(url, {...fixture({}), headers}), /请求头/);
  }
});

test('private and mixed DNS results fail closed before requests or catalogue handoff', async () => {
  let calls = 0;
  for (const address of ['0.0.0.0','10.1.2.3','100.64.0.1','127.0.0.1','169.254.169.254','172.16.0.1',
    '192.168.0.1','198.18.0.1','224.0.0.1','::1','::ffff:127.0.0.1','fc00::2','fe80::1','2002:7f00:1::']) {
    const privateIp = {address, family:address.includes(':') ? 6 : 4};
    await assert.rejects(downloadPublicText(url, {
      lookup:async () => [publicIp, privateIp], request:async () => { calls++; },
    }), /公网/);
  }
  assert.equal(calls, 0);
  const lookupSource = async host => host === 'media.example.com' ? [{address:'127.0.0.1',family:4}] : [publicIp];
  await assert.rejects(fetchSubscription(url, {...fixture(pack), lookup:lookupSource}), /公网/);
  await assert.rejects(fetchKazumiRule('Demo', {...fixture(anime), lookup:lookupSource}), /公网/);
});

test('system tunnel requires two distinct virtual mappings, expires, and never blesses injected or mixed answers', async t => {
  const dns = require('node:dns/promises');
  const raw = 'raw.githubusercontent.com', api = 'api.github.com';
  const virtual = address => [{address, family:4}];
  const mappings = {
    [raw]:virtual('198.18.0.9'), [api]:virtual('198.18.0.10'),
    'updates.example.com':virtual('198.19.2.1'),
  };
  let time = 50, probes = 0, requests = 0;
  t.mock.method(performance, 'now', () => time);
  t.mock.method(dns, 'lookup', async name => {
    if (name === api) probes++;
    return mappings[name];
  });
  const request = async (target, options) => {
    requests++;
    assert.equal(options.rejectUnauthorized, true);
    options.lookup(target.hostname, {}, (err, address) => {
      assert.ifError(err);
      assert.equal(address, mappings[target.hostname][0].address);
    });
    return new Response('ok');
  };
  assert.equal(await downloadPublicText(url,{request}), 'ok');
  assert.equal(await downloadPublicText('https://' + raw + '/', {request}), 'ok');
  assert.equal(probes, 1);
  await assert.rejects(downloadPublicText(url,{request,lookup:dns.lookup}), /公网/);
  await assert.rejects(downloadPublicText('https://198.18.1.1/',{request}), /公开域名/);
  for (const group of [
    [publicIp, ...virtual('198.19.0.1')], virtual('127.0.0.1'), virtual('10.2.3.4'), mappings[raw],
  ]) {
    mappings['updates.example.com'] = group;
    await assert.rejects(downloadPublicText(url,{request}), /公网/);
  }
  mappings['updates.example.com'] = virtual('198.18.0.12');
  for (const control of [mappings[raw], [publicIp], [publicIp, ...virtual('198.18.1.2')]]) {
    time += 120001;
    mappings[api] = control;
    await assert.rejects(downloadPublicText(url,{request}), /公网/);
  }
  assert.equal(probes, 4);
  assert.equal(requests, 2);
});

test('uses checked DNS answers with the original TLS hostname and a fresh connection', async () => {
  const records = [publicIp, {address:'2606:4700:4700::1111',family:6}];
  let count = 0;
  const result = await downloadPublicText(url, {
    headers:{referer:origin, Accept:'text/html', 'User-Agent':'TEST'},
    lookup:async () => { count++; return records; },
    request:async (dest, opts) => {
      assert.equal(dest.hostname, 'updates.example.com');
      assert.equal(opts.method, 'GET');
      assert.equal(opts.agent, false);
      assert.equal(opts.rejectUnauthorized, true);
      assert.equal(opts.headers.referer, origin);
      assert.equal(opts.headers['user-agent'], 'TEST');
      opts.lookup(dest.hostname, {all:true}, (err, all) => { assert.ifError(err); assert.deepEqual(all, records); });
      opts.lookup(dest.hostname, {}, (err, address) => { assert.ifError(err); assert.equal(address, publicIp.address); });
      return new Response('已通过');
    },
  });
  assert.equal(result, '已通过');
  assert.equal(count, 1);
});

test('redirect, DNS stalls, abort, oversized JSON, oversized text and invalid encoding are rejected', async () => {
  let count = 0;
  await assert.rejects(downloadPublicText(url, {lookup, request:async () => {
    count++; return Response.redirect('https://redirect.example.com');
  }}), /重定向/);
  assert.equal(count, 1);
  await assert.rejects(downloadPublicText(url, {lookup:() => new Promise(()=>{}),timeoutMs:15}), /超时/);
  await assert.rejects(downloadPublicText(url, {lookup, request:async () => ({
    statusCode:200, async *[Symbol.asyncIterator]() { yield Buffer.from('a'); await new Promise(()=>{}); },
  }), timeoutMs:15}), /超时/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(fetchKazumiIndex({...fixture([]), signal:controller.signal}), {name:'AbortError'});
  await assert.rejects(fetchSubscription(url, {...fixture({}), request:async () =>
    new Response('ok', {headers:{'content-length':String(512*1024+1)}})}), /大小/);
  await assert.rejects(downloadPublicText(url, {lookup, request:async () => ({
    statusCode:200, async *[Symbol.asyncIterator]() { yield Buffer.alloc(2*1024*1024); yield Buffer.from('!'); },
  })}), /大小/);
  await assert.rejects(downloadPublicText(url, {lookup, request:async () => new Response(new Uint8Array([255]))}));
});

test('subscription identities follow the feed, module and name across host moves', async () => {
  const opts = {namespace:'local-A'};
  const results = await fetchSubscription(url, {...fixture(pack), ...opts});
  assert.equal(new Set(Object.values(results).flat().map(item => item.id)).size, 3);
  assert.deepEqual(results, parseSubscription(JSON.stringify(pack), opts));
  const next = {...movie, version:'2.0', api:'https://new.example.com/api.php/provide/vod', testKeyword:'一'};
  const [moved] = parseSubscription({schema:1,video:[next]}, opts).video;
  assert.equal(moved.id, results.video[0].id);
  assert.equal(moved.testKeyword, '一');
  assert.equal(moved.referer, 'https://new.example.com/');
  assert.notEqual(moved.id, parseSubscription(pack, {namespace:'local-B'}).video[0].id);
  assert.throws(() => parseSubscription({schema:1,video:[movie,next]}), /重名/);
});

test('custom schemas reject scripts, overrides, missing selectors and cross-origin substitutions', () => {
  for (const variant of [
    {schema:2}, {schema:1}, {schema:1,video:Array(33).fill(movie)},
    {...pack, video:[{...movie, id:'giriGiriLove'}]}, {...pack,video:[{...movie,enabled:true}]},
    {...pack, video:[{...movie,api:origin + 'other'}]}, {...pack,comic:[{...comic,version:'abc'}]},
    {...pack, comic:[{...comic,referer:'https://other.example.com'}]},
    {...pack, comic:[{...comic,searchURL:'https://other.example.com/search?q=@keyword'}]},
    {...pack, comic:[{...comic,searchURL:'/search/@keyword/@keyword'}]},
    {...pack, comic:[{...comic,imageSelector:'['}]}, {...pack,comic:[{...comic,chapterSelector:''}]},
    {...pack, novel:[{...novel,header:'X-Test: value'}]}, {...pack,novel:[{...novel,searchUrl:'@js:eval()'}]},
    {...pack, novel:[{...novel,ruleContent:{content:'text##.*'}}]},
    {...pack, novel:[{...novel,ruleToc:{...novel.ruleToc, chapterUrl:'a@text'}}]},
    {...pack, novel:[{...novel,ruleSearch:{...novel.ruleSearch, name:'<js>alert(1)</js>'}}]},
  ]) assert.throws(() => parseSubscription(variant));
  assert.throws(() => parseSubscription('{"schema":1,"__proto__":{},"video":[]}'));
  assert.throws(() => parseSubscription('bad-json'), /JSON/);
});

test('official index loads alone, then one namespaced rule by name with a validated fallback referer', async () => {
  const visited = [];
  const opts = {lookup, request:async dest => {
    visited.push(dest.href);
    return Response.json(dest.pathname.endsWith('/index.json')
      ? [{name:'Demo', version:'1.2', antiCrawlerEnabled:false}] : anime);
  }};
  const index = await fetchKazumiIndex(opts);
  const base = 'https://raw.githubusercontent.com/Predidit/KazumiRules/main/';
  assert.deepEqual(visited, [base+'index.json']);
  const result = await fetchKazumiRule(index[0].name, opts);
  assert.deepEqual(visited, [base+'index.json',base+'Demo.json']);
  assert.equal(result.name,'Demo');
  assert.match(result.id,/^kazumi-/);
  assert.equal(result.category,'anime');
  assert.equal(result.referer,origin);
  assert.equal(result.searchMode,'xpath');
  assert.equal(result.chapterMode,'xpath');
  await assert.rejects(fetchKazumiRule('../x',opts));
  assert.equal(visited.length,2);
});

test('Kazumi GET API, API-to-XPath and numbered episode templates are supported', async () => {
  const searchApiConfig = {
    request:{method:'GET', url:origin+'find', query:{q:'@keyword'}},
    listPath:'$.list[*]', namePath:'$.name', sourcePath:'$.id',
  };
  const chapterApiConfig = {
    format:'delimited', request:{url:origin+'details',query:{id:'@source'}},
    roadEpisodesPath:'$.data.episodes', episodePage:{url:origin+'watch/@source-@episodeNumber-@roadNumber.html'},
  };
  const api = {type:'anime', name:'Api',version:'1.2', baseURL:origin, searchMode:'api', chapterMode:'api',
    antiCrawlerConfig:{enabled:false,captchaType:1,captchaScript:''}, searchApiConfig,chapterApiConfig};
  const result = await fetchKazumiRule('Api',fixture(api));
  assert.equal(result.chapterApiConfig.episodePage.url,chapterApiConfig.episodePage.url);
  const mixed = {...api, chapterMode:'xpath', chapterApiConfig:undefined, chapterRoads:'//div', chapterResult:'.//a',
    searchApiConfig:{...searchApiConfig, sourceTemplate:origin+'view/@source'}};
  assert.equal((await fetchKazumiRule('Api',fixture(mixed))).chapterMode,'xpath');
  for (const bad of [
    {...api,searchApiConfig:{...searchApiConfig,request:{...searchApiConfig.request, method:'POST'}}},
    {...api,searchApiConfig:{...searchApiConfig,request:{...searchApiConfig.request, headers:{Cookie:'secret'}}}},
    {...api,searchApiConfig:{...searchApiConfig,sourcePath:'$.constructor'}},
    {...api,antiCrawlerConfig:{enabled:false,captchaScript:'js'}},
    {...api,chapterApiConfig:{...chapterApiConfig, episodePage:{url:'https://127.0.0.1/'}}},
    {...mixed,searchApiConfig},
  ]) await assert.rejects(fetchKazumiRule('Api',fixture(bad)));
  for (const change of [{name:'Other'},{id:'DM84'},{searchList:'//div['},{referer:'http://localhost'},
    {searchURL:origin+'find'},{type:'movie'},{script:'js'}]) {
    await assert.rejects(fetchKazumiRule('Demo',fixture({...anime,...change})));
  }
});

test('new rules work in all three actual search engines without network access', async t => {
  const {searchSource} = require('../electron/services/sourceEngine.cjs');
  const {searchNovelsAll} = require('../electron/services/novelEngine.cjs');
  const {searchComicsAll} = require('../electron/services/comicEngine.cjs');
  const rules = parseSubscription(pack);
  const kazumi = await fetchKazumiRule('Demo',fixture(anime));
  const keyword = '一 & 二';
  const call = t.mock.method(global,'fetch', async raw => {
    const {pathname, searchParams} = new URL(raw);
    if (pathname.includes('api.php')) {
      assert.equal(searchParams.get('wd'),keyword);
      return Response.json({list:[{vod_id:12,vod_name:'Demo'}]});
    }
    assert.equal(searchParams.get('q'),keyword);
    return new Response('<article><a href="/view">Demo</a></article>');
  });
  const [books] = await searchNovelsAll(rules.novel,keyword);
  const [comics] = await searchComicsAll(rules.comic,keyword);
  for (const group of [books,comics,await searchSource(kazumi,keyword),await searchSource(rules.video[0],keyword)]) {
    assert.equal(group.error,null);
    assert.equal(group.items[0].title,'Demo');
  }
  assert.equal(call.mock.callCount(),4);
});
