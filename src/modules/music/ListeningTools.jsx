import React,{useState,useEffect,useMemo,useSyncExternalStore} from 'react';
import {ArrowUp, ArrowDown, X} from 'lucide-react';
import {EQ_PRESETS,EQ_FREQUENCIES,canEqualize} from './equalizer.mjs';
import {loadRecent,requestCovers,applyCovers} from './playbackMemory.mjs';
import {StartList,TrackList} from './Catalogue.jsx';

const levels={auto:'自动',standard:'标准',higher:'较高',exhigh:'极高',lossless:'无损'};

export function Sound({ctx}) {
  const {transport,resolved}=ctx;
  const state=useSyncExternalStore(transport.subscribe,transport.snapshot) || {};
  const {eqBands=[],quality='auto',eqPreset='flat',lyricOffset=0,isLocal}=state;
  const actual=resolved?.ok && [resolved.format,resolved.br>0 && resolved.br+' kbps'].filter(Boolean).join(' · ');
  return <div className="mp-sound">
    <div className="mp-strip"><h3>{isLocal?'本地原文件':'音质'}</h3><output>{actual || (isLocal?'原始音质':'')}</output></div>
    {!isLocal && <div className="mp-tabs">
      {Object.entries(levels).map(([id,name])=>
        <button key={id} aria-pressed={quality===id} onClick={()=>transport.dispatch('quality',id)}>{name}</button>)}
    </div>}
    {resolved?.ok===false && <div className="mp-status" role="alert">{resolved.reason}</div>}
    <div className="mp-strip"><h3>均衡器</h3><select aria-label="均衡器预设" value={eqPreset}
      onChange={e=>transport.dispatch('eqPreset',e.target.value)}>
      {EQ_PRESETS.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      {eqPreset==='custom' && <option value="custom" disabled>自定义</option>}
    </select></div>
    <div className="mp-bands">
      {EQ_FREQUENCIES.map((hz,index)=>{
        const gain=eqBands[index]||0;
        return <label key={hz}><output>{gain>0?'+':''}{gain} dB</output>
          <input type="range" min="-12" max="12" value={gain} step="1" aria-label={hz+' Hz 增益'}
            style={{'--fill':(gain+12)/24*100+'%'}}
            onChange={e=>transport.dispatch('eqBand',{index,gain:Number(e.target.value)})}/>
          {hz>=1000?hz/1000+' kHz':hz+' Hz'}</label>;
      })}
    </div>
    {resolved?.playUrl && eqBands.some(Boolean) && !canEqualize(resolved.playUrl) &&
      <p role="status">当前音频直连播放，暂时使用原声</p>}
    <div className="mp-strip"><h3>歌词时间</h3>
      <button className="mp-link" onClick={()=>transport.dispatch('lyricOffset',0)}>重置</button></div>
    <div className="mp-offset">
      <button onClick={()=>transport.dispatch('lyricOffset',Math.max(-10000,lyricOffset-100))}>推迟</button>
      <input aria-label="歌词时间偏移" type="range" min="-10000" max="10000" step="100"
        value={lyricOffset} onChange={e=>transport.dispatch('lyricOffset',Number(e.target.value))}/>
      <button onClick={()=>transport.dispatch('lyricOffset',Math.min(10000,lyricOffset+100))}>提前</button>
      <output>{(lyricOffset/1000).toFixed(1)} 秒</output>
    </div>
  </div>;
}

export function PlaybackLists({ctx,initial}) {
  const {transport,queue}=ctx;
  const [kind,set]=useState(initial);
  const [selecting,setSelecting]=useState(false);
  const [clearing,ask]=useState(null);
  const version=useSyncExternalStore(transport.subscribe,()=>transport.snapshot()?.recentVersion);
  const history=useMemo(()=>loadRecent(),[version]);
  const [art,setArt]=useState(null);
  useEffect(()=>{
    if (kind!=='recent') return;
    let current=true;
    const show=covers=>{
      if (current) setArt({history,tracks:applyCovers(history,covers)});
    };
    requestCovers(history,show)?.then(show);
    return ()=>{current=false};
  },[history,kind]);
  const live=kind==='queue', tracks=live?queue:art?.history===history?art.tracks:history;
  const confirm=clearing && clearing.length===tracks.length && clearing.every((song,i)=>song.id===tracks[i].id);
  return <>
    <div className="mp-strip">
      <div className="mp-tabs">{['queue','recent'].map(tab=>
        <button key={tab} aria-pressed={kind===tab} onClick={()=>{set(tab);ask(null);if (kind!==tab) setSelecting(false)}}>
          {tab==='queue'?'播放队列':'最近播放'}</button>)}</div>
      {tracks.length>0 && !selecting && <div className="mp-actions">
        {confirm && <button onClick={()=>ask(null)}>取消</button>}
        <button onClick={()=>{
          if (!confirm) return ask(tracks);
          transport.dispatch(live?'queueClear':'recentClear');
          ask(null);
        }}>{confirm?(live?'清空并停止播放':'确认清空记录'):'清空'}</button>
      </div>}
    </div>
    {!tracks.length ? <div className="mp-status">{live?'播放队列为空':'暂无本机播放记录'}</div> :
      live ? <TrackList key="queue" tracks={tracks} ctx={ctx} onSelecting={setSelecting} locked={confirm}
        onMove={(from,to)=>transport.dispatch('queueMove',{from,to})}
        onRemoveMany={(_,indices)=>transport.dispatch('queueRemoveMany',indices)}>
        {(track,i,move)=><div className="mp-actions">
          <button title="上移" aria-label={'上移 '+track.title} disabled={confirm || !i} onClick={()=>move(i,i-1)}><ArrowUp size={16}/></button>
          <button title="下移" aria-label={'下移 '+track.title} disabled={confirm || i===queue.length-1} onClick={()=>move(i,i+1)}><ArrowDown size={16}/></button>
          <button title="移出队列" aria-label={'移出队列 '+track.title} disabled={confirm}
            onClick={()=>transport.dispatch('queueRemove',i)}><X size={16}/></button>
        </div>}
      </TrackList> : <>
        <StartList tracks={tracks} ctx={ctx}/>
        <TrackList key="recent" tracks={tracks} ctx={ctx} onSelecting={setSelecting} locked={confirm}/>
      </>}
  </>;
}
