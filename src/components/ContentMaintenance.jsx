import React, {useEffect, useId, useRef, useState} from 'react';
import {Check, Plus, RotateCcw, X} from 'lucide-react';
import './contentMaintenance.css';

const labels = {video:'影视', comic:'漫画', novel:'小说'};

function summary(last) {
  if (!last) return '';
  const changes = [['added','新增'],['updated','更新'],['recovered','恢复'],['skipped','未通过'],['deferred','待检查'],['failed','未连接']];
  return changes.filter(([key])=>last[key]).map(([key,label])=>label+' '+last[key]).join(' · ') || '已是最新';
}

export default function ContentMaintenance() {
  const api = window.animeBox.maintenance;
  const [state,set] = useState(null);
  const [busy,setBusy] = useState('');
  const [confirm,ask] = useState(null);
  const [label,name] = useState('');
  const [url,address] = useState('');
  const [message,report] = useState('');
  const discoveryNote = useId();
  const serial = useRef(0);
  useEffect(()=>{
    const refresh = async () => {
      const seq = ++serial.current;
      try {
        const value = await api.status();
        if (serial.current===seq) set(value);
      } catch { if (serial.current===seq) report('无法读取维护状态'); }
    };
    const off = api.onChanged(refresh);
    refresh();
    return ()=>{ ++serial.current; off(); };
  },[api]);

  async function act(type, value) {
    if (busy) return;
    setBusy(type);
    report('');
    ask(null);
    try {
      ++serial.current;
      const next = type==='run' ? await api.run()
        : type==='undo' ? await api.undo()
          : await api.command({type,value,label:label.trim()});
      set(next);
      if (type==='add') { name(''); address(''); }
    } catch {
      report(type==='add' ? '请检查订阅名称和公开的 HTTPS 地址，最多可添加 6 份。'
        : type==='undo' ? '配置已变更，无法撤销。' : '本次维护未完成，已保留原配置。');
    } finally { setBusy(''); }
  }
  const running = !!busy || state?.running;
  const toggle = (type,text,note) => <div className="il-pref-row">
    <span>{text}</span><button className="il-toggle" aria-label={text} role="switch"
      aria-describedby={note} aria-checked={state[type]===true} disabled={!!busy}
      onClick={()=>act(type,state[type]!==true)}><i/></button>
  </div>;

  return <section className="il-content-care" aria-label="内容维护" aria-busy={!!running}>
    <h3>内容维护</h3>
    {message && <div role="alert">{message}</div>}
    {state && <>
      <div className="il-content-totals">{state.totals.map(({domain,count})=>
        <div key={domain}><span>{labels[domain]} · 已启用</span><strong>{count}</strong></div>)}
      </div>
      {toggle('automatic','定期检查与修复')}
      {toggle('discover','接入验证通过的新内容源',discoveryNote)}
      <p id={discoveryNote}>{state.discover===true
        ? '检查时会启用验证通过的新来源。它们会参与后续搜索，收到相关搜索词。'
        : '当前只维护已有规则。开启后，新来源通过验证即可参与搜索并收到相关搜索词。'}</p>
      <div className="il-pref-row">
        <span aria-live="polite">{running ? '检查中' : summary(state.last) || '尚未检查'}</span>
        <button type="button" disabled={running} onClick={()=>act('run')}>立即检查</button>
      </div>
      {state.canUndo && <div className="il-pref-row">
        {confirm==='undo' ? <>
          <span>回退更新并停用本次新增项？</span>
          <button onClick={()=>ask(null)}>取消</button>
          <button disabled={running} onClick={()=>act('undo')}>确认</button>
        </> : <button disabled={running} onClick={()=>ask('undo')}><RotateCcw size={15}/>撤销上次变更</button>}
      </div>}
      <details className="il-content-custom">
        <summary>管理订阅</summary>
        {state.feeds.map(feed=><div key={feed.id} className="il-pref-row">
          <span>{feed.label}</span>
          {confirm===feed.id ? <>
            <button onClick={()=>ask(null)}>取消</button>
            <button disabled={running} onClick={()=>act('remove',feed.id)}>停止订阅并停用</button>
          </> : <button aria-label={'移除订阅 '+feed.label} disabled={running} onClick={()=>ask(feed.id)}><X size={16}/></button>}
        </div>)}
        <form onSubmit={event=>{event.preventDefault(); if (label.trim() && url.trim()) act('add',url.trim());}}>
          <label>订阅名称<input autoComplete="off" required maxLength={32} value={label} onChange={e=>name(e.target.value)}/></label>
          <label>规则地址<input type="url" required autoComplete="off" spellCheck={false}
            maxLength={2048} placeholder="https://" value={url} onChange={e=>address(e.target.value)}/></label>
          <button className="il-pref-action" type="submit" disabled={running || !label.trim() || !url.trim()}>
            {busy==='add' ? <Check size={16}/> : <Plus size={16}/>}信任并订阅
          </button>
        </form>
      </details>
    </>}
  </section>;
}
