import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {
  ArrowUpRight, AudioLines, ChevronLeft, ChevronRight, Cloud, HardDrive,
  MoreHorizontal, Play, RefreshCw, Repeat2, Trash2,
} from 'lucide-react';

const periods = {day:'日',week:'周',month:'月',year:'年'};
const categories = {songs:'歌曲',artists:'歌手',albums:'专辑',repeats:'重复播放'};
const pad = value => String(value).padStart(2,'0');
const shortDate = iso => Number(iso.slice(5,7))+' 月 '+Number(iso.slice(8))+' 日';
const timeOfDay = hour => pad(hour)+':00 – '+pad(hour+1)+':00';
const cleanError = error => error?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/,'') || '暂时无法读取听歌统计';
const api = () => window.animeBox.music;
const clock = ms => {
  const s = Math.floor(ms/1000);
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(pad).join(':');
};
function duration(ms) {
  if (ms < 1000) return ms > 0 ? '不足 1 秒' : '0 秒';
  const hours = Math.floor(ms/3600000);
  const minutes = Math.floor(ms/60000)%60;
  const seconds = Math.floor(ms/1000)%60;
  if (hours) return hours+' 小时'+(minutes ? ' '+minutes+' 分' : '');
  return (minutes ? minutes+' 分' : '')+(seconds ? (minutes?' ':'')+seconds+' 秒' : '');
}
function stamp(period,start,end) {
  const year = start.slice(0,4)+' 年';
  if (period === 'year') return year;
  if (period === 'month') return year+' '+Number(start.slice(5,7))+' 月';
  if (period === 'week') return start.replaceAll('-','.')+' – '+end.slice(start.slice(0,4) === end.slice(0,4) ? 5 : 0).replaceAll('-','.');
  return year+' '+shortDate(start);
}
function shift(iso,delta) {
  const d = new Date(iso+'T12:00:00');
  d.setDate(d.getDate()+delta);
  return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
}

function Timeline({report,go}) {
  const [hover,setHover] = useState(null);
  const {period,timeline,peakHour,hours} = report;
  const hourly = period === 'day';
  const max = Math.max(0,...timeline.map(row => row.ms));
  const selected = timeline[hover] || timeline.find(row => row.ms === max);
  const title = row => hourly ? timeOfDay(row.hour) : period === 'year'
    ? Number(row.date.slice(5,7))+' 月' : shortDate(row.date);
  const label = (row,i) => {
    if (hourly) return i%4 === 0 || i === 23 ? pad(i) : '';
    if (period === 'week') return '一二三四五六日'[i];
    if (period === 'year') return String(i+1);
    return i === 0 || (i+1)%5 === 0 ? String(i+1) : '';
  };
  return <div className="ls-timeline" onMouseLeave={()=>setHover(null)}>
    <div className="ls-line">
      <strong>{hourly?'收听时段':period==='year'?'每月收听':'每日收听'}</strong>
      {!!max && <output>{title(selected)}　{duration(selected.ms)}</output>}
    </div>
    <div className="ls-bars" role="group" aria-label="按时间查看听歌时长">
      {timeline.map((row,i)=>{
        const info = title(row)+'，'+duration(row.ms);
        return <button key={i} aria-label={info} title={info} aria-pressed={row===selected && max>0}
          onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)} onBlur={()=>setHover(null)}
          onClick={()=>{setHover(i); if (row.date && row.date<=report.today) go(period==='year'?'month':'day',row.date);}}>
          <span><i style={{height:row.ms ? Math.max(3,100*row.ms/max)+'%' : '0%'}}/></span>
          <small>{label(row,i)}</small>
        </button>;
      })}
    </div>
    {!hourly && <div className="ls-hours" aria-label="每小时收听分布">
      <span>常听时段</span>
      <div>{hours.map((ms,h)=><i key={h} title={timeOfDay(h)+'　'+duration(ms)}
        style={{opacity:ms ? Math.max(.22,ms/hours[peakHour]) : .075}}/>)}</div>
      <output>{peakHour == null?'暂无记录':timeOfDay(peakHour)}</output>
    </div>}
  </div>;
}

function Recap({report,ctx}) {
  const {period,activeDays,longestStreak,peakDay,repeatPlays,repeats} = report;
  if (!activeDays || !['month','year'].includes(period)) return null;
  const favorite = repeats[0];
  return <section className="ls-recap" aria-label={periods[period]+'度回顾'}>
    <strong>{periods[period]}度回顾</strong>
    <div>
      {activeDays === 1
        ? <p>{shortDate(peakDay.date)}听了 {report.songCount} 首歌{report.artistCount ? '，来自 '+report.artistCount+' 位歌手' : ''}。</p>
        : <p>听歌 {activeDays} 天，最长连续 {longestStreak} 天。{shortDate(peakDay.date)}听得最久，共 {duration(peakDay.ms)}。</p>}
      {favorite && <p>共重播 {repeatPlays} 次，最常回听
        <button title={favorite.track.title} onClick={()=>ctx.open({kind:'track',track:favorite.track})}>《{favorite.track.title}》</button>
        <span> · {favorite.plays} 次</span></p>}
    </div>
  </section>;
}

function Ranking({items,ctx,kind='songs',sort='plays',cloud=false}) {
  const frame = useRef(null);
  const [anchor,setAnchor] = useState(0);
  const [size,setSize] = useState(10);
  const current = Math.min(Math.floor(anchor/size),Math.max(0,Math.ceil(items.length/size)-1));
  useLayoutEffect(()=>{
    const el = frame.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const fit = () => {
      const style = getComputedStyle(el);
      const row = parseFloat(style.getPropertyValue('--ls-row-height')) || 54;
      const pager = parseFloat(style.getPropertyValue('--ls-pager-height')) || 36;
      const height = el.clientHeight;
      if (!height) return;
      const available = height - (items.length * row > height ? pager : 0);
      setSize(Math.max(1,Math.floor(available/row)));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[items.length]);
  const tracks = items.map(row=>row.track).filter(Boolean);
  const peak = items[0]?.[sort==='time'?'ms':'plays'] || 1;
  if (!items.length) return <p className="ls-note">{cloud?'网易云暂未返回听歌记录。':
    kind==='repeats'?'这个时段还没有重复播放的歌曲。':'这个时段暂无可用的排行。'}</p>;
  return <div className="ls-pages" ref={frame}>
    <ol className="ls-list" start={current*size+1}>
      {items.slice(current*size,(current+1)*size).map((row,i)=>{
        const n = current*size+i;
        const {track,id,name,ms,plays} = row;
        const title = track ? track.title : name;
        const subtitle = track ? track.artist : [row.artist,row.songCount+' 首歌曲'].filter(Boolean).join(' · ');
        const show = () => ctx.open(track ? {kind:'track',track} : {kind:kind==='artists'?'artist':'album',id,name});
        const value = cloud ? row.playCount == null ? '次数未公开' : row.playCount+' 次' : plays+' 次';
        const amount = sort==='time' ? ms : plays;
        const level = cloud ? row.score : Math.min(100,amount*100/peak);
        return <li key={n} className="ls-row">
          <span className="ls-number">{pad(n+1)}</span>
          <button className="ls-name" onClick={show} title={title}>
            <strong>{title}</strong><small>{subtitle}</small>
          </button>
          <span className="ls-level" aria-hidden="true"><i style={{width:Math.min(100,Math.max(0,level || 0))+'%'}}/></span>
          <div className="ls-value"><strong>{sort==='time'?duration(ms):value}</strong>
            {!cloud && <small>{sort==='time'?value:duration(ms)}</small>}</div>
          {track ? <div className="ls-actions">
            <button aria-label={'播放 '+title} title="播放" onClick={()=>ctx.play(track,tracks,n)}><Play size={15} fill="currentColor"/></button>
            <button aria-label={'歌曲操作 '+title} title="歌曲操作" onClick={show}><MoreHorizontal size={18}/></button>
          </div> : <button className="ls-open" aria-label={'查看 '+title} onClick={show}><ArrowUpRight size={18}/></button>}
        </li>;
      })}
    </ol>
    {items.length>size && <div className="ls-pager">
      <button aria-label="排行上一页" disabled={!current} onClick={()=>setAnchor((current-1)*size)}><ChevronLeft size={16}/></button>
      <output>{current+1} / {Math.ceil(items.length/size)}</output>
      <button aria-label="排行下一页" disabled={current*size+size>=items.length} onClick={()=>setAnchor((current+1)*size)}><ChevronRight size={16}/></button>
    </div>}
  </div>;
}

function Privacy({refresh}) {
  const [confirm,setConfirm] = useState(false);
  const [pending,setPending] = useState(false);
  const [message,setMessage] = useState('');
  async function clear() {
    if (pending) return;
    setPending(true);
    try {
      await api().statsClear();
      setConfirm(false);
      setMessage('已清空本机听歌统计');
      refresh();
    } catch (error) {setMessage(cleanError(error));}
    finally {setPending(false);}
  }
  return <footer className="ls-privacy">
    {confirm ? <div className="ls-confirm" role="group" aria-label="确认清空统计">
      <span>{message || '清空全部本机统计？无法撤销，最近播放和网易云记录会保留。'}</span>
      <div><button disabled={pending} autoFocus onClick={()=>setConfirm(false)}>取消</button>
        <button disabled={pending} className="mp-primary" onClick={clear}>{pending?'正在清空…':'确认清空'}</button></div>
    </div> : <>
      {message ? <output role="status">{message}</output> : <details>
        <summary>仅保存在本机 · 统计说明</summary>
        <p>包含本地歌曲和网易云播放。暂停、静音和拖动进度不计时。次数按播放开始时间统计，跨天时长按本地时间拆分。合作曲目计入每位歌手，排行最多显示前 100 名。</p>
      </details>}
      <button onClick={()=>{setMessage('');setConfirm(true);}}><Trash2 size={15}/>清空本机统计</button>
    </>}
  </footer>;
}

function LocalStats({ctx}) {
  const [period,setPeriod] = useState('month');
  const [date,setDate] = useState('');
  const [kind,setKind] = useState('songs');
  const [sort,setSort] = useState('plays');
  const [result,setResult] = useState(null);
  const [revision,bump] = useState(0);
  const refresh = () => bump(n=>n+1);
  const key = [period,date,sort].join('/');
  const active = ctx.active !== false;
  useEffect(()=>{
    if (!active) return;
    let latest = 0, disposed = false;
    async function read() {
      const ticket = ++latest;
      try {
        window.dispatchEvent(new window.Event('interlude:listen-refresh'));
        const report = await api().statsSummary({period,date:date || undefined,sort});
        if (!disposed && ticket===latest) setResult({key,report});
      } catch (error) {
        if (!disposed && ticket===latest) setResult({key,error:cleanError(error)});
      }
    }
    read();
    const timer = setInterval(()=>{ if (!document.hidden && (ctx.playing || !date)) read(); },15000);
    const off = window.animeBox.windows?.onEvent?.(({type})=>{ if (type==='music-stats-changed') read(); });
    window.addEventListener('focus',read);
    return () => {disposed=true;clearInterval(timer);off?.();window.removeEventListener('focus',read);};
  },[key,revision,active,ctx.playing]);
  function go(next,at='') {setPeriod(next);setDate(at);}
  const report = result?.key===key && result.report;
  if (result?.key===key && result.error) return <div className="mp-status ls-loading" role="alert">{result.error}
    <button onClick={refresh}>重试</button></div>;
  return <>
    <div className="ls-line ls-period">
      <div className="ls-options" aria-label="统计周期">
        {Object.entries(periods).map(([id,name])=>
          <button key={id} aria-pressed={period===id} onClick={()=>go(id,date)}>{name}</button>)}
      </div>
      {report && <div className="ls-date">
        {date && <button onClick={()=>setDate('')}>今天</button>}
        <button aria-label={'上一'+periods[period]} disabled={report.start<=report.oldest}
          onClick={()=>setDate(shift(report.start,-1))}><ChevronLeft size={16}/></button>
        <strong>{stamp(period,report.start,report.end)}</strong>
        <button aria-label={'下一'+periods[period]} disabled={report.end>=report.today}
          onClick={()=>setDate(shift(report.end,1))}><ChevronRight size={16}/></button>
      </div>}
    </div>
    {!report ? <div className="mp-status ls-loading" role="status">正在读取本机统计…</div> : <>
      <div className="ls-overview">
      {report.warning && <p className="ls-note" role="alert">{report.warning}</p>}
      <section className="ls-summary" aria-label="听歌概览">
        <div className="ls-total">
          <div className="ls-line"><strong>听歌时长</strong><AudioLines size={23}/></div>
          <output aria-label={duration(report.totalMs)}>{clock(report.totalMs)}</output>
          <div className="ls-metrics">
            <span><b>{report.plays}</b>次播放</span>
            <span><b>{report.songCount}</b>首歌曲</span>
            <span><b>{report.repeatPlays}</b>次重播</span>
          </div>
        </div>
        <Timeline key={key} report={report} go={go}/>
      </section>
      <Recap report={report} ctx={ctx}/>
      </div>
      <section className="ls-rank" aria-label="本机听歌排行">
        {report.totalMs ? <>
          <div className="ls-line">
            <div className="ls-tabs">
              {Object.entries(categories).map(([id,name])=><button key={id}
                aria-pressed={kind===id} onClick={()=>setKind(id)}>{id==='repeats' && <Repeat2 size={14}/>}{name}</button>)}
            </div>
            {kind!=='repeats' && <div className="ls-order">
              <button aria-pressed={sort==='plays'} onClick={()=>setSort('plays')}>按次数</button>
              <button aria-pressed={sort==='time'} onClick={()=>setSort('time')}>按时长</button>
            </div>}
          </div>
          <Ranking key={key+kind} items={report[kind]} kind={kind} sort={kind==='repeats'?'plays':sort} ctx={ctx}/>
      </> : <p className="ls-note" role="status">{report.oldest===report.today && report.start<=report.today && report.end>=report.today
        ? '播放第一首歌后，这里会显示听歌排行。统计从本版本开始记录。' : '这段时间还没有听歌记录。'}</p>}
      </section>
    </>}
    <Privacy refresh={refresh}/>
  </>;
}

function CloudStats({ctx}) {
  const [period,change] = useState('week');
  const [result,setResult] = useState(null);
  const [revision,refresh] = useState(0);
  const {account} = ctx;
  const uid = account?.loggedIn && !account.stale ? account.profile?.userId : null;
  const key = JSON.stringify([uid,period,revision]);
  useEffect(()=>{
    if (!uid) return;
    let live = true;
    Promise.resolve().then(()=>api().statsRank({period,userId:String(uid)})).then(
      response=>{ if (live) setResult({key,items:response.items}); },
      error=>{ if (live) setResult({key,error:cleanError(error)}); });
    return ()=>{live=false;};
  },[key,uid,period]);
  if (!uid && ctx.accountPending) return <p className="ls-note" role="status">正在读取网易云账号…</p>;
  if (!uid) return <div className="ls-login">
    <p>{account?.stale?'登录状态已过期，请重新登录后查看听歌排行。':'登录网易云音乐后，可查看最近一周和全部时间的个人排行。'}</p>
    <button className="mp-primary" onClick={ctx.login}>登录网易云音乐</button>
  </div>;
  return <section className="ls-rank" aria-label="网易云听歌排行">
    <div className="ls-line">
      <div className="ls-tabs">
        <button aria-pressed={period==='week'} onClick={()=>change('week')}>最近一周</button>
        <button aria-pressed={period==='all'} onClick={()=>change('all')}>全部时间</button>
      </div>
      <button className="ls-refresh" onClick={()=>refresh(n=>n+1)}><RefreshCw size={15}/>刷新</button>
    </div>
    <p className="ls-note">仅读取网易云提供的个人排行，最多显示前 100 首。未公开的播放次数不作估算。</p>
    {result?.key!==key ? <p className="ls-note" role="status">正在读取网易云排行…</p>
      : result.error ? <div className="mp-status" role="alert">{result.error}<button onClick={()=>refresh(n=>n+1)}>重试</button></div>
      : <Ranking key={key} items={result.items} ctx={ctx} cloud/>}
  </section>;
}

export default function ListeningStats({ctx}) {
  const [cloud,select] = useState(false);
  return <div className="il-listening-stats"><div className={'ls-board'+(cloud?' is-cloud':'')}>
    <div className="ls-source">
      <button aria-pressed={!cloud} onClick={()=>select(false)}><HardDrive size={17}/>本机统计</button>
      <button aria-pressed={cloud} onClick={()=>select(true)}><Cloud size={18}/>网易云排行</button>
    </div>
    {cloud ? <CloudStats ctx={ctx}/> : <LocalStats ctx={ctx}/>}
  </div></div>;
}
