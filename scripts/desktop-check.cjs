// Offline Electron regression/soak runner. Usage: npm run test:desktop -- --stress --minutes=120
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const root = path.resolve(process.argv.find(s=>s.startsWith('--app-root='))?.slice(11) || path.join(__dirname,'..'));
const minutes = Number(process.argv.find(s=>s.startsWith('--minutes='))?.slice(10) || 0);
const stress = process.argv.includes('--stress');
const listen = process.argv.includes('--listen');
assert.ok(Number.isFinite(minutes) && minutes >= 0 && minutes <= 720);
if (!process.versions.electron) {
  const electron = require('electron');
  const tmp = fs.realpathSync(os.tmpdir());
  const temp = fs.mkdtempSync(path.join(tmp, 'interlude-check-'));
  const env = {...process.env, INTERLUDE_TEST_ROOT:temp, NODE_ENV:'production'};
  delete env.ELECTRON_RUN_AS_NODE;
  const run = args => {
    const t = Date.now();
    const result = spawnSync(electron, [__filename, '--user-data-dir='+temp, '--mute-audio', '--disable-background-networking', ...args], {
      env:{...env,INTERLUDE_LAUNCH:String(t)}, stdio:'inherit', windowsHide:true, timeout:240000 + minutes*60000
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error('Desktop check failed (' + result.status + ')');
  };
  try {
    run(['--cold',...process.argv.slice(2).filter(s=>s.startsWith('--app-root='))]);
    run(process.argv.slice(2));
  } finally {
    if (fs.existsSync(temp) && path.dirname(fs.realpathSync(temp))===tmp && path.basename(temp).startsWith('interlude-check-')) {
      fs.rmSync(temp, {recursive:true,force:true,maxRetries:6,retryDelay:250});
    }
  }
} else {
  const { app, BrowserWindow, session, webContents, ipcMain, dialog } = require('electron');
  const dir = process.env.INTERLUDE_TEST_ROOT;
  assert.equal(path.dirname(fs.realpathSync(dir)), fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(dir).startsWith('interlude-check-'));
  app.setPath('userData',dir);
  app.setPath('sessionData',dir);
  const log = (event,data) => console.log(JSON.stringify({event,...data}));
  const delay = ms => new Promise(r=>setTimeout(r,ms));
  const cold = process.argv.includes('--cold');
  const start = Number(process.env.INTERLUDE_LAUNCH);
  const problems = [];
  let main, showRequests=0;
  const railPositions=new Map();
  const fail = error => {console.error(error); app.exit(1)};
  dialog.showErrorBox=(title,message)=>fail(new Error(title+' '+message));
  dialog.showMessageBox=async()=>{throw Error('unexpected prompt');};
  process.on('uncaughtException',fail);
  process.on('unhandledRejection',fail);
  global.fetch = async () => new Response('offline', {status:503});
  const chapters = Array.from({length:452},(_,i)=>({
    url:'https://books.invalid/chapter/'+(i+1),name:'第'+(i+1)+'章'
  }));
  const books = Array.from({length:18},(_,i)=>({title:'测试书'+(i+1),sourceId:'sample',detailUrl:'https://books.invalid/'+i}));
  const wav = Buffer.alloc(44+8000*90,128);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);
  wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  const playUrl='data:audio/wav;base64,'+wav.toString('base64');
  const film={sourceId:'demo',sourceName:'本地',title:'本地短片',detailUrl:'https://demo.invalid/film'};
  const stream='https://demo.invalid/media.m3u8';
  const counters={manifest:0,segment:0};
  const artists=[{id:'42',name:'Lotus Juice'},{id:'43',name:'高橋あず美'},{id:'44',name:'ATLUS GAME MUSIC'}];
  const album={id:'256',name:'Original Soundtrack',artist:artists[0].name,artists,publishTime:1701878400000};
  const demo={id:'801',title:'Color Your Night',artist:artists.map(a=>a.name).join(' / '),artists,
    album:album.name,albumId:album.id,sourceId:'netease-web',provider:'netease',durationSec:90};
  const songs=Array.from({length:10},(_,i)=>({...demo,id:String(i+1),title:'测试曲目'+(i+1)}));
  const queries=[];
  const releases={keywords:[],unread:1,lastCheck:Date.now(),pending:0,items:[{
    key:'album-256',kind:'album',source:'artist',new:true,time:Date.now(),id:album.id,name:album.name,
    artist:album.artist,reason:'发行新专辑',
  }]};
  for(let i=1;i<20;i++) releases.items.push({...releases.items[0],key:'album-'+i,name:'新作样本 '+i,new:false});
  releases.keywords=Array.from({length:30},(_,i)=>'动画 '+(i+1));
  let radioBatches=0;
  const fixed = {
    'music:discover':{dailyStatus:'ready',account:{userId:'1000'},sections:[
      {key:'daily',title:'网易云每日推荐',items:songs},
      {key:'acg',title:'ACG 热门',items:songs.slice().reverse()},
    ],charts:['飙升榜','新歌榜','热歌榜','日语榜','古典榜','电音榜'].map((name,i)=>({name,id:String(i+1)})),
      playlists:Array.from({length:12},(_,i)=>({id:String(200+i),name:'精选歌单 '+(i+1),creator:'测试听众'}))},
    'music:resolveTrack':{ok:true,playUrl,format:'WAV',lyric:'[00:00.00]本地静音验证'},
    'music:neteaseStatus':{loggedIn:true,profile:{userId:'1000'}},
    'music:neteaseUserPlaylists':[{id:'1001',name:'列表一',specialType:5},{id:'1002',name:'列表二',creatorId:'1000'}],
    'music:neteasePlaylistDetail':{ok:true,tracks:songs,playlist:{id:'1002',name:'列表二',creatorId:'1000'}},
    'music:artistDetail':{artist:{...artists[1],description:'演唱'},tracks:songs,albums:[album]},
    'music:albumDetail':{album,tracks:songs}, 'music:related':{tracks:songs,playlists:[]},
    'music:searchAll':[{sourceId:'netease-web',items:songs,total:21,more:true}],
    'novel:discover':{items:books}, 'comic:discover':{items:books},
    'novel:cachedChapters':[], 'novel:details':{chapters},'novel:chapterContent':{ok:true,text:'本地阅读验证。\n'.repeat(170)},
    'comic:details':{chapters},'comic:pages':{ok:true,pages:[0,1].map(index=>({
      index,url:'data:image/svg+xml,'+encodeURIComponent('<svg width="640" height="900" xmlns="http://www.w3.org/2000/svg"></svg>')}))},
    'discover:feeds':{anime:[film],movies:[]},'bangumi:calendar':[], 'platforms:list':[{id:'mock',url:'https://site.invalid/',name:'本地测试'}],
    'anime:details':{...film,roads:[{name:'本地',episodes:[{name:'第1集',url:stream}]}]},
    'anime:resolveStream':{ok:true,format:'hls',playUrl:stream},
  };
  const bind=ipcMain.handle.bind(ipcMain);
  // Use real coordinator, IPC, preload and UI with deterministic offline providers.
  const {SearchCoordinator} = require(path.join(root,'electron/services/searchCoordinator.cjs'));
  const plans = {};
  let activeSearches;
  // Keep desktop runs offline. Exercise the real persistence, bridge and UI.
  const {SourceMaintenance} = require(path.join(root,'electron/services/sourceMaintenance.cjs'));
  SourceMaintenance.prototype.start = function () {
    this.subscriptions = {
      ...this.subscriptions,
      fetchKazumiIndex:async()=>[{name:'extra',version:'1.0'}],
      fetchKazumiRule:async()=>({name:'extra',version:'1.0',id:'sample-alt',category:'anime',
        baseURL:'https://catalogue.invalid/',title:'测试站名',enabled:true,priority:75}),
    };
    this.probe = async()=>true;
  };
  const register = SearchCoordinator.prototype.register;
  SearchCoordinator.prototype.register = function (id) {
    activeSearches = this.active;
    register.call(this,id,request => plans[id]?.(request) || []);
  };
  const atHome = new Set();
  const reads = {};
  let recording = true;
  ipcMain.handle=(name,fn)=>bind(name,(e,p)=>{
    if (recording) atHome.add(name);
    if (name.startsWith('music:')) queries.push([name,p]);
    if(name==='music:cloud') {assert.equal(p.action,'likes');return {ok:true,ids:[]};}
    if(name==='music:comments')return {items:Array.from({length:20},(_,i)=>({
      id:String(600+i),nickname:'测试听众 '+(i+1),likes:8,time:Date.now(),replies:p.parentId?0:1,
      content:p.parentId?'测试回复':p.sort==='hot'?'这段间奏很适合傍晚回家的路。'.repeat(i?1:240):'最新评论样本',
    })),total:20,more:false};
    if(name==='music:updates'){
      if (p.action==='read') {releases.items[0].new=false;releases.unread=0;}
      return releases;
    }
    if(name==='music:hearts'){
      assert.ok(['status','preview','cancel'].includes(p.action),'no cloud mutation during desktop checks');
      const status={enabled:false,needsConfirmation:false};
      return p.action==='preview' ? {...status,token:'fixture',preview:{
        localCount:12,cloudCount:40,addCloud:2,addLocal:30,removeLocal:0,removeCloud:0,excluded:0,
      }} : status;
    }
    if(name==='music:statsRank') return {period:p.period,items:[{track:demo,playCount:7,score:100}]};
    if(name==='music:saved')return p.id?{saved:true}:{items:Array.from({length:20},(_,i)=>
      ({...(p.kind==='artist'?artists[1]:album),...(i?{id:String(400+i),name:'音乐样本 '+i}:{})})),total:20,more:false};
    if(name==='music:related' && p.kind==='fm'){
      const at=radioBatches++*2;
      if(listen) return {tracks:[0,1].map(i=>({...demo,id:String(at+i+1),title:'漫游样本'+(at+i+1)})),playlists:[]};
      return {tracks:songs.slice(at,at+2),playlists:[]};
    }
    if(name==='music:trackCovers') return [];
    if(name==='music:catalog')return {items:[p.kind==='artist'?artists[1]:p.kind==='song'?demo:album],more:false};
    if (/^(?:music:(?:netease|playlistsList)|(?:comic|novel):(?:details|discover|pages|chapterContent))/.test(name))
      reads[name]=(reads[name] || 0)+1;
    return Object.hasOwn(fixed,name)?fixed[name]:fn(e,p);
  });
  app.whenReady().then(()=>{
    const {AppStore}=require(path.join(root,'electron/services/store.cjs'));
    new AppStore(dir).updateSettings({bossKeyEnabled:false,checkVideoRules:false,showWelcomeOnStartup:true,theme:'dark'});
    const mock=request=>{
      if(/^http:\/\/127\.0\.0\.1:\d+\/local-(music|art)\//.test(request.url)){
        return require('electron').net.fetch(request,{bypassCustomProtocolHandlers:true});
      }
      // Four seconds of silence in ADTS frames, served only by the test session.
      const headers={'access-control-allow-origin':'*'};
      if(request.url===stream) {
        counters.manifest++;
        return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-VERSION:3\n#EXTINF:4.18,\nquiet.aac\n#EXT-X-ENDLIST\n',
          {headers:{...headers,'content-type':'application/vnd.apple.mpegurl'}});
      }
      if(request.url==='https://demo.invalid/quiet.aac') {
        counters.segment++;
        const silence=Buffer.from('fff1508001bffc211004608c1c','hex');
        return new Response(Buffer.concat(Array(180).fill(silence)),{headers:{...headers,'content-type':'audio/aac'}});
      }
      return new Response('<!DOCTYPE html><title>local</title><body style="height:8000px"><script>document.title=location.pathname;window.fixture=new Uint8Array(2*1024*1024).fill(3)</script></body>',{headers:{'content-type':'text/html'}});
    };
    for(const s of [session.defaultSession,session.fromPartition('persist:media-platforms'),session.fromPartition('persist:anime-browser')]) {
      s.protocol.handle('https',mock);
      s.protocol.handle('http',mock);
    }
  });
  app.on('browser-window-created',(_,win)=>{
    win.show=win.showInactive=()=>{if (win===main) showRequests++;};
    win.focus=()=>{};
    win.webContents.setBackgroundThrottling(false);
    win.webContents.on('console-message',({level,message})=>{
      if(level==='error' && !message.startsWith('Failed to load resource')) problems.push(message.slice(0,230));
    });
    if(!main) {
      main=win;
      win.webContents.once('did-finish-load',()=>test().catch(fail));
    }
  });
  const js=(s,win=main)=>win.webContents.executeJavaScript(s);
  const q=s=>'document.querySelector('+JSON.stringify(s)+')';
  const guests=()=>webContents.getAllWebContents().filter(w=>w.getType()==='webview'&&!w.isDestroyed());
  const popup=id=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('popup='+id));
  async function wait(predicate,msg) {
    const deadline=Date.now()+10000;
    do { if(await predicate())return;await delay(45) } while(Date.now()<deadline);
    throw Error(msg+' / '+(await js('document.body.innerText.slice(0,140)'))+' / '+problems.slice(-3));
  }
  const check=(query,win=main)=>wait(()=>js('Boolean('+query+')',win),query);
  const click=async(sel,win=main)=>{await check(q(sel),win); await js(q(sel)+'.click()',win)};
  async function fits(selector) {
    const el=q(selector);
    await check(el+'?.clientHeight>0 && '+el+'.scrollHeight<='+el+'.clientHeight+1 && '+el+'.scrollWidth<='+el+'.clientWidth+1');
  }
  async function assertRail() {
    // The module rail is vertically centered. On fractional Windows scaling a
    // native resize can change the restored viewport size by a physical pixel.
    const {viewport,rail}=await js("({viewport:innerWidth+'x'+innerHeight,rail:[...document.querySelectorAll('[data-entry]')].map(el=>Math.round(el.getBoundingClientRect().top))})");
    if (railPositions.has(viewport)) assert.deepEqual(rail,railPositions.get(viewport),'module rail shifted at '+viewport);
    else railPositions.set(viewport,rail);
  }
  async function atTwoSizes(selector,name,children=[]) {
    const initial=main.getBounds();
    for (const compact of [false,true]) {
      if(compact) main.setSize(1020,680);
      await delay(260);
      await assertRail();
      for (const id of [selector,...children]) await fits(id);
      if(name) await capture(name+(compact?'-compact':''));
    }
    main.setBounds(initial);
    await delay(240);
    await assertRail();
  }
  async function capture(name, contents=main.webContents) {
    if (!process.env.INTERLUDE_CONTROL_SHOTS) return;
    // A hidden window can still hold the previous compositor frame.
    await contents.capturePage();
    contents.invalidate();
    await delay(450);
    await contents.capturePage();
    await delay(100);
    const shot=await contents.capturePage();
    fs.writeFileSync(path.join(process.env.INTERLUDE_CONTROL_SHOTS,name+'.png'),shot.toPNG());
  }
  async function scrollCheck() {
    await wait(()=>guests().some(g=>g.getURL()==='https://site.invalid/'&&!g.isLoading()),'scroll fixture missing');
    const guest=guests().find(g=>g.getURL()==='https://site.invalid/');
    const run=script=>guest.executeJavaScript(script);
    // Verify the actual reserved gutter, including nested and intentionally
    // hidden rails. Pseudo-element styles alone do not guarantee a painted UI.
    await run(`document.body.innerHTML='<style>::-webkit-scrollbar{width:20px;height:20px}body {background:Canvas;color:CanvasText} section{margin:40px;width:360px;height:240px;overflow:scroll}article{width:900px;height:820px}#silent{scrollbar-width:none}</style>'+
      '<section id="pane"><article><input type="checkbox"></article></section><section id="silent"><article></article></section>';
      window.fixtureMarker=true;`);
    const standard=await run('matchMedia("(forced-colors: none)").matches');
    for(const mode of ['light','original','dark','auto']) {
      guest.send('platforms:appearance',mode);
      await wait(()=>run('document.documentElement.hasAttribute("data-interlude-scrollbars")==='+String(mode!=='original')+
        (['light','dark'].includes(mode)?' && document.documentElement.style.colorScheme==="'+mode+'"':'')),'appearance '+mode);
      const metrics=await run(`[innerWidth-document.documentElement.clientWidth,
        pane.offsetWidth-pane.clientWidth,pane.offsetHeight-pane.clientHeight,silent.offsetWidth-silent.clientWidth,
        getComputedStyle(pane.querySelector('input')).appearance,window.fixtureMarker]`);
      if (mode==='light'||mode==='dark') await capture('web-'+mode,guest);
      if (standard) {
        const width=mode==='original'?20:12;
        // Windows fractional DPI may round a reserved gutter by a pixel.
        assert.ok(metrics.slice(0,3).every(n=>Math.abs(n-width)<=1),mode+': '+JSON.stringify(metrics));
        assert.deepEqual(metrics.slice(3),[0,'auto',true]);
      }
    }
    const offsets=await run('pane.scrollTo(143,201);window.scrollTo(0,632);[pane.scrollLeft,pane.scrollTop,scrollY]');
    assert.ok(offsets.every((value,i)=>Math.abs(value-[143,201,632][i])<=1),JSON.stringify(offsets));
    log('scrollbars',{nested:true,original:true,forcedColors:!standard});
    // Check the production listener first. The test itself must also keep the
    // synthetic protocol from reaching the desktop if the guard ever regresses.
    const launches=[];
    const guard=event=>{
      if (!event.url.startsWith('interlude-qa:')) return;
      launches.push({main:event.isMainFrame,blocked:event.defaultPrevented});
      event.preventDefault();
    };
    guest.on('will-frame-navigate',guard);
    try {
      await run(`const frame=document.createElement('iframe');
        frame.hidden=true;frame.src='interlude-qa://frame';document.body.append(frame)`);
      await wait(()=>launches.some(x=>!x.main),'subframe navigation not observed');
      await run('location.href="interlude-qa://main"');
      await wait(()=>launches.some(x=>x.main),'page navigation not observed');
      assert.ok(launches.every(x=>x.blocked));
      assert.equal(await run('window.fixtureMarker'),true);
      log('externalProtocols',{frames:true,page:true});
    } finally {
      guest.removeListener('will-frame-navigate',guard);
    }
  }
  async function clickLabel(text) {
    const button='[...document.querySelectorAll("dialog[open] button")].find(b=>!b.disabled && b.textContent.trim().startsWith('+JSON.stringify(text)+'))';
    await check(button);
    await js(button+'.click()');
  }
  async function settingsCheck() {
    const diag=path.join(dir,'report.json');
    dialog.showSaveDialog=async (_win,options)=>{
      assert.equal(options.defaultPath,'Interlude-diagnostics.json');
      return {filePath:diag,canceled:false};
    };
    await click('[aria-label="Interlude 设置"]');
    await clickLabel('浅色');
    await check('document.documentElement.dataset.theme==="light"');
    await clickLabel('播放');
    await check(q('.il-pref-main select'));
    if (await js('matchMedia("(forced-colors: none)").matches')) {
      await check('getComputedStyle('+q('.il-pref-main select')+').backgroundImage.includes("linear-gradient")');
      await check('getComputedStyle('+q('.il-pref-main')+', "::-webkit-scrollbar").width==="12px"');
    }
    const seconds=q('.il-seconds input');
    const initial=Number(await js(seconds+'.value'));
    await click('[aria-label="跳过片头增加一秒"]');
    await check(seconds+'.valueAsNumber==='+String(initial+1));
    await capture('preferences-light');
    await click('[aria-label="跳过片头减少一秒"]');
    await check(seconds+'.valueAsNumber==='+String(initial));
    await clickLabel('内容');
    await check(q('.il-content-totals strong'));
    const initialCount = Number(await js(q('.il-content-totals strong')+'.innerText'));
    await click('[aria-label="定期检查与修复"]');
    await check(q('[aria-label="定期检查与修复"][aria-checked=false]'));
    const discover='[aria-label="接入验证通过的新内容源"]';
    await check(q(discover+'[aria-checked=false]'));
    await clickLabel('立即检查');
    await check(q('.il-content-care[aria-busy=false]')+' && !'+q('.il-content-care')+'.innerText.includes("尚未检查")');
    assert.equal(Number(await js(q('.il-content-totals strong')+'.innerText')),initialCount);
    await click(discover);
    await check(q(discover+'[aria-checked=true]'));
    await clickLabel('立即检查');
    await check(q('.il-content-totals strong')+'.innerText==='+JSON.stringify(String(initialCount+1)));
    assert.equal(await js('document.querySelector(".il-content-care").innerText.includes("测试站名")'),false);
    await capture('content-maintenance');
    await clickLabel('撤销上次变更');
    await clickLabel('确认');
    await check(q('.il-content-totals strong')+'.innerText==='+JSON.stringify(String(initialCount)));
    await click('[aria-label="定期检查与修复"]');
    await check(q('[aria-label="定期检查与修复"][aria-checked=true]'));
    log('sourceMaintenance',{update:true,undo:true,discreet:true});
    await cacheCheck();
    await clickLabel('通用');
    await clickLabel('深色');
    await check('document.documentElement.dataset.theme==="dark"');
    await clickLabel('模块管理');
    await click('[aria-label="影视选项"]');
    await check(q('.il-module-options select'));
    await capture('modules-dark');
    await clickLabel('数据');
    const toggle='[aria-label="每日自动备份"]';
    await check(q(toggle)+'?.disabled===false');
    assert.equal(await js(q(toggle)+'.getAttribute("aria-checked")'),'false');
    await click(toggle);
    await check(q(toggle)+'.getAttribute("aria-checked")==="true"');
    const item={key:'novel::sample::1',title:'还原点样本',mediaType:'novel',sourceId:'sample',detailUrl:'https://books.invalid/1'};
    await js('window.animeBox.favorites.upsert('+JSON.stringify(item)+')');
    const count=()=>js('window.animeBox.favorites.list().then(rows=>rows.length)');
    for (const action of ['取消','确认覆盖并恢复']) {
      await clickLabel('自动备份');
      await check('document.querySelector("dialog").innerText.includes("移除 1")');
      assert.equal(await count(),1);
      await clickLabel(action);
    }
    await wait(async()=>await count()===0,'restore failed');
    await clickLabel('恢复前');
    await clickLabel('确认覆盖并恢复');
    await wait(async()=>await count()===1,'undo restore failed');
    await clickLabel('导出本机诊断');
    await wait(()=>fs.existsSync(diag),'diagnostic export failed');
    const text=fs.readFileSync(diag,'utf8');
    assert.equal(JSON.parse(text).version,require(path.join(root,'package.json')).version);
    assert.doesNotMatch(text,/books\.invalid|还原点样本|interlude-check-/);
    await check(q(toggle)+'?.disabled===false');
    await click(toggle);
    await check(q(toggle)+'.getAttribute("aria-checked")==="false"');
    await click('[aria-label="关闭设置"]');
    await check('!document.querySelector("dialog[open]")');
    log('settings',{theme:true,automatic:true,preview:true,restore:true,undo:true,diagnostics:true});
  }
  async function cacheCheck() {
    await clickLabel('缓存');
    const ready = () => check('document.querySelectorAll("[data-cache]").length===6 && !document.querySelector(".il-cache [disabled]")');
    await ready();
    await check('[...document.querySelectorAll("[data-cache] select")].every(s=>s.value==="0")');
    await capture('cache-settings');
    const toggle='[aria-label="保存漫画缓存"]';
    await click(toggle);
    await check(q(toggle)+'.getAttribute("aria-checked")==="false"');
    await check(q('.il-cache-status')+'.innerText.includes("漫画")');
    await click(toggle);
    await ready();
    const novel=q('[data-cache=novel] select');
    await js('(()=>{const el='+novel+';el.value="7";el.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await ready();
    await clickLabel('通用');
    await clickLabel('缓存');
    await ready();
    assert.equal(await js(novel+'.value'),'7');
    await click('[aria-label="清理小说缓存"]');
    await check(q('.il-cache-confirm[open]'));
    await capture('cache-confirm');
    await click('.il-cache-confirm [data-first-focus]');
    assert.equal(await js('window.animeBox.cache.status().then(r=>r.find(x=>x.id==="novel").lastClear)'),0);
    await click('[aria-label="清理小说缓存"]');
    await click('.il-cache-accept');
    await ready();
    assert.deepEqual(await js('window.animeBox.cache.status().then(r=>r.filter(x=>x.lastClear).map(x=>x.id))'),['novel']);
    // Real Electron session cookies must survive a full HTTP cache clear.
    const browser=session.fromPartition('persist:media-platforms');
    const url='https://site.invalid/';
    await browser.cookies.set({url,name:'fixture',value:'intact'});
    await clickLabel('清理全部');
    await click('.il-cache-accept');
    await ready();
    assert.equal(await js('window.animeBox.cache.status().then(r=>r.every(x=>x.lastClear>0 && !x.failed && !x.partial))'),true);
    assert.equal((await browser.cookies.get({url,name:'fixture'}))[0]?.value,'intact');
    log('cache',{modules:5,shared:true,settings:true,cancel:true,manual:true,cookies:true});
  }
  const target={video:'main[data-section=video] .il-empty, main[data-section=video] .il-film-art',comic:'.il-comic .il-lead',novel:'.il-novel .il-lead',music:'main[data-section=music] [data-music-flow]',platforms:'.il-web-area webview'};
  async function open(id) {
    await click('[data-entry="'+id+'"]');
    await check(q(target[id]));
    if (id==='music' || id==='platforms') {
      await assertRail();
    }
  }
  async function platformBarCheck() {
    await check(q('#platform-toolbar [data-site][aria-current]'));
    await check(q('.il-top .record-dock .record-key.primary'));
    const layout=await js(`(()=>{
      const box=s=>document.querySelector(s).getBoundingClientRect();
      const bar=box('.il-top.app-drag'),sites=box('#platform-toolbar .site-bar.app-no-drag');
      const drag=box('.il-top .il-drag-space'),player=box('.il-audio-dock.app-no-drag .record-dock');
      const inside=rect=>rect.top>=bar.top-1 && rect.bottom<=bar.bottom+1;
      return {height:bar.height,sites:inside(sites) && sites.height>=38 && box('.site-add').height>=32,
        drag:drag.width>=43 && drag.height>=38 && sites.right<=drag.left+1 && drag.right<=player.left+1,
        player:inside(player) && box('.record-dock .record-key.primary').height>=27};
    })()`);
    assert.ok(layout.height>=40 && layout.height<=44 && layout.sites && layout.drag && layout.player,
      'compact platform bar: '+JSON.stringify(layout));
    await click('.record-dock [aria-label="播放队列"]');
    // offsetTop excludes the opening animation's transform.
    await check(`(()=>{const list=document.querySelector('.il-audio-queue');
      return list?.offsetParent && Math.abs(list.offsetTop+list.offsetParent.getBoundingClientRect().top
        -document.querySelector('.il-top').getBoundingClientRect().bottom)<=2;})()`);
    await click('.il-audio-queue [aria-label="关闭播放队列"]');
    log('platformBar',layout);
  }
  async function detach(id) {
    await click('[title="在独立窗口打开"]');
    await wait(()=>popup(id),'no popup '+id);
    const w=popup(id);
    await check(q('[title="收回主窗口"]'),w);
    return w;
  }
  async function recall(w) {
    await click('[title="收回主窗口"]',w);
    await wait(()=>w.isDestroyed(),'popup not closed');
    await check(q('[title="在独立窗口打开"]'));
  }
  function metrics(event) {
    const procs=app.getAppMetrics();
    const sum=read=>Math.round(procs.reduce((n,p)=>n+(read(p)||0),0)*100)/100;
    const row={elapsed:Math.round((Date.now()-start)/1000),privateMiB:sum(p=>p.memory.privateBytes/1024),
      rssMiB:sum(p=>p.memory.workingSetSize/1024),cpu:sum(p=>p.cpu.percentCPUUsage),
      gpuProcessCpu:sum(p=>p.type==='GPU'?p.cpu.percentCPUUsage:0),
      gpuPrivateMiB:sum(p=>p.type==='GPU'?p.memory.privateBytes/1024:0),
      rendererPrivateMiB:sum(p=>p.type==='Tab'?p.memory.privateBytes/1024:0),
      windows:BrowserWindow.getAllWindows().length,
      guests:guests().length,processes:procs.length};
    log(event,row);
    return row;
  }
  function gpuSample() {
    if (process.platform !== 'win32' || !stress) return;
    const ids=app.getAppMetrics().map(p=>p.pid).filter(Number.isSafeInteger).join('|');
    const ps = "$rows=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop | Where-Object { $_.Name -match '^pid_("+ids+")_' }); " +
      "if ($rows.Count) { ($rows | Measure-Object -Property UtilizationPercentage -Maximum).Maximum }";
    const g=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{windowsHide:true,encoding:'utf8',timeout:8000});
    log('gpuSample',{busiestEnginePercent:g.status===0 && g.stdout?.trim()?Number(g.stdout.trim()):null,
      status:g.status,error:g.error?.code,processes:ids.split('|').length});
  }
  async function searchAndReturn() {
    const query='同步测试';
    for (const id of ['video','comic','novel']) {
      let release, fastCalls=0, slowCalls=0;
      const slow = new Promise(resolve=>{release=resolve});
      const first = {...(id==='video'?film:books[0]),sourceId:'fast',sourceName:'甲站保密',title:'目标作品'+id+' '+query};
      plans[id]=()=>[
        {sourceId:'slow',sourceName:'乙站保密',run:async()=>{
          slowCalls++; await slow; return {items:[],issue:'forbidden',error:'403'};
        }},
        {sourceId:'fast',sourceName:'甲站保密',run:async()=>{fastCalls++;return {items:[first]};}},
      ];
      main.webContents.send('windows:event',{type:'navigate',data:{id,query}});
      await check('document.body.innerText.includes("目标作品'+id+'")');
      assert.equal(activeSearches.size,1);
      release();
      await wait(()=>activeSearches.size===0,'search did not settle');
      await delay(60);
      assert.equal(await js('document.querySelectorAll("[data-view-item]").length'),1);
      assert.equal(await js('!!document.querySelector(".il-retry,.il-source-filter,[data-retry-source]")'),false);
      assert.doesNotMatch(await js('document.body.innerText'),/站保密|拒绝访问|原站验证|去重聚合|个片源/);
      if (id==='video') await capture('search-partial');
      assert.deepEqual([fastCalls,slowCalls],[1,1]);
      await click('.il-top nav button');
      await check(q(target[id]));
    }
    log('searchProgress',{domains:3,retry:true,partial:true});
    await checkWorkSearch();
    plans.novel=()=>[{sourceId:'sample',sourceName:'本地',run:async()=>({items:[],error:'timeout',issue:'timeout'})}];
    main.webContents.send('windows:event',{type:'navigate',data:{id:'novel',query}});
    await check(q('.il-retry button'));
    assert.match(await js('document.querySelector(".il-retry").innerText'),/暂时无法搜索/);
    assert.equal(await js('document.body.innerText.includes("没有找到匹配")'),false);
    plans.novel=()=>[{sourceId:'sample',sourceName:'本地',run:async()=>({items:books.concat(books.map((b,i)=>({...b,title:'第二组'+i,detailUrl:b.detailUrl+'more'})))})}];
    await click('.il-retry button');
    await check('document.body.innerText.includes("未找到直接匹配的作品")');
    await click('.il-work-miss button');
    await check('document.querySelectorAll("[data-view-item]").length===36');
    const position=await js(`(()=>{
      const node=document.querySelectorAll('[data-view-item]')[23];
      node.scrollIntoView({block:'center'});node.focus({preventScroll:true});
      const top=document.querySelector('main').scrollTop;
      node.click();
      return {top,id:node.dataset.viewItem};
    })()`);
    assert.ok(position.top>100);
    await check('document.body.innerText.includes("本地阅读验证")');
    await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",altKey:true,cancelable:true}))');
    await check('document.activeElement.dataset.viewItem==='+JSON.stringify(position.id));
    await check('Math.abs(document.querySelector("main").scrollTop-'+position.top+')<3');
    assert.equal(await js(q('[data-page-search] input')+'.value'),query);
    await click('.il-top nav button');
    await check(q('.il-novel .il-lead'));
    log('searchReturn',{top:position.top});
  }
  async function checkWorkSearch(){
    const titles=()=>js('[...document.querySelectorAll(".il-work-results h3")].map(el=>el.innerText)');
    const run=async (query,samples)=>{
      plans.comic=()=>samples.map(([title,author],i)=>({
        sourceId:'comic'+i,sourceName:'测试站保密'+i,
        run:async()=>({items:[{title,author,category:'comic',detailUrl:'https://sample.invalid/book/'+i}]})
      }));
      main.webContents.send('windows:event',{type:'navigate',data:{id:'comic',query}});
      await check(q('[data-page-search] input')+'?.value==='+JSON.stringify(query));
      await wait(()=>activeSearches.size===0,'comic grouping did not settle');
      await check(q('.il-work-results h3'));
      await delay(200);
      log('workFixture',{query,cards:await titles()});
    };
    await run('魂环',[['夏日车魂：环法赛百年传奇'],['棋魂'],['魂環','水上悟志']]);
    assert.deepEqual(await titles(),['魂環']);
    await click('.il-work-results [aria-label="筛选作品"] button:last-child');
    assert.equal((await titles()).length,3);
    await run('堀与宫村',[['堀與宮村','HERO · 萩原ダイスケ'],['堀桑与宫村君 7.3分','HERO'],['安达与岛村']]);
    assert.deepEqual(await titles(),['堀桑与宫村君','堀與宮村']);
    await js('(()=>{const box=document.querySelector(".il-work-order select");box.value="match";box.dispatchEvent(new Event("change",{bubbles:true}))})()');
    await check(q('.il-work-results h3')+'.innerText==="堀與宮村"');
    await run('弥留之国的爱丽丝',[
      ['彌留之國的愛麗絲 RETRY','麻生羽吕'],['弥留之国的爱丽丝 7.7分'],
      ['心之国的爱丽丝'],['彌留之國的愛麗絲','麻生羽呂'],['彌留之路的愛麗絲','麻生羽吕 · 黑田高祥']]);
    assert.deepEqual(await titles(),['彌留之國的愛麗絲','彌留之國的愛麗絲 RETRY','彌留之路的愛麗絲']);
    assert.doesNotMatch(await js(q('.il-work-results')+'.innerText'),/测试站保密|7\.7分|心之国/);
    await capture('search-original');
    await click('.il-work-results [aria-label="筛选作品"] button:nth-child(2)');
    assert.deepEqual(await titles(),['彌留之國的愛麗絲']);
    await click('.il-work-covers');
    assert.equal((await titles()).length,2);
    await click('.il-work-back');
    assert.deepEqual(await titles(),['彌留之國的愛麗絲']);
    await click('.il-top nav button');
    await check(q('.il-comic .il-lead'));
    log('originalSearch',{traditional:true,sort:true,filter:true,variants:true,miss:true});
  }
  async function checkStream() {
    assert.equal(counters.manifest,0);
    await open('video');
    await click('.il-film-art button[data-feature]');
    await check(q('main video')+'?.currentTime>0.15');
    assert.ok(counters.manifest && counters.segment);
    await js('[...document.querySelectorAll("main button")].find(b=>b.innerText.includes("立即播放")).click()');
    await check(q('main[data-view=detail] video')+'?.currentTime>0.15');
    assert.ok(counters.manifest>=2 && counters.segment>=2);
    log('HLS',counters);
    await click('[title="画面比例与锐化调色"]');
    await check('document.querySelectorAll(".il-picture-controls .il-slider-video").length===3');
    await js('document.documentElement.dataset.theme="light"');
    if(await js('matchMedia("(forced-colors: none)").matches')){
      assert.equal(await js('getComputedStyle('+q('.il-picture-controls input')+').color'),'rgb(255, 255, 255)');
      assert.equal(await js('getComputedStyle('+q('.il-picture-controls')+').colorScheme'),'dark');
    }
    await capture('video-light');
    await js('document.documentElement.dataset.theme="dark"');
    await click('[title="画面比例与锐化调色"]');
    await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",cancelable:true}))');
    await check(q('.il-film-art'));
  }
  async function motionCheck() {
    await js(`window.__cutEvents=[];
      window.__opening=[];
      new MutationObserver(records=>{
        for(const r of records) for(const node of r.addedNodes) {
          if(node.matches?.('.il-opening') || node.querySelector?.('.il-opening')) window.__opening.push(node.textContent);
        }
      }).observe(document.body,{childList:true,subtree:true});
      document.addEventListener('animationstart',e=>{
        if (e.animationName.startsWith('il-cut-')) window.__cutEvents.push(e.animationName);
      });
      void 0`);
    const baseline = await js(q('.il-top')+'.offsetHeight');
    for(const id of ['novel','comic','music','platforms','video']) {
      await delay(250); // normal single selection, outside the previous burst
      await open(id);
      const sample = await js(`(()=>{
        const m=document.querySelector('main'), f=m.firstElementChild, h=document.querySelector('.il-top');
        // Hidden Electron windows can defer animationstart for an entire wipe.
        // Inspect the actual clip at two times while the fallback is active.
        const direction=document.documentElement.dataset.ilWipe;
        const reveal=m.getAnimations().find(a=>a.animationName?.startsWith('il-cut-'));
        if (direction && reveal) {
          const saved = reveal.currentTime;
          // Sample the long straight edge using the actual computed clip.
          // At 120 Hz a single interval should not skip over 6% of the page.
          const duration=reveal.effect.getTiming().duration;
          const edge=[];
          for (let t=0;t<=duration;t+=1000/120) {
            reveal.currentTime=t;
            const clip=getComputedStyle(m).clipPath;
            const x=Number(clip.match(/(-?[.0-9]+)% 17%/)?.[1]);
            if (!Number.isFinite(x)) throw Error('missing live cut '+clip);
            edge.push(Math.max(0,Math.min(100,x)));
          }
          reveal.currentTime=saved;
          const steps=edge.slice(1).map((x,i)=>(x-edge[i])*(direction==='back'?-1:1));
          if (steps.some(d=>d < -.01 || d > 6) || steps.filter(d=>d>0).length < 22 ||
              Math.abs(edge[0]-edge.at(-1))<99) throw Error('irregular live cut '+direction+' '+edge);
          window.__cutEvents.push('il-cut-'+direction);
        }
        const a=f.getAnimations().find(x=>x instanceof CSSAnimation);
        const points=[];
        for(const time of [0,50,140,260]) {
          if(a) a.currentTime=time;
          const rect=f.getBoundingClientRect(), b=m.getBoundingClientRect();
          points.push([+rect.top.toFixed(1),+rect.left.toFixed(1),m.clientWidth,m.scrollHeight-m.clientHeight]);
          if (Math.abs(rect.top-b.top)>1 || Math.abs(rect.left-b.left)>1) throw Error('content moved');
        }
        return [h.offsetHeight,points];
      })()`);
      assert.equal(sample[0],baseline,'toolbar height changed on '+id);
      assert.equal(new Set(sample[1].map(row=>row[2])).size,1,'temporary scrollbar on '+id);
      if (['comic','novel','music','platforms'].includes(id))
        assert.ok(sample[1].every(row=>row[3]<=1),'overflow on '+id+': '+JSON.stringify(sample));
      await check('!document.documentElement.matches("[data-il-cut],[data-il-wipe]")');
      if (id==='music') {
        assert.deepEqual(await js('[...document.querySelectorAll(".il-top nav button")].map(x=>x.innerText)'),['播放','发现','搜歌','曲库']);
        await js(q('[data-music-flow]')+'.shadowRoot.querySelector("[data-action=manage]").click()');
        await check(q('input[aria-label="本地歌单名称"]'));
        await click('[aria-label="返回播放"]');
        await check(q(target.music));
      }
    }
    const events=await js('window.__cutEvents');
    assert.deepEqual(await js('window.__opening'),[],'preloaded entry showed the loading placeholder');
    if (await js('!!document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches')) {
      assert.ok(events.includes('il-cut-forward') && events.includes('il-cut-back'),'missing angular cut '+events);
    }
    const burst=await js(`['comic','novel','music','comic'].map(id=>{
      document.querySelector('[data-entry='+id+']').click();
      return document.documentElement.hasAttribute('data-il-cut');
    })`);
    assert.deepEqual(burst.slice(1),[false,false,false],'rapid clicks must not start another snapshot');
    await check(q(target.comic));
    await check('!document.documentElement.hasAttribute("data-il-cut")');
    assert.equal(await js('document.querySelectorAll("main").length'),1);
    log('motion',{toolbar:baseline,domains:5,rapid:true,cut:events.length>0});
  }

  async function readerPanels(domain) {
    await check(q('[data-chapter-rail]'));
    await check(q('main')+'.scrollHeight>'+q('main')+'.clientHeight+150');
    const pos=()=>js('[document.querySelector("main").scrollTop,document.querySelector("main").scrollHeight]');
    await js('document.querySelector("main").scrollTop=475');
    await delay(80);
    const start=await pos();
    assert.ok(start[0]>100);
    await click('[data-reader-toolbar] [data-reader-trigger]:nth-of-type(2)');
    await check(q('.il-reader-panel[data-panel=settings]:popover-open'));
    assert.deepEqual(await pos(),start,'opening settings moved the reader');
    await click('[data-chapter-rail] [data-reader-trigger]');
    await check(q('.il-reader-panel[data-panel=directory]:popover-open'));
    assert.equal(await js('document.querySelectorAll(".il-reader-panel:popover-open").length'),1);
    assert.ok(await js('(()=>{const r=document.querySelector(".il-reader-panel").getBoundingClientRect();return r.y>0 && r.bottom<=innerHeight})()'));
    assert.deepEqual(await pos(),start,'directory changed the reader position');
    await capture(domain+'-directory');
    await js('document.querySelector("[aria-label=筛选章节]").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))');
    await check('!document.querySelector(".il-reader-panel")');
    assert.deepEqual(await pos(),start,'dismissal moved the reader');
    await click('[data-reader-toolbar] [data-reader-trigger]');
    await click('.il-reader-chapters [aria-current]');
    assert.deepEqual(await pos(),start,'selecting the current chapter lost progress');
    const rail = q('[data-chapter-rail] [role=slider]');
    await js(rail+'.focus({preventScroll:true})');
    for (const [key,chapter] of [['End',452],['ArrowUp',451],['Home',1]]) {
      await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"'+key+'",bubbles:true,cancelable:true}))');
      await check(rail+'.getAttribute("aria-valuenow")==="'+chapter+'"');
      assert.ok(await js('document.activeElement==='+rail),'ruler lost focus on '+key);
    }
    assert.equal((await pos())[0],0,'switching chapter should reach its beginning');
    log('readerPanel',{domain,offset:start[0],fixed:true,chapterKeys:true});
  }
  async function selectEighthTrack() {
    const flow=q(target.music)+'.shadowRoot';
    await check(flow+'.querySelector(\'.item[data-id="1"]\')');
    await js(flow+'.querySelector(\'.item[data-id="1"]\').click()');
    await check(flow+'.querySelector("#path span").textContent==="列表二"');
    await js(`(()=>{
      const root=${flow};
      root.querySelector('#trackFind').click();
      const input=root.querySelector('#query');
      input.value='#8';
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
      window.__dial=root.querySelector('#app');
      window.__sound=document.querySelector('[data-queue-player]');
    })()`);
    await check('window.__dial.querySelector("#trackFind").textContent==="8 / 10"');
  }
  async function checkMusicDesk() {
    const dial='window.__dial';
    const hit=async selector=>{
      const target=dial+'.querySelector('+JSON.stringify(selector)+')';
      await check(target);
      await js(target+'.click()');
    };
    const view='.mp-body:not([hidden]) ';
    const close=async()=>{await click('[aria-label="关闭音乐面板"]');await check('!document.querySelector(".il-music-panel")');};
    const back=()=>click('[aria-label="返回上一级"]');
    const calls=()=>queries.filter(([name])=>name==='music:resolveTrack').length;
    const count=calls(), time=await js('window.__sound.currentTime');
    await capture('music-dial');
    await hit('#song .byline:nth-of-type(2)');
    await check(q(view+'h2')+'?.textContent==="高橋あず美"');
    assert.equal(String(queries.findLast(([name])=>name==='music:artistDetail')[1]),'43');
    await click(view+'.mp-tabs button:nth-of-type(2)');
    await click(view+'.mp-cards button');
    await check(q(view+'h2')+'?.textContent==="Original Soundtrack"');
    await check('document.querySelectorAll("'+view+'.mp-row").length===10');
    await capture('music-album');
    await back();
    await check(q(view+'.mp-cards button'));
    await back();
    await check('!document.querySelector(".il-music-panel")');
    await hit('#song .album');
    await check(q(view+'.mp-row'));
    await close();
    await js(dial+'.querySelector(".item[data-lit]").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}))');
    await check(q(view+'.mp-menu'));
    await click(view+'.mp-menu button:nth-child(3)');
    await check(q(view+'.il-collections'));
    await close();
    await hit('#trackMore');
    await js('[...document.querySelectorAll(".mp-menu button")].find(b=>b.textContent==="评论").click()');
    await check(q(view+'.il-comment p')+'?.textContent.includes("间奏")');
    await check(q(view+'.il-comment-expand'));
    await fits('.mp-body:not([hidden])');
    await fits(view+'.il-comment-list');
    await atTwoSizes('.mp-body:not([hidden])','music-comments',[view+'.il-comment-list']);
    await click(view+'.il-comment-expand');
    await click(view+'.il-comment-reader [aria-label=下一页]');
    await check(q(view+'.il-comment-full')+'.scrollLeft>0');
    await back();
    await click(view+'.il-comments-paging [aria-label=下一页]');
    await check(q(view+'.il-comment header strong')+'.textContent!=="测试听众 1"');
    await click(view+'.il-comments-paging [aria-label=上一页]');
    await click(view+'.il-comment footer button');
    await check(q(view+'.il-comments')+'?.innerText.includes("测试回复")');
    await fits(view+'.il-comment-list');
    await back();
    await click(view+'.mp-tabs button:last-child');
    await check(q(view+'.il-comment p')+'?.textContent==="最新评论样本"');
    await close();
    await hit('[data-action=sound]');
    await check(q(view+'.mp-bands input'));
    await click(view+'.mp-offset button:nth-of-type(2)');
    await check(q(view+'.mp-offset output')+'?.textContent.includes("0.1")');
    await capture('music-sound');
    await close();
    await hit('#queue');
    await js(dial+'.querySelector("#queue").click()');
    await check('window.__dial.querySelector("#trackFind").textContent==="8 / 10"');
    assert.equal(calls(),count,'browsing changed the playback source');
    await check('window.__sound.currentTime>'+time+' && !window.__sound.paused');
    log('musicDesk',{credits:true,album:true,editor:true,offset:true,queueStable:true});
  }
  async function catalogCheck() {
    const tabText=label=>'[...document.querySelectorAll(".mp-search .mp-tabs button")].find(b=>b.textContent==="'+label+'")';
    main.webContents.send('windows:event',{type:'navigate',data:{id:'music',query:'测试'}});
    await check(q('.mp-search .mp-row'));
    await click('.mp-search [aria-label=下一页]');
    await check(q('.mp-search .mp-row .mp-title')+'?.textContent==="Color Your Night"');
    for (const [kind,label] of [['artist','歌手'],['album','专辑'],['playlist','歌单']]){
      await js(tabText(label)+'.click()');
      await check(q('.mp-search .mp-cards button'));
      assert.equal(queries.findLast(([key])=>key==='music:catalog')[1].kind,kind);
      await click('.mp-search .mp-cards button');
      await check(q('.mp-body .mp-row'));
      await click('[aria-label="关闭音乐面板"]');
    }
    await click('.il-top nav button:nth-of-type(2)');
    await check(q('.mp-recommend'));
    await check(q('.il-recommendations .mp-row'));
    await atTwoSizes('main[data-section=music][data-view=discover]','music-discovery',['.il-music-picks','.il-recommendations .mp-list']);
    await click('.il-recommendations .mp-tabs button:last-child');
    await check(q('.il-recommendations .mp-title')+'?.textContent==="测试曲目10"');
    await click('.il-release-entry');
    await check(q('.il-release-row[data-unread]'));
    await fits('.mp-body:not([hidden])');
    await fits('.il-release-items');
    await click('.il-release-state [aria-label=下一页]');
    await check('!document.querySelector(".il-release-row[data-unread]")');
    await click('.il-release-state [aria-label=上一页]');
    await click('.il-releases .mp-link[aria-pressed]');
    await fits('.il-release-keywords');
    await click('.il-releases .mp-link[aria-pressed]');
    await atTwoSizes('.mp-body:not([hidden])','music-updates',['.il-release-items']);
    await click('.il-release-row button');
    await check(q('.mp-body:not([hidden]) h2')+'?.textContent==="Original Soundtrack"');
    await click('[aria-label="返回上一级"]');
    await check('!document.querySelector(".il-release-row[data-unread]")');
    await click('[aria-label="关闭音乐面板"]');
    for(const [i,kind] of ['fm','heartbeat','radar'].entries()) {
      await click('.mp-recommend button:nth-of-type('+(i+1)+')');
      await check(q('.mp-body .mp-row'));
      assert.equal(queries.findLast(([key])=>key==='music:related')[1].kind,kind);
      await click('[aria-label="关闭音乐面板"]');
    }
    await click('.mp-recommend button:nth-of-type(4)');
    await check(q('.mp-body .mp-row'));
    await click('.mp-body .mp-tabs button');
    await check(q('.mp-body button[title=移出队列]'));
    await click('[aria-label="关闭音乐面板"]');
    await click('.il-top nav button');
    await check(q(target.music));
    log('musicCatalog',{categoryCount:4,more:true,recommendations:3,history:true});
  }
  // Optional multi-minute soak. The test process is muted. Speed up the
  // generated 90-second WAV to exercise natural ended events and batching.
  async function listenCheck(){
    assert.ok(minutes>0);
    await open('music');
    await click('.il-top nav button:nth-of-type(2)');
    await click('.mp-recommend button:first-child');
    await check(q('.mp-body .mp-primary'));
    await js(`window.__heard=0;window.__ends=0;
      document.addEventListener('playing',e=>{
        if(!e.target.matches('[data-queue-player]'))return;
        e.target.playbackRate=12;
        window.__heard++;
      },true);
      document.addEventListener('ended',e=>{if(e.target.matches('[data-queue-player]'))window.__ends++},true);`);
    await click('.mp-body .mp-primary');
    await check('window.__heard>0');
    await click('[aria-label="关闭音乐面板"]');
    await click('.il-top nav button');
    await check(q(target.music));
    const until=Date.now()+60000*minutes;
    let ends=0,late=0;
    while(Date.now()<until){
      await delay(Math.min(15000,until-Date.now()));
      const state=await js('({ends:window.__ends,heard:window.__heard,players:document.querySelectorAll("audio[data-queue-player]").length})');
      assert.equal(state.players,1);
      late=state.ends===ends ? late+1 : 0;
      assert.ok(late<2,'private radio stalled');
      ends=state.ends;
      assert.deepEqual(problems,[]);
      log('listen',{...state,radioBatches,mediaSeconds:ends*90});
    }
    assert.ok(ends>=minutes*4 && radioBatches>1);
    log('LISTEN_PASS',{minutes,ends,mediaSeconds:ends*90,radioBatches});
  }
  async function checkMusicAssets(){
    const audio=q('audio[data-queue-player]');
    const close=()=>click('[aria-label="关闭音乐面板"]');
    const button=async (parent,label)=>{
      const control='Array.from(document.querySelectorAll('+JSON.stringify(parent+' button')+')).find(b=>b.textContent.trim()==='+JSON.stringify(label)+')';
      await check(control);
      await js(control+'.click()');
    };
    await click('.il-top nav button:nth-of-type(4)');
    await check(q('.mp-assets'));
    await button('.mp-assets','听歌统计');
    await check(q('.ls-summary'));
    await wait(()=>queries.some(([name])=>name==='music:statsRecord'),'no player clock records');
    await check(q('.ls-rank .ls-row'));
    await fits('main[data-section=music][data-view=library]');
    await fits('.il-listening-stats');
    await atTwoSizes('main[data-section=music][data-view=library]','music-stats',['.il-listening-stats']);
    await button('.ls-options','年');
    await check(q('.ls-recap'));
    await fits('.il-listening-stats');
    await button('.ls-source','网易云排行');
    await check(q('.ls-rank .ls-row'));
    await fits('.il-listening-stats');
    await button('.mp-assets','红心同步');
    await check(q('.il-heart-actions .mp-primary'));
    await button('.il-heart-actions','预览合并');
    await check(q('.il-heart-sync table'));
    await fits('main[data-section=music][data-view=library]');
    await fits('.il-heart-sync');
    await atTwoSizes('main[data-section=music][data-view=library]','music-sync-preview',['.il-heart-sync']);
    await button('.il-heart-actions','取消');
    await check('!document.querySelector(".il-heart-sync table")');
    assert.ok(!queries.some(([name,p])=>name==='music:hearts' && p.action==='enable'));
    log('musicActivity',{comments:true,updates:true,stats:true,cloudRank:true,previewOnly:true,singleScreen:true});
    for (const [label,kind] of [['收藏专辑','album'],['关注歌手','artist']]){
      await button('.mp-assets',label);
      await check(q('.mp-asset-view .mp-cards button'));
      await fits('.mp-saved-grid');
      await click('.mp-asset-view .mp-cards button');
      await check(q('.mp-body .mp-row'));
      await check(q('.mp-body .mp-actions [aria-pressed=true]'));
      assert.equal(queries.findLast(([id])=>id==='music:saved')[1].kind,kind);
      await close();
    }
    const sample=path.join(dir,'audio-fixture');
    fs.mkdirSync(sample,{recursive:true});
    for(const name of ['First','Second','Third']) fs.writeFileSync(path.join(sample,'Local - '+name+'.wav'),wav);
    fs.writeFileSync(path.join(sample,'Local - First.lrc'),'[00:00.00]本地歌词');
    const picker=dialog.showOpenDialog;
    try{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[sample]});
      await button('.mp-assets','本地音乐');
      await check(q('.mp-local button:not(:disabled)'));
      await button('.mp-local','添加文件夹');
      await check('document.querySelectorAll(".mp-local .mp-row").length===3');
    } finally { dialog.showOpenDialog=picker; }
    const calls=()=>queries.filter(([key])=>key==='music:resolveTrack').length;
    const prior=calls();
    await click('.mp-local .mp-title');
    await check(audio+'?.src.includes("/local-music/") && '+audio+'.currentTime>0');
    await js(audio+'.currentTime=12');
    await check(audio+'.currentTime>12');
    await capture('music-local');
    await click('.mp-local .il-select-start');
    await button('.mp-local .il-select-bar','全选');
    await button('.mp-local .il-select-bar','加入队列');
    await click('.il-top nav button');
    await check(q(target.music));
    const key=k=>js('document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"'+k+'",bubbles:true,ctrlKey:true,cancelable:true}))');
    await key('j');
    await check('document.querySelectorAll(".mp-body .mp-row").length===6');
    await js(`(()=>{
      const rows=document.querySelectorAll('.mp-body .mp-row');
      const dataTransfer=new DataTransfer();
      const fire=(el,name)=>el.dispatchEvent(new DragEvent(name,{bubbles:true,cancelable:true,dataTransfer}));
      fire(rows[1].querySelector('.il-order-grip'),'dragstart');
      fire(rows[2],'dragover');fire(rows[2],'drop');
    })()`);
    await check('document.querySelectorAll(".mp-body .mp-title")[1].textContent==="Third"');
    await capture('music-queue-reorder');
    await close();
    assert.equal(calls(),prior,'local playback reached the cloud player');
    assert.ok(await js(audio+'.currentTime>=12 && !'+audio+'.paused'));
    await key('e');
    await check(q('.mp-body .mp-sound'));
    assert.ok(await js(q('.mp-body')+'.innerText.includes("本地原文件")'));
    await close();
    await click('.il-top nav button:nth-of-type(2)');
    radioBatches=0;
    await click('.mp-recommend button:first-child');
    await button('.mp-body','开始连续漫游');
    await check(q('.mp-radio'));
    await wait(()=>radioBatches>=2,'radio did not prefetch');
    await close();
    await click('.il-top nav button');
    await check(q(target.music));
    const flow=q(target.music)+'.shadowRoot';
    await check(flow+'.querySelector("#song strong").textContent==="测试曲目1"');
    for(const name of ['测试曲目2','测试曲目3']){
      await js(flow+'.querySelector("[data-action=next]").click()');
      await check(flow+'.querySelector("#song strong").textContent==='+JSON.stringify(name));
      await check(audio+'?.currentTime>.25 && !'+audio+'.paused');
    }
    await js(flow+'.querySelector("#order").click()');
    await button('.mp-body','退出漫游');
    await close();
    await check(audio+'?.currentTime>.4 && !'+audio+'.paused');
    assert.ok(fs.existsSync(path.join(sample,'Local - First.wav')));
    log('musicAssets',{collections:2,local:3,seek:true,multi:true,drag:true,shortcuts:true,radioBatches});
  }
  async function readingRoundTrip(id) {
    const rail=q('[data-chapter-rail] [role=slider]');
    const body=id==='novel'?'document.body.innerText.includes("本地阅读验证")':
      'document.querySelector("main img[alt=P2]")?.naturalHeight>0';
    await js(rail+'.dispatchEvent(new KeyboardEvent("keydown",{key:"End",bubbles:true,cancelable:true}))');
    await check(rail+'?.getAttribute("aria-valuenow")==="452" && '+body);
    await js('document.querySelector("main").scrollTop=854');
    await delay(90);
    const top=await js('document.querySelector("main").scrollTop');
    assert.ok(top>400);
    const counts={...reads};
    const time=await js('window.__sound.currentTime');
    await open('music');
    assert.ok(await js(q(target.music)+'.shadowRoot.querySelector("#app")===window.__dial'),'rebuilt music flow');
    assert.equal(await js('window.__dial.dataset.mode'),'tracks');
    assert.equal(await js('window.__dial.querySelector("#trackFind").textContent'),'8 / 10');
    await check('window.__sound.currentTime>'+String(time+.32));
    await js(`(()=>{
      const main=document.querySelector('main');
      window.__firstReadingTop=null;
      const observer=new MutationObserver(()=>{
        if (main.dataset.view!=='detail') return;
        window.__firstReadingTop=main.scrollTop;
        observer.disconnect();
      });
      observer.observe(main,{attributes:true,attributeFilter:['data-view']});
    })()`);
    await click('[data-entry='+id+']');
    await check(q('main[data-section='+id+'][data-view=detail]')+' && '+body);
    const first=await js('window.__firstReadingTop');
    assert.ok(Math.abs(first-top)<2,'first layout shifted '+id+': '+first+' vs '+top);
    await check('Math.abs(document.querySelector("main").scrollTop-'+top+')<2');
    assert.equal(await js(rail+'.getAttribute("aria-valuenow")'),'452');
    assert.ok(await js('window.__dial.isConnected && !window.__dial.getClientRects().length'));
    assert.ok(await js('window.__sound===document.querySelector("[data-queue-player]") && !window.__sound.paused'));
    assert.deepEqual(reads,counts,'unexpected content request on return to '+id);
    await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",cancelable:true}))');
    await check(q(target[id]));
    log('readingReturn',{id,chapter:452,top,dial:8,playing:true,refetch:false});
  }
  async function firstNavigation() {
    // Sample the actual cold home route, before any of the module-to-module
    // cut tests. Hidden windows can suspend frame delivery entirely.
    const result = await js(`(async()=>{
      const home=document.querySelector('.il-entrance');
      const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.querySelector('[data-entry=comic]').click();
      await new Promise(resolve=>setTimeout(resolve,0));
      const layer=document.querySelector('.il-entrance');
      const cut=layer?.getAnimations().find(a=>a.animationName==='il-depart');
      return {reduced,visible:!document.hidden,kept:layer===home,animated:!!cut,
        phase:layer?.dataset.motion,shape:layer && getComputedStyle(layer).clipPath};
    })()`);
    if (!result.reduced && result.visible) {
      assert.ok(result.kept && result.animated,'first click lost the home artwork');
      assert.equal(result.phase,'enter');
      assert.match(result.shape,/^polygon/);
    }
    await check(q(target.comic));
    await check('!document.querySelector(".il-entrance")');
    log('firstNavigation',{animated:result.animated,kept:result.kept,reduced:result.reduced});
  }
  async function test() {
    await check(q('[data-entry="platforms"]'));
    log(cold?'cold':'warm',{ms:Date.now()-start,version:process.versions.electron});
    if(cold) {await firstNavigation();return app.exit(0);}
    const local = ['discover:peekFeeds','comic:peekDiscovery','novel:peekDiscovery'];
    await wait(()=>local.every(name=>atHome.has(name)),'missing local preparation');
    await delay(250);
    recording = false;
    assert.equal(guests().length,0,'preloading spawned a guest');
    for (const channel of ['discover:feeds','comic:discover','novel:discover','music:neteaseUserPlaylists','music:discover','platforms:list']) {
      assert.equal(atHome.has(channel),false,'unexpected idle work: '+channel);
    }
    log('idlePreparation',{local:local.length,guests:0});
    if(listen) {await listenCheck();return app.exit(0);}
    await settingsCheck();
    await searchAndReturn();
    await checkStream();
    await motionCheck();
    await open('novel');
    await click('.il-novel [aria-label="下一页"]');
    await check(q('.il-novel output')+'.textContent.startsWith("2")');
    await click('.il-novel .il-lead');
    await check('document.body.innerText.includes("本地阅读验证")');
    await readerPanels('novel');
    const settings='[...document.querySelectorAll("main button")].find(b=>b.innerText.trim()==="阅读设置")';
    await js(settings+'.click()');
    await check('document.querySelectorAll("main .il-slider").length>=2');
    await check(q('select[aria-label="听书音色"]')+'?.selectedOptions[0]?.textContent');
    const font=q('input[aria-label="字号"]');
    const old=await js(font+'.valueAsNumber');
    await js(font+'.focus()');
    for (const [keyCode,value] of [['Right',old+1],['Left',old]]) {
      for (const type of ['keyDown','keyUp']) main.webContents.sendInputEvent({type,keyCode});
      await check(font+'.valueAsNumber==='+value);
    }
    log('readerControls',{voiceSelected:true,sliderKeys:true});
    await capture('reader-dark');
    await js(settings+'.click()');
    await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",cancelable:true}))');
    await check(q('.il-novel output')+'?.textContent.startsWith("2")');
    await open('music');
    const music=await detach('music');
    await click('[aria-label="窗口选项"]',music);
    await check(q('.il-window-options .il-slider')+'.closest(":popover-open")',music);
    await click('[aria-label="窗口选项"]',music);
    await js('window.animeBox.windows.command({action:"play",data:['+JSON.stringify(demo)+']})',music);
    await click('[title="精简模式"]',music);
    await check(q('.record-header'),music);
    await recall(music);
    const sound=q('audio[data-queue-player]');
    await check(sound+'?.currentTime>0');
    await selectEighthTrack();
    await checkMusicDesk();
    await open('novel');
    await check(q('.il-novel output')+'?.textContent.startsWith("2")');
    const before=await js(sound+'.currentTime');
    await click('.il-novel .il-lead');
    await check('document.body.innerText.includes("本地阅读验证")');
    await check(sound+'.currentTime>'+String(before+0.4));
    await readingRoundTrip('novel');
    await check(q('.il-novel output')+'?.textContent.startsWith("2")');
    await open('comic');
    await click('.il-comic .il-lead');
    await check(q('main[data-section=comic][data-view=detail] img'));
    await readerPanels('comic');
    await readingRoundTrip('comic');
    await check(sound+'.currentTime>'+String(before+0.85));
    await catalogCheck();
    await checkMusicAssets();
    await js(sound+'.pause()');
    await open('platforms');
    await wait(()=>guests().some(g=>/site.invalid/.test(g.getURL())),'site not loaded');
    await scrollCheck();
    await platformBarCheck();
    await click('[aria-label="添加站点"]');
    await check('document.querySelectorAll(".site-editor select").length===2');
    await capture('site-dialog-dark');
    await click('.site-editor [aria-label="关闭"]');
    const n=stress?20:5;
    for(let i=1;i<n;i++){
      const previous=i===1?'/':'/tab'+(i-1);
      await wait(()=>guests().some(g=>g.getURL()==='https://site.invalid'+previous&&!g.isLoading()),'tab not ready '+previous);
      const guest=guests().find(g=>g.getURL()==='https://site.invalid'+previous);
      main.webContents.send('platforms:newTab',{guestId:guest.id,url:'https://site.invalid/tab'+i});
      await check('document.querySelectorAll("[role=tab]").length==='+String(i+1));
    }
    const last='https://site.invalid/tab'+(n-1);
    await wait(()=>guests().some(g=>g.getURL()===last&&!g.isLoading())&&guests().length<=3,'expected at most three resident tabs');
    // Measure the tab buttons, excluding any native horizontal scrollbar.
    await check(`(()=>{const buttons=document.querySelectorAll('.il-browser [role=tablist] button');
      return buttons.length>=${n} && [...buttons].every(el=>
        el.offsetHeight>=28 && el.offsetHeight<=34 && el.offsetWidth>=23);})()`);
    await guests().find(g=>g.getURL()===last).executeJavaScript('window.scrollTo(0,1540)');
    await delay(350);
    metrics('webTabs'+n);
    await open('music');
    await wait(()=>guests().length===0,'left guests behind');
    await open('platforms');
    await check('document.querySelectorAll("[role=tab]").length==='+n);
    await wait(async()=>{const g=guests().find(g=>g.getURL()===last);return g&&!g.isLoading()&&(await g.executeJavaScript('window.scrollY'))>1500},'scroll not recovered');
    assert.equal(guests().length,1);
    await open('novel');
    for(let i=0;i<(stress?6:1);i++) {
      const detached=await detach('novel');
      await check(q('.il-novel output')+'?.textContent.startsWith("2")',detached);
      await recall(detached);
      await check(q('.il-novel output')+'?.textContent.startsWith("2")');
    }
    await delay(500);
    metrics('afterRecall');
    const ids=['comic','video','music','platforms','novel'];
    const count=stress?100:5;
    for(let i=0;i<count;i++) {
      await open(ids[i%ids.length]);
      if (stress) await delay(90);
      if((i+1)%25===0)metrics('switch'+(i+1));
    }
    await wait(()=>guests().length===0&&BrowserWindow.getAllWindows().length===1,'leaked windows or tabs');
    await js('window.beforeRecovery=true');
    const restarted=new Promise(resolve=>main.webContents.once('did-finish-load',resolve));
    main.webContents.emit('render-process-gone',{},{reason:'crashed'});
    await restarted;
    await check(q('[data-entry=platforms]'));
    assert.equal(await js('!!window.beforeRecovery'),false);
    log('recovery',{simulated:true});
    await open('novel');
    await click('.il-novel [aria-label="下一页"]');
    await check(q('.il-novel output')+'.textContent.startsWith("2")');
    await click('[data-entry=welcome]');
    await check(q('.il-shell[data-home=true]'));
    await delay(1000);
    main.webContents.setBackgroundThrottling(true);
    const shown=showRequests;
    for(let i=0;i<3;i++) {
      main.close();
      assert.ok(!main.isDestroyed());
      app.emit('activate');
      assert.ok(showRequests>shown+i,'activation did not request the existing window');
      await delay(120);
    }
    log('trayCycles',{restores:showRequests-shown,visible:false});
    main.close();
    assert.equal(main.isVisible(),false);
    await delay(1000);
    metrics('tray');
    for(let i=0;i<3;i++){await delay(1000);metrics('idle')}
    gpuSample();
    assert.deepEqual(problems,[]);
    if(minutes) {
      const until=Date.now()+minutes*60000;
      while(Date.now()<until) {
        await delay(Math.min(60000,until-Date.now()));
        const m=metrics('soak');
        assert.equal(m.windows,1);assert.equal(m.guests,0);
        assert.ok(!main.webContents.isCrashed());
      }
      const previous=showRequests;
      app.emit('activate');
      assert.ok(showRequests>previous);
      await check(q('[data-entry=platforms]'));
      main.webContents.setBackgroundThrottling(false);
      await open('comic');
      await open('music');
      await open('novel');
      await check(q('.il-novel output')+'?.textContent.startsWith("2")');
      metrics('resume');
      assert.deepEqual(problems,[]);
    }
    log('PASS',{count,tabs:n,minutes});
    app.exit(0);
  }
  setTimeout(()=>fail(new Error('timeout')),225000+minutes*60000);
  require(path.join(root,'electron/main.cjs'));
}
