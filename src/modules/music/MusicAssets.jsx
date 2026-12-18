import React,{useEffect,useMemo,useRef,useState} from 'react';
import {FileMusic, FolderPlus, RefreshCw, HardDrive, Library, Mic2, Disc3, Download} from 'lucide-react';
import {Cards,Pager,StartList,Status,TrackList,useRead,usePanelRows} from './Catalogue.jsx';
import {canReadCloud} from './firstScreen.mjs';
import {usePageState} from '../../core/ViewFrame.jsx';
import ListeningStats from './ListeningStats.jsx';
import HeartSync from './HeartSync.jsx';
import {ChartNoAxesColumn,Heart} from 'lucide-react';

const sections=[['library','歌单',Library],['local','本地音乐',HardDrive],['albums','收藏专辑',Disc3],
  ['artists','关注歌手',Mic2],['stats','听歌统计',ChartNoAxesColumn],['sync','红心同步',Heart]];
const reason=e=>e?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/,'')||'本地音乐暂不可用';

export function SavedMusic({kind,ctx}) {
  const [page,setPage]=useState(0);
  const [anchor,setAnchor]=useState(0);
  const [box,size]=usePanelRows(80,20,'',255,5);
  const userId=canReadCloud(ctx.account)?ctx.account.profile.userId:null;
  const query=useRead(userId?JSON.stringify([kind,userId,page,ctx.cloudVersion]):'',
    ()=>window.animeBox.music.saved({kind,userId,offset:page*20,limit:20}));
  if (!userId && ctx.accountPending) return <div className="mp-status" role="status">正在读取账号…</div>;
  if (!userId) return <button className="mp-primary" onClick={ctx.login}>登录网易云音乐</button>;
  const {items=[],total,more}=query.value||{};
  const at=Math.floor(Math.min(anchor,Math.max(0,items.length-1))/size);
  const number=page*Math.ceil(20/size)+at;
  function go(n) {
    if (n<number && at===0) {setAnchor(19);setPage(page-1);}
    else if (n>number && (at+1)*size>=items.length) {setAnchor(0);setPage(page+1);}
    else setAnchor((at+(n<number?-1:1))*size);
  }
  return <div className="mp-saved">
    <div className="mp-strip">
      <button className="mp-link" onClick={query.retry} title="刷新"><RefreshCw size={16}/>刷新</button>
      {query.value && <Pager page={number} more={more||(at+1)*size<items.length} count={total} change={go}/>}
    </div>
    <div className="mp-saved-grid" ref={box}>
      {!query.value?<Status read={query}/>:items.length?<Cards kind={kind} items={items.slice(at*size,(at+1)*size)} open={ctx.open}/>:
        <p className="mp-status">{page?'本页暂无内容':kind==='album'?'还没有收藏专辑':'还没有关注歌手'}</p>}
    </div>
  </div>;
}

export function LocalLibrary({ctx}) {
  const [data,set]=useState({tracks:[],folderCount:0});
  const [busy,wait]=useState(true);
  const [message,say]=useState('');
  const [filter,query]=useState('');
  const [sort,order]=useState('title');
  const latest=useRef(0);
  const editing=useRef(false);
  const api=window.animeBox.localMusic;
  const run=async(method,value)=>{
    const ticket=++latest.current;
    editing.current=method!=='list';
    wait(true);say('');
    try {
      const result=await api[method](value);
      if(ticket!==latest.current || result.cancelled) return false;
      set(result);
      if(method==='pick' || method==='rescan') {
        const items=['新增 '+result.added+' 首'];
        if(result.updated) items.push('更新 '+result.updated+' 首');
        if(result.skipped) items.push('无法读取 '+result.skipped+' 项');
        say(items.join(' · '));
      }
      return true;
    } catch(e) {
      if(ticket===latest.current) say(reason(e));
      return false;
    } finally {
      if(ticket===latest.current) {editing.current=false;wait(false);}
    }
  };
  useEffect(()=>{
    run('list');
    const off=window.animeBox.windows.onEvent(({type})=>{
      if(type==='local-music-changed' && !editing.current) run('list');
    });
    return ()=>{latest.current++;off()};
  },[]);
  const rows=useMemo(()=>{
    const words=filter.toLocaleLowerCase().trim().split(/\s+/);
    const matches=data.tracks.filter(t=>{
      const haystack=[t.title,t.artist,t.album].join(' ').toLocaleLowerCase();
      return words.every(word=>haystack.includes(word));
    });
    const compare=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'}).compare;
    return matches.sort((a,b)=>compare(a[sort]||'',b[sort]||'')||compare(a.title,b.title));
  },[filter,sort,data]);
  return <div className="mp-local">
    <div className="mp-strip">
      <div className="mp-tools">
        <button disabled={busy} onClick={()=>run('pick','files')}><FileMusic size={17}/>添加文件</button>
        <button disabled={busy} onClick={()=>run('pick','folder')}><FolderPlus size={17}/>添加文件夹</button>
        {(data.folderCount>0 || data.tracks.length>0) && <button disabled={busy} onClick={()=>run('rescan')}>
          <RefreshCw size={16}/>重新扫描</button>}
      </div>
      {rows.length>0 && <StartList tracks={rows} ctx={ctx}/>}
    </div>
    {(busy||message) && <output className="mp-local-note" role="status">{busy?'正在读取本地音乐…':message}</output>}
    {data.tracks.length>0 && <div className="mp-local-filter">
      <input type="search" aria-label="筛选本地音乐" placeholder="歌曲、歌手或专辑" value={filter} onChange={e=>query(e.target.value)}/>
      <label><select aria-label="本地音乐排列" value={sort} onChange={e=>order(e.target.value)}>
        <option value="title">按歌名</option><option value="artist">按歌手</option><option value="album">按专辑</option>
      </select></label>
      <span>{rows.length} 首</span>
    </div>}
    {rows.length>0 ? <TrackList key={sort+':'+filter} tracks={rows} ctx={ctx} locked={busy} fit
      onRemoveLocal={selected=>run('remove',selected.map(s=>s.id))}/> :
      !busy && !message && <div className="mp-status">{filter?'没有匹配的歌曲':'尚未导入本地音乐'}</div>}
  </div>;
}

export function MusicAssets({children,ctx,onPage}) {
  const [active,select]=usePageState('section','library');
  return <div className="mp-assets">
    <div className="mp-strip">
      <div className="mp-tabs">
        {sections.map(([key,title,Icon])=>
          <button key={key} aria-pressed={active===key} onClick={()=>select(key)}>
            <Icon size={16}/>{title}</button>)}
      </div>
      <button className="mp-link" title="公共下载中心" aria-label="公共下载中心" onClick={()=>onPage('downloads')}>
        <Download size={18}/>
      </button>
    </div>
    {active==='library' ? children : <div className="mp-asset-view">
      {active==='stats'?<ListeningStats key={ctx.account.profile?.userId||'guest'} ctx={ctx}/>:
        active==='sync'?<HeartSync key={ctx.account.profile?.userId||'guest'} ctx={ctx}/>:
        active==='local'?<LocalLibrary ctx={ctx}/>:
        <SavedMusic key={active+':'+(ctx.account.profile?.userId||'')} kind={active==='albums'?'album':'artist'} ctx={ctx}/>}
    </div>}
  </div>;
}
