import React,{useState,useLayoutEffect,useEffect,useRef} from 'react';
import {ArrowLeft, X, Headphones, Heart, Play, Plus, ListPlus, Radio, Disc3, Copy, ExternalLink, AudioLines, Music2, History} from 'lucide-react';
import Overlay from '../../components/Overlay.jsx';
import MusicCover from './MusicCover.jsx';
import Collections from './Collections.jsx';
import {PlaybackLists,Sound} from './ListeningTools.jsx';
import {Cards,Credits,Pager,Results,StartList,Status,TrackList,useRead} from './Catalogue.jsx';
import {canReadCloud} from './firstScreen.mjs';
import {isCloudSong} from './flow/library.mjs';

const titles={artist:'歌手',album:'专辑',playlist:'歌单',track:'歌曲',sound:'听觉设置',collections:'管理歌单',
  similar:'相似歌曲',playlists:'收录歌单',fm:'私人漫游',heartbeat:'心动模式',radar:'私人雷达',recent:'播放记录',queue:'播放队列'};
const cloudOnly=new Set(['fm','heartbeat','radar']);
const music=()=>window.animeBox.music;

function Lead({item,children,open,kind='track'}) {
  const date=item.publishTime && new Date(item.publishTime);
  return <div className="mp-lead">
    <MusicCover src={item.cover} size={380} alt=""/>
    <div>
      <h2>{item.name}</h2>
      {item.artist && (kind==='track' || kind==='album') && <Credits track={{artist:item.artist,artists:item.artists}} open={open}/>}
      {item.creator && <p>{item.creator}</p>}
      {date && Number.isFinite(+date) && <p>{date.toLocaleDateString('zh-CN')}</p>}
      <div className="mp-actions">{children}</div>
    </div>
  </div>;
}

function Login({ctx}) {
  return <button className="mp-primary" onClick={ctx.login}>登录网易云音乐</button>;
}

function CloudButton({ctx,id,action,selected,label,remove}) {
  const [busy,setBusy]=useState(false);
  const [fail,setFail]=useState('');
  const [changed,setChanged]=useState();
  const [confirm,ask]=useState(false);
  const now=changed??selected;
  const {account,refresh}=ctx;
  const edit=async()=>{
    if (busy) return;
    if (now && !confirm) return ask(true);
    ask(false);
    setBusy(true);setFail('');
    try {
      const result=await music().cloud({action,userId:account.profile.userId,id:String(id),liked:!now});
      if(!result?.ok) throw Error('未能确认修改，请刷新');
      setChanged(!now);
      await refresh({action,id});
    } catch(e){ setFail(e.message || '同步失败'); }
    finally {setBusy(false)}
  };
  return <>
    <button aria-busy={busy} disabled={busy} aria-pressed={!!now} onClick={edit}><Heart size={16} fill={now?'currentColor':'none'}/>{busy?'同步中…':confirm?'确认'+remove:now?remove:label}</button>
    {confirm && <button onClick={()=>ask(false)}>取消</button>}
    {fail && <span role="alert">{fail}</span>}
  </>;
}

export function PlaylistActions({playlist,ctx}) {
  if (!canReadCloud(ctx.account) || !playlist?.id) return null;
  const found=ctx.online.find(p=>String(p.id)===String(playlist.id));
  const owner=String(found?.creatorId||playlist.creatorId)===String(ctx.account.profile.userId);
  if (owner) return !Number(found?.specialType||playlist.specialType||0) ?
    <button onClick={()=>ctx.open({kind:'collections',initialId:playlist.id})}>编辑歌单</button>:null;
  return <CloudButton ctx={ctx} action="subscribe" id={playlist.id} selected={found?.subscribed??playlist.subscribed}
    label="收藏到网易云" remove="取消网易云收藏"/>;
}

function CloudHeart({ctx,id}) {
  const uid=ctx.account.profile.userId;
  const result=useRead(uid+':'+ctx.cloudVersion,()=>music().cloud({action:'likes',userId:uid}));
  if (!result.value) return <Status read={result}/>;
  return <CloudButton ctx={ctx} id={id} action="like" selected={result.value.ids?.some(v=>String(v)===String(id))}
    label="加入网易云喜欢" remove="取消网易云喜欢"/>;
}

function TrackMenu({track,ctx}) {
  const {open,transport,online,close}=ctx;
  const [note,report]=useState('');
  const cloud=canReadCloud(ctx.account);
  const valid=isCloudSong(track);
  const fav=online.find(p=>p.specialType===5);
  const meta=useRead(valid && (!track.artists?.length || !track.albumId) ? String(track.id):'',
    ()=>music().trackInfo({id:track.id,sourceId:track.sourceId,provider:track.provider}));
  const info=meta.value;
  const item={...track,artists:info?.artists?.length?info.artists:track.artists,
    albumId:info?.albumId||track.albumId,cover:info?.cover||track.cover||track.rawCover};
  async function copy(){
    try {await navigator.clipboard.writeText('https://music.163.com/song?id='+track.id);report('已复制歌曲链接');}
    catch {report('复制失败，请检查剪贴板');}
  }
  return <>
    <Lead item={{...item,name:item.title,artists:valid?item.artists:[]}} open={open}>
      {valid ? <button className="mp-primary" onClick={()=>{ctx.play(item,[item],0);close();}}><Play size={15}/>播放</button>
        : <button onClick={()=>{close();ctx.search([item.title,item.artist].filter(Boolean).join(' '));}}>重新搜歌</button>}
    </Lead>
    <Credits track={{album:item.album,albumId:valid?item.albumId:''}} open={open}/>
    {valid && <div className="mp-menu">
      <button onClick={()=>{ctx.enqueue(item);report('已设为下一首')}}><ListPlus size={17}/>下一首播放</button>
      <button onClick={()=>{transport.dispatch('queueAppend',item);report('已加入队列')}}><Plus size={17}/>加入队列</button>
      <button onClick={()=>open({kind:'collections',track:item})}><Music2 size={17}/>添加到歌单</button>
      <button onClick={()=>open({kind:'similar',id:item.id})}><AudioLines size={17}/>相似歌曲</button>
      <button onClick={()=>open({kind:'playlists',id:item.id})}><Disc3 size={17}/>收录歌单</button>
      <button onClick={()=>open({kind:'heartbeat',id:item.id,playlistId:fav?.id})}><Radio size={17}/>心动模式</button>
      <button onClick={copy}><Copy size={17}/>复制链接</button>
      <button onClick={()=>music().openOfficial(item).catch(()=>report('打开失败'))}><ExternalLink size={17}/>在网易云打开</button>
      {cloud ? <CloudHeart ctx={ctx} id={item.id}/> : <Login ctx={ctx}/>}
    </div>}
    {note && <output role="status">{note}</output>}
    <Tools open={open}/>
  </>;
}
export function Tools({open}) {
  return <div className="mp-tools">
    <button onClick={()=>open({kind:'queue'})}><ListPlus size={16}/>队列</button>
    <button onClick={()=>open({kind:'recent'})}><History size={16}/>最近播放</button>
    <button onClick={()=>open({kind:'sound'})}><Headphones size={16}/>听觉设置</button>
  </div>;
}

function ArtistAlbums({data,open}) {
  const [page,change]=useState(0);
  const [retry,attempt]=useState(false);
  const id=data.artist.id;
  const read=useRead(page || retry ? id+':'+page : '',
    ()=>music().artistAlbums({id,offset:page*100,limit:100}));
  if(!page && data.albumsError && !retry) return <div className="mp-status" role="alert">
    {data.albumsError}<button onClick={()=>attempt(true)}>重试</button></div>;
  const albums=read.value?.items || (!page ? data.albums : []);
  return <>
    <Pager page={page} change={change} more={read.value?.more ?? (!page && data.albumsMore)}/>
    {read.pending || read.error ? <Status read={read}/> :
      albums?.length ? <Cards kind="album" items={albums} open={open}/> : <p>暂无专辑</p>}
  </>;
}

function Detail({route,ctx}) {
  const {kind,id,name,playlistId}=route;
  const {open,account,activeTrack}=ctx;
  const [tab,set]=useState('tracks');
  const needsLogin=cloudOnly.has(kind)&&!canReadCloud(account);
  const named=!id && ['artist','album'].includes(kind);
  const song=id||(isCloudSong(activeTrack)?activeTrack.id:null);
  const list=kind==='heartbeat' ? playlistId||ctx.online.find(p=>p.specialType===5)?.id : undefined;
  const noSeed=kind==='heartbeat' && (!song || !list);
  const read=useRead(needsLogin || named || noSeed ? '' : JSON.stringify([kind,id,list,account.profile?.userId,kind==='playlist' && ctx.cloudVersion]),
    async()=>{
      if(kind==='artist') return music().artistDetail(id);
      if(kind==='album') return music().albumDetail(id);
      if(kind==='playlist') return music().neteasePlaylistDetail(id);
      return music().related({kind,id:song,playlistId:list});
    });
  if(needsLogin) return <Login ctx={ctx}/>;
  if(noSeed) return <div className="mp-status">心动模式需要当前歌曲和网易云喜欢歌单</div>;
  if(named) return <><h2>{name}</h2><Results query={name} kind={kind} ctx={ctx}/></>;
  if(!read.value) return <Status read={read}/>;
  const data=read.value;
  const lead=data[kind], tracks=data.tracks||[], playlists=data.playlists||[];
  return <>
    {lead && <Lead item={lead} kind={kind} open={open}>
      {tracks.length>0 && <StartList tracks={tracks} ctx={ctx}/>}
      {kind==='playlist' && <PlaylistActions ctx={ctx} playlist={lead}/>}
    </Lead>}
    {lead?.missingCount>0 && <p role="status">已载入 {tracks.length} / {lead.trackCount} 首</p>}
    {kind==='artist' && <div className="mp-tabs">
      <button aria-pressed={tab==='tracks'} onClick={()=>set('tracks')}>热门歌曲</button>
      <button aria-pressed={tab==='albums'} onClick={()=>set('albums')}>发行专辑</button>
      {lead?.description && <button aria-pressed={tab==='bio'} onClick={()=>set('bio')}>艺人介绍</button>}
    </div>}
    {kind==='album'&&lead?.description&&<details><summary>专辑介绍</summary><p>{lead.description}</p></details>}
    {tab==='bio'? <p className="mp-bio">{lead?.description}</p> : tab==='albums'?
      <ArtistAlbums data={data} open={open}/>
      : <>
        {!lead && <div className="mp-strip">
          {!!tracks.length && <StartList tracks={tracks} ctx={ctx}/>}
          <button className="mp-link" onClick={read.retry}>重新获取</button>
        </div>}
        {playlists.length>0 && <Cards items={playlists} kind="playlist" open={open}/>}
        {tracks.length>0 && <TrackList tracks={tracks} ctx={ctx}/>}
        {!tracks.length&&!playlists.length && <div className="mp-status">{data.message||'暂时没有可用内容'}</div>}
      </>}
  </>;
}
function Content({route,ctx}) {
  switch(route.kind){
    case 'track':return <TrackMenu track={route.track} ctx={ctx}/>;
    case 'queue':case 'recent':return <PlaybackLists ctx={ctx} initial={route.kind}/>;
    case 'sound':return <Sound ctx={ctx}/>;
    case 'collections':return <Collections track={route.track} local={ctx.local} online={ctx.online}
      account={ctx.account} onLocal={ctx.setLocal} onCloud={ctx.refresh} open={ctx.open} initialId={route.initialId}/>;
    default:return <Detail route={route} ctx={ctx}/>;
  }
}

// The actual player remains mounted. Only the most recent branch of this
// window is kept; neither account data nor navigation is written to disk.
export function useMusicDesk(options) {
  const [path,go]=useState([]);
  const sequence=useRef(0);
  const panel=useRef(null);
  const current=path.at(-1);
  const open=route=>{
    if (panel.current?.querySelector('[aria-busy=true]')) return;
    const next={...route,serial:++sequence.current};
    go(prev=>[...prev.slice(-7),next]);
  };
  const saving=()=>panel.current?.querySelector('[aria-busy=true]');
  const close=()=>{if (!saving()) go([])};
  const back=()=>{if (!saving()) go(prev=>prev.slice(0,-1))};
  const ctx={...options,open,close,login:()=>{close();options.login()},
    refresh:async change=>{
      if(change?.action==='delete') go(prev=>prev.filter(route=>
        route.kind!=='playlist'||String(route.id)!==String(change.id)));
      return options.refresh(change);
    }};
  const userId=options.account.profile?.userId;
  useLayoutEffect(()=>{go([])},[userId,options.active,options.account.stale]);
  useLayoutEffect(()=>{
    if (!current) return;
    panel.current?.focus({preventScroll:true});
    function leave(event){
      if(event.type==='mouseup'?event.button!==3:event.key!=='BrowserBack'&&!(event.altKey&&event.key==='ArrowLeft')) return;
      event.preventDefault();event.stopPropagation();back();
    }
    window.addEventListener('mouseup',leave,true);
    window.addEventListener('keydown',leave,true);
    return ()=>{window.removeEventListener('mouseup',leave,true);window.removeEventListener('keydown',leave,true)};
  },[current]);
  const label=titles[current?.kind];
  const overlay=options.active && current && <Overlay label={label} onClose={back} variant="il-music-panel">
    <header className="mp-bar">
      <button onClick={back} aria-label="返回上一级"><ArrowLeft size={20}/></button>
      <strong>{label}</strong>
      <button onClick={close} aria-label="关闭音乐面板"><X size={20}/></button>
    </header>
    {path.map(entry=><section key={entry.serial} className="mp-body" tabIndex={-1}
      ref={entry===current?panel:null} hidden={entry!==current}>
      <Content route={entry} ctx={ctx}/>
    </section>)}
  </Overlay>;
  return {ctx,open,close,overlay};
}
