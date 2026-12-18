import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, ArrowRight, Heart, ListPlus, MoreHorizontal, Play, Check, Music2 } from 'lucide-react';
import { credits, trackKey } from './flow/library.mjs';
import { SelectionBar, SelectionRow, useReorder, useSelection } from './Selection.jsx';
import MusicCover from './MusicCover.jsx';
import { usePageState } from '../../core/ViewFrame.jsx';

const categories = {song:'单曲',artist:'歌手',album:'专辑',playlist:'歌单'};

export function Credits({track, open}) {
  const local = track.provider === 'local' || track.sourceId === 'local';
  return <div className="mp-credits">
    {credits(track).map(({id,name},i) => <React.Fragment key={i}>
      {i>0 && ' / '}
      <button className="mp-link" title={name} onClick={()=>open({kind:'artist',id:local ? '' : id,name})}>{name}</button>
    </React.Fragment>)}
    {track.album && <>{track.artist && ' · '}<button className="mp-link" title={track.album}
      onClick={()=>open({kind:'album',id:local ? '' : track.albumId,name:track.album})}>{track.album}</button></>}
  </div>;
}

export function TrackList({tracks,ctx,children,compact=false,offset=0,limit:requested=60,fit=false,onMove,onRemoveMany,
  onRemoveLocal,onSelecting,locked=false}) {
  const {open,play,favorite,activeTrack,playing,favorites,enqueue,search} = ctx;
  const [box,rows]=usePanelRows(64,requested,'.il-select-tools');
  const limit=fit ? rows : requested;
  const [anchor,setAnchor]=useState(0);
  const page=Math.floor(anchor/limit);
  const setPage=n=>setAnchor(n*limit);
  const [queued,setQueued]=useState(null);
  const selection=useSelection(tracks);
  const selecting=selection.active;
  const queue=!!onMove;
  const move=(from,to)=>{
    setPage(Math.floor(to/limit));
    onMove(from,to);
  };
  const drag=useReorder(tracks,queue && !selecting && !locked ? move : null);
  useEffect(()=>{onSelecting?.(selecting)},[selecting,onSelecting]);
  const timer=useRef();
  const likes=useMemo(()=>new Set(favorites.map(f=>f.key)),[favorites]);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  const current=Math.min(page,Math.max(0,Math.ceil(tracks.length/limit)-1));
  const start=current*limit;
  const playable=useMemo(()=>tracks.filter(t=>!t.requiresSearch && !t.unavailable),[tracks]);
  function show(track) { open({kind:'track',track}); }
  function select(t,i) {
    if (t.unavailable) return open({kind:'local'});
    if (t.requiresSearch) return search([t.title,t.artist].join(' '));
    const at=playable.length===tracks.length?i:playable.indexOf(t);
    play(t,playable,at);
  }
  return <div ref={fit?box:null} className={'mp-list'+(compact?' mp-tight':'')+(fit?' mp-fit':'')}>
    {!compact && tracks.length>0 && <div className={'il-select-tools'+(selecting?' is-selecting':'')}>
      {(!locked || selection.busy) && <SelectionBar selection={selection} open={open} transport={ctx.transport} queue={queue}
        onRemove={onRemoveLocal ? songs=>onRemoveLocal(songs) : onRemoveMany} removeLabel={onRemoveLocal ? '从本地音乐移除' : '移出队列'}
        question={count=>onRemoveLocal ? '从本地音乐库移除 '+count+' 首？不会删除磁盘文件。' :
          '从队列移除 '+count+' 首？'+(count===tracks.length?'播放将停止。':'')}/>}
      {tracks.length>limit && <Pager page={current} more={start+limit<tracks.length} change={setPage} count={tracks.length}/>}
    </div>}
    {tracks.slice(start,start+limit).map((t,n)=>{
      const index=start+n, key=trackKey(t), liked=likes.has(key);
      const selected=children ? ctx.audioIndex===index : String(activeTrack?.id)===String(t.id);
      if (selecting) return <div className="il-track-row mp-row" key={key+':'+index}>
        <SelectionRow selection={selection} index={index} offset={offset} track={t}/>
      </div>;
      return <div className="il-track-row mp-row" key={key+':'+index} data-playing={selected||undefined} {...drag.row(index)}
        onContextMenu={e=>{e.preventDefault();show(t);}}>
        {drag.grip(index,t.title)}
        <button className="mp-art" onClick={()=>select(t,index)} aria-label={'播放 '+t.title} data-view-item={key}>
          <span>{selected&&playing?'Ⅱ':index+1+offset}</span>
          <MusicCover src={t.cover || t.rawCover} size={120} alt=""/>
        </button>
        <div className="mp-meta">
          <button className="mp-title" onClick={()=>select(t,index)} title={t.title}>{t.title}{t.unavailable?' · 文件不可用':''}</button>
          <Credits track={t} open={open}/>
        </div>
        {children ? children(t,index,move) : !compact && <div className="il-track-actions mp-actions">
          <button title={liked?'取消本机喜欢':'本机喜欢'} aria-pressed={liked}
            onClick={()=>favorite({...t,key,mediaType:'music',category:'music'})}>
            <Heart size={16} fill={liked?'currentColor':'none'}/>
          </button>
          {!t.requiresSearch && !t.unavailable && <button title="下一首播放" disabled={selected}
            onClick={()=>{enqueue(t);setQueued(key);clearTimeout(timer.current);timer.current=setTimeout(()=>setQueued(null),1600);}}>
            {queued===key?<Check size={17}/>:<ListPlus size={17}/>}
          </button>}
        </div>}
        <button className="mp-more" aria-label={'歌曲操作 '+t.title} title="歌曲操作" onClick={()=>show(t)}>
          <MoreHorizontal size={18}/>
        </button>
      </div>;
    })}
  </div>;
}

// Measure only the space left after headings and controls have wrapped.
export function usePanelRows(height,max=20,tools='',columnWidth=0,maxCols=1) {
  const [node,attach]=useState(null);
  const [rows,setRows]=useState(4);
  React.useLayoutEffect(()=>{
    if (!node) return;
    const toolbar=tools && node.querySelector(tools);
    const measure=()=>{
      if (!node.clientHeight) return;
      const available=node.clientHeight-(toolbar?.offsetHeight || 0);
      const columns=columnWidth ? Math.max(1,Math.min(maxCols,Math.floor(node.clientWidth/columnWidth))) : 1;
      if(columnWidth) node.style.setProperty('--panel-columns',String(columns));
      setRows(Math.min(max,Math.max(1,Math.floor(available/height))*columns));
    };
    measure();
    if (typeof ResizeObserver==='undefined') return;
    const observer=new ResizeObserver(measure);
    observer.observe(node);
    if(toolbar) observer.observe(toolbar);
    return ()=>observer.disconnect();
  },[node,height,max,tools,columnWidth,maxCols]);
  return [attach,rows];
}

export function Pager({page,more,change,count}) {
  if(!page && !more) return null;
  return <div className="mp-pager">
    {count>0 && <span>{count} 项</span>}
    <button aria-label="上一页" disabled={!page} onClick={()=>change(page-1)}><ArrowLeft size={17}/></button>
    <output>{page+1}</output>
    <button aria-label="下一页" disabled={!more} onClick={()=>change(page+1)}><ArrowRight size={17}/></button>
  </div>;
}

export function Cards({kind,items,open}) {
  return <div className="mp-cards">
    {items.map((item,i)=><button key={item.id||i} data-view-item={kind+':'+item.id}
      onClick={()=>open({kind,id:item.id,name:item.name})} title={item.name}>
      <MusicCover src={item.cover} size={200} alt=""/>
      <span><strong>{item.name}</strong>
        {(item.artist || item.creator) && <span>{item.artist || item.creator}</span>}</span>
      <ArrowRight size={15}/>
    </button>)}
  </div>;
}

// Responses belong to one navigation. A late search, logout or closed
// detail page must never replace the current view.
export function useRead(key, read) {
  const [attempt,retry]=useState(0);
  const [record,save]=useState(null);
  useEffect(()=>{
    if (!key) return;
    let live=true;
    Promise.resolve().then(read).then(value=>{
      if(live) save({key,attempt,value});
    },error=>{
      if(live) save({key,attempt,error:error?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || '暂时无法读取'});
    });
    return ()=>{live=false};
  },[key,attempt]);
  const state=record?.key===key && record.attempt===attempt ? record : {};
  return {...state,pending:!!key && !state.key,retry:()=>retry(n=>n+1)};
}

export function Status({read}) {
  if(read.error) return <div className="mp-status" role="alert">{read.error}
    <button onClick={read.retry}>重试</button></div>;
  return read.pending ? <div role="status" className="mp-status">正在读取…</div> : null;
}

export function Results({query,kind,seed,busy,ctx,initialPage=0,onPage}) {
  const [page,setPage]=useState(initialPage);
  const here=kind==='song'&&page===0&&seed;
  const read=useRead(!query || here || (kind==='song' && !page && busy) ? '' :
    JSON.stringify([kind,query,page]),()=>window.animeBox.music.catalog({kind,query,offset:page*20,limit:20}));
  if (!query) return null;
  if (!here && !read.value) return <Status read={busy && !read.key?{pending:true}:read}/>;
  const {items=[],more,total,error}=here||read.value;
  const next=p=>{
    setPage(p);
    onPage?.(p);
  };
  return <>
    <Pager page={page} change={next} count={total} more={more??items.length===20}/>
    {error ? <div className="mp-status" role="alert">{error}</div> :
      !items.length ? <div className="mp-status">未找到匹配的{categories[kind]}</div> :
      kind==='song' ? <TrackList ctx={ctx} tracks={items} offset={page*20}/> :
        <Cards items={items} kind={kind} open={ctx.open}/>}
  </>;
}

export function MusicSearch({ctx,query,draft,busy,groups,account}) {
  const [savedKind,remember]=usePageState('category','song');
  const [kind,choose]=useState(savedKind);
  useEffect(()=>{if (kind!==savedKind) remember(kind)},[kind,savedKind,remember]);
  const [page,change]=usePageState('catalogPage',0);
  const text=draft?.trim();
  const [suggest,update]=useState('');
  useEffect(()=>{
    update('');
    if (!text || query===text) return;
    const timer=setTimeout(()=>update(text),320);
    return ()=>clearTimeout(timer);
  },[text,query,kind]);
  const preview=suggest && text===suggest && query!==text;
  const read=useRead(preview?kind+':'+text:'',()=>window.animeBox.music.catalog({kind,query:text,offset:0,limit:5}));
  const seed=groups?.find(g=>['netease-web','netease'].includes(g.sourceId));
  return <div className="mp-section mp-search">
    <div className="mp-strip"><div className="mp-tabs">
      {Object.entries(categories).map(([id,label])=>
        <button key={id} aria-pressed={kind===id} onClick={()=>{choose(id);change(0)}}>{label}</button>)}
    </div>{account}</div>
    {preview && read.value?.items?.length>0 && <div className="mp-suggest" aria-label="搜索建议">
      {read.value.items.slice(0,5).map(t=>
        <button key={t.id} onClick={()=>ctx.open(kind==='song'?{kind:'track',track:t}:{kind,id:t.id,name:t.name})}>
          <Music2 size={15}/><strong>{t.title||t.name}</strong><span>{t.artist}</span>
        </button>)}
    </div>}
    <Results ctx={ctx} key={JSON.stringify([kind,query])} kind={kind} query={query} busy={busy}
      initialPage={page} onPage={change} seed={seed}/>
  </div>;
}

export function StartList({tracks,ctx}) {
  const available=tracks?.filter(t=>!t.unavailable && !t.requiresSearch);
  return <button className="mp-primary" disabled={!available?.length}
    onClick={()=>ctx.play(available[0],available,0)}><Play size={16} fill="currentColor"/>播放全部</button>;
}
