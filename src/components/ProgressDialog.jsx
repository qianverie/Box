import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { readingAuthor } from '../core/readingWorks.mjs';

function changeError(error) {
  const message = String(error?.message || '');
  if (/预览已失效|原记录已变化|目标配置已变化/.test(message)) return '记录已变化，请重新搜索并核对进度。';
  if (/已有记录|重复记录/.test(message)) return '已有相同作品的记录，已保留原有进度。';
  if (/停止撤销|没有可撤销/.test(message)) return '当前记录无法撤销，已保留最新进度。';
  if (/无法核实|没有可用目录|无法解析|正文为空|图片不可用/.test(message)) return '此版本暂不可用，请选择其他版本。';
  return '暂时无法完成操作，请重试。';
}

export default function ProgressDialog({ item, onChange, onClose }) {
  const api = window.animeBox.progress;
  const dialog = useRef(null);
  const [query, setQuery] = useState(item.title);
  const [results, setResults] = useState(null);
  const [preview, setPreview] = useState(null);
  const [road, setRoad] = useState(0);
  const [index, setIndex] = useState(-1);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [undoKey, setUndoKey] = useState(null);
  const [done, setDone] = useState('');
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    let active = true;
    api.canUndo(item.key).then(ok => { if (ok && active) setUndoKey(item.key); }).catch(() => {});
    return () => { active = false; el.close(); };
  }, [item.key]);

  async function run(label, action) {
    if (busy) return;
    setBusy(label);
    setError('');
    try { await action(); }
    catch (e) { setError(changeError(e)); }
    finally { setBusy(''); }
  }

  function search(event) {
    event.preventDefault();
    run('正在搜索其他版本…', async () => {
      setResults(null);
      setPreview(null);
      setResults(await api.search({ key: item.key, query }));
    });
  }

  function selectRoad(plan, r) {
    setRoad(r);
    setVerified(false);
    setIndex(results.hasHistory ? plan.options[r].match : 0);
  }

  function choose(i) {
    run('正在核对目录…', async () => {
      const plan = await api.preview({ token: results.token, index: i });
      const match = plan.options.findIndex(o => o.match >= 0);
      const candidate = results.candidates[i];
      const author = readingAuthor({ ...candidate, author:plan.author || candidate.author });
      setPreview({ ...plan, version:i+1, author });
      selectRoad(plan, Math.max(0, match));
    });
  }

  const apply = () => run('正在验证并保存…', async () => {
    const next = await api.apply({ token: results.token, previewId: preview.previewId, road, index });
    onChange(next);
    setUndoKey(next.key);
    setDone('已切换版本' + (results.hasHistory ? ' · ' + preview.options[road].labels[index] : ''));
  });
  const undo = () => run('正在恢复…', async () => {
    onChange(await api.undo(undoKey));
    setUndoKey(null);
    setDone('已恢复切换前的记录');
  });

  const option = preview?.options[road];
  const author = readingAuthor(item);
  const input = 'w-full rounded-xl border border-zinc-600 bg-zinc-900 text-white p-2.5';
  const button = 'rounded-xl border border-zinc-500/40 py-2 px-4 cursor-pointer hover:bg-zinc-500/20 disabled:opacity-40 disabled:cursor-default';
  return createPortal(
    <dialog ref={dialog} aria-label="切换版本" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      className="m-auto w-[520px] max-w-[94vw] max-h-[88vh] overflow-auto rounded-2xl bg-zinc-950 text-zinc-100 border border-zinc-600/40 backdrop:bg-black/70 p-6 text-sm">
      <div className="flex justify-between items-center gap-3 mb-4">
        <h2 className="text-lg font-semibold">切换版本</h2>
        <button className={button} disabled={!!busy} onClick={onClose}>关闭</button>
      </div>
      <fieldset disabled={!!busy} className="space-y-4">
        <p className="break-words">{[item.title,author].filter(Boolean).join(' · ')}</p>
        {done ? <p role="status">{done}</p> : preview ? <>
          <div className="space-y-1">
            <p>版本 {preview.version} · {preview.title} {preview.author}</p>
            {!preview.sameTitle && <p className="text-amber-400">作品名不同，请特别核对作者、版本和季数。</p>}
            {preview.sameTitle && author && preview.author && preview.author !== author &&
              <p className="text-amber-400">作者不同，请确认是否为同一部作品。</p>}
          </div>
          {results.hasHistory ? <>
            <p>上次进度 · {results.previous || '章节名缺失'}</p>
            {preview.options.length > 1 && <select className={input} aria-label="目标线路" value={road}
              onChange={e => selectRoad(preview, Number(e.target.value))}>
              {preview.options.map((o,i) => <option key={i} value={i}>线路 {i+1} · {o.labels.length} 集</option>)}
            </select>}
            <label className="block space-y-2">
              <span>{option.match < 0 ? '未找到唯一对应项，请手动选集或选章' : '建议续看位置，请核对'}</span>
              <select aria-label="目标章节" className={input} value={index}
                onChange={e => { setIndex(Number(e.target.value)); setVerified(false); }}>
                <option value={-1}>请选择</option>
                {option.labels.map((label,i) => <option key={i} value={i}>{i+1} · {label}</option>)}
              </select>
            </label>
            <p className="text-xs opacity-75">保留播放秒数、漫画页码或小说阅读比例。不同版本可能有偏差，页码超出时定位到末页。</p>
          </> : <p>仅迁移收藏，目标目录共 {option.labels.length} 项。</p>}
          <label className="flex gap-2 items-center">
            <input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
            我已核对作品和目标位置
          </label>
          <div className="flex justify-between">
            <button className={button} onClick={() => { setPreview(null); setError(''); }}>重新选择</button>
            <button className={button} disabled={!verified || index < 0} onClick={apply}>备份并迁移</button>
          </div>
        </> : <>
          <form className="flex gap-2" onSubmit={search}>
            <input className={input} aria-label="作品名" value={query} onChange={e => { setQuery(e.target.value); setResults(null); }} />
            <button className={button + ' shrink-0'} disabled={!query.trim()}>搜索版本</button>
          </form>
          {results && !results.candidates.length && <p>没有其他可用结果，可修改关键词重试。原记录已保留。</p>}
          <div className="max-h-64 overflow-auto space-y-2">
            {results?.candidates.map((c,i) => <button key={i} className={button + ' block w-full text-left'}
              onClick={() => choose(i)}>{[c.title, readingAuthor(c), '版本 ' + (i+1)].filter(Boolean).join(' · ')}</button>)}
          </div>
        </>}
        {!!undoKey && <button className={button} onClick={undo}>撤销上次切换</button>}
      </fieldset>
      {busy && <p role="status" className="mt-3">{busy}</p>}
      {error && <p role="alert" className="mt-3 text-amber-400">{error}</p>}
      <p className="mt-4 text-xs opacity-70">仅保留最近一次迁移备份。进度或收藏发生变化后，撤销会停止以保护新记录。</p>
    </dialog>, document.body
  );
}
