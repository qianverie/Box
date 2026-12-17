import React, {useEffect, useRef, useState} from 'react';
import {RefreshCw} from 'lucide-react';
import Overlay from './Overlay';
import './cachePreferences.css';

const labels = {video:'影视', comic:'漫画', novel:'小说', music:'音乐', platforms:'分栏', shared:'共享'};
const kinds = {
  video:'推荐、片库、番剧日历和播放网页',
  comic:'漫画封面与阅读图片',
  novel:'推荐、封面、目录和已缓存的章节',
  music:'封面、推荐和登录页网页资源',
  platforms:'站点的网页资源',
  shared:'各模块共用的网页资源和通用图片',
};
const intervals = [[0,'仅手动'],[-1,'每次启动'],[1,'每天'],[7,'每 7 天'],[30,'每 30 天']];
const disk = row => row.diskBytes + row.httpBytes;
const size = n => {
  if (n < 1024) return n + ' B';
  const k = Math.min(3, Math.floor(Math.log(n)/Math.log(1024)));
  return Number((n/1024**k).toFixed(1)) + ' ' + ['B','KB','MB','GB'][k];
};
const when = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

export default function CachePreferences() {
  const api = window.animeBox.cache;
  const [rows, setRows] = useState([]);
  const [chosen, choose] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const working = useRef(false);
  const serial = useRef(0);
  async function act(operation, arg) {
    if (working.current) return;
    const ticket = ++serial.current;
    working.current = true;
    setBusy(true);
    setNotice('');
    try {
      const result = await api[operation](arg);
      if (serial.current !== ticket) return;
      if (operation === 'clear') {
        setRows(result.items);
        setNotice(result.failed.length ? result.failed.map(id=>labels[id]).join('、')+' 部分缓存未清理'
          : (labels[arg] || '全部') + '缓存已清理');
      } else {
        setRows(result);
        if (arg?.enabled === false) setNotice('已停止保存' + labels[arg.id] + '内容，已有文件保留');
      }
    } catch {
      if (serial.current === ticket) setNotice('缓存操作未完成，请刷新后重试');
    } finally {
      if (serial.current === ticket) {
        working.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    act('status');
    const off = api.onChanged(()=>act('status'));
    return () => { serial.current++; working.current = false; off(); };
  }, [api]);
  const total = rows.reduce((n,row)=>n+disk(row),0);
  const memory = rows.reduce((n,row)=>n+row.memoryBytes,0);
  const partial = rows.some(row=>row.partial);
  const close = () => choose(null);
  return <div className="il-cache" aria-busy={busy}>
    <h3>缓存
      <span className="il-cache-tools">
        <button disabled={busy} title="刷新占用" aria-label="刷新缓存占用" onClick={()=>act('status')}><RefreshCw size={15}/></button>
        <button disabled={busy || !rows.length} onClick={()=>choose('all')}>清理全部</button>
      </span>
    </h3>
    <div className="il-cache-summary">
      <span>磁盘 <b>{partial?'≥ ':''}{rows.length ? size(total) : '—'}</b></span>
      <span>内存 <b>{partial?'≥ ':''}{rows.length ? size(memory) : '—'}</b></span>
    </div>
    <div className="il-cache-table">
      <div className="il-cache-row il-cache-heading">
        <span>模块</span><span>总占用</span>
        <span title="控制应用保存的图片、目录、章节和推荐数据。网页临时文件由浏览器管理。">保存内容</span>
        <span>定期清理</span><span/>
      </div>
      {rows.map(row=>{
        const id = row.id, label = labels[id];
        const meta = [kinds[id], '磁盘 ' + size(disk(row)), '内存 ' + size(row.memoryBytes)];
        if (row.lastClear) meta.push('上次清理 ' + when.format(row.lastClear));
        if (row.period > 0) meta.push('下次清理 ' + when.format(row.since + row.period * 86400000));
        return <div className="il-cache-row" key={id} data-cache={id} title={meta.join(' · ')}>
          <strong>{label}</strong>
          <span>{row.partial?'≥ ':''}{size(disk(row)+row.memoryBytes)}</span>
          {row.controllable
            ? <button className="il-toggle" role="switch" aria-checked={row.enabled} aria-label={'保存'+label+'缓存'}
                title={row.enabled ? '停止新增内容缓存，保留已有文件' : '允许本地保存内容缓存'}
                disabled={busy} onClick={()=>act('update',{id,enabled:!row.enabled})}><i/></button>
            : <span title="网页临时文件由浏览器管理，可设为每次启动清理">网页</span>}
          <select aria-label={label+'定期清理'} value={row.period} disabled={busy}
            onChange={e=>act('update',{id,period:Number(e.target.value)})}>
            {intervals.map(([n, text])=><option key={n} value={n}>{text}</option>)}
          </select>
          <button className="il-cache-clear" disabled={busy} aria-label={(row.failed?'重试清理':'清理')+label+'缓存'}
            onClick={()=>choose(id)}>{row.failed ? '重试' : '清理'}</button>
        </div>;
      })}
    </div>
    <div className="il-cache-status" role="status">{[notice, partial && '部分缓存暂时无法统计',
      !notice && rows.some(r=>r.failed) && '部分清理未完成'].filter(Boolean).join(' · ')}</div>
    {chosen && <Overlay label="确认清理缓存" variant="il-cache-confirm" onClose={close}>
      <h3>清理{labels[chosen] || '全部'}缓存？</h3>
      <p>{chosen === 'all' ? '将移除本地缓存的图片、目录、章节、推荐与网页资源。'
        : '将移除本地缓存的' + kinds[chosen] + '。'}保留登录状态、收藏、阅读和播放进度、下载文件。</p>
      <div className="il-choice">
        <button data-first-focus onClick={close}>取消</button>
        <button className="il-cache-accept" disabled={busy} onClick={()=>{ close(); act('clear',chosen); }}>确认清理</button>
      </div>
    </Overlay>}
  </div>;
}
