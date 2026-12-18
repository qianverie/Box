import React,{useEffect,useState,useMemo,useRef} from 'react';
import {ArrowRight,CheckCheck,Plus,X,RefreshCw,SlidersHorizontal,ListMusic} from 'lucide-react';
import MusicCover from './MusicCover.jsx';
import {canReadCloud} from './firstScreen.mjs';
import {Pager,usePanelRows} from './Catalogue.jsx';

const sourceNames={artist:'艺人发行',playlist:'歌单更新',ost:'动画原声'};
const timeText=ms=>ms>0 ? new Date(ms).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '';
const message=e=>e?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/,'')||'更新检查失败，请重试';
const empty={items:[],unread:0,keywords:[]};

function useFeed(ctx) {
  const userId=canReadCloud(ctx.account)?ctx.account.profile.userId:null;
  const [feed,save]=useState(empty);
  const [busy,wait]=useState('');
  const [error,setError]=useState('');
  const revision=useRef(0);
  const pending=useRef(false);
  async function run(action='list',params={}){
    if (!userId || pending.current) return;
    const ticket=++revision.current;
    if(action!=='list') pending.current=true;
    wait(action);
    setError('');
    try {
      const result=await window.animeBox.music.updates({action,userId,...params});
      if(ticket===revision.current) {save(result);return true;}
    } catch(e) {
      if(ticket===revision.current) setError(message(e));
    } finally {
      if(ticket===revision.current) {pending.current=false;wait('');}
    }
  }
  useEffect(()=>{
    if(!userId || !window.animeBox.music.updates) return;
    run();
    const off=window.animeBox.windows.onEvent(({type})=>{
      if(type==='music-updates-changed') run();
    });
    return ()=>{off();revision.current++;pending.current=false;};
  },[userId]);
  return {userId,feed,busy,run,error};
}

function Entry({ctx}) {
  const {feed}=useFeed(ctx);
  return <button className="il-release-entry" onClick={()=>ctx.open({kind:'updates'})}>
    新作追踪{feed.unread>0 && <span>{feed.unread}</span>}
  </button>;
}
export function UpdatesEntry({ctx}) {
  return <Entry key={ctx.account.profile?.userId||'guest'} ctx={ctx}/>;
}

function Follow({ctx,keywords,run,busy}) {
  const [query,set]=useState('');
  const suggestions=useMemo(()=>[...new Set((ctx.favorites||[])
    .filter(row=>(row.mediaType||'video')==='video' && row.category==='anime')
    .map(row=>row.title?.trim()).filter(title=>title&&!keywords.includes(title)))],[ctx.favorites,keywords]);
  const [box,size]=usePanelRows(46);
  const [mode,choose]=useState(keywords.length?'current':'suggestions');
  const [page,go]=useState(0);
  const current=mode==='current'||!suggestions.length;
  const list=current?keywords:suggestions;
  const at=Math.min(page,Math.max(0,Math.ceil(list.length/size)-1));
  const follow=async keyword=>{
    if(keyword.trim() && await run('follow',{keyword:keyword.trim()})) {
      set('');
      await run('refresh');
    }
  };
  return <div className="il-release-follow">
    <h3>追踪动画原声</h3>
    <form onSubmit={e=>{e.preventDefault();follow(query)}}>
      <input type="search" value={query} onChange={e=>set(e.target.value)}
        aria-label="动画名称" placeholder="动画名称" maxLength={80}/>
      <button className="mp-primary" disabled={!!busy || !query.trim()}><Plus size={16}/>追踪</button>
    </form>
    <div className="mp-strip il-comments-paging">
      <div className="mp-tabs">
        <button aria-pressed={current} onClick={()=>{choose('current');go(0);}}>已追踪</button>
        {suggestions.length>0 && <button aria-pressed={!current} onClick={()=>{choose('suggestions');go(0);}}>从追番选择</button>}
      </div>
      <Pager page={at} change={go} more={(at+1)*size<list.length} count={list.length}/>
    </div>
    <div className="il-release-keywords" ref={box}>
      {list.slice(at*size,(at+1)*size).map(name=>
        <button key={name} disabled={!!busy} title={(current?'取消追踪 ':'追踪 ')+name}
          onClick={()=>current ? run('unfollow',{keyword:name}) : follow(name)}>
          <span>{name}</span>{current?<X size={16}/>:<Plus size={16}/>}
        </button>)}
      {!list.length && <p className="mp-status">暂无追踪的动画</p>}
    </div>
  </div>;
}

export function ReleaseFeed({ctx}) {
  const {userId,feed,busy,run,error}=useFeed(ctx);
  const [source,filter]=useState('all');
  const [anchor,setAnchor]=useState(0);
  const [items,size]=usePanelRows(80);
  const [manage,toggle]=useState(false);
  const rows=feed.items.filter(item=>source==='all'||item.source===source);
  const at=Math.min(Math.floor(anchor/size),Math.max(0,Math.ceil(rows.length/size)-1));
  if (!userId) return <button className="mp-primary" onClick={ctx.login}>登录网易云音乐</button>;
  function visit(item) {
    if(item.new) void run('read',{id:item.key});
    ctx.open(item.track ? {kind:'track',track:item.track} : {kind:item.kind,id:item.id,name:item.name});
  }
  return <div className="il-releases">
    <div className="mp-strip">
      <div className="mp-actions">
        <button disabled={!!busy} onClick={()=>run('refresh')}><RefreshCw size={16} className={busy==='refresh'?'animate-spin':''}/>
          {busy==='refresh'?'检查中':feed.pending?'继续检查':'检查更新'}</button>
        {feed.unread>0 && <button disabled={!!busy} onClick={()=>run('read')}><CheckCheck size={17}/>全部已读</button>}
      </div>
      <button className="mp-link" aria-pressed={manage} onClick={()=>toggle(v=>!v)}>
        <SlidersHorizontal size={16}/>{manage?'返回更新':'追踪设置'}</button>
    </div>
    {error && <div className="mp-status" role="alert">{error}<button onClick={()=>run()}>刷新</button></div>}
    {manage && <>
      <p>自动检查网易云关注艺人的发行和收藏歌单的新增歌曲。只用你选中的动画名搜索原声，首次检查会记录当前内容。</p>
      <Follow ctx={ctx} keywords={feed.keywords} run={run} busy={busy}/>
    </>}
    <div className="mp-tabs" hidden={manage}>
        {Object.entries({all:'全部',...sourceNames}).map(([key,label])=>
          <button key={key} aria-pressed={source===key} onClick={()=>{filter(key);setAnchor(0);}}>{label}</button>)}
      </div>
      <div className="il-release-state" hidden={manage}>
        <span>{feed.lastCheck?'上次检查 '+timeText(feed.lastCheck):'首次检查会记录现有内容'}</span>
        {feed.partial && <span>部分内容未能更新</span>}
        {feed.pending>0 && <span>待检查 {feed.pending} 项</span>}
        <Pager page={at} change={p=>setAnchor(p*size)} more={(at+1)*size<rows.length} count={rows.length}/>
      </div>
    <div className="il-release-items" ref={items} hidden={manage}>
      {rows.slice(at*size,(at+1)*size).map(item=>
        <div className="il-release-row" key={item.key} data-unread={item.new||undefined}>
          <button onClick={()=>visit(item)}>
            <MusicCover src={item.cover||item.track?.cover} alt="" size={160}/>
            <span><strong>{item.name}</strong><span>{[item.artist,item.reason].filter(Boolean).join(' · ')}</span></span>
            <time>{timeText(item.time)}</time><ArrowRight size={17}/>
          </button>
          {item.playlistId && <button className="mp-link" title={item.playlistName||'查看歌单'} aria-label={'查看歌单 '+item.playlistName}
            onClick={()=>ctx.open({kind:'playlist',id:item.playlistId,name:item.playlistName})}>
            <ListMusic size={19}/></button>}
        </div>)}
      {!rows.length && !error && <div className="mp-status">
        {busy?'正在读取…':source==='ost' && !feed.keywords.length?
          <button onClick={()=>toggle(true)}>选择要追踪的动画</button>:'暂无新作'}</div>}
    </div>
  </div>;
}
