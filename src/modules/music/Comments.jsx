import React,{useState,useRef,useLayoutEffect} from 'react';
import {MessageCircle,RefreshCw,ThumbsUp} from 'lucide-react';
import {Pager,Status,useRead,usePanelRows} from './Catalogue.jsx';
import MusicCover from './MusicCover.jsx';

function observe(node,measure) {
  measure();
  if(typeof ResizeObserver==='undefined') return;
  const observer=new ResizeObserver(measure);
  observer.observe(node);
  return ()=>observer.disconnect();
}

function Body({item}) {
  return <>{item.replyTo && <b>回复 @{item.replyTo}　</b>}{item.content}</>;
}

function Comment({item,onReplies,open}) {
  const body=useRef(null);
  const [long,expand]=useState(false);
  useLayoutEffect(()=>{
    const el=body.current;
    return observe(el,()=>{
      if(el.clientHeight) expand(el.scrollHeight>el.clientHeight+1);
    });
  },[item]);
  return <article className="il-comment">
    <MusicCover src={item.avatar} alt="" size={120}/>
    <header>
      <strong>{item.nickname}</strong>
      {item.time>0 && <time>{new Date(item.time).toLocaleDateString('zh-CN')}</time>}
    </header>
    <p ref={body}><Body item={item}/></p>
    <footer>
      {item.likes>0 && <span aria-label={item.likes+' 人觉得赞'}><ThumbsUp size={14}/>{item.likes.toLocaleString('zh-CN')}</span>}
      {onReplies && item.replies>0 &&
        <button className="mp-link" onClick={onReplies}><MessageCircle size={15}/>{item.replies} 条回复</button>}
      {long && <button className="mp-link il-comment-expand" onClick={()=>open({kind:'fullComment',item})}>展开全文</button>}
    </footer>
  </article>;
}

function FullComment({item}) {
  const text=useRef(null);
  const [page,setPage]=useState(0);
  const [last,setLast]=useState(0);
  useLayoutEffect(()=>{
    const el=text.current;
    return observe(el,()=>{
      if (!el.clientWidth) return;
      const end=Math.max(0,Math.round(el.scrollWidth/el.clientWidth)-1);
      setLast(end);
      setPage(Math.min(page,end));
      el.scrollLeft=Math.min(page,end)*el.clientWidth;
    });
  },[page]);
  return <div className="il-comment-reader">
    <div className="mp-strip il-comments-paging">
      <strong>{item.nickname}</strong>
      <Pager page={page} more={page<last} change={setPage}/>
    </div>
    <div ref={text} className="il-comment-full"><Body item={item}/></div>
  </div>;
}

function Pages({track,sort,parent,open,children}) {
  // Keep the service cursor separate from visible pages. Resizing does not refetch comments.
  const first={offset:0,cursor:'',anchor:0};
  const [pages,setPages]=useState([first]);
  const [list,size]=usePanelRows(120);
  const index=pages.length-1;
  const {offset,cursor,anchor}=pages[index];
  const query=useRead([track.id,sort,parent?.id,offset,cursor].join('/'),()=>window.animeBox.music.comments({
    id:track.id,sourceId:track.sourceId,provider:track.provider,sort,parentId:parent?.id,offset,cursor,limit:20,
  }));
  const data=query.value;
  const items=data?.items||[];
  const start=Math.floor(Math.min(anchor,Math.max(0,items.length-1))/size)*size;
  const page=pages.slice(0,index).reduce((n,p)=>n+Math.ceil(p.length/size),0)+start/size;
  const nextBatch=data?.more && data.cursor && items.length && !pages.some(p=>p.cursor===data.cursor);
  function change(n) {
    const updated=pages.slice(0,-1);
    if (n<page && !start) setPages(updated);
    else if (n<page || start+size<items.length) {
      setPages([...updated,{offset,cursor,anchor:start+(n<page?-size:size)}]);
    } else if (nextBatch) setPages([...updated,{offset,cursor,anchor:items.length-1,length:items.length},
      {offset:offset+items.length,cursor:data.cursor,anchor:0}]);
  }
  return <div className="il-comment-pages">
    <div className="mp-strip il-comments-paging">
      {children}
      <button className="mp-link" title="刷新评论" aria-label="刷新评论" disabled={query.pending}
        onClick={()=>{setPages([first]);if(!index) query.retry();}}>
        <RefreshCw size={16}/>
      </button>
      <Pager page={page} more={start+size<items.length || !!nextBatch} count={data?.total} change={change}/>
    </div>
    <div className="il-comment-list" ref={list}>
      <Status read={query}/>
      {data && !items.length && <p className="mp-status">{parent?'暂无回复':'暂无评论'}</p>}
      {items.slice(start,start+size).map(item=>
        <Comment key={item.id} item={item} open={open} onReplies={parent?null:()=>open({kind:'replies',track,parent:item})}/>)}
    </div>
  </div>;
}

export default function Comments({route,ctx}) {
  const {track,parent}=route;
  const [sort,set]=useState(parent?'replies':'hot');
  if (route.kind==='fullComment') return <FullComment item={route.item}/>;
  return <div className="il-comments">
    <div className="il-comment-song">
      <MusicCover src={track.cover||track.rawCover} alt="" size={160}/>
      <div><strong>{track.title}</strong><span>{track.artist}</span></div>
    </div>
    {parent && <div className="il-comment-parent"><Comment item={parent} open={ctx.open}/></div>}
    <Pages key={sort} track={track} parent={parent} open={ctx.open} sort={sort}>
      {!parent && <div className="mp-tabs">
        <button aria-pressed={sort==='hot'} onClick={()=>set('hot')}>热评</button>
        <button aria-pressed={sort==='new'} onClick={()=>set('new')}>最新</button>
      </div>}
    </Pages>
  </div>;
}
